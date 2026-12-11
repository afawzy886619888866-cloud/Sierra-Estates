"""Offline tests for the 2-layer dedup guard + upsert planner (no network)."""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.common.fingerprint import fingerprint, owner_fingerprint  # noqa: E402
from engines.common.models import PropertyListing  # noqa: E402
from engines.inventory_rag.indexer.dedup_guard import (  # noqa: E402
    DedupGuard,
    KnownIndex,
    build_upsert_row,
    listing_fingerprint,
)


def _listing(**kwargs) -> PropertyListing:
    base = dict(
        source="dubizzle",
        external_id="999",
        compound="ميفيدا",
        district="التجمع الخامس",
        unit_type="apartment",
        deal_type="sale",
        area_sqm=150.0,
        bedrooms=3,
        price_egp=8_000_000.0,
        phone_raw="01001234567",
        owner_name="مالك ميفيدا",
    )
    base.update(kwargs)
    return PropertyListing(**base)


def _index_row(**kwargs) -> dict:
    base = dict(
        id="listing-1",
        ref_id="dubizzle:1",
        unit_code="dubizzle:1",
        code=None,
        reference_code=None,
        dupe_check_hash="hash-1",
        compound="ميفيدا",
        property_type="apartment",
        deal_type="sale",
        bedrooms=3,
        area_sqm=150.0,
        price=8_000_000.0,
        # different owner than _listing() so the default row does not trip
        # the layer-2b owner composite in "no match" scenarios
        owner_phone="+201555000111",
        status="active",
        updated_at="2026-12-01T00:00:00+00:00",
    )
    base.update(kwargs)
    return base


def test_layer1_unit_code_hit_updates_in_place():
    index = KnownIndex([_index_row(unit_code="dubizzle:999", ref_id="dubizzle:999")])
    guard = DedupGuard()
    result = guard.process([_listing()], index)
    assert result.updated == [_listing().unit_code]
    assert result.created == [] and result.duplicates == []
    plan = guard.last_plans[0]
    assert plan["action"] == "update_in_place"
    assert plan["listing_id"] == "listing-1"
    assert any("layer1_exact" in note for note in plan["notes"])


def test_layer2_fingerprint_in_band_drift():
    # Index row's dupe_check_hash is the canonical fingerprint of the same
    # unit at 8.0M; its STORED price is 8.1M → drift ~1.2% (in band).
    listing = _listing(external_id=None, listing_url=None)  # unit_code = field-hash
    index = KnownIndex(
        [
            _index_row(
                unit_code="other:1",
                ref_id="other:1",
                dupe_check_hash=listing_fingerprint(listing),
                price=8_100_000.0,
            )
        ]
    )
    guard = DedupGuard()
    result = guard.process([listing], index)
    assert result.updated == [listing.unit_code]
    plan = guard.last_plans[0]
    assert plan["action"] == "update_in_place"
    assert not any("PRICE_OUT_OF_BAND" in note for note in plan["notes"])
    assert any("in band" in note for note in plan["notes"])


def test_layer2_fingerprint_price_out_of_band():
    # Same canonical fingerprint, but the stored price drifted 14% (a staff
    # edit without re-hash) → plan flags PRICE_OUT_OF_BAND for staff review.
    listing = _listing(external_id=None, listing_url=None)
    index = KnownIndex(
        [
            _index_row(
                unit_code="other:1",
                ref_id="other:1",
                dupe_check_hash=listing_fingerprint(listing),
                price=7_000_000.0,
            )
        ]
    )
    guard = DedupGuard()
    result = guard.process([listing], index)
    assert result.updated == [listing.unit_code]
    notes = guard.last_plans[0]["notes"]
    assert any("PRICE_OUT_OF_BAND" in note for note in notes)
    assert any("layer2_fingerprint" in note for note in notes)


def test_layer2b_owner_composite_same_owner_repost():
    # Same owner + same unit re-posted with a DIFFERENT canonical fingerprint
    # (bedrooms differ → different dupe_check_hash, owner composite equal).
    original = _listing(external_id=None, listing_url=None, bedrooms=3)
    index = KnownIndex(
        [
            _index_row(
                unit_code="other:1",
                ref_id="other:1",
                dupe_check_hash=fingerprint("ميفيدا", "apartment", "sale", 2, 150.0, 8_000_000.0),
                bedrooms=2,
            )
        ]
    )
    repost = _listing(
        external_id=None,
        listing_url=None,
        bedrooms=3,  # canonical fingerprint differs from the index row's hash
    )
    expected_owner_fp = owner_fingerprint(
        "ميفيدا", "apartment", 150.0, 8_000_000.0, "+201001234567"
    )
    index.by_owner_fingerprint[expected_owner_fp] = index.rows[0]

    guard = DedupGuard()
    result = guard.process([repost], index)
    assert result.duplicates == [repost.unit_code]
    plan = guard.last_plans[0]
    assert plan["action"] == "duplicate"
    assert plan["listing_id"] == "listing-1"
    assert any("duplicate_owner" in note for note in plan["notes"])
    assert plan["owner_fingerprint"] == expected_owner_fp


