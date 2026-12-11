"""Two-stage broker filter — rule/history gate, then AI owner classification.

RECONSTRUCTION NOTE (2026-12-05): the original ``engines/hunter/core/``
package was silently dropped from the repo by the root ``.gitignore``
``core`` pattern (core-dump rule) during the 2026-12-04 engines push —
``run.py`` and every adapter imported it, so a fresh clone could not run the
hunter at all. This module is rebuilt to the EXACT contract pinned by
``engines/tests/test_broker_filter.py`` and the adapters' imports
(``extract_compound`` / ``parse_floor`` / ``parse_finishing``).

Stage 1 — ``passes_rule_gate``: broker keywords (the owner-directed Arabic
phrases «عمولة / تواصل مع شركتنا / متاح لدينا وحدات أخرى» plus unambiguous
brokerage self-identifications, English included) checked against text AND
sender name, then the history gate: more than ``max_units`` distinct units
spread across more than one compound inside ``history_days`` ⇒ broker
pattern. Deliberately narrow — a false "broker" silently drops a real owner
(same compound many units = owner liquidating a portfolio ⇒ passes).

Stage 2 — classifier: ``HeuristicClassifier`` (offline, always available) or
``LlmClassifier`` (DeepSeek / OpenAI-compatible chat-completions). Both emit
``Classification`` (models.py): owner_confidence 0–100, is_owner vs the
``owner_min_confidence`` threshold, parsed fields (compound / unit_type /
area_sqm / price / floor / finishing / payment_terms) and human-checkable
reasons. Phones are masked BEFORE any text leaves the machine for an LLM
call (``mask_phones_in_llm_calls`` doctrine).
"""
from __future__ import annotations

import json
import random
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests

from engines.common.arabic import (
    BROKER_KEYWORDS,
    contains_any,
    normalize_text,
    parse_area_sqm,
    parse_price_egp,
    parse_unit_type,
    to_western_digits,
)
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.common.models import Classification

logger = get_logger("hunter.broker_filter")

DEFAULT_MIN_CONFIDENCE = 55


# ── compound gazetteer (bilingual, New Cairo / Fifth Settlement focus) ──────
# Normalized alias → canonical display name. Used by extract_compound() and
# the stage-2 field parser; adapters import it for listing normalization.
_COMPOUND_ALIASES: Dict[str, str] = {
    "mivida": "Mivida",
    "ميفيدا": "Mivida",
    "hyde park": "Hyde Park",
    "هايد بارك": "Hyde Park",
    "hydepark": "Hyde Park",
    "katameya dunes": "Katameya Dunes",
    "قطامية ديونز": "Katameya Dunes",
    "قطاميه ديونز": "Katameya Dunes",
    "mountain view i city": "Mountain View iCity",
    "ماونتن فيو اي سيتي": "Mountain View iCity",
    "ماونتن فيو آي سيتي": "Mountain View iCity",
    "mountain view": "Mountain View",
    "ماونتن فيو": "Mountain View",
    "madinaty": "Madinaty",
    "مدينتي": "Madinaty",
    "الرحاب": "Rehab",
    "rehab": "Rehab",
    "mostakbal city": "Mostakbal City",
    "المستقبل سيتي": "Mostakbal City",
    "تينا": "Tena",
    "andalus": "Andalus",
    "الأندلس": "Andalus",
    "الاندلس": "Andalus",
    "بنفسج": "Banafsg",
    "لاكويلا": "L'Aquila",
    "ايست تاون": "East Town",
    "east town": "East Town",
    "ويست تاون": "West Town",
    "west town": "West Town",
    "ميد تاون": "Mid Town",
    "mid town": "Mid Town",
    "the village": "The Village",
    "ذ فيلدج": "The Village",
    "the vales": "The Vales",
    "ذا فيلز": "The Vales",
    "فيليانو": "Villiano",
    "بالما": "Palma",
    "مقصود": "Maqsad",
    "كيان": "Kayan",
    "سراي": "Sarai",
    "سراى": "Sarai",
    "بلوكا": "Bloca",
    "جايد": "Jayd",
    "بروكفيلد": "Brookfield",
    "تلال": "Telal",
    "رويال سيتي": "Royal City",
    "جولد سيتي": "Gold City",
    "صن كابيتال": "Sun Capital",
    "ستون بارك": "Stone Park",
    "ليك فيو": "Lake View",
    "ذي استيتس": "The Estates",
    "بيلفي": "Bellevie",
    "ماي فاين": "My Vine",
}
# Pre-normalize the keys ONCE (normalize_text parity with search input).
_GAZETTEER: Dict[str, str] = {
    normalize_text(alias): canonical
    for alias, canonical in _COMPOUND_ALIASES.items()
    if normalize_text(alias)
}
# Longest-first so «ماونتن فيو اي سيتي» wins over «ماونتن فيو».
_GAZETTEER_ORDER: List[str] = sorted(_GAZETTEER.keys(), key=len, reverse=True)


