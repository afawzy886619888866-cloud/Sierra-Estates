"""WhatsApp individual-DM owner extraction (groups SKIPPED).

Port of the canonical parsing logic:

  * ``workflows/21-usb-phone-harvester/parse-engine.mjs`` →
    :func:`parse_whatsapp_export`, :func:`parse_posted_date`,
    :func:`is_direct_owner`, :func:`is_client_request`,
    :func:`extract_unit_details` and the verbatim ``GAZETTEER`` /
    clue lists (kept byte-identical to the .mjs so DM evidence fingerprints
    the same on both engines);
  * ``scripts/ops/owners-dm-scan.mjs`` → group detection
    (``GROUP_MARKERS`` + >=3 distinct senders), owner-chat targeting
    (contact name contains «اونر»/«owner» OR unlabelled direct-owner
    evidence), and the EXACT report shape (``updates[]`` / ``newOwners[]``,
    ``owner_phone`` / ``owner_name`` / ``source_chat`` / ``matched_units``)
    consumed by ``POST /api/admin/owners-dm``.

Window: ``HunterConfig.whatsapp_since`` → ``whatsapp_until``
(2026-06-01 → 2026-12-04 by default). Exports are the primary source
(``SIERRA_HUNTER_WA_EXPORTS_DIR``, default ``dm-exports``); an optional
live mode (:func:`scan_openwa`) talks to the OpenWA gateway REST API and
degrades with clear errors when unconfigured. Credentials are NEVER stored
or handled by this code.
"""
from __future__ import annotations

import hashlib
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
import requests

from engines.common.arabic import (
    last_seven,
    normalize_egypt_phone,
    to_western_digits,
)
from engines.common.config import HunterConfig, get_settings
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.common.models import OwnerCandidate

logger = get_logger("hunter.whatsapp")

# ── GAZETTEER (verbatim port of parse-engine.mjs — keys are lowercase) ──────
GAZETTEER: List[Dict[str, Any]] = [
    {"keys": ["ميفيدا", "mivida", "mevida"], "label": "Mivida", "code": "MVD", "zone": "5th Settlement", "lat": 30.007, "lng": 31.589},
    {"keys": ["ماونتن فيو هايد بارك", "ماونتن فيو هيد بارك", "mv hp", "mountain view hyde park"], "label": "Mountain View Hyde Park", "code": "MVH", "zone": "5th Settlement", "lat": 30.008, "lng": 31.645},
    {"keys": ["هايد بارك", "هايدبارك", "hyde park", "hydepark"], "label": "Hyde Park", "code": "HYD", "zone": "5th Settlement", "lat": 30.015, "lng": 31.635},
    {"keys": ["فيفث سكوير", "المراسم", "fifth square", "marasem", "5th square"], "label": "Fifth Square", "code": "FSQ", "zone": "5th Settlement", "lat": 30.025, "lng": 31.578},
    {"keys": ["بالم هيلز", "palm hills", "palm hills new cairo", "pk1", "pk2"], "label": "Palm Hills New Cairo", "code": "PLM", "zone": "5th Settlement", "lat": 30.012, "lng": 31.615},
    {"keys": ["مدينتي", "madinaty"], "label": "Madinaty", "code": "MAD", "zone": "Madinaty", "lat": 30.101, "lng": 31.664},
    {"keys": ["الرحاب", "rehab", "al rehab"], "label": "Al Rehab", "code": "RHB", "zone": "Al Rehab", "lat": 30.058, "lng": 31.514},
    {"keys": ["بيت الوطن", "بيت وطن", "beit el watan", "beit watan"], "label": "Beit El Watan", "code": "BTW", "zone": "Beit El Watan", "lat": 30.045, "lng": 31.585},
    {"keys": ["ايست تاون", "ايستاون", "eastown"], "label": "Eastown Sodic", "code": "EST", "zone": "5th Settlement", "lat": 30.018, "lng": 31.505},
    {"keys": ["فيليت", "villette"], "label": "Villette Sodic", "code": "VIL", "zone": "5th Settlement", "lat": 30.010, "lng": 31.555},
    {"keys": ["سراي", "sarai"], "label": "Sarai", "code": "SAR", "zone": "Suez Road", "lat": 30.085, "lng": 31.695},
    {"keys": ["البروج", "al burouj", "burouj"], "label": "Al Burouj", "code": "BUR", "zone": "Suez Road", "lat": 30.155, "lng": 31.725},
    {"keys": ["سوان ليك", "swan lake", "swanlake"], "label": "Swan Lake", "code": "SWN", "zone": "1st Settlement", "lat": 30.052, "lng": 31.475},
    {"keys": ["اوريانا", "oriana"], "label": "Oriana", "code": "ORI", "zone": "Cairo Festival City", "lat": 30.028, "lng": 31.408},
    {"keys": ["كايرو فيستيفال", "cfc", "cairo festival city"], "label": "Cairo Festival City", "code": "CFC", "zone": "5th Settlement", "lat": 30.030, "lng": 31.405},
    {"keys": ["ووتر واي", "waterway", "the waterway"], "label": "The Waterway", "code": "WTW", "zone": "Northern 90", "lat": 30.042, "lng": 31.508},
    {"keys": ["ازار", "azzar"], "label": "Azzar", "code": "AZR", "zone": "Golden Square", "lat": 30.035, "lng": 31.565},
    {"keys": ["النرجس", "narges"], "label": "Al Narges", "code": "NRG", "zone": "5th Settlement", "lat": 30.005, "lng": 31.475},
    {"keys": ["الياسمين", "yasmeen"], "label": "Al Yasmeen", "code": "YSM", "zone": "1st Settlement", "lat": 30.045, "lng": 31.465},
    {"keys": ["البنفسج", "banafsaj"], "label": "Al Banafsaj", "code": "BNF", "zone": "1st Settlement", "lat": 30.055, "lng": 31.485},
    {"keys": ["the address", "ذا ادرس", "الادرس"], "label": "The Address", "code": "ADR", "zone": "5th Settlement", "lat": 30.022, "lng": 31.488},
    {"keys": ["lake view", "lake view residence", "ليك فيو"], "label": "Lake View Residence", "code": "LKV", "zone": "Golden Square", "lat": 30.019, "lng": 31.535},
    {"keys": ["ميدتاون", "midtown", "mid town"], "label": "Midtown", "code": "MDT", "zone": "5th Settlement", "lat": 30.023, "lng": 31.512},
    {"keys": ["ازاد", "azad"], "label": "Azad", "code": "AZD", "zone": "5th Settlement", "lat": 30.021, "lng": 31.520},
    {"keys": ["سيلفر بالم", "silver palm"], "label": "Silver Palm", "code": "SLV", "zone": "5th Settlement", "lat": 30.018, "lng": 31.525},
    {"keys": ["ليلة", "layla", "laila"], "label": "Layla Compound", "code": "LYL", "zone": "5th Settlement", "lat": 30.022, "lng": 31.530},
]