def test_no_match_creates():
    index = KnownIndex([_index_row()])
    listing = _listing(external_id="424242")
    guard = DedupGuard()
    result = guard.process([listing], index)
    assert result.created == [listing.unit_code]
    assert guard.last_plans[0]["action"] == "create"


def test_in_batch_duplicate_fingerprint():
    index = KnownIndex([])
    guard = DedupGuard()
    a = _listing(external_id="111", listing_url=None)
    b = _listing(external_id="222", listing_url=None, owner_name="آخر")
    result = guard.process([a, b], index)
    assert result.created == [a.unit_code]
    assert result.duplicates == [b.unit_code]


# ── build_upsert_row ────────────────────────────────────────────────────────
#: The live ``listings`` columns this row maps onto (schema.sql contract).
LISTINGS_COLUMNS = {
    "id", "ref_id", "unit_code", "code", "reference_code", "title", "title_ar",
    "description", "description_ar", "compound", "developer", "location_area",
    "city", "property_type", "deal_type", "price", "price_currency",
    "bedrooms", "bathrooms", "area_sqm", "finishing_type", "floor_number",
    "status", "publish_to_client", "zone", "ai_score", "tag", "img",
    "photos", "owner_type", "dupe_check_hash", "sync_source", "featured",
    "is_hot_deal", "owner_phone", "owner_name", "broker_name", "broker_phone",
    "source_channel", "images", "raw_data", "embedding", "embedding_768",
    "created_at", "updated_at",
}

EXPECTED_ROW_KEYS = {
    "ref_id", "unit_code", "sync_source", "source_channel", "dupe_check_hash",
    "title", "description", "compound", "location_area", "city",
    "property_type", "deal_type", "price", "price_currency", "bedrooms",
    "bathrooms", "area_sqm", "floor_number", "finishing_type", "owner_type",
    "owner_name", "owner_phone", "photos", "img", "raw_data", "status",
    "updated_at",
}


def test_build_upsert_row_maps_every_column_name_correctly():
    listing = _listing(photos=["https://cdn.example/1.jpg", "https://cdn.example/2.jpg"])
    row = build_upsert_row(listing)
    assert set(row.keys()) == EXPECTED_ROW_KEYS
    # every emitted key is a REAL listings column
    assert set(row.keys()) <= LISTINGS_COLUMNS
    # exact field mappings
    assert row["compound"] == "ميفيدا"
    assert row["location_area"] == "التجمع الخامس"  # district → location_area
    assert row["property_type"] == "apartment"  # unit_type → property_type
    assert row["deal_type"] == "sale"
    assert row["price"] == 8_000_000.0  # price_egp → price
    assert row["photos"] == ["https://cdn.example/1.jpg", "https://cdn.example/2.jpg"]
    assert row["owner_phone"] == "+201001234567"  # phone_normalized
    assert row["owner_name"] == "مالك ميفيدا"
    assert row["sync_source"] == "dubizzle"  # source
    assert row["source_channel"] == "owner-hunt"
    assert row["dupe_check_hash"] == listing_fingerprint(listing)
    assert row["bedrooms"] == 3 and row["area_sqm"] == 150.0


def test_build_upsert_row_status_pending_doctrine():
    listing = _listing()
    row = build_upsert_row(listing)
    # DOCTRINE: harvested listings enter as pending for staff review,
    # NEVER 'active' (automated ingest is data ingestion only).
    assert row["status"] == "pending"


def test_build_upsert_row_owner_type_from_classification():
    from engines.common.models import Classification

    listing = _listing()
    owner_row = build_upsert_row(listing, Classification(owner_confidence=90, is_owner=True))
    broker_row = build_upsert_row(listing, Classification(owner_confidence=10, is_owner=False))
    unknown_row = build_upsert_row(listing)  # no classification → unknown
    assert owner_row["owner_type"] == "Owner"
    assert broker_row["owner_type"] == "Broker"
    assert unknown_row["owner_type"] is None  # §21: never guessed


def test_build_upsert_row_strips_phone_from_raw_data():
    listing = _listing(
        raw={
            "phone": "01001234567",
            "mobile": "01001234567",
            "owner_phone": "+201001234567",
            "text": "شقة ميفيدا 150م للبيع",
            "post_url": "https://dubizzle.example/1",
        }
    )
    row = build_upsert_row(listing)
    raw = row["raw_data"]
    # phone-bearing keys never ride raw_data
    assert "phone" not in raw and "mobile" not in raw and "owner_phone" not in raw
    assert "+201001234567" not in str(raw) and "01001234567" not in str(raw)
    # evidence keys survive
    assert raw["text"] == "شقة ميفيدا 150م للبيع"
    assert raw["source"] == "dubizzle"
    assert raw["listing_url"] == listing.listing_url
