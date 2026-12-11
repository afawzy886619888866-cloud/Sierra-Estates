"""Offline tests for the consolidation + sync pipeline (dry-run, no network)."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.common.supabase_rest import SupabaseError  # noqa: E402
from engines.inventory_rag.indexer.sync_pipeline import (  # noqa: E402
    classify_tab,
    consolidate_sheet_tabs,
    match_upsert_owners,
    reembed_plan,
    sync_owner_units_to_airtable,
)

TABS = [
    "Master_Inventory", "Owners Master", "Client_Requests", "Careers_Applicants",
    "Real_Available_Units", "Available", "Negotiating", "Brokers", "No_Reply",
    "General Reply", "Inactive", "Units", "Sheet 1", "Owner Rent", "Requests",
]


def test_classify_tab_matches_sheets_consolidation_doctrine():
    for master in TABS[:5]:
        assert classify_tab(master)["action"] == "keep"
    for owner_status in TABS[5:11]:
        verdict = classify_tab(owner_status)
        assert verdict["action"] == "merge" and verdict["target"] == "Owners Master"
    for legacy in ("Units", "Sheet 1"):
        verdict = classify_tab(legacy)
        assert verdict["action"] == "merge" and verdict["target"] == "Master_Inventory"
    assert classify_tab("Requests")["action"] == "keep"  # protected intake tab
    unknown = classify_tab("Weird Legacy Copy")
    assert unknown["action"] == "archive" and unknown["target"] == "archive-review"


def test_consolidate_plan_is_read_only_and_never_deletes():
    plan = consolidate_sheet_tabs(None, tab_names=TABS + ["Mystery"])
    assert "READ-ONLY" in plan["mode"]
    assert plan["summary"]["tabs_total"] == 16
    assert plan["summary"]["keep"] == 6
    assert plan["summary"]["merge"] == 9
    assert plan["summary"]["archive"] == 1
    assert "never" in plan["apply_note"].lower() or "NEVER" in plan["apply_note"]
    assert all(entry["action"] in ("keep", "merge", "archive") for entry in plan["tabs"])


def test_match_upsert_owners_normalizes_phones_dry_run():
    rows = [
        {"owner_name": "مالك", "owner_phone": "01001234567"},
        {"owner_name": "آخر", "owner_phone": "00201098765432"},
        {"owner_name": "no phone", "owner_phone": ""},
    ]
    report = match_upsert_owners(rows, None, apply=False)
    assert report["mode"] == "dry-run" and report["applied"] == 0
    phones = [row["primary_mobile"] for row in report["planned"]]
    assert phones == ["+201001234567", "+201098765432"]
    assert report["skipped_unnormalizable"] == 1


def test_match_upsert_owners_refuses_service_write_without_apply():
    class RefusingSupabase:
        _allow_service_writes = False

        def _require_service(self):
            raise SupabaseError(
                "write refused: pass --apply (allow_service_writes) — "
                "engines are dry-run by default"
            )

    rows = [{"owner_name": "مالك", "owner_phone": "01001234567"}]
    with pytest.raises(SupabaseError):
        match_upsert_owners(rows, RefusingSupabase(), apply=True)


def test_sync_owner_units_to_airtable_dry_run_masks_phones(capsys):
    rows = [
        {
            "id": "l-1",
            "code": "SE-100",
            "compound": "Mivida",
            "property_type": "apartment",
            "area_sqm": 150,
            "price": 8_000_000,
            "bedrooms": 3,
            "deal_type": "sale",
            "status": "active",
            "owner_type": "Owner",
            "owner_name": "مالك",
            "owner_phone": "+201001234567",
            "photos": ["https://cdn.example/1.jpg"],
        },
        {  # Broker rows never mirror
            "id": "l-2", "code": "SE-101", "owner_type": "Broker",
            "photos": ["https://cdn.example/2.jpg"],
        },
        {  # Owner without photos never mirrors
            "id": "l-3", "code": "SE-102", "owner_type": "Owner", "photos": [],
        },
    ]
    report = sync_owner_units_to_airtable(rows, None, apply=False)
    assert report["mode"] == "dry-run"
    assert report["eligible"] == 1
    assert report["plan"][0]["code"] == "SE-100"
    printed = capsys.readouterr().out
    assert "SE-100" in printed
    assert "+201001234567" not in printed  # masked in dry-run output
    assert "•" in printed


def test_sync_owner_units_to_airtable_error_isolation():
    class FlakyAirtable:
        def upsert_unit(self, fields, code):
            if code == "SE-BAD":
                raise RuntimeError("airtable exploded")
            return {"action": "updated", "code": code}

    rows = [
        {"id": "a", "code": "SE-GOOD", "owner_type": "Owner",
         "photos": ["https://x/1.jpg"], "compound": "C"},
        {"id": "b", "code": "SE-BAD", "owner_type": "Owner",
         "photos": ["https://x/2.jpg"], "compound": "C"},
    ]
    report = sync_owner_units_to_airtable(rows, FlakyAirtable(), apply=True)
    assert report["synced"] == 1  # good row survives the bad row
    assert len(report["errors"]) == 1
    assert report["errors"][0]["code"] == "SE-BAD"


def test_reembed_plan_emits_operator_command():
    rows = [{"id": "l-1"}, {"id": "l-2"}]
    plan = reembed_plan(rows)
    assert plan["operator_command"] == (
        "node scripts/generate-supabase-embeddings.ts --ids l-1,l-2"
    )
    assert "a_operator_command" in plan["paths"]
    assert "b_direct_embed" in plan["paths"]
    empty = reembed_plan([])
    assert "--continuous" in empty["operator_command"]


def test_build_report_offline(tmp_path):
    from engines.inventory_rag.indexer.sync_pipeline import build_report

    snapshot = [
        {"id": "l-1", "unit_code": "dubizzle:100", "compound": "Mivida",
         "property_type": "apartment", "area_sqm": 150.0, "price": 8_000_000.0,
         "owner_phone": "01001234567", "owner_name": "مالك", "owner_type": "Owner",
         "status": "active", "photos": ["https://cdn.example/1.jpg"]},
    ]
    report = build_report(snapshot, tab_names=["Master_Inventory", "Units"])
    assert report["mode"].startswith("dry-run")
    assert report["consolidation"]["summary"]["keep"] == 1
    assert report["consolidation"]["summary"]["merge"] == 1
    assert report["dedup"]["index_size"] == 1
    assert report["owners_upsert"]["planned"][0]["primary_mobile"] == "+201001234567"
    assert report["airtable"]["eligible"] == 1
    assert report["reembed"]["listing_ids"] == ["l-1"]
    # the report is JSON-serializable (written to sync-report.json)
    json.dumps(report, default=str)
