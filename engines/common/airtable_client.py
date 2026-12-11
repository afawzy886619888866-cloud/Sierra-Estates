"""AirtableClient — REST client for the Units mirror table (no SDK).

Mirrors the TS ``AirtableIntegrationService`` upsert doctrine:
``PATCH``-by-filter first, ``POST`` create as fallback —
``GET /{baseId}/{table}?filterByFormula={Code='...'}``; a hit PATCHes
``/{table}/{recordId}``, a miss POSTs a new record. Field names match the
TS ``unitToAirtableFields`` mapping (``Code``, ``Compound``, ``Unit_Type``,
``Area_SQM``, ``Price_EGP``, ``Bedrooms``, ``Deal_Type``, ``Status``,
``Owner_Name``, ``Owner_Phone``, ``Supabase ID``, ``Photos``, ``Sheets Tab``).

Env: ``AIRTABLE_API_KEY`` / ``AIRTABLE_BASE_ID`` / ``AIRTABLE_TABLE_NAME``
(default ``Units``). Unconfigured → ``ConfigUnavailableError`` (callers
degrade to dry-run). The API key is NEVER logged.

Rate limits: one 429 retry honoring ``Retry-After`` (capped at 10 s).
Attachments: Airtable fetches URLs server-side — ``attach_photos`` only wraps
public URLs into ``[{url}]`` objects, capped at 30.
"""
from __future__ import annotations

import time
from typing import Any, Dict, List, Optional

import requests

from engines.common.config import Settings, get_settings
from engines.common.sheets_gateway import (
    MASTER_INVENTORY_TAB,
    ConfigUnavailableError,
)

API_BASE = "https://api.airtable.com/v0"
_TIMEOUT_S = 20.0
_MAX_PHOTOS = 30
_RETRY_AFTER_CAP_S = 10.0
_RETRY_AFTER_DEFAULT_S = 2.0


class AirtableError(RuntimeError):
    """Airtable REST error (never includes the API key)."""

    def __init__(self, message: str, status: Optional[int] = None, body: Any = None):
        super().__init__(message)
        self.status = status
        self.body = body


def attachment_objects(photo_urls: List[str]) -> List[Dict[str, str]]:
    """Wrap public photo URLs into Airtable attachment objects (cap 30).

    Airtable downloads the URLs server-side — the client never uploads bytes.
    """
    urls = [str(u).strip() for u in (photo_urls or []) if str(u).strip()]
    return [{"url": u} for u in urls[:_MAX_PHOTOS]]


class AirtableClient:
    def __init__(
        self,
        settings: Optional[Settings] = None,
        *,
        timeout: float = _TIMEOUT_S,
        api_key: str = "",
        base_id: str = "",
        table_name: str = "",
    ) -> None:
        self._s = settings or get_settings()
        self._timeout = timeout
        self._key = api_key or self._s.airtable_api_key
        self._base = base_id or self._s.airtable_base_id
        self._table = table_name or self._s.airtable_table_name or "Units"
        if not self._key or not self._base:
            raise ConfigUnavailableError(
                "AIRTABLE_API_KEY / AIRTABLE_BASE_ID are not configured — "
                "airtable mirror unavailable (callers degrade to dry-run)"
            )

    # ── internals ────────────────────────────────────────────────────────
    def _headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self._key}",
            "Content-Type": "application/json",
        }

    def _url(self, path: str) -> str:
        return f"{API_BASE}/{self._base}/{path}"

    def _request(
        self,
        method: str,
        url: str,
        *,
        params: Optional[Dict[str, Any]] = None,
        json_body: Any = None,
    ) -> requests.Response:
        """Single request with one 429 retry honoring Retry-After (≤10 s)."""
        resp = requests.request(
            method,
            url,
            headers=self._headers(),
            params=params,
            json=json_body,
            timeout=self._timeout,
        )
        if resp.status_code == 429:
            retry_after = _RETRY_AFTER_DEFAULT_S
            try:
                raw = float(resp.headers.get("Retry-After", "") or _RETRY_AFTER_DEFAULT_S)
                retry_after = min(max(raw, 0.0), _RETRY_AFTER_CAP_S)
            except ValueError:
                retry_after = _RETRY_AFTER_DEFAULT_S
            time.sleep(retry_after)
            resp = requests.request(
                method,
                url,
                headers=self._headers(),
                params=params,
                json=json_body,
                timeout=self._timeout,
            )
        if resp.status_code >= 400:
            raise AirtableError(
                f"airtable {method} -> HTTP {resp.status_code}: {resp.text[:500]}",
                status=resp.status_code,
            )
        return resp

    # ── public API ───────────────────────────────────────────────────────
    def attach_photos(self, photo_urls: List[str]) -> List[Dict[str, str]]:
        """Wrap photo URLs into Airtable attachment objects (cap 30)."""
        return attachment_objects(photo_urls)

    def upsert_unit(self, fields: Dict[str, Any], code: str) -> Dict[str, Any]:
        """PATCH-by-filter then POST-create upsert keyed on ``Code``.

        Returns ``{"action": "updated"|"created", "code": code, "record": {...}}``.
        """
        if not code:
            raise AirtableError("upsert_unit requires a non-empty Code")
        find = self._request(
            "GET",
            self._url(self._table),
            params={"filterByFormula": "{Code}='" + str(code).replace("'", "\\'") + "'"},
        )
        existing = find.json() or {}
        records = existing.get("records") or []
        if records:
            record_id = records[0]["id"]
            resp = self._request(
                "PATCH",
                self._url(f"{self._table}/{record_id}"),
                json_body={"fields": fields, "typecast": True},
            )
            return {"action": "updated", "code": code, "record": resp.json()}
        resp = self._request(
            "POST",
            self._url(self._table),
            json_body={"fields": fields, "typecast": True},
        )
        return {"action": "created", "code": code, "record": resp.json()}

    # ── field mapping (TS unitToAirtableFields twin) ─────────────────────
    @staticmethod
    def unit_to_airtable_fields(
        listing_row: Dict[str, Any], photos: Optional[List[str]] = None
    ) -> Dict[str, Any]:
        """Map a Supabase ``listings`` row to Airtable field names.

        Same field-name contract as the TS ``unitToAirtableFields``
        (AirtableIntegrationService): ``Code`` is the join key to the Sheets
        ``Master_Inventory`` Unit_Code and to Supabase listings; ``Photos``
        carries attachment objects; ``Sheets Tab`` back-links the master tab.
        """
        photos = photos or listing_row.get("photos") or []
        fields: Dict[str, Any] = {
            "Code": listing_row.get("code")
            or listing_row.get("unit_code")
            or listing_row.get("ref_id")
            or "",
            "Compound": listing_row.get("compound") or "",
            "Unit_Type": listing_row.get("property_type") or "",
            "Area_SQM": listing_row.get("area_sqm"),
            "Price_EGP": listing_row.get("price"),
            "Bedrooms": listing_row.get("bedrooms"),
            "Deal_Type": listing_row.get("deal_type") or "",
            "Status": listing_row.get("status") or "",
            "Owner_Name": listing_row.get("owner_name") or "",
            "Owner_Phone": listing_row.get("owner_phone") or "",
            "Supabase ID": listing_row.get("id") or "",
            "Photos": attachment_objects(photos),
            "Sheets Tab": MASTER_INVENTORY_TAB,
        }
        # Drop empty option-ish values Airtable would reject — keep the
        # always-present join keys (Code / Supabase ID / Sheets Tab).
        return {
            k: v
            for k, v in fields.items()
            if v not in ("", None)
            or k in ("Code", "Compound", "Supabase ID", "Sheets Tab")
        }