def extract_compound(text: str) -> Optional[str]:
    """Extract a known compound name from free text (bilingual gazetteer).

    Returns the canonical English display name (e.g. «ميفيدا» → ``Mivida``)
    or ``None`` when no known compound appears (§21: never invented).
    """
    if not text:
        return None
    hay = normalize_text(to_western_digits(str(text)))
    for alias in _GAZETTEER_ORDER:
        if alias in hay:
            return _GAZETTEER[alias]
    return None


# ── floor / finishing / payment parsing (stage-2 fields) ────────────────────
_FLOOR_GROUND_RE = re.compile(
    r"(الدور\s+الأرضي|الدور\s+الارضي|دور\s+أرضي|دور\s+ارضي|أرضي|ارضي|ground\s*floor)", re.IGNORECASE
)
_FLOOR_TOP_RE = re.compile(r"(الدور\s+الأخير|الدور\s+الاخير|آخر\s+دور|اخر\s+دور|top\s*floor|roof)", re.IGNORECASE)
_FLOOR_AR_RE = re.compile(r"الدور\s+(ال\w+)")
_FLOOR_NUM_AR_RE = re.compile(r"الدور\s+(\d+)")
_FLOOR_NUM_EN_RE = re.compile(r"(?:floor|flr)\s*[#\-:]?\s*(\d+)|(\d+)\s*(?:st|nd|rd|th)\s+floor", re.IGNORECASE)

_FLOOR_ORDINALS: Dict[str, str] = {
    "الاول": "1",
    "الأول": "1",
    "الثاني": "2",
    "الثانى": "2",
    "الثالث": "3",
    "الرابع": "4",
    "الخامس": "5",
    "السادس": "6",
    "السابع": "7",
    "الثامن": "8",
    "التاسع": "9",
    "العاشر": "10",
}

_FINISHING_PATTERNS: Tuple[Tuple[str, str], ...] = (
    (("تشطيب كامل", "كامل التشطيب", "تشطيب فاخر", "fully finished"), "fully_finished"),
    (("نصف تشطيب", "semi finished", "semi-finished", "على المحارة", "على المحاره"), "semi_finished"),
    (("بدون تشطيب", "على الطوب", "core and shell", "core & shell", "not finished"), "core_and_shell"),
)

_PAYMENT_PATTERNS: Tuple[Tuple[str, str], ...] = (
    (("كاش", "cash", "نقدا", "نقداً"), "cash"),
    (("تقسيط", "تقسيطات", "أقساط", "اقساط", "قسط", "installment", "installments"), "installments"),
    (("تمويل بنكي", "bank mortgage", "mortgage"), "mortgage"),
)


def parse_floor(text: str) -> Optional[str]:
    """«الدور الثالث» → '3', «الدور الأرضي» → 'ground', «الدور الأخير» → 'top'."""
    if not text:
        return None
    s = to_western_digits(str(text))
    if _FLOOR_GROUND_RE.search(s):
        return "ground"
    if _FLOOR_TOP_RE.search(s):
        return "top"
    match = _FLOOR_AR_RE.search(s)
    if match:
        word = match.group(1)
        if word in _FLOOR_ORDINALS:
            return _FLOOR_ORDINALS[word]
    match = _FLOOR_NUM_AR_RE.search(s)
    if match:
        return str(int(match.group(1)))
    match = _FLOOR_NUM_EN_RE.search(s)
    if match:
        return str(int(match.group(1) or match.group(2)))
    return None


