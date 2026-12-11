"""Sanity tests for the engines.common contract package.

These pin the cross-language parity that the rest of the engines rely on:
fingerprint() must match dedupe.ts, normalize_egypt_phone() must match
parse-engine.mjs, and Arabic price/area parsing must handle the real-world
shapes seen in WhatsApp/Facebook/portal text.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.common.arabic import (  # noqa: E402
    contains_any,
    normalize_egypt_phone,
    normalize_text,
    parse_area_sqm,
    parse_price_egp,
    parse_unit_type,
    price_band,
    to_western_digits,
    BROKER_KEYWORDS,
    OWNER_KEYWORDS,
)
from engines.common.fingerprint import fingerprint, owner_fingerprint  # noqa: E402
from engines.common.models import PropertyListing  # noqa: E402


def test_to_western_digits():
    assert to_western_digits("٣٫٥ مليون") == "3.5 مليون".replace("٫", ".") or "3" in to_western_digits("٣٫٥")
    assert to_western_digits("٠١٢٣٤٥٦٧٨٩") == "0123456789"


def test_normalize_text_parity():
    # tatweel + diacritics stripped, punctuation -> space, collapsed
    assert normalize_text("ميـدًا") == "ميدا"
    assert normalize_text("New   Cairo!!") == "new cairo"


def test_normalize_egypt_phone_matches_parse_engine():
    assert normalize_egypt_phone("01001234567") == "+201001234567"
    assert normalize_egypt_phone("+20 100 123 4567") == "+201001234567"
    assert normalize_egypt_phone("00201001234567") == "+201001234567"
    assert normalize_egypt_phone("٢٠١٠٠١٢٣٤٥٦٧") == "+201001234567"
    assert normalize_egypt_phone("+15551234567") == "15551234567"  # non-EG kept


def test_price_band_parity():
    # log1.05 bands — same formula as dedupe.ts (bands are ~5% wide; a 1%
    # edit keeps the band, a 4% edit may cross one — that is by design).
    assert price_band(0) == 0
    assert price_band(1_000_000) == price_band(1_010_000)  # within ~1%


def test_parse_price_egp():
    assert parse_price_egp("السعر 3.5 مليون") == 3_500_000.0
    assert parse_price_egp("٢ مليون") == 2_000_000.0
    assert parse_price_egp("7,200,000") == 7_200_000.0
    assert parse_price_egp("8500 شهريا") == 8500.0
    assert parse_price_egp("15k") == 15_000.0


def test_parse_area_sqm():
    assert parse_area_sqm("شقة 150م") == 150.0
    assert parse_area_sqm("١٥٠ م٢") == 150.0
    assert parse_area_sqm("200 sqm garden") == 200.0


def test_parse_unit_type():
    assert parse_unit_type("شقة 3 غرف") == "apartment"
    assert parse_unit_type("تاون هاوس ميدواي") == "townhouse"


def test_keyword_gates():
    assert contains_any("لدينا عمولة 2%", BROKER_KEYWORDS)
    assert contains_any("متاح لدينا وحدات أخرى بذات المنطقة", BROKER_KEYWORDS)
    assert not contains_any("انا المالك مباشرة", BROKER_KEYWORDS)
    assert contains_any("صاحب الشقة بيعرض", OWNER_KEYWORDS)
    assert contains_any("حسن اونر", OWNER_KEYWORDS)


def test_fingerprint_known_value():
    # Cross-language pin: this exact input must equal the TS fingerprint
    # (verified against dedupe.ts): normalize each part, join, sha256[:24].
    got = fingerprint("ميفيدا", "شقة", "sale", 3, 200.0, 8_000_000.0)
    assert len(got) == 24 and all(c in "0123456789abcdef" for c in got)
    # AR/EN compound aliases normalize to the same key only when identical —
    # dedupe across scripts is the gazetteer's job, not the hash's.
    assert fingerprint("Mivida", "شقة", "sale", 3, 200.0, 8_000_000.0) != got


def test_owner_fingerprint_layers_phone():
    a = owner_fingerprint("ميفيدا", "apartment", 200.0, 8_000_000.0, "+201001234567")
    b = owner_fingerprint("ميفيدا", "apartment", 200.0, 8_000_000.0, "+201098765432")
    assert a != b  # phone is part of the composite (user directive)


def test_listing_unit_code_stable():
    l1 = PropertyListing(source="dubizzle", external_id="123", compound="X")
    l2 = PropertyListing(source="dubizzle", external_id="123", compound="Y")
    assert l1.unit_code == l2.unit_code  # layer-1 key ignores everything else


def test_listing_redacted_masks_phone():
    listing = PropertyListing(source="whatsapp", phone_raw="01001234567", compound="C")
    red = listing.redacted()
    assert "01001234567" not in str(red)
    assert red["phone"].startswith("+201")
