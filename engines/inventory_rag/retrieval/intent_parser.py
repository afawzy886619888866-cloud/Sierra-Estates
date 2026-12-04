"""NL (Arabic / English / Franco) → structured RAG filters.

``parse_query`` turns one free-text client query («شقة 150م في التجمع للبيع
ميزانية 3 مليون», "2 bed apartment mivida for rent up to 4M") into a
``ParsedQuery`` that ``to_filters_json`` converts to the exact
``match_properties_hybrid`` ``p_filters`` payload.

§21 no-fabrication: unstated fields stay ``None`` — the parser never invents
a budget, area, bedroom count or deal type.

The compound gazetteer is PORTED VERBATIM from
``workflows/21-usb-phone-harvester/parse-engine.mjs`` (26 entries) so hunter
harvests, this parser and the TS parse engine all agree on compound identity.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import List, Optional

from engines.common.arabic import (
    normalize_text,
    parse_deal_type,
    parse_unit_type,
    to_western_digits,
)

# ── Compound gazetteer (ported from parse-engine.mjs GAZETTEER) ─────────────
# keys = aliases matched against the query (normalized contains, both
# directions); label = canonical compound name used in filters.
COMPOUND_GAZETTEER: List[dict] = [
    {"keys": ["ميفيدا", "mivida", "mevida"], "label": "Mivida", "code": "MVD", "zone": "5th Settlement"},
    {"keys": ["ماونتن فيو هايد بارك", "ماونتن فيو هيد بارك", "mv hp", "mountain view hyde park"], "label": "Mountain View Hyde Park", "code": "MVH", "zone": "5th Settlement"},
    {"keys": ["هايد بارك", "هايدبارك", "hyde park", "hydepark"], "label": "Hyde Park", "code": "HYD", "zone": "5th Settlement"},
    {"keys": ["فيفث سكوير", "المراسم", "fifth square", "marasem", "5th square"], "label": "Fifth Square", "code": "FSQ", "zone": "5th Settlement"},
    {"keys": ["بالم هيلز", "palm hills", "palm hills new cairo", "pk1", "pk2"], "label": "Palm Hills New Cairo", "code": "PLM", "zone": "5th Settlement"},
    {"keys": ["مدينتي", "madinaty"], "label": "Madinaty", "code": "MAD", "zone": "Madinaty"},
    {"keys": ["الرحاب", "rehab", "al rehab"], "label": "Al Rehab", "code": "RHB", "zone": "Al Rehab"},
    {"keys": ["بيت الوطن", "بيت وطن", "beit el watan", "beit watan"], "label": "Beit El Watan", "code": "BTW", "zone": "Beit El Watan"},
    {"keys": ["ايست تاون", "ايستاون", "eastown"], "label": "Eastown Sodic", "code": "EST", "zone": "5th Settlement"},
    {"keys": ["فيليت", "villette"], "label": "Villette Sodic", "code": "VIL", "zone": "5th Settlement"},
    {"keys": ["سراي", "sarai"], "label": "Sarai", "code": "SAR", "zone": "Suez Road"},
    {"keys": ["البروج", "al burouj", "burouj"], "label": "Al Burouj", "code": "BUR", "zone": "Suez Road"},
    {"keys": ["سوان ليك", "swan lake", "swanlake"], "label": "Swan Lake", "code": "SWN", "zone": "1st Settlement"},
    {"keys": ["اوريانا", "oriana"], "label": "Oriana", "code": "ORI", "zone": "Cairo Festival City"},
    {"keys": ["كايرو فيستيفال", "cfc", "cairo festival city"], "label": "Cairo Festival City", "code": "CFC", "zone": "5th Settlement"},
    {"keys": ["ووتر واي", "waterway", "the waterway"], "label": "The Waterway", "code": "WTW", "zone": "Northern 90"},
    {"keys": ["ازار", "azzar"], "label": "Azzar", "code": "AZR", "zone": "Golden Square"},
    {"keys": ["النرجس", "narges"], "label": "Al Narges", "code": "NRG", "zone": "5th Settlement"},
    {"keys": ["الياسمين", "yasmeen"], "label": "Al Yasmeen", "code": "YSM", "zone": "1st Settlement"},
    {"keys": ["البنفسج", "banafsaj"], "label": "Al Banafsaj", "code": "BNF", "zone": "1st Settlement"},
    {"keys": ["the address", "ذا ادرس", "الادرس"], "label": "The Address", "code": "ADR", "zone": "5th Settlement"},
    {"keys": ["lake view", "lake view residence", "ليك فيو"], "label": "Lake View Residence", "code": "LKV", "zone": "Golden Square"},
    {"keys": ["ميدتاون", "midtown", "mid town"], "label": "Midtown", "code": "MDT", "zone": "5th Settlement"},
    {"keys": ["ازاد", "azad"], "label": "Azad", "code": "AZD", "zone": "5th Settlement"},
    {"keys": ["سيلفر بالم", "silver palm"], "label": "Silver Palm", "code": "SLV", "zone": "5th Settlement"},
    {"keys": ["ليلة", "layla", "laila"], "label": "Layla Compound", "code": "LYL", "zone": "5th Settlement"},
]

# Area-level aliases (zones, not compounds) — kept SEPARATE from the ported
# gazetteer so the 26 entries stay byte-comparable with parse-engine.mjs.
AREA_ALIASES: List[dict] = [
    {"keys": ["التجمع الخامس", "التجمع", "new cairo", "القاهرة الجديدة", "fifth settlement", "5th settlement"], "label": "التجمع الخامس"},
    {"keys": ["التسعين الشمالي", "التسعين الجنوبي", "التسعين"], "label": "التسعين"},
]

#: Default statuses the RPC serves (matches migration 061 default).
DEFAULT_STATUSES = ["active", "available"]

#: Stopwords that never take part in reverse gazetteer matching.
_STOPWORDS = {
    "شقة", "شقه", "فيلا", "تاون", "في", "من", "على", "مع", "for", "sale",
    "rent", "the", "and", "with", "bed", "beds", "bedroom", "apartment",
    "villa", "house", "unit", "مطلوب", "للايجار", "للبيع", "ببيع", "متر",
    "مربعة", "غرف", "اوض", "دور", "تشطيب", "ميزانية", "حد",
}


@dataclass
class ParsedQuery:
    """Structured view of one client query (None = unstated, §21)."""

    semantic_text: str
    budget_min: Optional[float] = None
    budget_max: Optional[float] = None
    area_min: Optional[float] = None
    area_max: Optional[float] = None
    bedrooms_min: Optional[int] = None
    unit_types: List[str] = field(default_factory=list)
    compounds: List[str] = field(default_factory=list)
    deal_type: Optional[str] = None
    exclude_dubai: bool = True
    raw: str = ""

    def to_dict(self) -> dict:
        return {
            "semantic_text": self.semantic_text,
            "budget_min": self.budget_min,
            "budget_max": self.budget_max,
            "area_min": self.area_min,
            "area_max": self.area_max,
            "bedrooms_min": self.bedrooms_min,
            "unit_types": list(self.unit_types),
            "compounds": list(self.compounds),
            "deal_type": self.deal_type,
            "exclude_dubai": self.exclude_dubai,
            "raw": self.raw,
        }


# ── budget phrases ──────────────────────────────────────────────────────────
# «ميزانية 3 مليون» (budget = ceiling) · «بحد أقصى 4M» · «من 2 لـ 3 مليون»
# ``(?!)`` guards: (a) a number can never backtrack into a shorter digit run,
# (b) a range immediately followed by متر/م²/sqm is an AREA range, not budget.
_NUM = r"(\d+(?:[.,]\d+)?)(?!\d)"
_AREA_WORD = r"(?:متر|م²|م٢|م2|sqm|m2|sq\.?\s?m)"
_RANGE_RE = re.compile(
    rf"(?:من|from)\s*{_NUM}\s*(?:لـ|الى|إلى|to|-|–)\s*{_NUM}\s*"
    rf"(مليون|million|m\b|الف|ألف|آلاف|k\b|thousand)?"
    rf"(?!\s*{_AREA_WORD})",
    re.IGNORECASE,
)
_MAX_RE = re.compile(
    rf"(?:بحد\s*أقصى|حد\s*أقصى|كحد|بما\s*لا\s*يزيد|لا\s*يزيد\s*عن|اقصى|أقصى|"
    rf"up\s*to|max(?:imum)?|budget|ميزانية)\s*:?\s*{_NUM}\s*"
    rf"(مليون|million|m\b|الف|ألف|آلاف|k\b|thousand)?"
    rf"(?!\s*{_AREA_WORD})",
    re.IGNORECASE,
)
_MIN_RE = re.compile(
    rf"(?:على\s*الأقل|الأقل|من\s*فوق|at\s*least|min(?:imum)?)\s*{_NUM}\s*"
    rf"(مليون|million|m\b|الف|ألف|آلاف|k\b|thousand)?"
    rf"(?!\s*{_AREA_WORD})",
    re.IGNORECASE,
)
_BEDROOM_RE = re.compile(
    r"(\d+)\s*(?:غرف\s*نوم|غرف|غرفة|اوض|أوض|وض|نوم|bed(?:room)?s?|br)\b",
    re.IGNORECASE,
)
_AREA_RANGE_RE = re.compile(
    rf"(?:من|from)\s*{_NUM}\s*(?:لـ|الى|إلى|to|-|–)\s*{_NUM}\s*{_AREA_WORD}",
    re.IGNORECASE,
)
_MIN_AREA_RE = re.compile(
    rf"(?:على\s*الأقل|الأقل|at\s*least|min(?:imum)?)\s*{_NUM}\s*{_AREA_WORD}",
    re.IGNORECASE,
)
# «150م» — the bare Arabic م right after digits. The (?!ليون) guard rejects
# «30 مليون» (the م of مليون) so a budget phrase never becomes an area.
_SUFFIXED_AREA_RE = re.compile(
    rf"{_NUM}\s*{_AREA_WORD}",
    re.IGNORECASE,
)
_BARE_AREA_RE = re.compile(r"(\d{2,4})\s*م(?!\d)(?!\s*ليون)")


def _multiplier(suffix: Optional[str]) -> float:
    if not suffix:
        return 1.0
    s = suffix.lower()
    if s.startswith("مليون") or s.startswith("million") or s == "m":
        return 1_000_000.0
    if s.startswith("الف") or s.startswith("ألف") or s.startswith("آلاف") or s in ("k", "thousand"):
        return 1_000.0
    return 1.0


def _num(raw: str) -> float:
    try:
        return float(raw.replace(",", "."))
    except ValueError:
        return 0.0


def _parse_budget(text_western: str) -> tuple:
    """Extract (budget_min, budget_max) — None when unstated."""
    range_match = _RANGE_RE.search(text_western)
    if range_match:
        mult = _multiplier(range_match.group(3))
        lo = _num(range_match.group(1)) * mult
        hi = _num(range_match.group(2)) * mult
        if lo > 0 and hi > 0:
            return min(lo, hi), max(lo, hi)
    budget_min = None
    budget_max = None
    max_match = _MAX_RE.search(text_western)
    if max_match:
        value = _num(max_match.group(1)) * _multiplier(max_match.group(2))
        if value > 0:
            budget_max = value
    min_match = _MIN_RE.search(text_western)
    if min_match:
        value = _num(min_match.group(1)) * _multiplier(min_match.group(2))
        if value > 0:
            budget_min = value
    return budget_min, budget_max


def _parse_bedrooms(text_western: str) -> Optional[int]:
    match = _BEDROOM_RE.search(text_western)
    if match:
        try:
            value = int(match.group(1))
        except ValueError:
            return None
        if 0 < value <= 20:
            return value
    return None


def _parse_area(text_western: str) -> tuple:
    """Extract (area_min, area_max); a single «150م» pins both ends."""
    range_match = _AREA_RANGE_RE.search(text_western)
    if range_match:
        lo = _num(range_match.group(1))
        hi = _num(range_match.group(2))
        if lo > 0 and hi > 0:
            return min(lo, hi), max(lo, hi)
    min_match = _MIN_AREA_RE.search(text_western)
    if min_match:
        value = _num(min_match.group(1))
        if value > 0:
            return value, None
    suffixed = _SUFFIXED_AREA_RE.search(text_western)
    if suffixed:
        value = _num(suffixed.group(1))
        if value > 0:
            return value, value  # the RPC widens ±10%
    bare = _BARE_AREA_RE.search(text_western)
    if bare:
        value = _num(bare.group(1))
        if value > 0:
            return value, value  # «150م» — RPC widens ±10%
    return None, None


def _match_compounds(text_western: str) -> List[str]:
    """Gazetteer + area matching — normalized contains, both directions."""
    hay = normalize_text(text_western)
    tokens = [t for t in hay.split() if len(t) >= 4 and t not in _STOPWORDS]
    found: List[str] = []
    for entry in COMPOUND_GAZETTEER + AREA_ALIASES:
        hit = False
        for key in entry["keys"]:
            norm_key = normalize_text(to_western_digits(key))
            if not norm_key:
                continue
            if norm_key in hay:  # forward: query mentions the compound
                hit = True
                break
            for token in tokens:  # reverse: a query token names the compound
                if token in norm_key and token not in _STOPWORDS:
                    hit = True
                    break
            if hit:
                break
        if hit and entry["label"] not in found:
            found.append(entry["label"])
    return found


def parse_query(text: str) -> ParsedQuery:
    """Parse one Arabic/English/Franco query into structured filters."""
    raw = (text or "").strip()
    western = to_western_digits(raw).replace("٫", ".")
    budget_min, budget_max = _parse_budget(western)
    area_min, area_max = _parse_area(western)
    bedrooms_min = _parse_bedrooms(western)
    unit_type = parse_unit_type(raw)
    deal_type = parse_deal_type(raw)
    compounds = _match_compounds(western)
    return ParsedQuery(
        semantic_text=raw,
        budget_min=budget_min,
        budget_max=budget_max,
        area_min=area_min,
        area_max=area_max,
        bedrooms_min=bedrooms_min,
        unit_types=[unit_type] if unit_type else [],
        compounds=compounds,
        deal_type=deal_type,
        exclude_dubai=True,
        raw=raw,
    )


def to_filters_json(parsed: ParsedQuery) -> dict:
    """``ParsedQuery`` → the exact ``match_properties_hybrid`` p_filters keys.

    Key parity (migration 061 RPC): budget_min, budget_max (EGP — the RPC
    widens ±tolerance_pct), area_min, area_max (±10%), bedrooms_min,
    unit_types[], compounds[], deal_type, status[] (default active/available),
    exclude_dubai (default true). Unstated fields stay ``None``/empty — §21.
    """
    return {
        "budget_min": parsed.budget_min,
        "budget_max": parsed.budget_max,
        "area_min": parsed.area_min,
        "area_max": parsed.area_max,
        "bedrooms_min": parsed.bedrooms_min,
        "unit_types": list(parsed.unit_types or []),
        "compounds": list(parsed.compounds or []),
        "deal_type": parsed.deal_type,
        "status": list(DEFAULT_STATUSES),
        "exclude_dubai": bool(parsed.exclude_dubai),
    }