def parse_finishing(text: str) -> Optional[str]:
    """«تشطيب كامل» → 'fully_finished', «على المحارة» → 'semi_finished',
    «على الطوب» → 'core_and_shell'."""
    if not text:
        return None
    s = to_western_digits(str(text)).lower()
    for needles, canonical in _FINISHING_PATTERNS:
        for needle in needles:
            if needle.lower() in s:
                return canonical
    return None


def parse_payment_terms(text: str) -> Optional[str]:
    """«كاش» → 'cash', «تقسيط» → 'installments'."""
    if not text:
        return None
    s = to_western_digits(str(text)).lower()
    for needles, canonical in _PAYMENT_PATTERNS:
        for needle in needles:
            if needle.lower() in s:
                return canonical
    return None


def parse_listing_fields(text: str) -> Dict[str, Any]:
    """Stage-2 field extraction: compound / unit_type / area / price / floor /
    finishing / payment terms from free Arabic/English text (§21: unmentioned
    fields stay ``None`` — never invented)."""
    return {
        "compound": extract_compound(text),
        "unit_type": parse_unit_type(text),
        "area_sqm": parse_area_sqm(text),
        "price": parse_price_egp(text),
        "floor": parse_floor(text),
        "finishing": parse_finishing(text),
        "payment_terms": parse_payment_terms(text),
    }


# ── stage 1: rule & history gate ────────────────────────────────────────────
def _parse_created_at(raw: Any) -> Optional[datetime]:
    if raw is None or raw == "":
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    text = to_western_digits(str(raw).strip())
    for candidate in (text, text.replace("Z", "+00:00"), text + "+00:00"):
        try:
            parsed = datetime.fromisoformat(candidate)
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def passes_rule_gate(
    text: str,
    sender: str,
    history_rows: Optional[List[Dict[str, Any]]] = None,
    max_units: int = 3,
    history_days: int = 60,
    now: Optional[datetime] = None,
) -> Tuple[bool, List[str]]:
    """Stage 1 — keyword + history gate. Returns (ok, reasons).

    A row counts toward the history pattern only inside the ``history_days``
    window; distinct-unit identity is (compound, property_type, area) and the
    pattern needs BOTH > ``max_units`` distinct units AND > 1 compound (an
    owner liquidating several units in ONE compound passes).
    """
    reasons: List[str] = []
    combined = f"{text or ''} {sender or ''}"
    if contains_any(combined, BROKER_KEYWORDS):
        reasons.append("broker_keyword")
        return False, reasons

    if history_rows:
        moment = now or datetime.now(timezone.utc)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
        cutoff = moment - timedelta(days=history_days)
        units: set = set()
        compounds: set = set()
        for row in history_rows:
            if not isinstance(row, dict):
                continue
            created = _parse_created_at(row.get("created_at"))
            if created is None or created < cutoff:
                continue
            compound = str(row.get("compound") or "")
            try:
                area = float(row.get("area_sqm") or 0)
            except (TypeError, ValueError):
                area = 0.0
            units.add((compound, str(row.get("property_type") or ""), area))
            if compound:
                compounds.add(compound)
        if len(units) > max_units and len(compounds) > 1:
            reasons.append(
                f"history_broker_pattern({len(units)} units across {len(compounds)} compounds in {history_days}d)"
            )
            return False, reasons
    return True, reasons


# ── stage 2: heuristic classifier ───────────────────────────────────────────
_TEXT_OWNER_PHRASES: Tuple[str, ...] = (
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
    "direct from owner",
    "from owner",
    "by owner",
    "fsbo",
)
_SENDER_OWNER_WORDS: Tuple[str, ...] = ("اونر", "أونر", "owner")
_FIRST_PERSON_MARKERS: Tuple[str, ...] = ("عندي", "عايز ابيع", "عاوز ابيع")
_BROKER_LANGUAGE: Tuple[str, ...] = (
    "عمولة",
    "مكتب",
    "وسيط",
    "شركة",
    "متاح لدينا وحدات",
    "لدينا وحدات",
    "تواصل مع المكتب",
    "brokerage",
    "commission",
    "broker",
)


