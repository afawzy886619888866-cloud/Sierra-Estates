"""Inventory dedup fingerprints — byte-compatible with the TS pipeline.

Layer 1: exact ``unit_code`` / ``ref_code`` (DB unique indexes).
Layer 2 (canonical, enforced by ``uq_listings_dupe_check_hash``):
  ``fingerprint()`` mirrors
  ``apps/sierra-estates-realty/lib/services/inventory/dedupe.ts`` —
  sha256("compound|propertyType|offerType|bedrooms|areaBand|priceBand")[:24]
  with price bucketed to ±5% log bands and area to 5 sqm bands.
Layer 2b (owner-direct hunt, user directive 2026-12-04): the composite
  ``owner_fingerprint()`` adds the normalized phone so the same owner
  re-posting the same unit never enters the pipeline twice.
"""
from __future__ import annotations

import hashlib

from engines.common.arabic import area_band, normalize_text, price_band


def fingerprint(
    compound: str,
    property_type: str,
    offer_type: str,
    bedrooms: int,
    area: float,
    price: float,
) -> str:
    """Canonical repo fingerprint — MUST stay byte-identical to dedupe.ts."""
    key = "|".join(
        [
            normalize_text(compound),
            normalize_text(property_type),
            offer_type,
            str(int(bedrooms or 0)),
            str(area_band(float(area or 0))),
            str(price_band(float(price or 0))),
        ]
    )
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]


def owner_fingerprint(
    compound: str,
    unit_type: str,
    area_sqm: float,
    price_egp: float,
    phone_normalized: str,
) -> str:
    """Owner-hunt composite: compound + unit_type + area + price + phone."""
    key = "|".join(
        [
            normalize_text(compound),
            normalize_text(unit_type),
            str(area_band(float(area_sqm or 0))),
            str(price_band(float(price_egp or 0))),
            phone_normalized,
        ]
    )
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]
