"""Adapter tests — fixtures only, zero network, zero Playwright."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from engines.hunter.adapters.aqarmap import AqarmapAdapter
from engines.hunter.adapters.base import extract_phones, owner_badge_detected
from engines.hunter.adapters.bayut import BayutAdapter
from engines.hunter.adapters.dubizzle import DubizzleAdapter
from engines.hunter.adapters.facebook_groups import (
    FacebookAdapter,
    parse_feed_posts,
    posts_to_listings,
)
from engines.hunter.adapters.whatsapp_dm_owners import (
    build_report,
    detect_group,
    extract_unit_details,
    is_client_request,
    is_direct_owner,
    parse_posted_date,
    parse_whatsapp_export,
    scan_dir,
    scan_exports,
)

FIXTURES = Path(__file__).resolve().parent / "fixtures"
WA_DIR = FIXTURES / "whatsapp_exports"


# ── base helpers ────────────────────────────────────────────────────────────
def test_extract_phones_dedupe_across_formats():
    text = "اتصل 01001234567 أو +201001234567 أو ٠١٠٠١٢٣٤٥٦٧"
    assert extract_phones(text) == ["+201001234567"]


def test_extract_phones_multiple_distinct():
    phones = extract_phones("للتواصل 01001234567 / 01112223344")
    assert phones == ["+201001234567", "+201112223344"]


def test_extract_phones_ignores_short_numbers():
    assert extract_phones("شقة 150 متر بسعر 3.5 مليون، الدور 3") == []


def test_owner_badge_detected():
    assert owner_badge_detected("Apartment — Direct From Owner")
    assert owner_badge_detected("شقة من المالك مباشرة")
    assert owner_badge_detected("Owner listed this unit")
    # word boundary — "homeownership" must NOT count as an owner badge
    assert not owner_badge_detected("homeownership for everyone")
    assert not owner_badge_detected("Verified Agent — great unit")


# ── dubizzle ────────────────────────────────────────────────────────────────
def test_dubizzle_search_cards_parse_from_fixture():
    adapter = DubizzleAdapter(live=False)
    html = (FIXTURES / "dubizzle-search.html").read_text(encoding="utf-8")
    listings = adapter.parse(html)
    # 3 cards, one is an agent card → only the 2 owner-flagged survive.
    assert len(listings) == 2
    first = listings[0]
    assert first.source == "dubizzle"
    assert first.external_id == "10023456"
    assert first.listing_url.startswith("https://www.dubizzle.com.eg/")
    assert first.price_egp == 3_500_000.0
    assert first.area_sqm == 150.0
    assert first.bedrooms == 3
    assert first.bathrooms == 2
    assert first.compound == "Mivida"
    assert first.raw["owner_flagged"] is True
    # adapters never decide owner/broker — source_type stays 'unknown'
    assert first.source_type == "unknown"
    assert first.raw["phone_hidden"] is True  # dubizzle hides phones on cards
    second = listings[1]
    assert second.price_egp == 4_200_000.0  # «4.2 مليون» via parse_price_egp
    assert second.area_sqm == 200.0
    assert second.compound == "Hyde Park"


def test_dubizzle_listing_page_phone_from_jsonld():
    adapter = DubizzleAdapter(live=False)
    html = (FIXTURES / "dubizzle-listing.html").read_text(encoding="utf-8")
    listings = adapter.parse(html)
    assert len(listings) == 1
    listing = listings[0]
    assert listing.phone_normalized == "+201001234567"
    assert listing.raw["phone_from_jsonld"] is True
    assert listing.price_egp == 3_500_000.0
    assert listing.listed_at is not None and listing.listed_at.year == 2026


def test_dubizzle_adapter_fixture_run_dedupes():
    adapter = DubizzleAdapter(live=False)
    listings = adapter.run()
    # search fixture (2 owner cards) + listing fixture (same D-id as card 1)
    # → dedupe by unit_code keeps 2.
    assert len(listings) == 2
    assert len({l.unit_code for l in listings}) == 2


# ── bayut ───────────────────────────────────────────────────────────────────
def test_bayut_jsonld_cards_parse_from_fixture():
    adapter = BayutAdapter(live=False)
    html = (FIXTURES / "bayut-search.html").read_text(encoding="utf-8")
    listings = adapter.parse(html)
    assert len(listings) == 2
    first = listings[0]
    assert first.source == "bayut"
    assert first.external_id == "10554321"
    assert first.price_egp == 3_800_000.0
    assert first.area_sqm == 150.0
    assert first.phone_normalized == "+201002345678"
    assert first.raw["owner_flagged"] is True
    assert first.raw["parse_path"] == "jsonld"
    second = listings[1]
    assert second.raw["owner_flagged"] is True  # «Owner» badge word
    assert second.price_egp == 25_000.0


def test_bayut_dom_fallback_from_fixture():
    adapter = BayutAdapter(live=False)
    html = (FIXTURES / "bayut-dom.html").read_text(encoding="utf-8")
    listings = adapter.parse(html)
    assert len(listings) == 2
    first = listings[0]
    assert first.raw["parse_path"] == "dom"
    assert first.price_egp == 3_900_000.0
    assert first.area_sqm == 160.0
    assert first.compound == "Mivida"
    assert first.raw["owner_flagged"] is True
    second = listings[1]
    assert second.raw["owner_flagged"] is False  # agent card, no owner badge


# ── aqarmap ─────────────────────────────────────────────────────────────────
def test_aqarmap_json_payload_mode():
    adapter = AqarmapAdapter(live=False)
    payload = json.loads((FIXTURES / "aqarmap-results.json").read_text(encoding="utf-8"))
    listings = adapter.parse(payload)
    assert len(listings) == 2
    first = listings[0]
    assert first.compound == "Mivida"
    assert first.price_egp == 4_200_000.0
    assert first.area_sqm == 170.0
    assert first.phone_normalized == "+201098765432"
    assert first.raw["owner_flagged"] is True
    second = listings[1]
    assert second.raw["owner_flagged"] is False


def test_aqarmap_owner_param_and_url_merge():
    adapter = AqarmapAdapter(live=False)
    urls = adapter.search_urls()
    assert urls and all("owner=true" in u for u in urls)
    custom = AqarmapAdapter(live=False, owner_param={"from_owner": "1"})
    assert all("from_owner=1" in u for u in custom.search_urls())


# ── facebook ────────────────────────────────────────────────────────────────
def test_facebook_parse_feed_posts_fixture():
    html = (FIXTURES / "facebook-feed.html").read_text(encoding="utf-8")
    posts = parse_feed_posts(html)
    assert len(posts) == 3
    first = posts[0]
    assert first["author"] == "Ahmed Hassan"
    assert "انا المالك" in first["text"]
    assert first["post_url"].endswith("/posts/678901/")
    assert first["reactions_count"] == 14
    assert first["timestamp_unix"] == 1798200000
    assert posts[2]["text"] == "bump"


def test_facebook_posts_to_listings_filters_chatter():
    html = (FIXTURES / "facebook-feed.html").read_text(encoding="utf-8")
    posts = parse_feed_posts(html)
    listings = posts_to_listings(posts, "https://facebook.com/groups/123")
    # broker post (no phone, no unit evidence) and "bump" are dropped
    assert len(listings) == 1
    listing = listings[0]
    assert listing.source == "facebook"
    assert listing.phone_normalized == "+201001112233"
    assert listing.price_egp == 3_600_000.0
    assert listing.area_sqm == 150.0
    assert listing.compound == "Mivida"
    assert listing.floor == "3"
    assert listing.raw["owner_flagged"] is True
    assert listing.raw["group_url"].endswith("/groups/123")


def test_facebook_adapter_fixture_run():
    adapter = FacebookAdapter(live=False)
    listings = adapter.run()
    assert len(listings) == 1
    assert listings[0].source == "facebook"
    assert listings[0].source_type == "unknown"


# ── whatsapp (parse-engine.mjs port) ────────────────────────────────────────
def test_parse_posted_date_cairo_utc_conversion():
    d = parse_posted_date("15/6/26, 14:22")
    assert d["day"] == "2026-06-15"
    assert d["readable"] == "2026-06-15 14:22"
    assert d["iso"] == "2026-06-15T14:22:00Z"
    # Cairo is UTC+2: 14:22 wall == 12:22 UTC
    utc = datetime.fromtimestamp(d["timestamp"] / 1000, tz=timezone.utc)
    assert (utc.hour, utc.minute) == (12, 22)


def test_parse_posted_date_12h_markers():
    assert parse_posted_date("1/7/26, 4:45 pm")["readable"] == "2026-07-01 16:45"
    assert parse_posted_date("1/7/26, 4:45 م")["readable"] == "2026-07-01 16:45"
    assert parse_posted_date("1/7/26, 12:30 am")["readable"] == "2026-07-01 00:30"
    assert parse_posted_date("1/7/26, 12:30 ص")["readable"] == "2026-07-01 00:30"
    assert parse_posted_date("2026-07-01, 4:45 pm")["readable"] == "2026-07-01 16:45"


def test_parse_whatsapp_export_multiline():
    text = "\n".join(
        [
            "15/6/26, 14:22 - +201001234567: انا المالك",
            "سطر تابع لنفس الرسالة",
            "15/6/26, 14:23 - +201001234567: رسالة جديدة",
        ]
    )
    messages = parse_whatsapp_export(text)
    assert len(messages) == 2
    assert messages[0]["sender"] == "+201001234567"
    assert "سطر تابع" in messages[0]["text"]
    assert messages[1]["text"] == "رسالة جديدة"


def test_is_direct_owner_verbatim_clues():
    assert is_direct_owner("من المالك مباشرة، سعر مميز", "")
    assert is_direct_owner("", "حسن صاحب الشقة")
    assert is_direct_owner("fsbo — priced to sell", "")
    assert not is_direct_owner("شقة 150 متر في ميفيدا", "احمد")


def test_is_client_request_verbatim_clues():
    assert is_client_request("مطلوب شقة في الرحاب فورا")
    assert is_client_request("محتاج فيلا في التجمع")
    assert is_client_request("Looking for an apartment in New Cairo")
    assert not is_client_request("متاح شقة 150 متر في ميفيدا للبيع")


def test_extract_unit_details_price_and_compound():
    msg = {
        "timestamp_raw": "15/6/26, 14:22",
        "sender": "احمد",
        "text": "شقة 150 متر في ميفيدا، السعر 3.5 مليون",
    }
    details = extract_unit_details(msg)
    assert details["compound"] == "Mivida"
    assert details["compoundCode"] == "MVD"
    assert details["priceEgp"] == 3_500_000
    assert details["areaSqm"] == 150
    assert details["dealType"] == "Sale"  # > 400k threshold
    assert details["propertyType"] == "Apartment"
    assert details["unitCode"].startswith("SE-WA-")
    assert len(details["dupeHash"]) == 16


def test_extract_unit_details_rent_threshold():
    msg = {
        "timestamp_raw": "15/6/26, 14:22",
        "sender": "احمد",
        "text": "شقة للايجار 120 متر، الايجار 25000 شهريا",
    }
    details = extract_unit_details(msg)
    assert details["priceEgp"] == 25000
    assert details["dealType"] == "Rent"  # <= 400k


def test_group_detection():
    group_text = "\n".join(
        [
            "10/6/26, 08:00 - System: Ahmed created group \"Broker Group Chat\"",
            "10/6/26, 08:01 - Ahmed: مطلوب شقة في الرحاب",
            "10/6/26, 08:02 - Mona: عندي وحدة 200 متر",
        ]
    )
    assert detect_group(parse_whatsapp_export(group_text))
    individual = parse_whatsapp_export("15/6/26, 14:22 - احمد: مرحبا\n15/6/26, 14:23 - ليلى: أهلا")
    assert not detect_group(individual)
    # >= 3 distinct senders with no system markers is still a group
    three = parse_whatsapp_export(
        "15/6/26, 14:22 - احمد: مرحبا\n15/6/26, 14:23 - ليلى: أهلا\n15/6/26, 14:24 - سمير: مرحبا"
    )
    assert detect_group(three)


def test_scan_exports_owner_chats_kept_group_skipped():
    candidates = scan_exports(WA_DIR, "2026-06-01", "2026-12-04")
    assert len(candidates) == 2
    assert {c.phone_normalized for c in candidates} == {
        "+201001234567",
        "+201055544433",
    }
    assert all(c.source == "whatsapp" for c in candidates)


def test_scan_dir_counts_and_window_filtering():
    outcome = scan_dir(WA_DIR, "2026-06-01", "2026-12-04")
    assert len(outcome.records) == 4  # every chat produced a record
    assert outcome.groups_skipped == 1  # Broker Group Chat.txt
    assert outcome.skipped_other == 1  # Ahmed Random.txt (not an owner chat)
    unlabelled = next(
        r for r in outcome.records if "01055544433" in r["chatName"]
    )
    assert unlabelled["targeting"] == "unlabelled-direct-owner"
    assert unlabelled["ownerPhoneE164"] == "+201055544433"
    assert unlabelled["ownerPhoneLocal"] == "01055544433"
    # the 20/5/26 message predates the window → first in-window date is 1/7
    assert unlabelled["firstMessageDate"] == "2026-07-01"
    assert unlabelled["lastMessageDate"] == "2026-07-01"


def test_named_owner_chat_latest_unit_evidence():
    outcome = scan_dir(WA_DIR, "2026-06-01", "2026-12-04")
    named = next(r for r in outcome.records if "اونر" in r["chatName"])
    assert named["targeting"] == "name-اونر/owner"
    assert named["ownerPhoneE164"] == "+201001234567"
    evidence = named["lastUnitEvidence"]
    assert evidence is not None
    assert evidence["compound"] == "Mivida"
    assert evidence["priceEgp"] == 3_500_000
    assert evidence["areaSqm"] == 150
    assert evidence["dealType"] == "Sale"


def test_owners_dm_report_shape_matches_admin_apply_path():
    outcome = scan_dir(WA_DIR, "2026-06-01", "2026-12-04")
    inventory = [
        {"unit_code": "SE-1001", "owner_phone": "+201001234567", "status": "available", "compound": "Mivida"},
        {"unit_code": "SE-1002", "owner_phone": "01001234567", "status": "reserved", "compound": "Mivida"},
    ]
    report = build_report(outcome, inventory)
    # top-level shape mirrors scripts/ops/owners-dm-scan.mjs
    for key in (
        "generatedAt",
        "window",
        "mode",
        "chatsScanned",
        "groupsSkipped",
        "chatsSkippedOther",
        "ownersTargeted",
        "scannedChats",
        "plan",
    ):
        assert key in report
    plan = report["plan"]
    assert set(plan) == {"updates", "newOwners"}
    # the named owner matches inventory (both phone formats unify)
    assert len(plan["updates"]) == 1
    update = plan["updates"][0]
    assert update["owner_phone"] == "+201001234567"
    assert update["owner_name"]
    assert update["source_chat"]
    assert update["action"] == "update_unit_status"
    assert len(update["matched_units"]) == 2
    assert {u["unit_code"] for u in update["matched_units"]} == {"SE-1001", "SE-1002"}
    assert update["sheet_row_update"]["tab"] == "Master_Inventory"
    assert update["sheet_row_update"]["key_column"] == "Unit_Code"
    # the unlabelled owner is new
    assert len(plan["newOwners"]) == 1
    new_owner = plan["newOwners"][0]
    assert new_owner["owner_phone"] == "+201055544433"
    assert new_owner["action"] == "new_owner"
    assert new_owner["sheet_row_append"]["tab"] == "Owners Master"
    assert new_owner["sheet_row_append"]["values"]["Status"] == "مالك جديد"
    # private pipeline keys never leak into the report
    assert all(
        not k.startswith("_") for record in report["scannedChats"] for k in record
    )
    # the report JSON is serializable
    json.dumps(report, ensure_ascii=False)