class HeuristicClassifier:
    """Offline stage-2 classifier — deterministic keyword scoring + field parse."""

    def __init__(self, min_confidence: int = DEFAULT_MIN_CONFIDENCE):
        self.min_confidence = int(min_confidence)

    def classify(self, text: str, sender: str = "", phone: str = "") -> Classification:
        confidence, reasons = self._score(text or "", sender or "")
        fields = parse_listing_fields(text or "")
        is_owner = confidence >= self.min_confidence
        if not is_owner:
            reasons.append(f"below_min_confidence({confidence} < {self.min_confidence})")
        return Classification(
            owner_confidence=confidence,
            is_owner=is_owner,
            fields=fields,
            reasons=reasons,
            stage="ai",
            classifier="heuristic",
        )

    # ── scoring ───────────────────────────────────────────────────────────
    def _score(self, text: str, sender: str) -> Tuple[int, List[str]]:
        score = 0
        reasons: List[str] = []
        low_text = to_western_digits(text).lower()
        low_sender = to_western_digits(sender).lower()

        for phrase in _TEXT_OWNER_PHRASES:
            if phrase.lower() in low_text:
                score += 45
                reasons.append(f"owner_keywords: {phrase}")
                break
        for word in _SENDER_OWNER_WORDS:
            if word.lower() in low_sender:
                score += 25
                reasons.append(f"owner_sender_name: {word}")
                break
        for marker in _FIRST_PERSON_MARKERS:
            if marker in low_text:
                score += 10
                reasons.append(f"first_person: {marker}")
                break
        if "مباشر" in low_text or "مباشرة" in low_text or "direct" in low_text:
            score += 10
            reasons.append("direct_phrase")

        for word in _BROKER_LANGUAGE:
            if word.lower() in low_text or word.lower() in low_sender:
                score -= 30
                reasons.append(f"broker_language: {word}")
                break

        return max(0, min(100, score)), reasons


# ── stage 2: LLM classifier (DeepSeek / OpenAI-compatible) ──────────────────
_LLM_SYSTEM_PROMPT = (
    "You classify Egyptian real-estate listing messages as DIRECT OWNER vs BROKER. "
    "Reply with ONLY a JSON object: "
    '{"owner_confidence": 0-100, "compound": string|null, "unit_type": string|null, '
    '"area_sqm": number|null, "price": number|null, "floor": string|null, '
    '"finishing": "fully_finished"|"semi_finished"|"core_and_shell"|null, '
    '"payment_terms": "cash"|"installments"|"mortgage"|null, "reasons": [string]}. '
    "First-person owner language («انا المالك», عندي, اونر/owner) raises confidence; "
    "agency language (عمولة, مكتب, شركة, brokerage) lowers it. Use null for anything "
    "not explicitly stated — never invent values."
)


class LlmClassifier:
    """Stage-2 classifier via a chat-completions endpoint; heuristic fallback.

    Phones are masked BEFORE the request leaves the machine (doctrine
    ``mask_phones_in_llm_calls``) and the raw phone is never included in the
    prompt. Any network error / bad JSON falls back to the heuristic verdict
    with an ``llm_fallback(...)`` reason — the hunt never blocks on the LLM.
    """

    def __init__(
        self,
        config: Any,
        api_key: str,
        min_confidence: int = DEFAULT_MIN_CONFIDENCE,
    ):
        self._config = config
        self._api_key = api_key
        self._min_confidence = int(min_confidence)
        self._session = requests.Session()
        self._fallback = HeuristicClassifier(min_confidence=min_confidence)

    def classify(self, text: str, sender: str = "", phone: str = "") -> Classification:
        mask = getattr(self._config, "mask_phones_in_llm_calls", True)
        safe_text = mask_phone_in_text(str(text or "")) if mask else str(text or "")
        safe_sender = mask_phone_in_text(str(sender or "")) if mask else str(sender or "")

        try:
            response = self._session.post(
                f"{str(self._config.base_url).rstrip('/')}/chat/completions",
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": self._config.model,
                    "temperature": 0.1,
                    "messages": [
                        {"role": "system", "content": _LLM_SYSTEM_PROMPT},
                        {
                            "role": "user",
                            "content": f"Sender: {safe_sender}\nMessage: {safe_text}",
                        },
                    ],
                },
                timeout=self._config.timeout_seconds,
            )
            response.raise_for_status()
            payload = response.json()
            content = str(payload["choices"][0]["message"]["content"])
            parsed = json.loads(_extract_json_object(content))
            confidence = int(parsed.get("owner_confidence") or 0)
            fields = {
                "compound": parsed.get("compound"),
                "unit_type": parsed.get("unit_type"),
                "area_sqm": _as_number(parsed.get("area_sqm")),
                "price": _as_number(parsed.get("price")),
                "floor": parsed.get("floor"),
                "finishing": parsed.get("finishing"),
                "payment_terms": parsed.get("payment_terms"),
            }
            reasons = [str(r) for r in (parsed.get("reasons") or []) if r]
            return Classification(
                owner_confidence=confidence,
                is_owner=confidence >= self._min_confidence,
                fields=fields,
                reasons=reasons,
                stage="ai",
                classifier=str(getattr(self._config, "provider", "deepseek")),
            )
        except Exception as exc:  # noqa: BLE001 — LLM problems never kill the hunt
            verdict = self._fallback.classify(safe_text, safe_sender)
            verdict.reasons.insert(0, f"llm_fallback({type(exc).__name__}: {str(exc)[:120]})")
            return verdict


