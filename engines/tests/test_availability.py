"""Availability re-checker tests (offline — injectable fetcher, fake Supabase)."""
from __future__ import annotations

import json
import random

from engines.common.supabase_rest import SupabaseError
from engines.hunter.core.availability import AvailabilityChecker, main, parse_status_from_page


def make_checker(fetch_fn):
    return AvailabilityChecker(
        fetch_fn=fetch_fn, sleep_fn=lambda s: None, rng=random.Random(1)
    )


# ── verdicts ────────────────────────────────────────────────────────────────
def test_404_and_410_map_to_gone():
    checker = make_checker(lambda url: (404, ""))
    verdict, evidence = checker.check_url(
        "https://www.dubizzle.com.eg/en/properties/x/D-1/", "dubizzle"
    )
    assert verdict == "gone" and "404" in evidence
    checker = make_checker(lambda url: (410, ""))
    verdict, _ = checker.check_url("https://example.com/l", "bayut")
    assert verdict == "gone"


def test_sold_and_rented_markers():
    checker = make_checker(lambda url: (200, "<html><body>تم البيع — شكراً لاهتمامكم</body></html>"))
    assert checker.check_url("https://example.com/l", "dubizzle")[0] == "sold"
    checker = make_checker(lambda url: (200, "<html><body>الوحدة تم الإيجار</body></html>"))
    assert checker.check_url("https://example.com/l", "bayut")[0] == "rented"
    # parse_status_from_page standalone
    assert parse_status_from_page("هذه الوحدة محجوزة حالياً") == "gone"  # reserved → archived, NOT sold
    assert parse_status_from_page("Listing has been removed", "dubizzle") == "gone"
    assert parse_status_from_page("no longer available", "bayut") == "gone"
    assert parse_status_from_page("الإعلان غير متاح", "dubizzle") == "gone"
    assert parse_status_from_page("شقة رائعة للبيع") is None


def test_available_page():
    checker = make_checker(lambda url: (200, "<html><body>Great apartment for sale</body></html>"))
    verdict, _ = checker.check_url("https://example.com/l", "dubizzle")
    assert verdict == "available"


def test_host_circuit_breaker_on_403_and_429():
    urls = [
        "https://portal.example.com/a",
        "https://portal.example.com/b",
        "https://other.example.com/c",
    ]
    state = {"calls": 0}

    def fetch(url):
        state["calls"] += 1
        # first request on portal.example.com is blocked, the rest are fine
        return (403, "") if url.endswith("/a") else (200, "<html>fine</html>")

    checker = make_checker(fetch)
    v1, _ = checker.check_url(urls[0], "dubizzle")
    v2, e2 = checker.check_url(urls[1], "dubizzle")
    v3, _ = checker.check_url(urls[2], "dubizzle")
    assert v1 == "unknown" and "circuit-breaker" in e2 and v2 == "unknown"
    assert v3 == "available"  # breaker is per host


def test_captcha_page_trips_host_breaker():
    def fetch(url):
        return (200, "<html>Please complete the CAPTCHA to continue</html>")

    checker = make_checker(fetch)
    verdict, evidence = checker.check_url("https://portal.example.com/a", "bayut")
    assert verdict == "unknown"
    v2, e2 = checker.check_url("https://portal.example.com/b", "bayut")
    assert v2 == "unknown" and "circuit-breaker" in e2


# ── batch report shape ──────────────────────────────────────────────────────
def test_check_batch_report_fields():
    rows = [
        {
            "id": "row-1",
            "listing_url": "https://portal.example.com/1",
            "sync_source": "dubizzle",
            "code": "SE-1001",
        },
        {
            "id": "row-2",
            "listing_url": "https://portal.example.com/2",
            "sync_source": "bayut",
        },
    ]
    checker = make_checker(lambda url: (200, "<html>تم البيع</html>"))
    report = checker.check(rows)
    assert len(report) == 2
    entry = report[0]
    for key in (
        "listing_id",
        "verdict",
        "evidence",
        "checked_at",
        "suggested_status",
        "sheet_note",
        "airtable_note",
    ):
        assert key in entry
    assert entry["verdict"] == "sold"
    assert entry["suggested_status"] == "sold"
    assert entry["sheet_update"]["key_column"] == "Unit_Code"
    # rows without a code carry no sheet_update but still the note fields
    assert "sheet_update" not in report[1]
    assert report[1]["airtable_note"]


# ── apply() ─────────────────────────────────────────────────────────────────
class FakeSupabase:
    """Mimics SupabaseRest's write guard for tests."""

    def __init__(self, allow_service_writes: bool):
        self.allow = allow_service_writes
        self.calls = []

    def update_listing_status(self, listing_id, status, note=""):
        if not self.allow:
            raise SupabaseError(
                "write refused: pass --apply (allow_service_writes) — engines are dry-run by default"
            )
        self.calls.append((listing_id, status, note))
        return None


REPORT = [
    {"listing_id": "row-1", "verdict": "sold", "evidence": "page marker", "suggested_status": "sold"},
    {"listing_id": "row-2", "verdict": "available", "evidence": "HTTP 200", "suggested_status": None},
    {"listing_id": "row-3", "verdict": "gone", "evidence": "HTTP 404", "suggested_status": "archived"},
]


def test_apply_refuses_without_allow_service_writes():
    checker = AvailabilityChecker(sleep_fn=lambda s: None)
    fake = FakeSupabase(allow_service_writes=False)
    result = checker.apply(REPORT, fake)
    assert result["applied"] == []
    assert len(result["errors"]) == 2
    assert "write refused" in result["errors"][0]["error"]
    assert fake.calls == []


def test_apply_works_with_service_writes():
    checker = AvailabilityChecker(sleep_fn=lambda s: None)
    fake = FakeSupabase(allow_service_writes=True)
    result = checker.apply(REPORT, fake)
    assert result["errors"] == []
    assert result["applied"] == [
        {"listing_id": "row-1", "status": "sold"},
        {"listing_id": "row-3", "status": "archived"},
    ]
    assert fake.calls[0] == ("row-1", "sold", "page marker")


# ── CLI ─────────────────────────────────────────────────────────────────────
def test_main_from_file_offline(tmp_path, monkeypatch):
    rows_file = tmp_path / "rows.json"
    rows_file.write_text(
        json.dumps(
            [
                {"id": "r1", "listing_url": "https://portal.example.com/1", "source": "dubizzle"},
                {"id": "r2", "listing_url": "https://portal.example.com/2", "source": "bayut"},
            ]
        ),
        encoding="utf-8",
    )
    out_file = tmp_path / "report.json"

    def fake_fetch(self, url):
        if url.endswith("/1"):
            return 200, "<html>شقة متاحة للبيع</html>"
        return 404, ""

    monkeypatch.setattr(AvailabilityChecker, "_default_fetch", fake_fetch)
    code = main(["--from-file", str(rows_file), "--out", str(out_file)])
    assert code == 0
    report = json.loads(out_file.read_text(encoding="utf-8"))
    verdicts = {r["listing_id"]: r["verdict"] for r in report["results"]}
    assert verdicts == {"r1": "available", "r2": "gone"}


def test_main_no_rows_returns_two(tmp_path):
    rows_file = tmp_path / "rows.json"
    rows_file.write_text("[]", encoding="utf-8")
    assert main(["--from-file", str(rows_file), "--out", str(tmp_path / "r.json")]) == 2
