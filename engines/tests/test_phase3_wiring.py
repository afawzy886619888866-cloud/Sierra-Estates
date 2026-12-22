"""Phase-3 wiring tests — daily matching + hunter heartbeat.

All offline: SupabaseRest / search are faked; no network, no writes.
(The true reply/saved funnel lives in test_evaluator_gaps.py — the evaluator
on main wires client_interactions directly.)
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.clients.daily_matching import (  # noqa: E402
    _fill_in_tier_order,
    build_requirement_query,
    run_daily_matching,
)
from engines.hunter.run import write_run_heartbeat  # noqa: E402


# ── fakes ───────────────────────────────────────────────────────────────
class FakeSupabase:
    """Records every write; serves canned selects per table.

    Mirrors SupabaseRest's write-gate surface (``_allow_service_writes`` +
    ``_s.can_write_supabase``) so ClientMemory's dry-run/apply doctrine is
    exercised exactly as in production.
    """

    def __init__(self, tables=None, *, can_write=True):
        self.tables = tables or {}
        self.can_write = can_write
        self._allow_service_writes = can_write
        import types

        self._s = types.SimpleNamespace(can_write_supabase=can_write)
        self.inserted_matches = []
        self.inserted_runs = []
        self.inserted_interactions = []

    def select(self, table, columns="*", params=None):
        """Canned rows with light PostgREST filtering (in./eq.) so status
        and action windows behave like the real endpoint."""
        rows = list(self.tables.get(table, []))
        if params:
            for key, value in (params or {}).items():
                if key in ("limit", "order", "select", "or"):
                    continue
                raw = str(value)
                if raw.startswith("in.(") and raw.endswith(")"):
                    allowed = {v.strip() for v in raw[4:-1].split(",")}
                    rows = [r for r in rows if str(r.get(key)) in allowed]
                elif raw.startswith("eq."):
                    rows = [r for r in rows if str(r.get(key)) == raw[3:]]
        return rows

    def insert_client_match(self, row):
        if not self.can_write:
            raise RuntimeError("write refused")
        self.inserted_matches.append(row)
        return row

    def insert_client_interaction(self, row):
        if not self.can_write:
            raise RuntimeError("write refused")
        self.inserted_interactions.append(row)
        return row

    def insert_automation_run(self, row):
        if not self.can_write:
            raise RuntimeError("write refused")
        self.inserted_runs.append(row)
        return row


class FakeSearchResponse:
    def __init__(self, matches):
        self.matches = matches


def make_fake_search(matches_by_query):
    def _search(query_text, client_key=None, limit=None, supabase=None):
        return FakeSearchResponse(list(matches_by_query.get(query_text, [])))

    return _search


# ── build_requirement_query ────────────────────────────────────────────
def test_requirement_query_full():
    query = build_requirement_query(
        {
            "property_type": "Apartment",
            "transaction_type": "Sale",
            "compound_zone": "Mivida",
            "bedrooms": 3,
            "area_sqm": 150,
            "budget_egp": 3_000_000,
        }
    )
    assert "Apartment" in query
    assert "للبيع" in query
    assert "Mivida" in query
    assert "3 غرف نوم" in query
    assert "150 متر" in query
    assert "3,000,000" in query


def test_requirement_query_empty_is_open():
    assert build_requirement_query({}) == "وحدة متاحة"


def test_requirement_query_rent_and_missing_fields():
    query = build_requirement_query({"transaction_type": "Rent", "bedrooms": 2})
    assert "للإيجار" in query
    assert "2 غرف نوم" in query
    assert "ميزانية" not in query
    assert "متر" not in query


# ── run_daily_matching ────────────────────────────────────────────────
def _request_row(code="REQ-1", phone="+201001234567"):
    return {
        "id": f"id-{code}",
        "request_code": code,
        "client_name": "عميل",
        "phone_normalized": phone,
        "transaction_type": "Sale",
        "property_type": "Apartment",
        "compound_zone": "Mivida",
        "budget_egp": 3_000_000,
        "area_sqm": 150,
        "bedrooms": 3,
        "status": "New",
    }


def test_daily_matching_dry_run_plans_but_never_writes(tmp_path):
    supabase = FakeSupabase(
        tables={
            "client_requests": [_request_row()],
            "client_matches": [],
            "client_interactions": [],
        }
    )
    expected_query = build_requirement_query(_request_row())
    search_fn = make_fake_search(
        {
            expected_query: [
                {"id": "u1", "code": "SE-1", "compound": "Mivida", "rank": 0.9},
                {"id": "u2", "code": "SE-2", "compound": "Mivida", "rank": 0.8},
            ]
        }
    )

    report = run_daily_matching(
        supabase, apply=False, search_fn=search_fn, out_path=tmp_path / "report.json"
    )

    assert report["mode"] == "dry-run"
    assert report["requests"] == 1
    assert report["queued"] == 2
    assert len(report["planned_matches"]) == 2
    assert report["planned_matches"][0]["verify_status"] == "pending"
    assert report["planned_matches"][0]["status"] == "queued"
    # Dry run: NOTHING written.
    assert supabase.inserted_matches == []
    assert supabase.inserted_interactions == []
    # Report file written.
    assert (tmp_path / "report.json").exists()


def test_daily_matching_apply_writes_matches_and_shown_interactions(tmp_path):
    supabase = FakeSupabase(
        tables={"client_requests": [_request_row()], "client_matches": [], "client_interactions": []}
    )
    search_fn = make_fake_search(
        {build_requirement_query(_request_row()): [{"id": "u1", "code": "SE-1", "compound": "Mivida", "rank": 0.9}]}
    )

    report = run_daily_matching(supabase, apply=True, search_fn=search_fn)

    assert report["mode"] == "apply"
    assert report["queued"] == 1
    assert len(supabase.inserted_matches) == 1
    row = supabase.inserted_matches[0]
    assert row["client_key"] == "+201001234567"
    assert row["listing_id"] == "u1"
    assert row["request_key"] == "REQ-1"
    assert row["verify_status"] == "pending"
    # shown interactions recorded through ClientMemory (service-enabled fake).
    assert len(supabase.inserted_interactions) == 1
    assert supabase.inserted_interactions[0]["action"] == "shown"
    assert supabase.inserted_interactions[0]["channel"] == "matching"


def test_daily_matching_skips_already_queued_and_seen():
    supabase = FakeSupabase(
        tables={
            "client_requests": [_request_row()],
            "client_matches": [
                {"client_key": "+201001234567", "listing_id": "u1"},  # queued in window
            ],
            "client_interactions": [
                {"client_key": "+201001234567", "listing_id": "u2", "action": "shown"},  # already presented
            ],
        }
    )
    search_fn = make_fake_search(
        {
            build_requirement_query(_request_row()): [
                {"id": "u1", "code": "SE-1", "rank": 0.9},
                {"id": "u2", "code": "SE-2", "rank": 0.8},
                {"id": "u3", "code": "SE-3", "rank": 0.7},
            ]
        }
    )

    report = run_daily_matching(supabase, apply=False, search_fn=search_fn)

    assert report["queued"] == 1
    assert report["skipped"]["already_queued"] == 1
    assert report["skipped"]["already_seen"] == 1
    assert report["planned_matches"][0]["listing_id"] == "u3"


def test_daily_matching_no_requests(tmp_path):
    supabase = FakeSupabase(tables={"client_requests": []})
    report = run_daily_matching(supabase, search_fn=make_fake_search({}), out_path=tmp_path / "r.json")
    assert report["requests"] == 0
    assert report["queued"] == 0


# ── hunter heartbeat ────────────────────────────────────────────────────
def test_write_run_heartbeat_success_shape():
    supabase = FakeSupabase()
    report = {
        "mode": "apply",
        "summary": {"candidates": 10, "owners": 4, "brokers_rejected": 6, "per_source": {"bayut": 10}},
        "apply": {"created": [], "skipped": [], "errors": []},
    }
    ok = write_run_heartbeat(supabase, report, started_at="2026-12-05T06:00:00+00:00", live=True)
    assert ok is True
    row = supabase.inserted_runs[0]
    assert row["job"] == "hunter"
    assert row["trigger_source"] == "engine-cli"
    assert row["status"] == "success"
    assert row["summary"]["candidates"] == 10
    assert row["summary"]["live"] is True
    assert row["summary"]["mode"] == "apply"
    assert row["error"] is None
    # PII-safe: no phone numbers anywhere in the payload.
    import json

    assert "+20" not in json.dumps(row, default=str)


def test_write_run_heartbeat_failed_apply():
    supabase = FakeSupabase()
    report = {
        "mode": "apply",
        "summary": {"candidates": 2, "owners": 1},
        "apply": {"errors": [{"unit_code": "X", "error": "HTTP 500"}]},
    }
    ok = write_run_heartbeat(supabase, report, started_at="2026-12-05T06:00:00+00:00", live=False)
    assert ok is True
    row = supabase.inserted_runs[0]
    assert row["status"] == "failed"
    assert "HTTP 500" in row["error"]


def test_write_run_heartbeat_never_raises():
    class Broken(FakeSupabase):
        def insert_automation_run(self, row):
            raise RuntimeError("connection refused")

    supabase = Broken()
    ok = write_run_heartbeat(supabase, {"mode": "apply", "summary": {}}, started_at="x", live=False)
    assert ok is False


if __name__ == "__main__":
    sys.exit(pytest.main([__file__, "-v"]))


# ── sourcing-tier cascade (unconfirmed note 2026-12-11, migration 063) ──
def test_tier_fill_orders_owner_pf_broker_strictly():
    """A high-scoring tier-3 (broker) row must never displace a lower-scoring
    tier-1 (owner-workflow) row: strict tier order, quota enforced after."""
    matches = [
        {"id": "b1", "code": "BR-1", "rank": 0.99, "source_tier": 3},
        {"id": "b2", "code": "BR-2", "rank": 0.95, "source_tier": 3},
        {"id": "p1", "code": "PF-1", "rank": 0.60, "source_tier": 2},
        {"id": "o1", "code": "OW-1", "rank": 0.30, "source_tier": 1},
        {"id": "o2", "code": "OW-2", "rank": 0.20, "source_tier": 1},
    ]
    picked = _fill_in_tier_order(matches, quota=4)
    assert [m["code"] for m in picked] == ["OW-1", "OW-2", "PF-1", "BR-1"]


def test_tier_fill_quota_all_tier1():
    """When tier 1 alone fills the quota, tier 2/3 rows never appear."""
    matches = [
        {"id": "o1", "code": "OW-1", "rank": 0.3, "source_tier": 1},
        {"id": "o2", "code": "OW-2", "rank": 0.2, "source_tier": 1},
        {"id": "p1", "code": "PF-1", "rank": 0.9, "source_tier": 2},
        {"id": "b1", "code": "BR-1", "rank": 0.99, "source_tier": 3},
    ]
    picked = _fill_in_tier_order(matches, quota=2)
    assert [m["code"] for m in picked] == ["OW-1", "OW-2"]


def test_tier_fill_rows_without_tier_keep_position():
    """Rows without a source_tier keep the incoming (RPC relevance) order."""
    matches = [
        {"id": "x1", "code": "X-1", "rank": 0.9},
        {"id": "o1", "code": "OW-1", "rank": 0.3, "source_tier": 1},
    ]
    picked = _fill_in_tier_order(matches, quota=5)
    assert [m["code"] for m in picked] == ["OW-1", "X-1"]


def test_daily_matching_reason_carries_tier_label(tmp_path):
    """The queued reason names the sourcing tier so the admin queue shows WHY
    a unit was chosen (owner-workflow / PF ad / broker)."""
    supabase = FakeSupabase(
        tables={
            "client_requests": [_request_row()],
            "client_matches": [],
            "client_interactions": [],
        }
    )
    expected_query = build_requirement_query(_request_row())
    search_fn = make_fake_search(
        {
            expected_query: [
                {"id": "o1", "code": "OW-1", "compound": "Mivida", "rank": 0.3, "source_tier": 1},
                {"id": "p1", "code": "PF-1", "compound": "Mivida", "rank": 0.6, "source_tier": 2},
                {"id": "b1", "code": "BR-1", "compound": "Mivida", "rank": 0.99, "source_tier": 3},
            ]
        }
    )
    report = run_daily_matching(
        supabase, apply=False, search_fn=search_fn, out_path=tmp_path / "r.json"
    )
    assert report["queued"] == 3
    reasons = [m["reason"] for m in report["planned_matches"]]
    assert "owner-workflow unit" in reasons[0]
    assert "Property Finder ad" in reasons[1]
    assert "broker unit" in reasons[2]
    codes = [m["code"] for m in report["planned_matches"]]
    assert codes == ["OW-1", "PF-1", "BR-1"]
