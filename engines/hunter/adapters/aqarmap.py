"""Aqarmap adapter — JS SPA, stealth-rendered live / JSON-payload fixtures.

aqarmap.com.eg renders its search results client-side, so:

  * LIVE mode drives the shared :class:`StealthBrowser` (Playwright,
    persistent profile, human scrolling) and parses the *rendered* DOM;
  * OFFLINE mode (tests / dry-run) consumes a JSON payload file
    (``engines/tests/fixtures/aqarmap-*.json``) shaped like their internal
    search API — no Playwright needed anywhere on the test path.

Owner filter: aqarmap exposes a «من المالك» toggle that maps to a query
param — ``OWNER_PARAM = {"owner": "true"}`` (configurable per instance /
env). Cards are kept with owner evidence in ``raw['owner_flagged']``;
``source_type`` stays 'unknown' for the BrokerFilter.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional
from urllib.parse import urlencode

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
    extract_phones,
    extract_photos,
    owner_badge_detected,
    require_bs4,
)
from engines.hunter.core.broker_filter import extract_compound

BASE_URL = "https://aqarmap.com.eg"

_BED_RE = re.compile(r"(\d+)\s*(?:bed(?:room)?s?|غرف|غرفة|نوم)", re.IGNORECASE)
_BATH_RE = re.compile(r"(\d+)\s*(?:bath(?:room)?s?|حمامات|حمام)", re.IGNORECASE)


class AqarmapAdapter(BaseAdapter):
    source_id = "aqarmap"

    #: «من المالك» toggle → query param (configurable; some deployments use
    #: `listing_type=owner` or `from_owner=1` — override via constructor).
    OWNER_PARAM: Dict[str, str] = {"owner": "true"}

    SEARCH_URL_TEMPLATES: Dict[str, str] = {
        "ar": f"{BASE_URL}/ar/search/",
        "en": f"{BASE_URL}/en/search/",
    }

    def __init__(self, *, owner_param: Optional[Dict[str, str]] = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.owner_param = dict(owner_param or self.OWNER_PARAM)

    # ── URLs ───────────────────────────────────────────────────────────────
    def search_urls(self) -> List[str]:
        """Base templates + the owner toggle param merged in."""
        urls = super().search_urls()
        out: List[str] = []
        for url in urls:
            if self.owner_param and not any(
                f"{k}=" in url for k in self.owner_param
            ):
                sep = "&" if "?" in url else "?"
                url = f"{url}{sep}{urlencode(self.owner_param)}"
            out.append(url)
        return out

    # ── live discovery (Playwright) ────────────────────────────────────────
    def discover(self) -> Iterable[Any]:
        """Render each search URL with StealthBrowser and yield the rendered
        HTML after human scrolling (cards lazy-load on scroll)."""
        from engines.hunter.core.stealth_browser import StealthBrowser

        browser = StealthBrowser(self.source_id)
        try:
            context = browser.launch()
            page = context.new_page()
            for url in self.search_urls():
                try:
                    page.goto(url, wait_until="domcontentloaded", timeout=45000)
                    browser.human_scroll(page, screens=4)
                    yield page.content()
                except Exception as exc:  # noqa: BLE001 — one URL failing ≠ run failing
                    self.notes.append(f"aqarmap render failed ({url}): {exc}")
        finally:
            browser.close()

    # ── parsing ────────────────────────────────────────────────────────────
    def parse(self, html_or_payload: Any) -> List[PropertyListing]:
        """JSON payload (dict) → structured mode; str → rendered cards."""
        if isinstance(html_or_payload, dict):
            return self._parse_json_payload(html_or_payload)
        return self._parse_rendered_html(str(html_or_payload))

    # JSON payload mode (tests / API dumps) ────────────────────────────────
    def _parse_json_payload(self, payload: Dict[str, Any]) -> List[PropertyListing]:
        results = payload.get("results")
        if not isinstance(results, list):
            results = payload.get("listings") if isinstance(payload.get("listings"), list) else []
        out: List[PropertyListing] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            text = " ".join(
                str(item.get(k) or "")
                for k in ("title", "description", "compound", "location", "price_text")
            )
            url = str(item.get("url") or item.get("link") or "")
            full_url = url if url.startswith("http") else BASE_URL + url
            phones = extract_phones(to_western_digits(str(item.get("phone") or "") + " " + text))
            owner_flag = bool(item.get("owner")) or owner_badge_detected(text)
            out.append(
                PropertyListing(
                    source=self.source_id,
                    external_id=str(item.get("id") or "") or None,
                    listing_url=full_url or None,
                    title=normalize_text(str(item.get("title") or "")),
                    compound=str(item.get("compound") or "") or extract_compound(text) or "",
                    unit_type=parse_unit_type(text) or "",
                    area_sqm=self._num(item.get("area_sqm")) or parse_area_sqm(text),
                    price_egp=self._num(item.get("price")) or parse_price_egp(text),
                    bedrooms=self._int(item.get("bedrooms")),
                    bathrooms=self._int(item.get("bathrooms")),
                    phone_raw=phones[0] if phones else "",
                    photos=[u for u in item.get("photos", []) if isinstance(u, str)],
                    raw={
                        "owner_flagged": owner_flag,
                        "parse_path": "json_payload",
                    },
                )
            )
        return out

    # Rendered-HTML mode (live) ─────────────────────────────────────────────
    def _parse_rendered_html(self, html: str) -> List[PropertyListing]:
        require_bs4()
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(html, "html.parser")
        out: List[PropertyListing] = []
        seen: set = set()
        # Rendered cards carry a *card-ish* class; matching loosely keeps the
        # parser alive through redesigns.
        cards = soup.find_all(
            attrs={"class": re.compile(r"(property|listing|unit)[-_ ]?card", re.I)}
        )
        if not cards:
            cards = soup.find_all("article")
        for card in cards:
            link = card.find("a", href=True)
            href = str(link.get("href")) if link is not None else ""
            if href in seen and href:
                continue
            if href:
                seen.add(href)
            full_url = href if href.startswith("http") else BASE_URL + href
            heading = card.find(["h2", "h3", "h4"])
            title = normalize_text(heading.get_text(" ", strip=True)) if heading else ""
            text = card.get_text(" ", strip=True)
            if not title and len(text) < 15:
                continue
            bed = _BED_RE.search(text)
            bath = _BATH_RE.search(text)
            phones = extract_phones(to_western_digits(text))
            out.append(
                PropertyListing(
                    source=self.source_id,
                    external_id=self._external_id(full_url),
                    listing_url=full_url or None,
                    title=title,
                    compound=extract_compound(text) or "",
                    unit_type=parse_unit_type(text) or "",
                    area_sqm=parse_area_sqm(text),
                    price_egp=parse_price_egp(text),
                    bedrooms=int(bed.group(1)) if bed else None,
                    bathrooms=int(bath.group(1)) if bath else None,
                    phone_raw=phones[0] if phones else "",
                    photos=extract_photos(card, full_url or BASE_URL),
                    raw={
                        "owner_flagged": owner_badge_detected(title + " " + text),
                        "parse_path": "rendered_html",
                    },
                )
            )
        return out

    # ── small utils ────────────────────────────────────────────────────────
    @staticmethod
    def _num(value: Any) -> Optional[float]:
        try:
            if value is None or value == "":
                return None
            return float(str(value).replace(",", ""))
        except (TypeError, ValueError):
            return None

    @staticmethod
    def _int(value: Any) -> Optional[int]:
        num = AqarmapAdapter._num(value)
        return int(num) if num is not None else None

    @staticmethod
    def _external_id(url: str) -> Optional[str]:
        digits = re.findall(r"\d+", url.split("?")[0])
        return max(digits, key=len) if digits else None