def _extract_json_object(content: str) -> str:
    """First {...} block in the model reply (models like to wrap JSON)."""
    match = re.search(r"\{[\s\S]*\}", content or "")
    return match.group(0) if match else (content or "{}")


def _as_number(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


# ── history providers ───────────────────────────────────────────────────────
class InMemoryBrokerHistory:
    """Phone → listing-history rows (tests / single-process runs)."""

    def __init__(self, rows_by_phone: Optional[Dict[str, List[Dict[str, Any]]]] = None):
        self._rows = rows_by_phone or {}

    def rows_for(self, phone: str) -> List[Dict[str, Any]]:
        return list(self._rows.get(phone, []))


class SupabaseBrokerHistory:
    """History provider over ``SupabaseRest.listing_history_for_phone``."""

    def __init__(self, supabase: Any, days: int = 60):
        self._supabase = supabase
        self._days = days

    def rows_for(self, phone: str) -> List[Dict[str, Any]]:
        if not phone:
            return []
        try:
            return list(self._supabase.listing_history_for_phone(phone, self._days))
        except Exception as exc:  # noqa: BLE001 — history is best-effort
            logger.warning("broker history lookup failed: %s", exc)
            return []


# ── the two-stage filter ────────────────────────────────────────────────────
class BrokerFilter:
    """Stage 1 rules+history → stage 2 classifier. The hunter's gatekeeper."""

    def __init__(
        self,
        settings: Any,
        history: Optional[Any] = None,
        use_llm: Optional[bool] = None,
    ):
        self._settings = settings
        self._history = history
        hunter = getattr(settings, "hunter", None)
        self._min_confidence = int(getattr(hunter, "owner_min_confidence", DEFAULT_MIN_CONFIDENCE))
        self._max_units = int(getattr(hunter, "broker_max_distinct_units", 3))
        self._history_days = int(getattr(hunter, "broker_history_days", 60))

        classifier_cfg = getattr(settings, "classifier", None)
        provider = str(getattr(classifier_cfg, "provider", "heuristic") or "heuristic")
        api_key = str(getattr(settings, "deepseek_api_key", "") or "")
        if use_llm is None:
            use_llm = provider != "heuristic" and bool(api_key)
        if use_llm and classifier_cfg is not None:
            self._classifier: Any = LlmClassifier(
                config=classifier_cfg, api_key=api_key, min_confidence=self._min_confidence
            )
        else:
            self._classifier = HeuristicClassifier(min_confidence=self._min_confidence)

    def evaluate(self, text: str, sender: str = "", phone: str = "") -> Classification:
        """One listing/candidate through both stages."""
        history_rows: List[Dict[str, Any]] = []
        if self._history is not None and phone:
            try:
                history_rows = self._history.rows_for(phone)
            except Exception as exc:  # noqa: BLE001
                logger.warning("history provider failed: %s", exc)
                history_rows = []
        ok, reasons = passes_rule_gate(
            text or "",
            sender or "",
            history_rows,
            max_units=self._max_units,
            history_days=self._history_days,
        )
        if not ok:
            return Classification(
                owner_confidence=0,
                is_owner=False,
                fields={},
                reasons=reasons,
                stage="rules",
                classifier="rules",
            )
        return self._classifier.classify(text or "", sender or "", phone or "")
