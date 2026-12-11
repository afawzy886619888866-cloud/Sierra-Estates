"""Dubizzle Egypt adapter — grounded URL patterns (verified search shapes).

Search (owner-direct filter is part of the URL query vocabulary):

  * https://www.dubizzle.com.eg/en/properties/apartments-duplex-for-sale/q-direct-from-owner/
  * https://www.dubizzle.com.eg/ar/properties/apartments-duplex-for-sale/q-direct-from-owner/
  * pagination: ``?page=N``

Parsing strategy (cards are obfuscated-class HTML, so we key on semantics):
  * a card is an ``<a href=".../properties/...">`` with a heading (h2/h3) —
    price/area/beds/baths live in the surrounding ``li``/``article``;
  * price uses ``parse_price_egp`` so «3.5 مليون», «EGP 3,500,000» and
    «7,200,000» all work;
  * dubizzle hides phones behind a contact form — the phone is extracted
    ONLY when it leaks into the listing page JSON-LD (``telephone``), else
    left empty with ``raw['phone_hidden'] = True`` so the pipeline knows why;
  * ONLY owner-flagged cards are kept («Direct from Owner» / «من المالك» in
    title/badges) — that is the whole point of the ``q-direct-from-owner``
    query; ``source_type`` stays 'unknown' for BrokerFilter to decide.

Env overrides: ``SIERRA_HUNTER_DUBIZZLE_URL`` (comma-separated, incl. the
``q-direct-from-owner`` segment).
"""
from __future__ import annotations

import re
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from engines.common.arabic import (
    normalize_text,
    parse_area_sqm,
    parse_price_egp,
    parse_unit_type,
    to_western_digits,
)
from engines.common.models import PropertyListing
from engines.hunter.adapters.base import (
    BaseAdapter,
    extract_jsonld_items,
    extract_og_meta,
    extract_phones,
    extract_photos,
    owner_badge_detected,
    require_bs4,
)
from engines.hunter.core.broker_filter import extract_compound

BASE_URL = "https://www.dubizzle.com.eg"

_BED_RE = re.compile(r"(\d+)\s*(?:bed(?:room)?s?|غرف|غرفة)", re.IGNORECASE)
_BATH_RE = re.compile(r"(\d+)\s*(?:bath(?:room)?s?|حمامات|حمام)", re.IGNORECASE)
_LISTING_PATH_RE = re.compile(r"/properties/")
_DATE_POSTED_RE = re.compile(
    r"(?:dateposted|date_posted)[\"']?\s*[:=]\s*[\"']?(\d{4}-\d{2}-\d{2})", re.IGNORECASE
)


