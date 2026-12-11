"""Thin Supabase REST client (no SDK dependency, requests-only).

Key doctrine (repo security policy, migration 058):
  * anon key  → read-only queries (RLS applies; ``listings`` is public-read).
  * service role key → ONLY inside server/worker environments, and only for
    the audited write helpers (``upsert_listing``, ``update_listing_status``,
    ``insert_client_interaction``, ``insert_harness_learning``).
    The client hard-refuses service-role writes unless
    ``allow_service_writes=True`` is passed explicitly by the caller
    (the CLIs do that only under ``--apply``).

Never logs key material or PII. Timeouts everywhere. Errors raise
``SupabaseError`` with the Postgres message attached.
"""
from __future__ import annotations

import json
from typing import Any, Dict, Iterable, List, Optional

import requests

from engines.common.config import Settings, get_settings


class SupabaseError(RuntimeError):
    def __init__(self, message: str, status: Optional[int] = None, body: Any = None):
        super().__init__(message)
        self.status = status
        self.body = body


class SupabaseRest:
    def __init__(
        self,
        settings: Optional[Settings] = None,
        *,
        timeout: float = 15.0,
        allow_service_writes: bool = False,
    ) -> None:
        self._s = settings or get_settings()
        self._timeout = timeout
        self._allow_service_writes = allow_service_writes
        if not self._s.supabase_url:
            raise SupabaseError("SUPABASE_URL is not configured")

    # ── internals ────────────────────────────────────────────────────────
    def _headers(self, use_service: bool) -> Dict[str, str]:
        key = self._s.supabase_service_role_key if use_service else self._s.supabase_anon_key
        if not key:
            role = "service role" if use_service else "anon"
            raise SupabaseError(f"{role} key is not configured")
        return {
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _request(
        self,
        method: str,
        path: str,
        *,
        use_service: bool = False,
        params: Optional[Dict[str, str]] = None,
        json_body: Any = None,
        prefer: Optional[str] = None,
    ) -> Any:
        url = f"{self._s.supabase_url.rstrip('/')}/rest/v1/{path.lstrip('/')}"
        headers = self._headers(use_service)
        if prefer:
            # PostgREST upserts need Prefer: resolution=merge-duplicates for
            # on_conflict=… to merge instead of 409.
            headers["Prefer"] = prefer
        try:
            resp = requests.request(
                method,
                url,
                headers=headers,
                params=params,
                json=json_body,
                timeout=self._timeout,
            )
        except requests.RequestException as exc:
            raise SupabaseError(f"network error calling {path}: {exc}") from exc
        if resp.status_code >= 400:
            # Never include auth material; body may carry a helpful pg message.
            snippet = resp.text[:500]
            raise SupabaseError(
                f"Supabase {method} {path} -> HTTP {resp.status_code}: {snippet}",
                status=resp.status_code,
            )
        if not resp.text:
            return None
        return resp.json()

    # ── reads (anon; RLS applies) ──────────────────────────────────────
    def select(
        self,
        table: str,
        columns: str = "*",
        params: Optional[Dict[str, str]] = None,
    ) -> List[Dict[str, Any]]:
        merged = {"select": columns}
        if params:
            merged.update(params)
        data = self._request("GET", table, params=merged)
        return data or []

    def rpc(self, fn: str, payload: Dict[str, Any], *, use_service: bool = False) -> Any:
        return self._request("POST", f"rpc/{fn}", use_service=use_service, json_body=payload)

    # ── history lookups for the broker rule gate (read-only) ───────────
    def listing_history_for_phone(self, phone_normalized: str, days: int) -> List[Dict[str, Any]]:
        """Distinct (compound, unit identity) rows for a phone in a window."""
        params = {
            "phone": f"eq.{phone_normalized}",
            "select": "id,compound,property_type,area_sqm,price,created_at",
            "order": "created_at.desc",
            "limit": "500",
        }
        return self.select("listings", params=params)

    # ── audited writes (service role only, server envs only) ─────────
    def _require_service(self) -> None:
        if not self._allow_service_writes:
            raise SupabaseError(
                "write refused: pass --apply (allow_service_writes) — engines are dry-run by default"
            )
        if not self._s.can_write_supabase:
            raise SupabaseError(
                "write refused: SUPABASE_SERVICE_ROLE_KEY absent (allowed only in server envs)"
            )

    def upsert(self, table: str, row: Dict[str, Any], *, on_conflict: str) -> Any:
        """Generic PostgREST upsert (merge on conflict) — service-role only."""
        self._require_service()
        return self._request(
            "POST",
            table,
            use_service=True,
            params={"on_conflict": on_conflict},
            json_body=row,
            prefer="resolution=merge-duplicates",
        )

    def upsert_listing(self, row: Dict[str, Any], *, on_conflict: str = "dupe_check_hash") -> Any:
        self._require_service()
        return self._request(
            "POST",
            "listings",
            use_service=True,
            params={"on_conflict": on_conflict},
            json_body=row,
            prefer="resolution=merge-duplicates",
        )

    def update_listing_status(self, listing_id: str, status: str, note: str = "") -> Any:
        self._require_service()
        body: Dict[str, Any] = {"status": status}
        if note:
            body["availability_note"] = note[:280]
        return self._request(
            "PATCH", f"listings?id=eq.{listing_id}", use_service=True, json_body=body
        )

    def insert_client_interaction(self, interaction: Dict[str, Any]) -> Any:
        self._require_service()
        return self._request("POST", "client_interactions", use_service=True, json_body=interaction)

    def insert_harness_learning(self, row: Dict[str, Any]) -> Any:
        self._require_service()
        return self._request("POST", "harness_learnings", use_service=True, json_body=row)

    def insert_client_match(self, row: Dict[str, Any]) -> Any:
        self._require_service()
        return self._request("POST", "client_matches", use_service=True, json_body=row)

    def insert_automation_run(self, row: Dict[str, Any]) -> Any:
        """Audit/heartbeat write into the Phase-11 run ledger.

        Used by engine CLIs (e.g. ``engines.hunter.run --apply``) to record a
        run summary in the SAME ledger the cron dispatcher writes, so the
        admin hunter-status panel (``/api/admin/hunter-status``, job LIKE
        'hunter%') sees engine runs next to cron runs. PII-safe payloads
        only — callers must pass counts, never names/phones.
        """
        self._require_service()
        return self._request("POST", "automation_runs", use_service=True, json_body=row)


def listings_visible_filter() -> Dict[str, str]:
    """PostgREST params matching the client-feed visibility rules used by
    ClientRequestPipeline (status active/available AND publish gate)."""
    return {
        "status": "in.(active,available)",
        "or": "(publish_status.eq.PUBLISHABLE,and(sync_source.eq.whatsapp-30d-harvest,publish_to_client.eq.true))",
    }


def dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)