PHONE_REGEX = re.compile(r"(?:\+?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}")
ATTACH_REGEX = re.compile(
    r"([A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))\s*\((?:file attached|ملف مرفق)\)", re.I
)

# Verbatim clue lists from parse-engine.mjs (do NOT edit — DM evidence must
# fingerprint identically to the JS harvester).
OWNER_CLUES: List[str] = [
    "من المالك مباشرة", "من المالك مباشر", "من المالك", "أنا المالك", "انا المالك",
    "المالك مباشر", "المالك نفسه", "صاحب الشقة", "صاحب الوحدة", "صاحب العقار",
    "مالك الوحدة", "مالك الشقة", "صاحب الشأن", "direct owner", "from owner",
    "by owner", "direct from owner", "owner directly", "fsbo",
]

REQUEST_CLUES: List[str] = [
    "مطلوب للشراء", "مطلوب للايجار", "مطلوب للإيجار", "مطلوب فورا", "مطلوب فوراً",
    "مطلوب كود", "طلب عميل", "مطلوب شقة", "مطلوب فيلا", "مطلوب دوبلكس",
    "مطلوب تاون", "مطلوب توين", "مطلوب ستوديو", "مطلوب ارض", "مطلوب مقر",
    "مطلوب صيدلية", "مطلوب محل", "مطلوب من المالك", "محتاج شقة", "محتاج فيلا",
    "محتاجه ضروري", "محتاج ضروري", "محتاجه", "محتاج", "زبون جاهز", "معايا مشتري",
    "looking for", "buyer request", "client request", "urgent request",
]

_REQUEST_PREFIX_RE = re.compile(
    r"^مطلوب\s+(?:شقة|فيلا|دوبلكس|مقر|محل|أرض|ارض|توين|تاون)"
)

# Group system-line markers (verbatim port of owners-dm-scan.mjs).
GROUP_MARKERS: List[re.Pattern[str]] = [
    re.compile(r"created (group|group [\"“])", re.I),
    re.compile(r"changed the (subject|group|description|icon)", re.I),
    re.compile(r"joined via (invite|this group)", re.I),
    re.compile(r"\badded \+?\d{5,}", re.I),
    re.compile(r"\badded [^:]{2,40}\b", re.I),
    re.compile(r"\bleft\b", re.I),
    re.compile(r"\bremoved\b", re.I),
    re.compile(r"\bmade admin", re.I),
    re.compile(r"messages and calls are end-to-end encrypted.*group", re.I),
    re.compile(r" disappearing messages", re.I),
]

_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
_UTC2 = timezone(timedelta(hours=2), name="Cairo+2")


def _pad(n: int) -> str:
    return f"{n:02d}"


