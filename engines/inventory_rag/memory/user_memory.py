"""3-tier client memory — session (tier 1) + persistent (tier 2).

* ``SessionMemory`` — in-process dict ``client_key → {shown, rejected,
  last_query, parsed, updated_at}`` with a 30-minute TTL. Powers "don't show
  the same unit twice" inside one conversation/process.
* ``ClientMemory`` — Supabase-backed ``client_interactions`` (migration 061):
  ``shown | rejected | saved | inquired`` rows keyed by ``(client_key,
  listing_id)``. Writes go ONLY through the service-enabled client
  (``allow_service_writes=True`` under ``--apply``); without it, records are
  QUEUED in memory and included in the caller's report (dry-run doctrine).

Rejected units are NEVER re-served: ``excluded_for(client_key)`` is the union
of the session tier (shown + rejected) and the persistent tier (rejected).

Rejection reasons are human Arabic («سعر عالي», «دور أرضي», …) and mapped to
the canonical ``REJECTION_REASONS`` vocabulary via ``match_reason_tags``.
"""
from __future__ import annotations

import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from engines.common.arabic import REJECTION_REASONS, normalize_text, to_western_digits
from engines.common.logging_utils import get_logger
from engines.common.supabase_rest import SupabaseRest

logger = get_logger("inventory_rag.memory")

SESSION_TTL_SECONDS = 30 * 60  # 30 minutes
VALID_ACTIONS = ("shown", "rejected", "saved", "inquired")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def match_reason_tags(text: str) -> List[str]:
    """Map free-text client feedback to canonical rejection-reason tags.

    Matches the ``engines.common.arabic.REJECTION_REASONS`` vocabulary (the
    admin-UI objection vocabulary). Returns the matched phrases, e.g.
    ``"العميل رفض: سعر عالي ومش عايز دور أرضي"`` →
    ``["سعر عالي", "دور أرضي"]``. Unknown feedback → ``[]`` (§21: we never
    invent a reason the client did not give).
    """
    if not text:
        return []
    hay = normalize_text(to_western_digits(str(text)))
    tags: List[str] = []
    for reason in REJECTION_REASONS:
        needle = normalize_text(to_western_digits(reason))
        if needle and needle in hay and reason not in tags:
            # keep the FIRST spelling variant of the same tag
            if not any(normalize_text(t) == needle for t in tags):
                tags.append(reason)
    return tags


class SessionMemory:
    """Tier-1 memory: per-client in-process state with a 30-min TTL."""

    def __init__(self, ttl_seconds: float = SESSION_TTL_SECONDS):
        self.ttl_seconds = ttl_seconds
        self._clients: Dict[str, Dict[str, Any]] = {}

    def _entry(self, client_key: str) -> Optional[Dict[str, Any]]:
        entry = self._clients.get(client_key)
        if entry is None:
            return None
        if time.monotonic() - entry["updated_at"] > self.ttl_seconds:
            del self._clients[client_key]  # expired
            return None
        return entry

    def _touch(self, client_key: str) -> Dict[str, Any]:
        entry = self._clients.get(client_key)
        if entry is None or time.monotonic() - entry["updated_at"] > self.ttl_seconds:
            entry = {
                "shown": [],
                "rejected": [],
                "last_query": None,
                "parsed": None,
                "updated_at": time.monotonic(),
            }
            self._clients[client_key] = entry
        entry["updated_at"] = time.monotonic()
        return entry

    # ── API ──────────────────────────────────────────────────────────────
    def record_shown(self, client_key: str, listing_id: str) -> None:
        entry = self._touch(client_key)
        if listing_id not in entry["shown"]:
            entry["shown"].append(listing_id)

    def record_rejected(self, client_key: str, listing_id: str, reason: str = "") -> None:
        entry = self._touch(client_key)
        if listing_id not in entry["rejected"]:
            entry["rejected"].append(listing_id)
        if reason:
            entry.setdefault("reject_reasons", {}).setdefault(listing_id, []).extend(
                match_reason_tags(reason)
            )

    def record_query(self, client_key: str, query_text: str, parsed: Any = None) -> None:
        entry = self._touch(client_key)
        entry["last_query"] = query_text
        entry["parsed"] = parsed

    def already_shown(self, client_key: str, listing_id: str) -> bool:
        entry = self._entry(client_key)
        return bool(entry and listing_id in entry["shown"])

    def last_query(self, client_key: str) -> Optional[str]:
        entry = self._entry(client_key)
        return entry["last_query"] if entry else None

    def excluded_ids(self, client_key: str) -> List[str]:
        """Session shown + session rejected (order-stable, deduped)."""
        entry = self._entry(client_key)
        if not entry:
            return []
        out: List[str] = []
        for listing_id in entry["shown"] + entry["rejected"]:
            if listing_id not in out:
                out.append(listing_id)
        return out


