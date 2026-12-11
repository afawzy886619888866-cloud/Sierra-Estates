"""Offline tests for the 3-tier memory (session + persistent client memory)."""
from __future__ import annotations

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.inventory_rag.memory.user_memory import (  # noqa: E402
    ClientMemory,
    SessionMemory,
    match_reason_tags,
)


class FakeSettings:
    can_write_supabase = False


class FakeSupabase:
    """Read rows injected; writes recorded (and refusable)."""

    def __init__(self, rows=None, allow_writes=False):
        self._rows = rows or []
        self._allow_service_writes = allow_writes
        self._s = FakeSettings()
        self.inserted = []

    def select(self, table, columns="*", params=None):
        params = params or {}
        if params.get("action") == "eq.rejected":
            return [r for r in self._rows if r.get("action") == "rejected"]
        if params.get("action") == "eq.saved":
            return [r for r in self._rows if r.get("action") == "saved"]
        return list(self._rows)

    def insert_client_interaction(self, row):
        if not self._allow_service_writes:
            raise PermissionError("write refused (dry-run)")
        self.inserted.append(row)
        return row


# ── SessionMemory ───────────────────────────────────────────────────────────
def test_session_records_and_expires():
    session = SessionMemory(ttl_seconds=0.05)
    session.record_shown("c1", "listing-a")
    assert session.already_shown("c1", "listing-a") is True
    assert session.already_shown("c1", "listing-b") is False
    assert session.excluded_ids("c1") == ["listing-a"]
    time.sleep(0.08)  # past the TTL
    assert session.already_shown("c1", "listing-a") is False
    assert session.excluded_ids("c1") == []


def test_session_excluded_merges_shown_and_rejected():
    session = SessionMemory()
    session.record_shown("c2", "a")
    session.record_shown("c2", "b")
    session.record_rejected("c2", "c", reason="سعر عالي")
    assert sorted(session.excluded_ids("c2")) == ["a", "b", "c"]
    assert session.last_query("c2") is None
    session.record_query("c2", "شقة في ميفيدا")
    assert session.last_query("c2") == "شقة في ميفيدا"


# ── reason tag mapping ─────────────────────────────────────────────────────
def test_match_reason_tags_maps_arabic_objections():
    tags = match_reason_tags("العميل رفض الوحدة بسبب السعر عالي جداً")
    assert "سعر عالي" in tags
    tags = match_reason_tags("مش عايز دور أرضي")
    assert any("أرضي" in t or "ارضي" in t for t in tags)
    tags = match_reason_tags("المساحة صغيرة والتشطيب قديم")
    assert "مساحة صغيرة" in tags and "تشطيب" in tags


def test_match_reason_tags_unknown_feedback_returns_empty():
    assert match_reason_tags("العميل قال تمام") == []
    assert match_reason_tags("") == []


# ── ClientMemory (persistent tier) ─────────────────────────────────────────
def test_rejected_units_never_re_served():
    persistent_rows = [
        {"listing_id": "r-1", "action": "rejected", "reason": "سعر عالي"},
        {"listing_id": "r-2", "action": "rejected", "reason": "دور أرضي"},
        {"listing_id": "s-1", "action": "saved", "reason": None},
    ]
    session = SessionMemory()
    session.record_shown("c3", "shown-1")
    memory = ClientMemory(FakeSupabase(rows=persistent_rows), session_memory=session)
    excluded = memory.excluded_for("c3")
    # session shown + persistent rejected (saved units may re-surface)
    assert set(excluded) == {"shown-1", "r-1", "r-2"}
    assert memory.rejected_unit_ids("c3") == ["r-1", "r-2"]
    assert memory.saved_unit_ids("c3") == ["s-1"]


def test_client_memory_stats_counts_per_action():
    rows = [
        {"listing_id": "a", "action": "shown"},
        {"listing_id": "b", "action": "shown"},
        {"listing_id": "c", "action": "rejected"},
        {"listing_id": "d", "action": "saved"},
    ]
    memory = ClientMemory(FakeSupabase(rows=rows))
    stats = memory.stats("c4")
    assert stats == {"shown": 2, "rejected": 1, "saved": 1, "inquired": 0}


def test_record_write_refused_without_service_writes():
    fake = FakeSupabase(allow_writes=False)
    memory = ClientMemory(fake)
    row = memory.record("c5", "listing-x", "rejected", reason="سعر عالي")
    # NOT written — queued for the report instead (dry-run doctrine)
    assert fake.inserted == []
    assert memory.queued == [row]
    assert row["action"] == "rejected"
    assert row["client_key"] == "c5"
    assert row["listing_id"] == "listing-x"
    assert row["channel"] == "rag"


def test_record_writes_with_service_enabled_client():
    fake = FakeSupabase(allow_writes=True)
    fake._s.can_write_supabase = True
    memory = ClientMemory(fake)
    row = memory.record("c6", "listing-y", "saved")
    assert fake.inserted == [row]
    assert memory.written == [row]
    assert memory.queued == []


def test_record_rejects_invalid_action():
    memory = ClientMemory(None)
    try:
        memory.record("c7", "listing-z", "deleted")
    except ValueError as exc:
        assert "deleted" in str(exc)
    else:
        raise AssertionError("invalid action must raise ValueError")


def test_flush_queue_only_when_service_writes_enabled():
    fake = FakeSupabase(allow_writes=False)
    memory = ClientMemory(fake)
    memory.record("c8", "l1", "shown")
    assert memory.flush_queue() == 0  # still refused
    assert len(memory.queued) == 1
    fake._allow_service_writes = True
    fake._s.can_write_supabase = True
    assert memory.flush_queue() == 1
    assert memory.queued == [] and len(memory.written) == 1