# ── date parsing (parse-engine.mjs parsePostedDate) ─────────────────────────
def parse_posted_date(raw: str) -> Optional[Dict[str, Any]]:
    """Standardize a WhatsApp timestamp → {iso, day, readable, timestamp}.

    Faithful port of parse-engine.mjs: DD/MM/YYYY (+12h ص/م), Cairo is
    UTC+2 (``timestamp`` is true UTC ms; ``iso`` keeps the Cairo wall clock
    with a Z suffix exactly like the JS engine so downstream consumers see
    identical strings). Invalid calendar dates return None instead of the
    JS Date-rollover behavior — real exports never carry them.
    """
    if not raw:
        return None
    s = to_western_digits(raw).strip()
    s = re.sub(r"^[\[\s]+|[\]\s\-]+$", "", s)
    s = re.sub(r"[\u202F\u00A0]", " ", s)

    parts = [p for p in re.split(r"[,\s]+", s) if p]
    if len(parts) < 2:
        return None
    date_part, time_part = parts[0], " ".join(parts[1:])

    tokens: List[Optional[int]] = []
    for token in re.split(r"[-/.]", date_part):
        m = re.match(r"\d+", token)
        tokens.append(int(m.group(0)) if m else None)
    if len(tokens) != 3 or any(t is None for t in tokens):
        return None
    t0, t1, t2 = tokens  # type: ignore[misc]

    if t0 > 1000:  # YYYY-MM-DD
        year, month, day = t0, t1, t2
    else:
        year = t2 + 2000 if t2 < 100 else t2
        if t0 > 12:
            day, month = t0, t1
        elif t1 > 12:
            month, day = t0, t1
        else:  # Egyptian WhatsApp locale default: DD/MM/YYYY
            day, month = t0, t1

    m = re.search(r"(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([APap][Mm]|م|ص)?", time_part)
    if not m:
        return None
    hour = int(m.group(1))
    minute = int(m.group(2))
    second = int(m.group(3) or 0)
    ampm = m.group(4).lower() if m.group(4) else None
    if ampm:
        if ("p" in ampm or ampm == "م") and hour < 12:
            hour += 12
        if ("a" in ampm or ampm == "ص") and hour == 12:
            hour = 0

    try:
        cairo_wall = datetime(year, month, day, hour, minute, second, tzinfo=timezone.utc)
    except ValueError:
        return None
    utc_dt = cairo_wall - timedelta(hours=2)  # Cairo = UTC+2
    timestamp = int((utc_dt - _EPOCH).total_seconds() * 1000)

    iso_day = f"{year}-{_pad(month)}-{_pad(day)}"
    iso_time = f"{_pad(hour)}:{_pad(minute)}:{_pad(second)}"
    return {
        "iso": f"{iso_day}T{iso_time}Z",
        "day": iso_day,
        "readable": f"{iso_day} {_pad(hour)}:{_pad(minute)}",
        "timestamp": timestamp,
    }


# ── export parsing (parse-engine.mjs parseWhatsAppExport) ───────────────────
_LINE_RE = re.compile(
    r"^(?:\[?(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}[,\s]+\d{1,2}:\d{2}(?::\d{2})?"
    r"(?:[\s\u202F\u00A0]*[APap][Mm]|[\s\u202F\u00A0]*[مص])?)\]?[\s\-:]+)"
    r"([^:]+?):\s*(.*)$"
)


def parse_whatsapp_export(text: str) -> List[Dict[str, str]]:
    """Chat export text → [{timestamp_raw, sender, text}] with multiline
    continuation (lines without a timestamp join the previous message)."""
    if not text:
        return []
    cleaned = re.sub(r"[\u200E\u200F\u202A-\u202E\uFEFF]", "", text)
    messages: List[Dict[str, str]] = []
    current: Optional[Dict[str, str]] = None
    for line in cleaned.splitlines():
        m = _LINE_RE.match(line)
        if m:
            if current:
                messages.append(current)
            current = {
                "timestamp_raw": re.sub(r"[\u202F\u00A0]", " ", m.group(1)).strip(),
                "sender": m.group(2).strip(),
                "text": m.group(3),
            }
        elif current is not None:
            current["text"] += "\n" + line
    if current:
        messages.append(current)
    return messages


# ── advertiser classification (verbatim clue lists) ─────────────────────────
def is_client_request(text: str) -> bool:
    """True when the message is a buyer/client REQUEST, not an available unit."""
    lower = to_western_digits(text or "").lower()
    for clue in REQUEST_CLUES:
        if clue in lower:
            return True
    return bool(_REQUEST_PREFIX_RE.match(lower))


def is_direct_owner(text: str, sender: str = "") -> bool:
    """Explicit owner evidence per Rule 1 of real-estate-excel-processor."""
    combined = f"{sender or ''} {text or ''}".lower()
    return any(clue in combined for clue in OWNER_CLUES)


# ── unit extraction (parse-engine.mjs extractUnitDetails) ───────────────────
_PRICE_RE_1 = re.compile(
    r"(?:مطلوب|سعر|السعر|اجمالي|إجمالي|بـ|ب|price|total|rent|الايجار|الإيجار)"
    r"\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(مليون|الف|ألف|k|m|egp|جنيه)?",
    re.I,
)
_PRICE_RE_2 = re.compile(r"(\d+(?:[.,]\d+)?)\s*(مليون|الف|ألف|k|m|egp|جنيه)", re.I)
_PRICE_RE_3 = re.compile(r"(\d+)\s*k\b", re.I)
_AREA_RE = re.compile(r"(?:مساحة|مساحه|area)?\s*[:=]?\s*(\d+)\s*(?:متر|م|sqm|m2)", re.I)
_BED_RE = re.compile(r"(\d+)\s*(?:غرف|غرفة|bedrooms|bedroom|beds|bed)", re.I)
_BATH_RE = re.compile(r"(\d+)\s*(?:حمام|حمامات|bathrooms|bathroom|baths|bath)", re.I)