class ClientMemory:
    """Tier-2 memory: persistent ``client_interactions`` via SupabaseRest."""

    def __init__(
        self,
        supabase: Optional[SupabaseRest] = None,
        *,
        session_memory: Optional[SessionMemory] = None,
    ):
        self._supabase = supabase
        self._session = session_memory if session_memory is not None else SessionMemory()
        self.queued: List[Dict[str, Any]] = []  # dry-run queue (report payload)
        self.written: List[Dict[str, Any]] = []

    # ── writes (service-enabled only; otherwise queued) ──────────────────
    def _can_write(self) -> bool:
        sb = self._supabase
        if sb is None:
            return False
        if not getattr(sb, "_allow_service_writes", False):
            return False
        settings = getattr(sb, "_s", None)
        return bool(getattr(settings, "can_write_supabase", False))

    def record(
        self,
        client_key: str,
        listing_id: str,
        action: str,
        reason: str = "",
        channel: str = "rag",
    ) -> Dict[str, Any]:
        """Record one interaction. Under dry-run the row is queued, not written.

        ``action`` ∈ shown | rejected | saved | inquired (CHECK constraint).
        """
        if action not in VALID_ACTIONS:
            raise ValueError(f"invalid interaction action {action!r} (use {VALID_ACTIONS})")
        row = {
            "id": str(uuid.uuid4()),
            "client_key": client_key,
            "listing_id": listing_id,
            "action": action,
            "reason": reason or None,
            "channel": channel or "rag",
            "created_at": _now_iso(),
        }
        if self._can_write():
            self._supabase.insert_client_interaction(row)  # audited write helper
            self.written.append(row)
        else:
            self.queued.append(row)
        return row

    def flush_queue(self) -> int:
        """Write every queued row (only when service writes became allowed)."""
        if not self._can_write() or not self.queued:
            return 0
        count = 0
        for row in self.queued:
            try:
                self._supabase.insert_client_interaction(row)
                self.written.append(row)
                count += 1
            except Exception as exc:  # per-row isolation — one bad row never
                logger.warning("client_interactions flush failed for %s: %s", row.get("id"), exc)
        self.queued = [r for r in self.queued if r not in self.written]
        return count

    # ── reads (anon RLS applies) ─────────────────────────────────────────
    def _select(self, client_key: str, action: Optional[str]) -> List[Dict[str, Any]]:
        if self._supabase is None:
            return []
        params: Dict[str, str] = {"client_key": f"eq.{client_key}", "limit": "1000"}
        if action:
            params["action"] = f"eq.{action}"
        return self._supabase.select("client_interactions", columns="listing_id,action,reason,created_at", params=params)

    def rejected_unit_ids(self, client_key: str) -> List[str]:
        """Persistent rejected listing ids (reasons mapped via REJECTION_REASONS)."""
        rows = self._select(client_key, "rejected")
        return [r["listing_id"] for r in rows if r.get("listing_id")]

    def saved_unit_ids(self, client_key: str) -> List[str]:
        rows = self._select(client_key, "saved")
        return [r["listing_id"] for r in rows if r.get("listing_id")]

    def rejection_reasons(self, client_key: str) -> Dict[str, List[str]]:
        """listing_id → canonical reason tags for the client's rejections."""
        rows = self._select(client_key, "rejected")
        out: Dict[str, List[str]] = {}
        for row in rows:
            listing_id = row.get("listing_id")
            if not listing_id:
                continue
            tags = match_reason_tags(row.get("reason") or "")
            if tags:
                out.setdefault(listing_id, [])
                for tag in tags:
                    if tag not in out[listing_id]:
                        out[listing_id].append(tag)
        return out

    def stats(self, client_key: str) -> Dict[str, int]:
        """Counts per action for one client."""
        counts = {action: 0 for action in VALID_ACTIONS}
        for row in self._select(client_key, None):
            action = row.get("action")
            if action in counts:
                counts[action] += 1
        return counts

    # ── combined tiers ───────────────────────────────────────────────────
    def excluded_for(self, client_key: str) -> List[str]:
        """Session + persistent unions — rejected units are NEVER re-served."""
        excluded: List[str] = list(self._session.excluded_ids(client_key))
        for listing_id in self.rejected_unit_ids(client_key):
            if listing_id not in excluded:
                excluded.append(listing_id)
        return excluded
