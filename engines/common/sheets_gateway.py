"""SheetsGateway — client for the Apps Script write webapp (WF_SHEET_WRITE_URL).

Live contract (mirrors ``apps/sierra-estates-realty/app/api/listings/intake/route.ts``
and ``workflows/08-units-sync``): one JSON POST per call::

    { "secret": "<WF_SHEET_WRITE_SECRET>",
      "action": "upsert_units" | "append_rows" | "read_tab" | "list_tabs",
      "tab":   "<sheet tab name>",          # list_tabs omits it
      "rows":  [ ... ]                       # read_tab / list_tabs omit it }

``MASTER_INVENTORY_TAB`` (default ``Master_Inventory``) is the canonical unit
tab; the webapp itself owns the spreadsheet, so no service-account JSON is
needed here (repo convention: engine processes never hold Google keys).

Doctrine:
  * ``WF_SHEET_WRITE_URL`` unset → ``ConfigUnavailableError`` — callers degrade
    to dry-run and say so in their reports (§21 honesty: never pretend a
    gateway write happened).
  * The secret is NEVER logged and never appears in exception messages —
    errors surface the HTTP status + response body only.
  * 20 s timeout on every call; JSON error bodies surface verbatim (truncated)
    inside ``GatewayError``.
"""
from __future__ import annotations

from typing import Any, Dict, List, Optional

import requests

from engines.common.config import Settings, get_settings

#: Actions this client can issue. The deployed webapp may implement a subset —
#: ``upsert_units`` is the long-verified path (intake route + units sync).
SUPPORTED_ACTIONS: tuple = ("upsert_units", "append_rows", "read_tab", "list_tabs")

#: Default canonical unit tab (matches intake route + owners-dm-scan plans).
MASTER_INVENTORY_TAB = "Master_Inventory"

_TIMEOUT_S = 20.0


class ConfigUnavailableError(RuntimeError):
    """Env-driven gateway not configured — caller must degrade to dry-run."""


class GatewayError(RuntimeError):
    """The webapp answered with an error payload (secret is never included)."""

    def __init__(self, message: str, status: Optional[int] = None, body: Any = None):
        super().__init__(message)
        self.status = status
        self.body = body


class SheetsGateway:
    """Thin JSON client for the Google Sheets Apps Script webapp."""

    def __init__(
        self,
        settings: Optional[Settings] = None,
        *,
        timeout: float = _TIMEOUT_S,
        base_url: str = "",
        secret: str = "",
    ) -> None:
        self._s = settings or get_settings()
        self._timeout = timeout
        self._url = (base_url or self._s.sheets_write_url or "").strip()
        self._secret = secret or self._s.sheets_write_secret
        if not self._url:
            raise ConfigUnavailableError(
                "WF_SHEET_WRITE_URL is not configured — sheets gateway unavailable "
                "(callers degrade to dry-run)"
            )

    # ── internals ────────────────────────────────────────────────────────
    @property
    def configured(self) -> bool:
        return bool(self._url)

    def _post(
        self,
        action: str,
        *,
        tab: Optional[str] = None,
        rows: Optional[List[Any]] = None,
    ) -> Any:
        body: Dict[str, Any] = {"secret": self._secret, "action": action}
        if tab is not None:
            body["tab"] = tab
        if rows is not None:
            body["rows"] = rows
        try:
            resp = requests.post(
                self._url,
                json=body,
                headers={"Content-Type": "application/json"},
                timeout=self._timeout,
            )
        except requests.RequestException as exc:
            # NEVER include the request body here — it carries the secret.
            raise GatewayError(
                f"sheets gateway '{action}' network error: {exc}"
            ) from exc
        if resp.status_code >= 400:
            raise GatewayError(
                f"sheets gateway '{action}' -> HTTP {resp.status_code}: {resp.text[:500]}",
                status=resp.status_code,
            )
        try:
            return resp.json() if resp.text else None
        except ValueError as exc:
            raise GatewayError(
                f"sheets gateway '{action}' returned non-JSON payload: {resp.text[:200]}",
                status=resp.status_code,
            ) from exc

    @staticmethod
    def _rows_of(payload: Any) -> List[Any]:
        """The webapp answers either a bare array or {rows: [...]}/{data: [...]}."""
        if payload is None:
            return []
        if isinstance(payload, list):
            return payload
        if isinstance(payload, dict):
            for key in ("rows", "data", "values", "tabs"):
                value = payload.get(key)
                if isinstance(value, list):
                    return value
        return [payload]

    # ── actions ──────────────────────────────────────────────────────────
    def upsert_units(self, tab: str, rows: List[Any]) -> Any:
        """Upsert unit rows on ``tab`` (the verified intake/sync protocol)."""
        if not tab:
            raise GatewayError("upsert_units requires a tab name")
        return self._post("upsert_units", tab=tab, rows=list(rows or []))

    def append_rows(self, tab: str, rows: List[Any]) -> Any:
        """Append raw rows to ``tab`` (action 'append_rows')."""
        if not tab:
            raise GatewayError("append_rows requires a tab name")
        return self._post("append_rows", tab=tab, rows=list(rows or []))

    def read_tab(self, tab: str) -> List[Any]:
        """Read a tab's rows (action 'read_tab').

        Not every deployed webapp build implements read_tab — when the answer
        indicates an unknown/unsupported action the error names the supported
        set so the operator knows exactly what the webapp can do.
        """
        if not tab:
            raise GatewayError("read_tab requires a tab name")
        try:
            payload = self._post("read_tab", tab=tab)
        except GatewayError as exc:
            text = str(exc).lower()
            if (
                "action" in text
                and ("unknown" in text or "unsupported" in text or "not found" in text)
            ) or exc.status in (400, 404) and "action" in text:
                raise GatewayError(
                    f"the deployed sheets webapp does not implement 'read_tab' "
                    f"(supported actions: {', '.join(SUPPORTED_ACTIONS)}; verified on "
                    "live deployments: upsert_units) — original error: {exc}",
                    status=exc.status,
                    body=exc.body,
                ) from exc
            raise
        return self._rows_of(payload)

    def list_tabs(self) -> List[Any]:
        """List the spreadsheet's tabs (action 'list_tabs')."""
        try:
            payload = self._post("list_tabs")
        except GatewayError as exc:
            text = str(exc).lower()
            if "action" in text and (
                "unknown" in text or "unsupported" in text or "not found" in text
            ):
                raise GatewayError(
                    f"the deployed sheets webapp does not implement 'list_tabs' "
                    f"(supported actions: {', '.join(SUPPORTED_ACTIONS)}) — "
                    f"original error: {exc}",
                    status=exc.status,
                    body=exc.body,
                ) from exc
            raise
        return self._rows_of(payload)
