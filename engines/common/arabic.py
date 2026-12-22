"""Arabic / Egyptian real-estate text utilities.

Byte-compatible ports of the TypeScript pipeline pieces so Python-harvested
listings fingerprint identically to app-harvested ones:

  * ``to_western_digits`` / ``normalize_text`` / ``price_band`` / ``area_band``
    mirror ``apps/sierra-estates-realty/lib/services/inventory/dedupe.ts``.
  * ``normalize_egypt_phone`` mirrors
    ``workflows/21-usb-phone-harvester/parse-engine.mjs normalizePhone``
    (01xxxxxxxxx / +201xxxxxxxxx / 00201… all -> +20XXXXXXXXXX).
"""
from __future__ import annotations

import re
from typing import Optional

_ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩"
_PERSIAN_INDIC = "۰۱۲۳۴۵۶۷۸۹"

# ── Broker rejection keywords (stage-1 rule gate) ──────────────────────────
# Unconfirmed note 2026-12-04 (recorded here as his instruction; on 2026-12-22 he was asked for the message behind it and there is none - so this is not his decision): the three exact phrases plus unambiguous
# brokerage self-identifications. Deliberately narrow — a false "broker"
# verdict silently drops a real owner.
BROKER_KEYWORDS: tuple = (
    "عمولة",
    "تواصل مع شركتنا",
    "متاح لدينا وحدات أخرى",
    "مكتب عقاري",
    "مكتب عقارى",
    "شركة تسويق عقاري",
    "شركة تسويق عقارى",
    "للعمولة",
    "commission",
    "brokerage",
)

# ── Direct-owner evidence ───────────────────────────────────────────────────
OWNER_KEYWORDS: tuple = (
    "اونر",
    "أونر",
    "owner",
    "انا المالك",
    "أنا المالك",
    "من المالك",
    "المالك مباشر",
    "المالك مباشرة",
    "من المالك مباشرة",
    "صاحب الشقة",
    "صاحب الوحدة",
    "صاحب العقار",
    "مالك الوحدة",
    "مالك الشقة",
    "direct owner",
    "from owner",
    "direct from owner",
    "by owner",
    "fsbo",
)

# Rejection-reason vocabulary used by client memory (matches the admin UI
# vocabulary for objections like «سعر عالي» / «دور أرضي»).
REJECTION_REASONS: tuple = (
    "سعر عالي",
    "سعر عالى",
    "دور أرضي",
    "دور ارضي",
    "مساحة صغيرة",
    "تشطيب",
    "موقع",
    "ميعاد",
    "بدون مصعد",
    "بدون تشطيب",
)


def to_western_digits(text: str) -> str:
    """Convert Arabic-Indic and Persian digits to ASCII digits."""
    if not text:
        return ""
    out = []
    for ch in str(text):
        idx = _ARABIC_INDIC.find(ch)
        if idx >= 0:
            out.append(str(idx))
            continue
        idx = _PERSIAN_INDIC.find(ch)
        if idx >= 0:
            out.append(str(idx))
            continue
        out.append(ch)
    return "".join(out)


_DIACRITICS_RE = re.compile("[\u064b-\u065f\u0670\u0640]")  # harakat + tatweel
_NON_WORD_RE = re.compile(r"[^\w\s]", re.UNICODE)
_SPACE_RE = re.compile(r"\s+")


def normalize_text(text: str) -> str:
    """Port of dedupe.ts normalizeText: lowercase, strip tatweel/diacritics,
    punctuation -> spaces, collapse whitespace. Order matters for parity."""
    if not text:
        return ""
    s = str(text).lower()
    s = _DIACRITICS_RE.sub("", s)
    s = _NON_WORD_RE.sub(" ", s)
    s = s.strip()
    return _SPACE_RE.sub(" ", s)


def normalize_egypt_phone(raw: str) -> str:
    """Port of parse-engine.mjs normalizePhone — returns '' when hopeless."""
    if not raw:
        return ""
    digits = re.sub(r"\D", "", to_western_digits(str(raw)))
    if digits.startswith("0020") and len(digits) == 14:
        return "+20" + digits[4:]
    if digits.startswith("20") and len(digits) == 12:
        return "+20" + digits[2:]
    if digits.startswith("01") and len(digits) == 11:
        return "+20" + digits[1:]
    if digits.startswith("1") and len(digits) == 10:
        return "+20" + digits
    return digits  # non-Egyptian / partial — kept as bare digits


def last_seven(phone: str) -> str:
    digits = re.sub(r"\D", "", to_western_digits(str(phone or "")))
    return digits[-7:] if len(digits) >= 7 else digits


import math  # noqa: E402  (kept near use for parity readability)


def price_band(price: float) -> int:
    """Bucket price into ±5% log bands (dedupe.ts parity)."""
    if price <= 0:
        return 0
    return int(round(math.log(price) / math.log(1.05)))


