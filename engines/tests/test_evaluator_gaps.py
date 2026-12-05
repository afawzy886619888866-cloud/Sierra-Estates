"""Offline tests: batch evaluator metrics + gap detection + learning doc."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.harness_memory.evaluator import (  # noqa: E402
    evaluate_batch,
    evaluate_from_supabase,
    parse_date_tolerant,
)
from engines.harness_memory.gap_detector import (  # noqa: E402
    GapDetector,
    area_bucket,
)
from engines.inventory_rag.memory.learning_store import (  # noqa: E402
    LearningStore,
    render_learning_doc,
)


# ── date parsing (tolerant, Arabic-Indic digits) ────────────────────────────
def test_parse_date_tolerant():
    assert parse_date_tolerant("2026-12-01T10:00:00Z") is not None
    assert parse_date_tolerant("01/12/2026") is not None
    assert parse_date_tolerant("٠١/١٢/٢٠٢٦") is not None  # Arabic-Indic
    assert parse_date_tolerant(None) is None
    assert parse_date_tolerant("") is None
    assert parse_date_tolerant("garbage") is None


# ── batch metrics math ──────────────────────────────────────────────────────
def test_batch_metrics_math():
    rows = [
        {  # replied (within window) AND saved
            "contacted_at": "2026-12-01T10:00:00Z",
            "replied_at": "2026-12-02T10:00:00Z",
            "saved_at": "2026-12-03T10:00:00Z",
            "source": "dubizzle",
        },
        {  # replied only
            "contacted_at": "2026-12-01T10:00:00Z",
            "replied_at": "2026-12-04T10:00:00Z",
            "source": "dubizzle",
        },
        {  # never replied
            "contacted_at": "2026-12-01T10:00:00Z",
            "source": "bayut",
        },
        {  # reply outside the 30d window → not a reply
            "contacted_at": "2026-11-01T10:00:00Z",
            "replied_at": "2026-12-04T10:00:00Z",
            "source": "bayut",
        },
    ]
    result = evaluate_batch(rows, source="test-batch", period="2026-12-01..2026-12-07")
    metrics = result.metrics
    assert metrics["contacted"] == 4
    assert metrics["replied"] == 2
    assert metrics["reply_rate"] == 0.5  # 2/4
    assert metrics["saved"] == 1
    assert metrics["save_rate"] == 0.5  # 1/2 of repliers saved
    by_source = metrics["by_source"]
    assert by_source["dubizzle"]["contacted"] == 2
    assert by_source["dubizzle"]["replied"] == 2
    assert by_source["bayut"]["reply_rate"] == 0.0
    # provenance marked for every headline metric
    for key in ("contacted", "replied", "saved", "reply_rate", "save_rate"):
        assert key in result.provenance


def test_arabic_indic_dates_count_as_replies():
    rows = [
        {
            "contacted_at": "٠١/١٢/٢٠٢٦",
            "replied_at": "٠٢/١٢/٢٠٢٦",
            "source": "whatsapp",
        }
    ]
    result = evaluate_batch(rows)
    assert result.metrics["replied"] == 1


# ── operational evaluation from supabase (honest proxies + true signals) ───
class FakeSupabase:
    def select(self, table, columns="*", params=None):
        if table == "automation_runs":
            return [
                {"job": "09-owner-outreach", "status": "success"},
                {"job": "10-whatsapp-dispatch", "status": "success"},
                {"job": "10-whatsapp-dispatch", "status": "failed"},
            ]
        if table == "whatsapp_queue":
            return [
                {"status": "sent"},
                {"status": "sent"},
                {"status": "sent"},
                {"status": "queued"},
                {"status": "failed"},
            ]
        return []


def test_evaluate_from_supabase_marks_provenance():
    result = evaluate_from_supabase(FakeSupabase(), days=30)
    metrics = result.metrics
    assert metrics["contacted"] == 3  # sent rows (send-side proxy only)
    assert metrics["replied"] == 0  # no client_interactions rows → measured zero, never fabricated
    assert metrics["saved"] == 0
    assert metrics["jobs_succeeded"] == 2 and metrics["jobs_failed"] == 1
    assert "PROXY" in result.provenance["contacted"].upper()
    # honest provenance: measured zero from the (empty) client_interactions read
    assert "client_interactions" in result.provenance["replied"]
    assert "client_interactions" in result.provenance["saved"]


class FakeSupabaseWithInteractions(FakeSupabase):
    """Send side identical to FakeSupabase; client_interactions carries real
    client-side rows: 1 shown-only client (no reaction) + 3 responders
    (inquired / saved / rejected) of which 1 saved."""

    def select(self, table, columns="*", params=None):
        if table == "client_interactions":
            return [
                {"client_key": "+201000000001", "action": "shown", "created_at": "2026-12-03T10:00:00Z"},
                {"client_key": "+201000000001", "action": "inquired", "created_at": "2026-12-03T11:00:00Z"},
                {"client_key": "+201000000002", "action": "saved", "created_at": "2026-12-03T12:00:00Z"},
                {"client_key": "+201000000003", "action": "rejected", "created_at": "2026-12-03T13:00:00Z"},
                {"client_key": "+201000000003", "action": "shown", "created_at": "2026-12-03T13:30:00Z"},
                {"client_key": "+201000000004", "action": "shown", "created_at": "2026-12-03T14:00:00Z"},
            ]
        return super().select(table, columns=columns, params=params)


def test_evaluate_from_supabase_true_client_signals():
    result = evaluate_from_supabase(FakeSupabaseWithInteractions(), days=30)
    metrics = result.metrics
    # send side unchanged
    assert metrics["contacted"] == 3
    # TRUE client-side signals: A/B/C responded (inquired/saved/rejected);
    # D (shown-only) is NOT a responder — that is the whole point.
    assert metrics["replied"] == 3
    assert metrics["saved"] == 1
    assert metrics["reply_rate"] == 1.0  # 3 responders / 3 sends (upper bound, unit mismatch documented)
    assert metrics["save_rate"] == round(1 / 3, 4)
    assert metrics["interaction_actions"] == {"shown": 3, "inquired": 1, "saved": 1, "rejected": 1}
    assert "TRUE" in result.provenance["replied"].upper()
    assert "client_interactions" in result.provenance["saved"]


class FakeSupabaseBrokenInteractions(FakeSupabase):
    """client_interactions read fails (e.g. table not yet migrated) — the
    evaluator must keep replied/saved at 0 with an explicit unavailable
    marker instead of guessing."""

    def select(self, table, columns="*", params=None):
        if table == "client_interactions":
            raise RuntimeError("relation client_interactions does not exist")
        return super().select(table, columns=columns, params=params)


def test_evaluate_from_supabase_failed_interactions_read_stays_honest():
    result = evaluate_from_supabase(FakeSupabaseBrokenInteractions(), days=30)
    metrics = result.metrics
    assert metrics["contacted"] == 3  # send side still measured
    assert metrics["replied"] == 0
    assert metrics["saved"] == 0
    assert metrics["interaction_actions"] == {}
    assert "unavailable" in result.provenance["replied"].lower()
    assert "unavailable" in result.provenance["saved"].lower()


def test_evaluate_from_supabase_shown_only_clients_are_not_responders():
    class FakeShownOnly(FakeSupabase):
        def select(self, table, columns="*", params=None):
            if table == "client_interactions":
                return [
                    {"client_key": "+201000000009", "action": "shown", "created_at": "2026-12-03T10:00:00Z"},
                    {"client_key": "", "action": "inquired", "created_at": "2026-12-03T10:00:00Z"},
                ]
            return super().select(table, columns=columns, params=params)

    result = evaluate_from_supabase(FakeShownOnly(), days=30)
    assert result.metrics["replied"] == 0  # shown-only + empty client_key → nobody responded
    assert result.metrics["interaction_actions"] == {"shown": 1, "inquired": 1}


# ── gap detection thresholds ───────────────────────────────────────────────
def _demand(n, compound="ميفيدا", unit="apartment", area=150):
    return [{"compound": compound, "unit_type": unit, "area_sqm": area} for _ in range(n)]


def _supply(n, compound="ميفيدا", unit="apartment", area=150, status="active"):
    return [
        {"compound": compound, "property_type": unit, "area_sqm": area, "status": status}
        for _ in range(n)
    ]


def test_area_bucketing():
    assert area_bucket(150) == 150
    assert area_bucket(179) == 150
    assert area_bucket(210) == 200
    assert area_bucket(None) == 0


def test_gap_fires_on_scarcity():
    detector = GapDetector()
    gaps = detector.detect_gaps(_demand(12), _supply(2))
    assert len(gaps) == 1
    gap = gaps[0]
    assert gap.demand == 12 and gap.supply == 2
    assert gap.ratio == 6.0


def test_gap_does_not_fire_when_supply_plentiful():
    detector = GapDetector()
    # ratio 3.0 > 2.0 but supply 10 >= max_supply 5 → no gap
    gaps = detector.detect_gaps(_demand(30), _supply(10))
    assert gaps == []


def test_gap_does_not_fire_when_ratio_low():
    detector = GapDetector()
    gaps = detector.detect_gaps(_demand(12), _supply(10))  # ratio 1.2
    assert gaps == []


def test_supply_counts_only_active_or_available():
    detector = GapDetector()
    supply = _supply(2) + _supply(3, status="sold") + _supply(4, status="archived")
    gaps = detector.detect_gaps(_demand(12), supply)
    assert len(gaps) == 1 and gaps[0].supply == 2


def test_hunting_directive_string_format():
    detector = GapDetector()
    gaps = detector.detect_gaps(_demand(12, compound="ميفيدا", unit="apartment"), _supply(2))
    directives = GapDetector.hunting_directives(gaps)
    assert directives == [gaps[0].hint]
    hint = directives[0]
    assert hint.startswith("Hunter: prioritize Dubizzle/Bayut owner posts for")
    assert "ميفيدا" in hint
    assert "apartment" in hint
    assert "~150sqm" in hint
    assert "demand 12 vs supply 2" in hint


def test_gap_thresholds_configurable():
    strict = GapDetector(ratio_threshold=5.0, max_supply=3)
    # ratio 3.0 < 5.0 → no gap under the strict config
    assert strict.detect_gaps(_demand(6), _supply(2)) == []
    loose = GapDetector(ratio_threshold=1.5, max_supply=20)
    assert len(loose.detect_gaps(_demand(6), _supply(2))) == 1


# ── LearningStore + living doc regeneration ────────────────────────────────
def test_learning_store_doc_regeneration_contains_tables(tmp_path):
    class FakeLearningSupabase:
        def select(self, table, columns="*", params=None):
            if table == "harness_learnings":
                return [
                    {
                        "kind": "batch_eval",
                        "source": "dubizzle-owner-dm",
                        "period_start": "2026-12-01",
                        "period_end": "2026-12-07",
                        "payload": {"contacted": 100, "replied": 20, "reply_rate": 0.2,
                                    "saved": 5, "save_rate": 0.25},
                        "summary": "dubizzle-owner-dm batch",
                        "created_at": "2026-12-07T00:00:00Z",
                    },
                    {
                        "kind": "batch_eval",
                        "source": "facebook-groups",
                        "period_start": "2026-12-01",
                        "period_end": "2026-12-07",
                        "payload": {"contacted": 50, "replied": 2, "reply_rate": 0.04,
                                    "saved": 0, "save_rate": 0.0},
                        "summary": "facebook-groups batch",
                        "created_at": "2026-12-07T00:00:00Z",
                    },
                    {
                        "kind": "gap",
                        "source": "gap_detector",
                        "period_start": None,
                        "period_end": None,
                        "payload": {"segment": "ميفيدا / apartment / 150",
                                    "demand": 12, "supply": 2,
                                    "note": "Hunter: prioritize Dubizzle/Bayut owner posts"},
                        "summary": "gap: ميفيدا / apartment / 150",
                        "created_at": "2026-12-07T00:00:00Z",
                    },
                    {
                        "kind": "rule",
                        "source": "owner-directive",
                        "period_start": None,
                        "period_end": None,
                        "payload": {"rule": "Prefer owner posts with photos", "origin": "owner"},
                        "summary": "Prefer owner posts with photos",
                        "created_at": "2026-12-07T00:00:00Z",
                    },
                ]
            return []

    doc_path = tmp_path / "ANALYTICS_AND_LEARNING.md"
    store = LearningStore(FakeLearningSupabase(), doc_path=doc_path)
    path = store.regenerate_doc()
    markdown = path.read_text(encoding="utf-8")

    # all four sections present
    assert "## Batch Evaluations" in markdown
    assert "## Success Patterns" in markdown
    assert "## Failure Patterns" in markdown
    assert "## Inventory Gaps" in markdown
    assert "## Active Hunting Rules" in markdown
    assert "Generated at" in markdown
    # real rows render
    assert "dubizzle-owner-dm" in markdown
    assert "ميفيدا / apartment / 150" in markdown
    assert "Prefer owner posts with photos" in markdown
    # median split: 20% > median(0.12) → success; 4% < median → failure
    assert "dubizzle-owner-dm" in markdown.split("## Success Patterns")[1].split("## Failure Patterns")[0]
    assert "facebook-groups" in markdown.split("## Failure Patterns")[1].split("## Inventory Gaps")[0]


def test_learning_store_records_and_queues(tmp_path):
    class FakeWriteSupabase:
        def __init__(self):
            self.inserted = []

        def select(self, *a, **kw):
            return []

        def insert_harness_learning(self, row):
            self.inserted.append(row)
            return row

    fake = FakeWriteSupabase()
    store = LearningStore(fake, allow_service_writes=False, doc_path=tmp_path / "doc.md")
    store.record_batch_eval("src", "2026-12-01..2026-12-07", {"contacted": 10, "replied": 2, "reply_rate": 0.2, "saved": 1, "save_rate": 0.5})
    store.record_gap(("ميفيدا", "apartment", 150), 12, 2, note="hint")
    store.record_rule("rule text", "origin", "evidence")
    # dry-run: queued, not written
    assert fake.inserted == []
    assert len(store.queued) == 3
    kinds = {row["kind"] for row in store.queued}
    assert kinds == {"batch_eval", "gap", "rule"}
    # regeneration falls back to the queue when the DB read is empty
    store.regenerate_doc()
    markdown = (tmp_path / "doc.md").read_text(encoding="utf-8")
    assert "src" in markdown and "rule text" in markdown


def test_render_learning_doc_empty_state_placeholders():
    markdown = render_learning_doc([], generated_at="2026-12-04T00:00:00Z")
    assert "no data yet" in markdown
    assert "## Batch Evaluations" in markdown
    assert "## Inventory Gaps" in markdown
