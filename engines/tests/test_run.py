"""CLI orchestrator smoke tests (offline: fixtures + empty dirs only)."""
from __future__ import annotations

import json
from pathlib import Path

from engines.hunter.run import main

FIXTURES = Path(__file__).resolve().parent / "fixtures"
WA_DIR = FIXTURES / "whatsapp_exports"


def test_dry_run_over_fixtures(tmp_path, capsys):
    out = tmp_path / "hunt-report.json"
    code = main(
        [
            "--sources",
            "dubizzle,bayut,aqarmap,facebook,whatsapp",
            "--wa-dir",
            str(WA_DIR),
            "--out",
            str(out),
        ]
    )
    assert code == 0  # fixtures produced candidates
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["mode"] == "dry-run"
    assert report["live"] is False
    assert report["summary"]["candidates"] > 0
    assert report["summary"]["owners"] > 0
    assert "circuit_breaker" in report and "quiet_hour" in report
    # every listing entry carries the dedup fingerprints
    for entry in report["listings"]:
        assert len(entry["fingerprint"]) == 24
        assert len(entry["owner_fingerprint"]) == 24
        assert "classification" in entry
    # the whatsapp section carries the /api/admin/owners-dm interop shape
    assert set(report["whatsapp"]["plan"]) == {"updates", "newOwners"}
    # masked phones in the listings section (the report file lives in
    # gitignored state/, but the listings projection stays PII-safe anyway)
    listings_blob = json.dumps(report["listings"], ensure_ascii=False)
    assert "01001234567" not in listings_blob
    # console summary was printed and stays PII-safe
    console = capsys.readouterr().out
    assert "DRY-RUN" in console
    assert "01001234567" not in console


def test_dry_run_max_items_caps_listings(tmp_path):
    out = tmp_path / "hunt-report.json"
    code = main(
        ["--sources", "dubizzle", "--max-items", "1", "--out", str(out)]
    )
    assert code == 0
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["summary"]["per_source"]["dubizzle"] == 1


def test_plan_only_offline_run_exits_zero(tmp_path, capsys):
    empty_wa = tmp_path / "empty-exports"
    empty_wa.mkdir()
    out = tmp_path / "plan.json"
    code = main(
        ["--sources", "whatsapp", "--wa-dir", str(empty_wa), "--out", str(out)]
    )
    assert code == 0  # informational plan print, not an error
    console = capsys.readouterr().out
    assert "would scan exports dir" in console


def test_unknown_source_is_usage_error(tmp_path):
    code = main(["--sources", "dubizzle,myspace", "--out", str(tmp_path / "x.json")])
    assert code == 1


def test_apply_without_supabase_config_is_error(tmp_path, monkeypatch, capsys):
    # Ensure no Supabase env leaks into the test from the host.
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("NEXT_PUBLIC_SUPABASE_URL", raising=False)
    # get_settings is lru_cached; patch the cached instance's url field is not
    # possible (frozen dataclass) — instead point the cached settings factory
    # away by clearing the cache and re-importing is overkill; the fixtures run
    # already guarantees supabase is None when SUPABASE_URL is unset.
    from engines.common.config import get_settings

    if get_settings().supabase_url:
        # host env carries a Supabase URL — this path can't be exercised here.
        return
    out = tmp_path / "hunt-report.json"
    code = main(
        [
            "--sources",
            "dubizzle,whatsapp",
            "--wa-dir",
            str(WA_DIR),
            "--apply",
            "--out",
            str(out),
        ]
    )
    assert code == 1
    report = json.loads(out.read_text(encoding="utf-8"))
    assert report["apply"]["error"] == "supabase not configured"
