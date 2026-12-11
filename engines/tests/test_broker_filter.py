"""Stage-1/Stage-2 broker filter tests (offline, no network, no LLM calls)."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone

import requests

from engines.common.config import ClassifierConfig, HunterConfig
from engines.hunter.core.broker_filter import (
    BrokerFilter,
    HeuristicClassifier,
    LlmClassifier,
    passes_rule_gate,
)


@dataclass
class FakeSettings:
    """Minimal Settings stand-in (BrokerFilter only reads .hunter/.classifier)."""

    hunter: HunterConfig = field(default_factory=HunterConfig)
    classifier: ClassifierConfig = field(default_factory=ClassifierConfig)
    deepseek_api_key: str = ""


def make_filter(
    min_confidence: int = 55,
    max_units: int = 3,
    history_days: int = 60,
    history=None,
) -> BrokerFilter:
    settings = FakeSettings(
        hunter=HunterConfig(
            owner_min_confidence=min_confidence,
            broker_max_distinct_units=max_units,
            broker_history_days=history_days,
        )
    )
    return BrokerFilter(settings, history=history)


# ── Stage 1: rule & history gate ─────────────────────────────────────────────
def test_stage1_broker_keywords_reject():
    ok, reasons = passes_rule_gate("لدينا عمولة 2% على أي وحدة", "احمد", [])
    assert not ok and "broker_keyword" in reasons
    # keyword in the SENDER name alone is enough
    ok, reasons = passes_rule_gate("شقة 150 متر للبيع", "مكتب عقاري النخبة", [])
    assert not ok and "broker_keyword" in reasons
    # English keywords too
    ok, _ = passes_rule_gate("Best brokerage in town, commission 2%", "x", [])
    assert not ok


def test_stage1_clean_text_passes_without_history():
    ok, reasons = passes_rule_gate("انا المالك، شقة 150 متر في ميفيدا", "حسن", [])
    assert ok and reasons == []


def test_stage1_history_gate_broker_pattern_rejects():
    now = datetime(2026, 12, 4, tzinfo=timezone.utc)
    rows = [
        {"compound": "Mivida", "property_type": "apartment", "area_sqm": 150, "created_at": "2026-11-01T00:00:00+00:00"},
        {"compound": "Mivida", "property_type": "apartment", "area_sqm": 180, "created_at": "2026-11-05T00:00:00+00:00"},
        {"compound": "Hyde Park", "property_type": "apartment", "area_sqm": 200, "created_at": "2026-11-10T00:00:00+00:00"},
        {"compound": "Palm Hills", "property_type": "villa", "area_sqm": 300, "created_at": "2026-11-20T00:00:00+00:00"},
    ]
    # >3 distinct units AND >1 compound → reject
    ok, reasons = passes_rule_gate("شقة للبيع", "احمد", rows, 3, 60, now=now)
    assert not ok
    assert any(r.startswith("history_broker_pattern") for r in reasons)


def test_stage1_history_gate_boundaries_pass():
    now = datetime(2026, 12, 4, tzinfo=timezone.utc)
    rows = [
        {"compound": "Mivida", "property_type": "apartment", "area_sqm": 150, "created_at": "2026-11-01T00:00:00+00:00"},
        {"compound": "Mivida", "property_type": "apartment", "area_sqm": 180, "created_at": "2026-11-05T00:00:00+00:00"},
        {"compound": "Hyde Park", "property_type": "apartment", "area_sqm": 200, "created_at": "2026-11-10T00:00:00+00:00"},
        {"compound": "Palm Hills", "property_type": "villa", "area_sqm": 300, "created_at": "2026-11-20T00:00:00+00:00"},
    ]
    # ≤3 distinct units → passes even across compounds
    ok, _ = passes_rule_gate("شقة للبيع", "احمد", rows[:3], 3, 60, now=now)
    assert ok
    # >3 units but ALL in one compound → passes (owner liquidating a portfolio)
    same_compound = [dict(r, compound="Mivida") for r in rows]
    ok, _ = passes_rule_gate("شقة للبيع", "احمد", same_compound, 3, 60, now=now)
    assert ok
    # rows outside the window don't count
    old = [dict(r, created_at="2025-01-01T00:00:00+00:00") for r in rows]
    ok, _ = passes_rule_gate("شقة للبيع", "احمد", old, 3, 60, now=now)
    assert ok


def test_broker_filter_stage1_reject_returns_zero_confidence():
    bf = make_filter()
    verdict = bf.evaluate("متاح لدينا وحدات أخرى في نفس المنطقة — شركة تسويق عقاري", "شركة", "")
    assert verdict.stage == "rules"
    assert verdict.is_owner is False
    assert verdict.owner_confidence == 0


def test_broker_filter_uses_history_provider():
    from engines.hunter.core.broker_filter import InMemoryBrokerHistory

    now = datetime.now(timezone.utc)
    rows = [
        {"compound": f"C{i}", "property_type": "apartment", "created_at": now.isoformat()}
        for i in range(5)
    ]
    history = InMemoryBrokerHistory({"+201000000000": rows})
    bf = make_filter(history=history)
    verdict = bf.evaluate("شقة للبيع 150 متر", "احمد", "+201000000000")
    assert verdict.stage == "rules" and not verdict.is_owner
    # same phone with a light history passes stage 1
    history2 = InMemoryBrokerHistory({"+201000000001": rows[:2]})
    bf2 = make_filter(history=history2)
    verdict2 = bf2.evaluate("شقة للبيع 150 متر", "احمد", "+201000000001")
    assert verdict2.stage == "ai"


# ── Stage 2: heuristic classifier ────────────────────────────────────────────
def test_heuristic_confidence_and_field_parsing():
    classifier = HeuristicClassifier(min_confidence=55)
    text = (
        "انا المالك، عندي شقة 150م في ميفيدا، الدور الثالث، "
        "تشطيب كامل، السعر 3.5 مليون كاش"
    )
    verdict = classifier.classify(text, "حسن اونر ميفيدا")
    assert verdict.owner_confidence >= 55
    assert verdict.is_owner is True
    f = verdict.fields
    assert f["compound"] == "Mivida"
    assert f["unit_type"] == "apartment"
    assert f["area_sqm"] == 150.0
    assert f["price"] == 3_500_000.0
    assert f["floor"] == "3"
    assert f["finishing"] == "fully_finished"
    assert f["payment_terms"] == "cash"


def test_heuristic_ground_floor_and_rent_payment():
    classifier = HeuristicClassifier()
    verdict = classifier.classify("الدور الأرضي، شقة للايجار بالتجمع، الايجار 15000 تقسيط")
    assert verdict.fields["floor"] == "ground"
    assert verdict.fields["payment_terms"] == "installments"


def test_heuristic_neutral_text_scores_low():
    classifier = HeuristicClassifier(min_confidence=55)
    verdict = classifier.classify("شقة للبيع 150 متر، السعر 3 مليون، للتواصل مع المكتب", "مكتب الوسيط")
    assert verdict.owner_confidence < 55
    assert verdict.is_owner is False


def test_broker_filter_threshold_gating():
    bf = make_filter(min_confidence=55)
    strong = bf.evaluate(
        "انا المالك مباشرة، عندي شقة 150 متر في ميفيدا، السعر 3.5 مليون", "حسن", ""
    )
    assert strong.is_owner is True and strong.stage == "ai"
    assert any(r.startswith("owner_keywords") for r in strong.reasons)
    weak = bf.evaluate("شقة للبيع 150 متر، السعر 3 مليون", "مكتب الوسيط", "")
    assert weak.is_owner is False
    assert any(r.startswith("below_min_confidence") for r in weak.reasons)


# ── Stage 2: LLM classifier ─────────────────────────────────────────────────
def test_llm_classifier_falls_back_on_network_error(monkeypatch):
    cfg = ClassifierConfig(
        provider="deepseek", base_url="https://api.deepseek.invalid", model="deepseek-chat"
    )
    llm = LlmClassifier(config=cfg, api_key="test-key")

    def boom(*args, **kwargs):
        raise requests.ConnectionError("no network in tests")

    monkeypatch.setattr(llm._session, "post", boom)
    verdict = llm.classify(
        "انا المالك، عندي شقة في ميفيدا 150 متر، السعر 3.5 مليون", "حسن", "+201001234567"
    )
    assert verdict.classifier == "heuristic"
    assert verdict.owner_confidence > 0
    assert any(r.startswith("llm_fallback") for r in verdict.reasons)


def test_llm_classifier_falls_back_on_bad_json(monkeypatch):
    cfg = ClassifierConfig(provider="deepseek", base_url="https://x", model="m")
    llm = LlmClassifier(config=cfg, api_key="k")

    class FakeResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            return {"choices": [{"message": {"content": "not json at all <>"}}]}

    monkeypatch.setattr(llm._session, "post", lambda *a, **k: FakeResp())
    verdict = llm.classify("انا المالك، شقة للبيع", "حسن", "")
    assert verdict.classifier == "heuristic"
    assert any(r.startswith("llm_fallback") for r in verdict.reasons)


def test_llm_classifier_success_and_phone_masking(monkeypatch):
    cfg = ClassifierConfig(
        provider="deepseek", base_url="https://api.deepseek.invalid", model="deepseek-chat"
    )
    llm = LlmClassifier(config=cfg, api_key="test-key")
    captured = {}

    class FakeResp:
        status_code = 200

        def raise_for_status(self):
            return None

        def json(self):
            content = (
                '{"owner_confidence": 82, "compound": "Mivida", '
                '"unit_type": "apartment", "area_sqm": 150, '
                '"price": 3500000, "floor": "3", '
                '"finishing": "fully_finished", '
                '"payment_terms": "cash", "reasons": ["first person"]}'
            )
            return {"choices": [{"message": {"content": content}}]}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["body"] = json
        captured["timeout"] = timeout
        return FakeResp()

    monkeypatch.setattr(llm._session, "post", fake_post)
    text = "انا المالك، عندي شقة في ميفيدا، للتواصل 01001234567"
    verdict = llm.classify(text, "حسن", "+201001234567")

    assert verdict.classifier == "deepseek"
    assert verdict.owner_confidence == 82
    assert verdict.is_owner is True
    assert verdict.fields["compound"] == "Mivida"
    assert verdict.fields["price"] == 3_500_000
    # The phone must NEVER leave the machine unmasked.
    assert "01001234567" not in str(captured["body"])
    assert "+201001234567" not in str(captured["body"])
    assert captured["timeout"] == cfg.timeout_seconds
    assert captured["url"].endswith("/chat/completions")