def extract_unit_details(msg: Dict[str, Any], group_name: str = "WhatsApp") -> Optional[Dict[str, Any]]:
    """Message ({timestamp_raw, sender, text}) → structured unit record.

    Faithful port of parse-engine.mjs extractUnitDetails: gazetteer compound
    detection, phone extraction, price parsing (مليون/ألف/k/multiplier
    heuristics incl. the <100 ⇒ millions rule), the 400k sale/rent
    threshold, bedrooms/bathrooms defaults, property-type vocabulary,
    attached-photo markers, and the SE-WA-XXXXXXXX unit code.
    """
    text = msg.get("text") or ""
    if len(text) < 15:
        return None

    western = to_western_digits(text)
    lower = western.lower()
    is_request = is_client_request(western)

    detected_compound = None
    for entry in GAZETTEER:
        if any(key in lower for key in entry["keys"]):
            detected_compound = entry
            break

    phone = None
    phone_match = PHONE_REGEX.search(western)
    if phone_match:
        phone = normalize_egypt_phone(phone_match.group(0))
    elif PHONE_REGEX.search(msg.get("sender") or ""):
        phone = normalize_egypt_phone(msg["sender"])

    price = 0
    price_match = _PRICE_RE_1.search(western) or _PRICE_RE_2.search(western) or _PRICE_RE_3.search(western)
    if price_match:
        try:
            num = float(price_match.group(1).replace(",", "")) or 0
        except ValueError:
            num = 0
        unit = (price_match.group(2) or "").lower()
        if "مليون" in unit or unit == "m":
            num *= 1_000_000
        elif "الف" in unit or "ألف" in unit or unit == "k" or "k" in price_match.group(0).lower():
            num *= 1_000
        elif 0 < num < 100:
            num *= 1_000_000
        price = round(num)

    deal_type = "Sale"
    is_explicit_rent = any(
        marker in lower
        for marker in ("ايجار", "إيجار", "للايجار", "للإيجار", "rent")
    )
    if price > 400_000:
        deal_type = "Sale"
    elif price > 0:
        deal_type = "Rent"
    elif is_explicit_rent:
        deal_type = "Rent"

    area = None
    area_match = _AREA_RE.search(western)
    if area_match:
        area = int(area_match.group(1))

    bedrooms = 3
    bed_match = _BED_RE.search(western)
    if bed_match:
        bedrooms = int(bed_match.group(1))

    bathrooms = 2
    bath_match = _BATH_RE.search(western)
    if bath_match:
        bathrooms = int(bath_match.group(1))

    prop_type = "Apartment"
    if "فيلا مستقلة" in lower or "فيلا ستاند الون" in lower or "ستاند الون" in lower or "فيلا" in lower:
        prop_type = "Standalone Villa"
    elif "توين هاوس" in lower or "توين" in lower:
        prop_type = "Twin House"
    elif "تاون هاوس" in lower or "تاون" in lower:
        prop_type = "Townhouse"
    elif "بنتهاوس" in lower or "روف" in lower:
        prop_type = "Penthouse"
    elif "دوبلكس" in lower:
        prop_type = "Duplex"

    photos1 = [m.group(1).strip() for m in re.finditer(r"<(?:attached|ملف مرفق):\s*([^>]+)>", text, re.I)]
    photos2 = [m.group(1).strip() for m in ATTACH_REGEX.finditer(text)]
    attached_photos = [
        f for f in dict.fromkeys(photos1 + photos2)
        if re.search(r"\.(jpg|jpeg|png|webp)$", f, re.I)
    ]

    parsed_date = parse_posted_date(msg.get("timestamp_raw") or "") or {
        "iso": datetime.now(timezone.utc).isoformat(),
        "day": datetime.now(timezone.utc).date().isoformat(),
        "readable": datetime.now(timezone.utc).isoformat()[:16].replace("T", " "),
        "timestamp": int(datetime.now(timezone.utc).timestamp() * 1000),
    }

    advertiser = "Direct Owner" if is_direct_owner(western, msg.get("sender") or "") else "Broker"
    phone_last7 = last_seven(phone or "")

    hash_key = (
        f"{detected_compound['label'] if detected_compound else 'New Cairo'}"
        f"|{area if area else ''}|{price if price else ''}"
        f"|{phone_last7 or msg.get('sender') or ''}"
    )
    dupe_hash = hashlib.sha256(hash_key.encode("utf-8")).hexdigest()[:16]

    return {
        "unitCode": f"SE-WA-{dupe_hash[:8].upper()}",
        "postedDate": parsed_date["readable"],
        "postedDay": parsed_date["day"],
        "postedIso": parsed_date["iso"],
        "timestampMs": parsed_date["timestamp"],
        "isRequest": is_request,
        "advertiser": advertiser,
        "senderName": msg.get("sender", ""),
        "phoneNormalized": phone,
        "phoneLast7": phone_last7,
        "compound": detected_compound["label"] if detected_compound else "New Cairo",
        "compoundCode": detected_compound["code"] if detected_compound else "NC",
        "zone": detected_compound["zone"] if detected_compound else "5th Settlement",
        "lat": detected_compound["lat"] if detected_compound else 30.03,
        "lng": detected_compound["lng"] if detected_compound else 31.47,
        "propertyType": prop_type,
        "dealType": deal_type,
        "priceEgp": price,
        "areaSqm": area,
        "bedrooms": bedrooms,
        "bathrooms": bathrooms,
        "photosCount": len(attached_photos),
        "attachedPhotos": attached_photos,
        "sourceGroup": group_name,
        "rawText": text.strip(),
        "dupeHash": dupe_hash,
    }