def area_band(area: float) -> int:
    """Bucket area to 5 sqm bands (dedupe.ts parity)."""
    return int(round(area / 5.0))


_MULTIPLIER_RE = re.compile(
    r"(\d+(?:[.,]\d+)?)\s*(مليون|مليون|م|م\b|million|m\b|الف|ألف|آلاف|k\b|thousand)?",
    re.IGNORECASE,
)


def parse_price_egp(text: str) -> Optional[float]:
    """Extract a total price in EGP from free Arabic/English text.

    Handles: «3.5 مليون», «٣ مليون», «2M», «8500», «7,200,000»,
    «مليون ونص» is NOT handled (ambiguous) — returns the plain number seen.
    """
    if not text:
        return None
    s = to_western_digits(str(text)).replace("٫", ".").replace(",", "")
    match = re.search(
        r"(\d+(?:\.\d+)?)\s*(مليون|million|m\b)", s, re.IGNORECASE
    )
    if match:
        try:
            return float(match.group(1)) * 1_000_000
        except ValueError:
            return None
    match = re.search(r"(\d+(?:\.\d+)?)\s*(الف|ألف|آلاف|k\b|thousand)", s, re.IGNORECASE)
    if match:
        try:
            return float(match.group(1)) * 1_000
        except ValueError:
            return None
    # Plain integer that looks like a price (>= 4 digits — «150م» areas excluded
    # by the caller).
    match = re.search(r"\b(\d{4,12})\b", s)
    if match:
        try:
            return float(match.group(1))
        except ValueError:
            return None
    return None


_AREA_RE = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:متر|متر مربع|م²|م٢|م\.?مربعة|sqm|m2|sq\.?\s?m)?", re.IGNORECASE)


def parse_area_sqm(text: str) -> Optional[float]:
    """Extract the unit area in sqm («150م», «١٥٠ م٢», «200 sqm»)."""
    if not text:
        return None
    s = to_western_digits(str(text)).replace("٫", ".").replace("²", "2")
    match = re.search(r"(\d+(?:\.\d+)?)\s*(?:م²|م٢|م2|متر|sqm|m2|sq\.?\s?m)", s, re.IGNORECASE)
    if match:
        try:
            return float(match.group(1))
        except ValueError:
            return None
    # «150م» with the Arabic م right after digits.
    match = re.search(r"(\d{2,4})\s*م(?!\d)", s)
    if match:
        try:
            return float(match.group(1))
        except ValueError:
            return None
    return None


UNIT_TYPE_MAP: dict = {
    "شقة": "apartment",
    "شقه": "apartment",
    "apartment": "apartment",
    "flat": "apartment",
    "فيلا": "villa",
    "villa": "villa",
    "تاون هاوس": "townhouse",
    "تاون": "townhouse",
    "townhouse": "townhouse",
    "توين هاوس": "twinhouse",
    "توين": "twinhouse",
    "twinhouse": "twinhouse",
    "دوبلكس": "duplex",
    "duplex": "duplex",
    "بنتهاوس": "penthouse",
    "penthouse": "penthouse",
    "روف": "roof",
    "استوديو": "studio",
    "ستوديو": "studio",
    "studio": "studio",
    "ارض": "land",
    "أرض": "land",
    "land": "land",
    "محل": "shop",
    "مخزن": "warehouse",
    "مقر": "office",
    "اوفيس": "office",
    "office": "office",
    "عيادة": "clinic",
    "clinic": "clinic",
}


def parse_unit_type(text: str) -> Optional[str]:
    """Map free-text unit type mentions to the canonical vocabulary."""
    if not text:
        return None
    s = normalize_text(to_western_digits(str(text)))
    for needle, canonical in UNIT_TYPE_MAP.items():
        if normalize_text(needle) in s:
            return canonical
    return None


DEAL_TYPE_MAP: dict = {
    "للايجار": "rent",
    "للإيجار": "rent",
    "ايجار": "rent",
    "إيجار": "rent",
    "rent": "rent",
    "للبيع": "sale",
    "بيع": "sale",
    "sale": "sale",
    "تمليك": "sale",
    "ريسيل": "resale",
    "resale": "resale",
}


def parse_deal_type(text: str) -> Optional[str]:
    if not text:
        return None
    s = normalize_text(to_western_digits(str(text)))
    for needle, canonical in DEAL_TYPE_MAP.items():
        if normalize_text(needle) in s:
            return canonical
    return None


def contains_any(haystack: str, needles) -> bool:
    """Case/digit-insensitive containment used by the broker/owner gates."""
    if not haystack:
        return False
    hay = to_western_digits(str(haystack)).lower()
    for needle in needles:
        if not needle:
            continue
        if to_western_digits(str(needle)).lower() in hay:
            return True
    return False
