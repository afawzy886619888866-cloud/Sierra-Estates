"""Offline tests for the NL intent parser (Arabic / English / Franco)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.inventory_rag.retrieval.intent_parser import (  # noqa: E402
    COMPOUND_GAZETTEER,
    parse_query,
    to_filters_json,
)

#: Exact key parity with match_properties_hybrid p_filters (migration 061).
RPC_FILTER_KEYS = {
    "budget_min",
    "budget_max",
    "area_min",
    "area_max",
    "bedrooms_min",
    "unit_types",
    "compounds",
    "deal_type",
    "status",
    "exclude_dubai",
}


def test_gazetteer_ported_from_parse_engine():
    # 26 entries, verbatim port from workflows/21-usb-phone-harvester.
    assert len(COMPOUND_GAZETTEER) == 26
    labels = {entry["label"] for entry in COMPOUND_GAZETTEER}
    assert {"Mivida", "Hyde Park", "Madinaty", "Al Rehab", "Layla Compound"} <= labels
    mivida = next(e for e in COMPOUND_GAZETTEER if e["label"] == "Mivida")
    assert mivida["keys"] == ["ميفيدا", "mivida", "mevida"]


def test_arabic_query_full_parse():
    q = parse_query("شقة 150م في التجمع للبيع ميزانية 3 مليون")
    assert q.unit_types == ["apartment"]
    assert q.area_min == 150.0 and q.area_max == 150.0  # RPC widens ±10%
    assert q.deal_type == "sale"
    assert q.budget_max == 3_000_000.0  # «ميزانية 3 مليون» → ceiling
    assert q.budget_min is None
    assert q.bedrooms_min is None  # unstated stays unstated (§21)
    assert any("تجمع" in c for c in q.compounds)  # التجمع → area-level match


def test_arabic_gazetteer_compound_match():
    q = parse_query("شقة 150م في ميفيدا للبيع ميزانية 3 مليون")
    assert "Mivida" in q.compounds


def test_english_query():
    q = parse_query("2 bed apartment mivida for rent up to 4M")
    assert q.bedrooms_min == 2
    assert q.unit_types == ["apartment"]
    assert "Mivida" in q.compounds
    assert q.deal_type == "rent"
    assert q.budget_max == 4_000_000.0
    assert q.budget_min is None
    assert q.area_min is None and q.area_max is None


def test_franco_and_arabic_indic_digits():
    # Arabic-Indic digits «٣ اوض» + franco-free range «من 2 لـ 3 مليون».
    q = parse_query("٣ اوض في ميفيدا من 2 لـ 3 مليون")
    assert q.bedrooms_min == 3
    assert "Mivida" in q.compounds
    assert q.budget_min == 2_000_000.0
    assert q.budget_max == 3_000_000.0
    # deal type unstated → None (never invented)
    assert q.deal_type is None


def test_price_suffix_m():
    q = parse_query("apartment up to 4.5M in hyde park")
    assert q.budget_max == 4_500_000.0
    assert "Hyde Park" in q.compounds


def test_unstated_fields_stay_none():
    q = parse_query("تاون هاوس للبيع")
    assert q.unit_types == ["townhouse"]
    assert q.deal_type == "sale"
    assert q.budget_min is None and q.budget_max is None
    assert q.area_min is None and q.area_max is None
    assert q.bedrooms_min is None
    assert q.compounds == []


def test_deal_type_from_verbs():
    assert parse_query("شقة للايجار في الرحاب").deal_type == "rent"
    assert parse_query("شقة تمليك في الرحاب").deal_type == "sale"
    assert parse_query("شقة في الرحاب").deal_type is None


def test_to_filters_json_key_parity_with_rpc():
    q = parse_query("شقة 150م في التجمع للبيع ميزانية 3 مليون")
    filters = to_filters_json(q)
    assert set(filters.keys()) == RPC_FILTER_KEYS
    assert filters["budget_max"] == 3_000_000.0
    assert filters["area_min"] == 150.0
    assert filters["unit_types"] == ["apartment"]
    assert filters["deal_type"] == "sale"
    assert filters["status"] == ["active", "available"]  # RPC default
    assert filters["exclude_dubai"] is True  # RPC default
    # unstated keys remain None / empty — never fabricated
    empty = to_filters_json(parse_query("شقة للبيع"))
    assert empty["budget_min"] is None and empty["budget_max"] is None
    assert empty["bedrooms_min"] is None
    assert empty["compounds"] == []


def test_area_range_parsing():
    q = parse_query("شقة من 100 لـ 150 متر في مدينتي")
    assert q.area_min == 100.0
    assert q.area_max == 150.0
    assert "Madinaty" in q.compounds
    # an AREA range must never be mistaken for a budget range
    assert q.budget_min is None and q.budget_max is None


def test_budget_phrase_with_million_never_becomes_area():
    q = parse_query("شقة للبيع ميزانية 30 مليون")
    assert q.budget_max == 30_000_000.0
    assert q.area_min is None and q.area_max is None