# ── group / targeting detection (owners-dm-scan.mjs) ────────────────────────
def detect_group(messages: List[Dict[str, str]]) -> bool:
    """A chat is a group when >=1 group system marker fires OR >=3 senders."""
    senders = {m["sender"] for m in messages if m.get("sender")}
    has_marker = any(
        marker.search(m.get("text") or "")
        for m in messages
        for marker in GROUP_MARKERS
    )
    return has_marker or len(senders) >= 3


def chat_name_looks_owner(name: str) -> bool:
    n = to_western_digits(str(name or "")).lower()
    return "اونر" in n or re.search(r"\bowner\b|owner", str(name or ""), re.I) is not None


def extract_phones_from_text(text: str) -> List[str]:
    out = []
    for m in re.finditer(r"(?:\+?00?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}", str(text or "")):
        out.append(m.group(0))
    return out


def canonical_phone(raw: str) -> Optional[str]:
    if not raw:
        return None
    p = normalize_egypt_phone(raw)
    return p if re.fullmatch(r"\+201[0125]\d{8}", p) else None


def local_display(e164: Optional[str]) -> Optional[str]:
    return f"0{e164[3:]}" if e164 else None


def phone_from_name(name: str) -> Optional[str]:
    matches = extract_phones_from_text(str(name or ""))
    return canonical_phone(matches[0]) if matches else None


def _window_bounds(since: str, until: str) -> Tuple[int, int]:
    start = datetime.fromisoformat(f"{since}T00:00:00+00:00")
    end = datetime.fromisoformat(f"{until}T23:59:59+00:00")
    return (
        int((start - _EPOCH).total_seconds() * 1000),
        int((end - _EPOCH).total_seconds() * 1000),
    )


# ── per-chat scan (owners-dm-scan.mjs scanChat) ─────────────────────────────
def scan_chat(chat_name: str, text: str, since: str, until: str) -> Dict[str, Any]:
    """Scan ONE chat export → targeted record or skip record.

    Keys mirror scripts/ops/owners-dm-scan.mjs exactly so the report is
    byte-compatible with POST /api/admin/owners-dm. Private keys (leading
    underscore) carry extra evidence for the Python pipeline and are
    stripped before the report is emitted.
    """
    messages = parse_whatsapp_export(text)
    if not messages:
        return {"chatName": chat_name, "skipped": "empty-or-unparseable"}
    if detect_group(messages):
        return {"chatName": chat_name, "skipped": "group"}

    ws, we = _window_bounds(since, until)
    in_window = []
    for m in messages:
        d = parse_posted_date(m["timestamp_raw"])
        if d and ws <= d["timestamp"] <= we:
            in_window.append(m)
    if not in_window:
        return {"chatName": chat_name, "skipped": "no-messages-in-window"}

    named_owner = chat_name_looks_owner(chat_name)
    unlabelled_owner = not named_owner and any(
        is_direct_owner(m["text"], m["sender"]) for m in in_window
    )
    if not named_owner and not unlabelled_owner:
        return {"chatName": chat_name, "skipped": "not-an-owner-chat"}

    # Owner phone: chat name first, then senders, then bodies.
    phone: Optional[str] = phone_from_name(chat_name)
    if not phone:
        for m in in_window:
            phone = canonical_phone(m["sender"]) or phone_from_name(m["sender"])
            if phone:
                break
    if not phone:
        for m in in_window:
            found = [p for p in (canonical_phone(x) for x in extract_phones_from_text(m["text"])) if p]
            if found:
                phone = found[0]
                break

    # Latest unit evidence in window (newest first wins for "current" state).
    owner_texts = [m for m in in_window if not is_client_request(m["text"])]
    unit: Optional[Dict[str, Any]] = None
    last_owner_text = ""
    for m in reversed(owner_texts):
        details = extract_unit_details(m, chat_name)
        if details and ((details.get("priceEgp") or 0) > 0 or (details.get("areaSqm") or 0) > 0):
            unit = details
            last_owner_text = details.get("rawText") or m["text"]
            phone = phone or canonical_phone(details.get("phoneNormalized") or "")
            break

    dates = sorted(
        d["day"]
        for d in (parse_posted_date(m["timestamp_raw"]) for m in in_window)
        if d
    )
    owner_name = (
        re.sub(
            r"[_+]?0?1[0125]\d{8}",
            "",
            re.sub(r"\.txt$", "", chat_name, flags=re.I),
        ).strip()
        or None
    )
    return {
        "chatName": chat_name,
        "targeted": True,
        "targeting": "name-اونر/owner" if named_owner else "unlabelled-direct-owner",
        "ownerPhoneE164": phone,
        "ownerPhoneLocal": local_display(phone),
        "ownerName": owner_name,
        "firstMessageDate": dates[0] if dates else None,
        "lastMessageDate": dates[-1] if dates else None,
        "messageCountInWindow": len(in_window),
        "lastUnitEvidence": {
            "unit_code": unit.get("unitCode"),
            "compound": unit.get("compound"),
            "property_type": unit.get("propertyType"),
            "dealType": unit.get("dealType"),
            "priceEgp": unit.get("priceEgp"),
            "areaSqm": unit.get("areaSqm"),
            "bedrooms": unit.get("bedrooms"),
        }
        if unit
        else None,
        # Private extras (stripped in build_report):
        "_last_owner_text": last_owner_text,
    }


