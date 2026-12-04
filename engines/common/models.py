"""Domain models shared by hunter / inventory_rag / harness_memory."""
from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from engines.common.arabic import normalize_egypt_phone


def _now() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class PropertyListing:
    """One candidate unit harvested from any source, pre-dedup."""

    source: str  # dubizzle | bayut | aqarmap | facebook | whatsapp | pf | manual
    source_type: str = "unknown"  # owner | broker | unknown
    external_id: Optional[str] = None  # portal listing id
    listing_url: Optional[str] = None
    title: str = ""
    description: str = ""
    compound: str = ""
    district: str = ""  # location_area / zone
    city: str = "Cairo"
    unit_type: str = ""  # apartment | villa | townhouse | …
    deal_type: str = ""  # sale | rent | resale | primary
    area_sqm: Optional[float] = None
    floor: Optional[str] = None
    finishing: str = ""
    payment_terms: str = ""
    bedrooms: Optional[int] = None
    bathrooms: Optional[int] = None
    price_egp: Optional[float] = None
    price_period: str = ""  # '' total (sale) | monthly | yearly | daily
    phone_raw: str = ""
    phone_normalized: str = ""
    owner_name: str = ""
    owner_confidence: float = 0.0  # 0-100, stage-2 classifier output
    photos: List[str] = field(default_factory=list)
    listed_at: Optional[datetime] = None
    first_seen_at: datetime = field(default_factory=_now)
    last_seen_at: datetime = field(default_factory=_now)
    # Raw source payload — never logged (may contain PII), never committed.
    raw: Dict[str, Any] = field(default_factory=dict, repr=False)

    def __post_init__(self) -> None:
        if not self.phone_normalized and self.phone_raw:
            self.phone_normalized = normalize_egypt_phone(self.phone_raw)

    @property
    def unit_code(self) -> str:
        """Layer-1 dedup key: portal id, else stable hash of the URL."""
        if self.external_id:
            return f"{self.source}:{self.external_id}"
        if self.listing_url:
            digest = hashlib.sha1(self.listing_url.encode("utf-8")).hexdigest()[:12]
            return f"{self.source}:url-{digest}"
        digest = hashlib.sha1(
            f"{self.compound}|{self.unit_type}|{self.area_sqm}|{self.price_egp}|{self.phone_normalized}".encode(
                "utf-8"
            )
        ).hexdigest()[:12]
        return f"{self.source}:fpr-{digest}"

    def searchable_text(self) -> str:
        parts = [
            self.title,
            self.description,
            self.compound,
            self.district,
            self.unit_type,
            self.finishing,
            self.payment_terms,
        ]
        return " ".join(p for p in parts if p)

    def redacted(self) -> Dict[str, Any]:
        """Log-safe projection (phones masked, raw payload dropped)."""
        phone = self.phone_normalized or self.phone_raw
        masked = (phone[:4] + "•" * max(len(phone) - 8, 0) + phone[-4:]) if len(phone) > 8 else "•"
        return {
            "source": self.source,
            "unit_code": self.unit_code,
            "compound": self.compound,
            "unit_type": self.unit_type,
            "area_sqm": self.area_sqm,
            "price_egp": self.price_egp,
            "source_type": self.source_type,
            "owner_confidence": round(self.owner_confidence, 1),
            "phone": masked,
            "photos": len(self.photos),
        }


@dataclass
class OwnerCandidate:
    """A person-level owner lead (WhatsApp DM / Facebook contact)."""

    name: str
    phone_raw: str
    chat_name: str = ""
    source: str = "whatsapp"
    message_text: str = ""  # latest unit evidence (masked before LLM calls)
    first_seen: Optional[datetime] = None
    last_seen: Optional[datetime] = None
    evidence: Dict[str, Any] = field(default_factory=dict)

    @property
    def phone_normalized(self) -> str:
        return normalize_egypt_phone(self.phone_raw)

    def redacted(self) -> Dict[str, Any]:
        phone = self.phone_normalized or self.phone_raw
        masked = (phone[:4] + "•" * max(len(phone) - 8, 0) + phone[-4:]) if len(phone) > 8 else "•"
        return {
            "name": self.name,
            "source": self.source,
            "phone": masked,
            "last_seen": self.last_seen.isoformat() if self.last_seen else None,
        }


@dataclass
class Classification:
    """Stage-2 broker-filter output for one listing/owner candidate."""

    owner_confidence: int  # 0-100
    is_owner: bool
    fields: Dict[str, Any] = field(default_factory=dict)
    # compound, unit_type, area_sqm, price, floor, finishing, payment_terms
    reasons: List[str] = field(default_factory=list)
    stage: str = "ai"  # 'rules' (rejected) | 'ai'
    classifier: str = "heuristic"  # heuristic | deepseek | openai-compatible


@dataclass
class DedupResult:
    """Outcome of pushing a batch through the dedup guard."""

    created: List[str] = field(default_factory=list)  # unit codes
    updated: List[str] = field(default_factory=list)
    duplicates: List[str] = field(default_factory=list)
    skipped: List[str] = field(default_factory=list)

    def merge(self, other: "DedupResult") -> "DedupResult":
        self.created.extend(other.created)
        self.updated.extend(other.updated)
        self.duplicates.extend(other.duplicates)
        self.skipped.extend(other.skipped)
        return self

    @property
    def total(self) -> int:
        return len(self.created) + len(self.updated) + len(self.duplicates) + len(self.skipped)


@dataclass
class Interaction:
    """3-tier memory: one unit shown / rejected / saved / inquired event."""

    client_key: str  # lead id or normalized phone
    listing_id: str  # listings.id
    action: str  # shown | rejected | saved | inquired
    reason: str = ""  # «سعر عالي», «دور أرضي», …
    channel: str = "rag"  # rag | whatsapp | telegram | admin | matching
    created_at: datetime = field(default_factory=_now)