class DubizzleAdapter(BaseAdapter):
    source_id = "dubizzle"

    SEARCH_URL_TEMPLATES: Dict[str, str] = {
        # Verified shapes: the q-direct-from-owner segment restricts to
        # owner-flagged ads; ar + en covers both UI languages.
        "en": f"{BASE_URL}/en/properties/apartments-duplex-for-sale/q-direct-from-owner/",
        "ar": f"{BASE_URL}/ar/properties/apartments-duplex-for-sale/q-direct-from-owner/",
    }

    def __init__(self, *, max_listing_page_fetches: int = 10, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        # How many card pages to open for phone/photo enrichment (live mode
        # only) — bounded so one run can never hammer the portal.
        self.max_listing_page_fetches = max_listing_page_fetches

    # ── live discovery ─────────────────────────────────────────────────────
    def discover(self) -> Iterable[Any]:
        """Yield search-page HTML (page 1..N) with enriched card payloads.

        Live mode only. Each yielded payload is either the raw search-page
        HTML or an enriched ``{'card': <html>, 'listing_html': <html|None>}``
        dict produced after politely fetching the card's detail page for the
        hidden-phone check.
        """
        fetched_pages = 0
        enriched = 0
        for url in self.search_urls():
            page = 1
            while True:
                target = url if page == 1 else f"{url}{'&' if '?' in url else '?'}page={page}"
                resp = self.polite_get(target)
                if resp.status_code != 200:
                    self.notes.append(
                        f"dubizzle search {target} -> HTTP {resp.status_code}, stopping"
                    )
                    break
                html = resp.text
                fetched_pages += 1
                cards = self._card_elements(self._soup(html))
                yield html
                # Enrich the first cards of the first page only (phones).
                if page == 1:
                    for card in cards:
                        if enriched >= self.max_listing_page_fetches:
                            break
                        link = self._card_link(card)
                        if not link:
                            continue
                        try:
                            detail = self.polite_get(link)
                        except Exception:  # noqa: BLE001 — enrichment is optional
                            continue
                        enriched += 1
                        if detail.status_code == 200:
                            yield {
                                "card": str(card),
                                "listing_html": detail.text,
                                "base_url": BASE_URL,
                            }
                page += 1
                if not cards or fetched_pages >= 5:
                    break  # no more results (or politeness cap reached)

    # ── parsing ────────────────────────────────────────────────────────────
    def parse(self, html_or_payload: Any) -> List[PropertyListing]:
        require_bs4()
        if isinstance(html_or_payload, dict):
            return self._parse_enriched_card(html_or_payload)
        html = str(html_or_payload)
        soup = self._soup(html)
        # A listing detail page (JSON-LD w/ telephone) parses as one listing;
        # everything else is treated as a search results page of cards.
        if self._looks_like_listing_page(soup):
            listing = self._parse_listing_page(soup, html)
            return [listing] if listing else []
        out: List[PropertyListing] = []
        for card in self._card_elements(soup):
            listing = self._card_to_listing(card, BASE_URL)
            if listing is not None:
                out.append(listing)
        return out

    # ── helpers ────────────────────────────────────────────────────────────
    @staticmethod
    def _soup(html: str):
        from bs4 import BeautifulSoup

        return BeautifulSoup(html, "html.parser")

    @staticmethod
    def _card_elements(soup: Any) -> List[Any]:
        """Listing cards: <a href="*/properties/*"> that contain a heading
        (h2/h3/h4) or carry an aria-label themselves. The enclosing
        li/article (when present) carries the price/meta spans."""
        cards: List[Any] = []
        seen_parents = set()
        for a in soup.find_all("a", href=_LISTING_PATH_RE):
            heading = a.find(["h2", "h3", "h4"])
            if heading is None and not a.get("aria-label"):
                continue
            parent = a.find_parent(["li", "article"]) or a
            key = id(parent)
            if key in seen_parents:
                continue
            seen_parents.add(key)
            cards.append(parent)
        return cards

    @staticmethod
    def _card_link(card: Any) -> Optional[str]:
        a = card.find("a", href=_LISTING_PATH_RE) if card.name != "a" else card
        if a is None or not a.get("href"):
            return None
        href = str(a.get("href"))
        if href.startswith("/"):
            href = BASE_URL + href
        return href

    def _card_to_listing(self, card: Any, base_url: str) -> Optional[PropertyListing]:
        """One search card → PropertyListing (None when not owner-flagged or
        not parseable). Only owner-flagged cards survive, per the owner spec.
        """
        link = self._card_link(card)
        heading = card.find(["h2", "h3", "h4"])
        title = normalize_text(heading.get_text(" ", strip=True)) if heading else ""
        if not title:
            # Cards without a heading: the card link's own aria-label, else
            # any labeled element inside the card.
            a = card.find("a", href=_LISTING_PATH_RE) if card.name != "a" else card
            if a is not None and a.get("aria-label"):
                title = normalize_text(str(a.get("aria-label")))
            else:
                aria = card.find(attrs={"aria-label": True})
                title = normalize_text(str(aria["aria-label"])) if aria else ""
        full_text = card.get_text(" ", strip=True)
        if not link or not title:
            return None
        # Owner filter: keep only «Direct from Owner» / «من المالك» cards.
        if not (owner_badge_detected(title) or owner_badge_detected(full_text)):
            return None

        western = to_western_digits(full_text)
        phone_candidates = extract_phones(western)
        bed = _BED_RE.search(western)
        bath = _BATH_RE.search(western)
        return PropertyListing(
            source=self.source_id,
            external_id=self._external_id(link),
            listing_url=link,
            title=title,
            compound=extract_compound(full_text) or "",
            district=self._district(card, full_text),
            unit_type=parse_unit_type(full_text) or "",
            area_sqm=parse_area_sqm(full_text),
            price_egp=parse_price_egp(full_text),
            bedrooms=int(bed.group(1)) if bed else None,
            bathrooms=int(bath.group(1)) if bath else None,
            phone_raw=phone_candidates[0] if phone_candidates else "",
            photos=extract_photos(card, link),
            raw={
                "owner_flagged": True,
                "card_text": full_text[:500],
                # dubizzle hides phones behind the contact form; when the
                # search card has none we flag it so enrichment is attempted.
                "phone_hidden": not phone_candidates,
            },
        )

    @staticmethod
    def _district(card: Any, full_text: str) -> str:
        """Best-effort district/location from a labeled element, else ''."""
        el = card.find(attrs={"aria-label": re.compile("location", re.IGNORECASE)})
        if el is not None:
            return normalize_text(el.get_text(" ", strip=True))
        el = card.find(class_=re.compile("location", re.IGNORECASE))
        if el is not None:
            return normalize_text(el.get_text(" ", strip=True))
        return ""

    @staticmethod
    def _external_id(url: str) -> Optional[str]:
        """external_id from the URL slug digits — dubizzle listing URLs end
        with the numeric/D-prefixed id segment (…-D-<id>/)."""
        path = url.split("?")[0].rstrip("/")
        m = re.search(r"[_-]D-?([A-Za-z0-9]+)$", path)
        if m:
            return m.group(1)
        last = path.split("/")[-1]
        digits = re.findall(r"\d+", last)
        if digits:
            return max(digits, key=len)
        return None

    # ── listing detail page ────────────────────────────────────────────────
    @staticmethod
    def _looks_like_listing_page(soup: Any) -> bool:
        items = extract_jsonld_items(soup)
        for item in items:
            if str(item.get("@type", "")).lower() in (
                "realestatelisting",
                "residence",
                "singlefamilyresidence",
                "apartment",
                "product",
            ) and (item.get("telephone") or item.get("name")):
                return True
        return False

    def _parse_listing_page(self, soup: Any, html: str) -> Optional[PropertyListing]:
        """Detail page: JSON-LD first (name/telephone/photo/datePosted),
        OpenGraph fallback, DOM text last."""
        og = extract_og_meta(soup)
        text = soup.get_text(" ", strip=True)
        jsonld_name = jsonld_phone = jsonld_photo = None
        posted: Optional[datetime] = None
        for item in extract_jsonld_items(soup):
            jsonld_name = jsonld_name or item.get("name")
            jsonld_phone = jsonld_phone or item.get("telephone")
            jsonld_photo = jsonld_photo or item.get("photo") or item.get("image")
            raw_date = item.get("datePosted")
            if raw_date and posted is None:
                try:
                    posted = datetime.fromisoformat(str(raw_date)[:10] + "T00:00:00+00:00")
                except ValueError:
                    posted = None
        m = _DATE_POSTED_RE.search(html)
        if m and posted is None:
            try:
                posted = datetime.fromisoformat(m.group(1) + "T00:00:00+00:00")
            except ValueError:
                posted = None
        phones = extract_phones(to_western_digits(str(jsonld_phone or "")) + " " + to_western_digits(text))
        photos = extract_photos(soup, BASE_URL)
        if isinstance(jsonld_photo, str) and jsonld_photo.startswith("http"):
            photos = [jsonld_photo] + [p for p in photos if p != jsonld_photo]
        title = normalize_text(str(jsonld_name or og.get("og:title", "")))
        url = og.get("og:url") or BASE_URL
        return PropertyListing(
            source=self.source_id,
            external_id=self._external_id(url),
            listing_url=url if url.startswith("http") else BASE_URL,
            title=title,
            compound=extract_compound(text) or "",
            unit_type=parse_unit_type(text) or "",
            area_sqm=parse_area_sqm(text),
            price_egp=parse_price_egp(text),
            phone_raw=phones[0] if phones else "",
            photos=photos,
            listed_at=posted,
            raw={
                "owner_flagged": owner_badge_detected(title + " " + text),
                "phone_from_jsonld": bool(jsonld_phone),
                "phone_hidden": not phones,
            },
        )

    def _parse_enriched_card(self, payload: Dict[str, Any]) -> List[PropertyListing]:
        """``{'card': html, 'listing_html': …}`` — the card fields plus any
        phone/photos/date the detail page leaked (JSON-LD telephone)."""
        card_html = str(payload.get("card") or "")
        soup = self._soup(card_html)
        cards = self._card_elements(soup)
        if not cards:
            return []
        listing = self._card_to_listing(cards[0], str(payload.get("base_url") or BASE_URL))
        if listing is None:
            return []
        detail_html = payload.get("listing_html")
        if detail_html:
            detail_soup = self._soup(str(detail_html))
            detail = self._parse_listing_page(detail_soup, str(detail_html))
            if detail is not None:
                if detail.phone_normalized:
                    listing.phone_raw = detail.phone_raw or listing.phone_raw
                    listing.phone_normalized = detail.phone_normalized
                    listing.raw["phone_hidden"] = False
                    listing.raw["phone_from_jsonld"] = bool(
                        detail.raw.get("phone_from_jsonld")
                    )
                if detail.listed_at:
                    listing.listed_at = detail.listed_at
                if detail.photos:
                    listing.photos = list(detail.photos) + [
                        p for p in listing.photos if p not in detail.photos
                    ]
        return [listing]