# ── directory scan ──────────────────────────────────────────────────────────
@dataclass
class ScanOutcome:
    """Everything one exports-directory scan produced."""

    records: List[Dict[str, Any]] = field(default_factory=list)
    candidates: List[OwnerCandidate] = field(default_factory=list)
    groups_skipped: int = 0
    skipped_other: int = 0
    since: str = ""
    until: str = ""


def _candidate_from_record(record: Dict[str, Any]) -> OwnerCandidate:
    phone = record.get("ownerPhoneE164") or record.get("ownerPhoneLocal") or ""
    first = record.get("firstMessageDate")
    last = record.get("lastMessageDate")
    return OwnerCandidate(
        name=record.get("ownerName") or record.get("chatName", ""),
        phone_raw=phone,
        chat_name=record.get("chatName", ""),
        source="whatsapp",
        message_text=str(record.get("_last_owner_text") or ""),
        first_seen=datetime.fromisoformat(f"{first}T00:00:00+00:00") if first else None,
        last_seen=datetime.fromisoformat(f"{last}T00:00:00+00:00") if last else None,
        evidence={
            "targeting": record.get("targeting"),
            "owner_phone_e164": record.get("ownerPhoneE164"),
            "last_unit_evidence": record.get("lastUnitEvidence"),
            "message_count_in_window": record.get("messageCountInWindow"),
        },
    )


def scan_dir(dir_path: str | Path, since: Optional[str] = None, until: Optional[str] = None) -> ScanOutcome:
    """Scan every ``*.txt`` export in a directory (UTF-8, errors replaced)."""
    config: HunterConfig = get_settings().hunter
    since = since or config.whatsapp_since
    until = until or config.whatsapp_until
    directory = Path(dir_path)
    outcome = ScanOutcome(since=since, until=until)
    if not directory.is_dir():
        outcome.records = []
        return outcome
    for path in sorted(directory.glob("*.txt")):
        text = path.read_text(encoding="utf-8", errors="replace")
        record = scan_chat(path.name, text, since, until)
        if record.get("skipped") == "group":
            outcome.groups_skipped += 1
        elif record.get("skipped"):
            outcome.skipped_other += 1
        else:
            outcome.candidates.append(_candidate_from_record(record))
        outcome.records.append(record)
    return outcome


def scan_exports(
    dir_path: str | Path,
    since: Optional[str] = None,
    until: Optional[str] = None,
) -> List[OwnerCandidate]:
    """Owner candidates from all individual owner chats in a directory."""
    return scan_dir(dir_path, since, until).candidates


# ── report building (owners-dm-scan.mjs buildPlan + writeReport shape) ─────
def _strip_private(record: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in record.items() if not k.startswith("_")}


