"""Two-layer inventory dedup guard + upsert planner (READ-ONLY planner).

This module never writes to the database — it only PLANS what a sync should
do. The actual writes happen in ``sync_pipeline`` via the audited
``SupabaseRest`` helpers, and only under ``--apply`` (dry-run default).

Layers (mirroring the TS pipeline + repo dedupe doctrine):
  * Layer 1 — exact external identity: ``unit_code`` / ``ref_id`` /
    ``reference_code`` / ``code`` lookup against a ``KnownIndex`` built from a
    listings snapshot (SupabaseRest.select(...) or a JSON file for offline
    runs). A hit is the same portal listing re-harvested → ``update_in_place``
    (refresh last_seen / price) exactly like workflow 08's probe-by-code PATCH.
  * Layer 2 — canonical fingerprint: ``engines.common.fingerprint.fingerprint``
    (byte-compatible with ``dedupe.ts``) compared to ``dupe_check_hash`` in the
    index. A hit is the same physical unit (possibly re-posted elsewhere) →
    ``update_in_place``; the plan computes the price drift ratio and flags
    ``PRICE_OUT_OF_BAND`` when it exceeds ±5% (the TS pipeline's tolerance
    band — the row is updated but staff review is requested).
  * Layer 2b — owner composite: ``owner_fingerprint`` (compound + unit type +
    area + price + NORMALIZED PHONE). A hit means the SAME OWNER re-posted the
    same unit → ``duplicate`` (``duplicate_owner`` note) — the owner-hunt
    pipeline only refreshes first/last seen, it never creates a second row.

Doctrine (§21 + migration 026 era): harvested listings enter the DB as
``status='pending'`` for staff review — NEVER ``'active'``. Automated ingest
is data ingestion only; a human promotes rows to the client feed.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from engines.common.fingerprint import fingerprint, owner_fingerprint
from engines.common.models import DedupResult, PropertyListing

#: Price drift (relative) beyond which the plan flags PRICE_OUT_OF_BAND.
PRICE_DRIFT_TOLERANCE = 0.05

#: Columns the KnownIndex snapshot must carry (SupabaseRest.select contract).
KNOWN_INDEX_COLUMNS = (
    "id,ref_id,unit_code,code,reference_code,dupe_check_hash,"
    "compound,property_type,deal_type,bedrooms,area_sqm,price,owner_phone,"
    "status,updated_at"
)

_EXACT_KEYS = ("unit_code", "ref_id", "reference_code", "code")


def _offer_type(listing: PropertyListing) -> str:
    """fingerprint() joins offerType raw — never invent one (§21)."""
    return listing.deal_type or ""


def listing_fingerprint(listing: PropertyListing) -> str:
    """Canonical dupe_check_hash for a harvested listing."""
    return fingerprint(
        listing.compound,
        listing.unit_type,
        _offer_type(listing),
        listing.bedrooms or 0,
        float(listing.area_sqm or 0),
        float(listing.price_egp or 0),
    )


def listing_owner_fingerprint(listing: PropertyListing) -> Optional[str]:
    """Owner-composite fingerprint; ``None`` when no usable phone exists."""
    phone = listing.phone_normalized or ""
    if not phone:
        return None
    return owner_fingerprint(
        listing.compound,
        listing.unit_type,
        float(listing.area_sqm or 0),
        float(listing.price_egp or 0),
        phone,
    )


class KnownIndex:
    """Lookup structures over a listings snapshot (list of DB row dicts)."""

    def __init__(self, rows: Optional[List[Dict[str, Any]]] = None):
        self.rows: List[Dict[str, Any]] = list(rows or [])
        self.by_exact: Dict[str, Dict[str, Any]] = {}
        self.by_fingerprint: Dict[str, Dict[str, Any]] = {}
        self.by_owner_fingerprint: Dict[str, Dict[str, Any]] = {}
        for row in self.rows:
            for key in _EXACT_KEYS:
                value = (row.get(key) or "").strip() if isinstance(row.get(key), str) else row.get(key)
                if value:
                    self.by_exact.setdefault(str(value), row)
            if row.get("dupe_check_hash"):
                self.by_fingerprint.setdefault(str(row["dupe_check_hash"]), row)
            owner_fp = owner_fingerprint(
                row.get("compound") or "",
                row.get("property_type") or "",
                float(row.get("area_sqm") or 0),
                float(row.get("price") or 0),
                row.get("owner_phone") or "",
            )
            if (row.get("owner_phone") or "") and owner_fp:
                self.by_owner_fingerprint.setdefault(owner_fp, row)

    def __len__(self) -> int:
        return len(self.rows)

    @classmethod
    def from_json(cls, path: str) -> "KnownIndex":
        import json
        from pathlib import Path

        data = json.loads(Path(path).read_text(encoding="utf-8"))
        if isinstance(data, dict):  # tolerate {"rows": [...]} wrappers
            data = data.get("rows") or data.get("listings") or []
        return cls(list(data))


class DedupGuard:
    """READ-ONLY planner: batch of PropertyListing → per-item action plans."""

    def __init__(self, price_drift_tolerance: float = PRICE_DRIFT_TOLERANCE):
        self.price_drift_tolerance = price_drift_tolerance

    # ── helpers ──────────────────────────────────────────────────────────
    @staticmethod
    def _price_drift(old_price: Optional[float], new_price: Optional[float]) -> Optional[float]:
        """Relative drift |new-old|/old; ``None`` when not computable."""
        try:
            old = float(old_price or 0)
            new = float(new_price or 0)
        except (TypeError, ValueError):
            return None
        if old <= 0 or new <= 0:
            return None
        return abs(new - old) / old

    def _drift_notes(
        self, existing: Dict[str, Any], listing: PropertyListing
    ) -> List[str]:
        drift = self._price_drift(existing.get("price"), listing.price_egp)
        notes: List[str] = []
        if drift is None:
            notes.append("price drift not computable (missing/zero price)")
        elif drift > self.price_drift_tolerance:
            notes.append(
                f"PRICE_OUT_OF_BAND: drift {drift:.1%} exceeds "
                f"{self.price_drift_tolerance:.0%} — update applied but staff "
                "review requested"
            )
        else:
            notes.append(f"price drift {drift:.1%} in band")
        return notes

    # ── core ─────────────────────────────────────────────────────────────
    def process(
        self, listings: List[PropertyListing], index: KnownIndex
    ) -> DedupResult:
        """Plan every listing against the index; returns aggregated result.

        Per-item plans land in ``self.last_plans`` (list of dicts with
        ``action`` / ``unit_code`` / ``listing_id`` / ``fingerprint`` /
        ``owner_fingerprint`` / ``notes``) for the sync report.
        """
        result = DedupResult()
        plans: List[Dict[str, Any]] = []
        seen_in_batch: Dict[str, str] = {}  # fingerprint -> unit_code

        for listing in listings:
            fp = listing_fingerprint(listing)
            owner_fp = listing_owner_fingerprint(listing)
            plan: Dict[str, Any] = {
                "action": "create",
                "unit_code": listing.unit_code,
                "listing_id": None,
                "fingerprint": fp,
                "owner_fingerprint": owner_fp,
                "notes": [],
            }

            existing: Optional[Dict[str, Any]] = None

            # Layer 1 — exact external identity. A harvested listing carries
            # its ``unit_code`` (source:portal-id / url hash / field hash);
            # the index is additionally keyed by ref_id / reference_code /
            # code so DB rows written by other syncs match too.
            unit_code = listing.unit_code
            for key, value in (
                ("unit_code", unit_code),
                ("ref_id", getattr(listing, "ref_id", None)),
                ("reference_code", getattr(listing, "reference_code", None)),
                ("code", getattr(listing, "code", None)),
            ):
                if not value:
                    continue
                if str(value) in index.by_exact:
                    existing = index.by_exact[str(value)]
                    plan["notes"].append(
                        f"layer1_exact: {key} '{value}' matches listing "
                        f"{existing.get('id')}"
                    )
                    break

            # Layer 2 — canonical fingerprint (dupe_check_hash).
            if existing is None and fp in index.by_fingerprint:
                existing = index.by_fingerprint[fp]
                plan["notes"].append(
                    f"layer2_fingerprint: dupe_check_hash matches listing "
                    f"{existing.get('id')}"
                )

            # Layer 2b — owner composite (same owner re-post).
            if existing is None and owner_fp and owner_fp in index.by_owner_fingerprint:
                owner_row = index.by_owner_fingerprint[owner_fp]
                plan["action"] = "duplicate"
                plan["listing_id"] = owner_row.get("id")
                plan["notes"].append(
                    "duplicate_owner: same-owner re-post (owner composite "
                    f"fingerprint matches listing {owner_row.get('id')}) — "
                    "refresh first/last seen only"
                )
                plans.append(plan)
                result.duplicates.append(listing.unit_code)
                continue

            # In-batch dedup: two harvested items with the same fingerprint.
            if existing is None and fp in seen_in_batch:
                plan["action"] = "duplicate"
                plan["notes"].append(
                    f"duplicate_in_batch: same fingerprint as '{seen_in_batch[fp]}'"
                )
                plans.append(plan)
                result.duplicates.append(listing.unit_code)
                continue

            if existing is not None:
                plan["action"] = "update_in_place"
                plan["listing_id"] = existing.get("id")
                plan["notes"].extend(self._drift_notes(existing, listing))
                plans.append(plan)
                result.updated.append(listing.unit_code)
                continue

            plan["notes"].append("no match in index — fresh listing (create)")
            seen_in_batch[fp] = listing.unit_code
            plans.append(plan)
            result.created.append(listing.unit_code)

        self.last_plans = plans
        return result


#: Evidence keys kept in raw_data — the phone never rides raw payloads.
_RAW_PHONE_KEYS = ("phone", "mobile", "whatsapp", "contact_number", "owner_phone")
_RAW_ALLOWED_EXTRA = ("source", "source_type", "listing_url", "external_id",
                      "owner_confidence", "owner_name", "title", "description",
                      "first_seen_at", "last_seen_at", "harvested_at")


def build_upsert_row(
    listing: PropertyListing,
    classification: Optional[Any] = None,
) -> Dict[str, Any]:
    """Map a harvested ``PropertyListing`` to the exact ``listings`` table row.

    Column mapping (PropertyListing → live DB column):
      ``compound`` → compound (NOT NULL), ``district`` → location_area,
      ``unit_type`` → property_type, ``deal_type`` → deal_type,
      ``price_egp`` → price, ``phone_normalized`` → owner_phone,
      ``source`` → sync_source, photos list → photos (TEXT[]).

    DOCTRINE — status='pending': harvested listings enter as ``pending`` for
    staff review and NEVER as ``'active'`` (automated ingest is data ingestion
    only; a human promotes rows to the client feed — migration 026 / §21).
    ``raw_data`` carries EVIDENCE ONLY and is stripped of every phone-bearing
    key; the normalized phone lives in the dedicated ``owner_phone`` column.
    """
    raw_evidence: Dict[str, Any] = {}
    for key, value in (listing.raw or {}).items():
        if any(token in str(key).lower() for token in _RAW_PHONE_KEYS):
            continue  # §21/PII: phones never ride raw_data
        raw_evidence[key] = value
    raw_evidence.update(
        {
            "source": listing.source,
            "source_type": listing.source_type,
            "listing_url": listing.listing_url,
            "external_id": listing.external_id,
            "owner_confidence": listing.owner_confidence,
            "first_seen_at": listing.first_seen_at.isoformat(),
            "last_seen_at": listing.last_seen_at.isoformat(),
            "harvested_at": datetime.now(timezone.utc).isoformat(),
        }
    )

    owner_type: Optional[str] = None
    if classification is not None:
        owner_type = "Owner" if classification.is_owner else "Broker"

    floor_number: Optional[int] = None
    if listing.floor:
        digits = "".join(ch for ch in str(listing.floor) if ch.isdigit())
        if digits:
            try:
                floor_number = int(digits)
            except ValueError:
                floor_number = None

    return {
        # identity / provenance
        "ref_id": listing.unit_code,
        "unit_code": listing.unit_code,
        "sync_source": listing.source,
        "source_channel": "owner-hunt",
        "dupe_check_hash": listing_fingerprint(listing),
        # content
        "title": listing.title or " — ".join(
            p for p in (listing.unit_type, listing.compound) if p
        ),
        "description": listing.description or None,
        "compound": listing.compound or "غير محدد",
        "location_area": listing.district or None,
        "city": listing.city or None,
        "property_type": listing.unit_type or None,
        "deal_type": listing.deal_type or None,
        # numerics (unknown stays 0/None — never fabricated)
        "price": float(listing.price_egp) if listing.price_egp is not None else 0,
        "price_currency": "EGP",
        "bedrooms": int(listing.bedrooms or 0),
        "bathrooms": int(listing.bathrooms or 0),
        "area_sqm": float(listing.area_sqm) if listing.area_sqm is not None else 0,
        "floor_number": floor_number,
        "finishing_type": listing.finishing or None,
        # ownership
        "owner_type": owner_type,
        "owner_name": listing.owner_name or None,
        "owner_phone": listing.phone_normalized or None,
        # media + payload
        "photos": list(listing.photos or []),
        "img": (listing.photos or [""])[0] or None,
        "raw_data": raw_evidence,
        # DOCTRINE: pending-for-staff-review, never 'active'
        "status": "pending",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