def build_plan(
    records: List[Dict[str, Any]], inventory: Optional[List[Dict[str, Any]]] = None
) -> Dict[str, List[Dict[str, Any]]]:
    """Match targeted chats against inventory rows by normalized phone →
    {updates, newOwners} in the exact /api/admin/owners-dm shape."""
    inventory = inventory or []
    inv_by_phone: Dict[str, List[Dict[str, Any]]] = {}
    for row in inventory:
        p = canonical_phone(
            str(row.get("owner_phone") or row.get("phone") or row.get("ownerPhone") or "")
        )
        if not p:
            continue
        inv_by_phone.setdefault(p, []).append(
            {
                "unit_code": row.get("unit_code") or row.get("code") or row.get("unitCode"),
                "status": row.get("status") or row.get("listing_status") or row.get("listingStatus"),
                "compound": row.get("compound") or row.get("canonical_compound"),
            }
        )

    updates: List[Dict[str, Any]] = []
    new_owners: List[Dict[str, Any]] = []
    for chat in records:
        if not chat.get("targeted"):
            continue
        phone = chat.get("ownerPhoneE164")
        matched = inv_by_phone.get(phone, []) if phone else []
        evidence = chat.get("lastUnitEvidence") or {}
        if matched:
            updates.append(
                {
                    "owner_phone": phone,
                    "owner_phone_local": chat.get("ownerPhoneLocal"),
                    "owner_name": chat.get("ownerName"),
                    "source_chat": chat.get("chatName"),
                    "targeting": chat.get("targeting"),
                    "last_message_date": chat.get("lastMessageDate"),
                    "last_unit_evidence": evidence or None,
                    "matched_units": matched,
                    "action": "update_unit_status",
                    "sheet_row_update": {
                        "tab": "Master_Inventory",
                        "key_column": "Unit_Code",
                        "row_keys": [u["unit_code"] for u in matched if u["unit_code"]],
                        "columns": {
                            "Contact_Status": "Owner DM re-verified",
                            "Listing_Status": "Available (owner reconfirmed)",
                        },
                    },
                }
            )
        else:
            local = chat.get("ownerPhoneLocal")
            new_owners.append(
                {
                    "owner_phone": phone,
                    "owner_phone_local": local,
                    "owner_name": chat.get("ownerName")
                    or (f"مالك {local}" if local else "مالك جديد"),
                    "source_chat": chat.get("chatName"),
                    "targeting": chat.get("targeting"),
                    "last_message_date": chat.get("lastMessageDate"),
                    "last_unit_evidence": evidence or None,
                    "action": "new_owner",
                    "sheet_row_append": {
                        "tab": "Owners Master",
                        "values": {
                            "Owner_Phone": phone or "",
                            "Owner_Name": chat.get("ownerName") or "",
                            "Source_Chat": chat.get("chatName"),
                            "Last_DM_Date": chat.get("lastMessageDate") or "",
                            "Status": "مالك جديد",
                            "Unit_Hint": evidence.get("compound") or "",
                            "Notes": (
                                f"{evidence.get('dealType') or ''} "
                                f"{evidence.get('priceEgp') or ''} EGP "
                                f"{evidence.get('areaSqm') or ''}m²"
                            ).strip()
                            if evidence
                            else "",
                        },
                    },
                }
            )
    return {"updates": updates, "newOwners": new_owners}


def build_report(
    outcome: ScanOutcome,
    inventory: Optional[List[Dict[str, Any]]] = None,
    *,
    mode: str = "dry-run (READ-ONLY — apply via POST /api/admin/owners-dm)",
) -> Dict[str, Any]:
    """Full owners-dm report — byte-compatible with the .mjs tool output so
    the existing /api/admin/owners-dm apply path can consume it unchanged."""
    plan = build_plan(outcome.records, inventory)
    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "window": {"from": outcome.since, "to": outcome.until},
        "mode": mode,
        "chatsScanned": len(outcome.records),
        "groupsSkipped": outcome.groups_skipped,
        "chatsSkippedOther": outcome.skipped_other,
        "ownersTargeted": len(plan["updates"]) + len(plan["newOwners"]),
        "scannedChats": [_strip_private(r) for r in outcome.records],
        "plan": plan,
    }


# ── optional live mode: OpenWA gateway (best-effort thin client) ────────────
class OpenWaError(RuntimeError):
    """Raised when the OpenWA gateway is unconfigured/unreachable — the
    exports path stays the primary source, so this is never fatal."""


class OpenWaClient:
    """Thin REST client for the local OpenWA gateway.

    Live contract (see workflows/lib/gateway-client.js): base
    ``WHATSAPP_API_URL`` (e.g. http://127.0.0.1:2785), auth via
    ``X-API-Key`` (env ``WHATSAPP_API_KEY``), session id via
    ``OPENWA_SESSION_ID`` (the registry resolves UUIDs only). The
    chat/message read endpoints below are best-effort: the gateway is an
    internal service whose shapes vary by deployment, so every response is
    parsed defensively and any mismatch raises :class:`OpenWaError` with a
    clear message instead of returning garbage.
    """

    def __init__(
        self,
        base_url: Optional[str] = None,
        api_key: Optional[str] = None,
        session_id: Optional[str] = None,
        timeout: float = 30.0,
        http: Optional[Any] = None,
    ) -> None:
        config: HunterConfig = get_settings().hunter
        self.base_url = (base_url or config.whatsapp_api_url or "").rstrip("/")
        self.api_key = api_key or os.environ.get(config.whatsapp_api_key_env, "")
        self.session_id = session_id or os.environ.get("OPENWA_SESSION_ID", "")
        self.timeout = timeout
        self._http = http or requests
        if not self.base_url:
            raise OpenWaError(
                "WHATSAPP_API_URL is not configured — live WhatsApp mode "
                "unavailable (exports dir stays primary: SIERRA_HUNTER_WA_EXPORTS_DIR)"
            )
        if not self.session_id:
            raise OpenWaError("OPENWA_SESSION_ID is not configured")
        if not self.api_key:
            raise OpenWaError(
                "WHATSAPP_API_KEY is not configured (refusing unauthenticated calls)"
            )

    def _get(self, path: str, params: Optional[Dict[str, Any]] = None) -> Any:
        url = f"{self.base_url}{path}"
        headers = {"X-API-Key": self.api_key, "Accept": "application/json"}
        try:
            resp = self._http.get(url, headers=headers, params=params, timeout=self.timeout)
        except Exception as exc:  # noqa: BLE001 — transport errors → clear error
            raise OpenWaError(f"OpenWA gateway unreachable ({url}): {exc}") from exc
        if resp.status_code >= 400:
            raise OpenWaError(f"OpenWA {path} -> HTTP {resp.status_code}")
        try:
            return resp.json() if resp.text else None
        except ValueError as exc:
            raise OpenWaError(f"OpenWA {path} returned non-JSON payload") from exc

    def _extract_list(self, payload: Any, *keys: str) -> List[Dict[str, Any]]:
        """Pull a list of dicts out of a gateway response regardless of the
        wrapper shape ({data: [...]}, {chats: [...]}, bare list, …)."""
        if isinstance(payload, list):
            return [x for x in payload if isinstance(x, dict)]
        if isinstance(payload, dict):
            for key in keys:
                value = payload.get(key)
                if isinstance(value, list):
                    return [x for x in value if isinstance(x, dict)]
            # last resort: first list-of-dicts value anywhere shallow
            for value in payload.values():
                if isinstance(value, list) and all(isinstance(x, dict) for x in value):
                    return value
        raise OpenWaError(f"OpenWA response shape not recognized: {list(payload)[:5] if isinstance(payload, dict) else type(payload)}")

    def chats(self) -> List[Dict[str, Any]]:
        payload = self._get(f"/api/sessions/{self.session_id}/chats")
        return self._extract_list(payload, "data", "chats")

    def messages(self, chat_id: str, limit: int = 100, max_pages: int = 20) -> List[Dict[str, Any]]:
        """Messages for one chat with a pagination guard (max pages × limit
        per chat — a runaway loop must never hammer the gateway)."""
        all_messages: List[Dict[str, Any]] = []
        for page in range(1, max_pages + 1):
            payload = self._get(
                f"/api/sessions/{self.session_id}/chats/{chat_id}/messages",
                params={"limit": limit, "page": page},
            )
            batch = self._extract_list(payload, "data", "messages")
            if not batch:
                break
            all_messages.extend(batch)
            if len(batch) < limit:
                break
        return all_messages


def _openwa_chat_id(chat: Dict[str, Any]) -> str:
    for key in ("chatId", "id", "chat_id"):
        value = chat.get(key)
        if isinstance(value, dict):
            value = value.get("_serialized") or value.get("user")
        if isinstance(value, str) and value:
            return value
    return ""


def _openwa_message_line(msg: Dict[str, Any]) -> Optional[str]:
    """Gateway message → WhatsApp-export line format so scan_chat can parse
    it with the SAME code path as exports (one parser, zero drift)."""
    ts = None
    for key in ("timestamp", "t", "ts"):
        value = msg.get(key)
        if isinstance(value, (int, float)) and value > 0:
            ts = float(value)
            break
    text = None
    for key in ("body", "content", "text"):
        if isinstance(msg.get(key), str):
            text = msg[key]
            break
    if ts is None or text is None:
        return None
    seconds = ts / 1000 if ts > 10_000_000_000 else ts
    wall = datetime.fromtimestamp(seconds, tz=timezone.utc).astimezone(_UTC2)
    sender = str(msg.get("senderName") or msg.get("from") or msg.get("sender") or "unknown")
    return f"{wall.day}/{wall.month}/{wall.year % 100}, {wall.hour}:{wall.minute:02d} - {sender}: {text}"


def scan_openwa(
    since: Optional[str] = None,
    until: Optional[str] = None,
    client: Optional[OpenWaClient] = None,
) -> ScanOutcome:
    """Live mode: individual chats only (``@c.us`` — groups ``@g.us`` skipped),
    messages re-checked against the same window/targeting as exports."""
    config: HunterConfig = get_settings().hunter
    since = since or config.whatsapp_since
    until = until or config.whatsapp_until
    wa = client or OpenWaClient()
    outcome = ScanOutcome(since=since, until=until)
    chats = wa.chats()
    for chat in chats:
        chat_id = _openwa_chat_id(chat)
        if not chat_id:
            continue
        if chat_id.endswith("@g.us"):  # groups are ALWAYS skipped
            outcome.groups_skipped += 1
            continue
        if not chat_id.endswith("@c.us"):
            continue
        try:
            messages = wa.messages(chat_id)
        except OpenWaError as exc:
            logger.warning("OpenWA messages failed for %s: %s", mask_phone_in_text(chat_id), exc)
            outcome.skipped_other += 1
            continue
        lines = [line for line in (_openwa_message_line(m) for m in messages) if line]
        chat_name = str(chat.get("name") or chat.get("pushName") or chat_id)
        record = scan_chat(f"{chat_name}.txt", "\n".join(lines), since, until)
        if record.get("skipped") == "group":
            outcome.groups_skipped += 1
        elif record.get("skipped"):
            outcome.skipped_other += 1
        else:
            outcome.candidates.append(_candidate_from_record(record))
        outcome.records.append(record)
    return outcome
