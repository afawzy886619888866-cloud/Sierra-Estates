"""Bayut Egypt adapter — https://www.bayut.eg (NOT .com.eg).

Search shapes (env-overridable via ``SIERRA_HUNTER_BAYUT_URL``)::

    https://www.bayut.eg/en/cairo/apartments-for-sale-in-new-cairo/
    https://www.bayut.eg/en/cairo/apartments-for-rent-in-new-cairo/

Bayut is a React SPA that server-renders listing cards with JSON-LD
(``ItemPage``/``ItemList``) *and* an embedded ``window.__INITIAL_STATE__``
blob. We parse defensively:

  1. JSON-LD first (the stable, schema.org-typed source);
  2. embedded state JSON second (regex-extracted, brace-balanced — never
     assume one shape, pages differ between deployments);
  3. DOM fallback (``<article>``/``<a>`` cards with price spans).

Owner detection: «Owner» agent badges / «Direct Owner» tags. Owner evidence
is preserved in ``raw['owner_flagged']``; cards are NOT dropped here (unlike
dubizzle's owner-only query) — the BrokerFilter decides, because bayut's
"agent" badge vocabulary is noisier and hard-filtering would lose owners who
forgot the badge. ``source_type`` stays 'unknown'.
"""
from __future__ import annotations

import json
import re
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

BASE_URL = "https://www.bayut.eg"

_BED_RE = re.compile(r"(\d+)\s*(?:bed(?:room)?s?|غرف|غرفة)", re.IGNORECASE)
_BATH_RE = re.compile(r"(\d+)\s*(?:bath(?:room)?s?|حمامات|حمام)", re.IGNORECASE)
# Agent-line markers — a card naming an *agency* is broker evidence we keep
# in raw for the filter stage (never used to hard-drop).
_AGENT_RE = re.compile(r"\b(agent|agency|broker)\b", re.IGNORECASE)


def extract_embedded_json(html: str, marker: str = "window.__INITIAL_STATE__") -> Optional[Any]:
    """Extract a JS-assigned JSON blob without assuming its shape.

    Finds ``marker = {`` / ``marker = {...};`` and brace-balances from the
    first ``{`` while respecting string literals — script blobs routinely
    contain ``;`` and nested braces that would break a naive regex split.
    Returns None when the marker is absent or the JSON is invalid (caller
    falls back to JSON-LD / DOM).
    """
    idx = html.find(marker)
    if idx < 0:
        return None
    start = html.find("{", idx + len(marker))
    if start < 0:
        return None
    depth = 0
    in_string = False
    escaped = False
    for pos in range(start, len(html)):
        ch = html[pos]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                candidate = html[start : pos + 1]
                try:
                    return json.loads(candidate)
                except ValueError:
                    return None
    return None


class BayutAdapter(BaseAdapter):
    source_id = "bayut"

    SEARCH_URL_TEMPLATES: Dict[str, str] = {
        "sale": f"{BASE_URL}/en/cairo/apartments-for-sale-in-new-cairo/",
        "rent": f"{BASE_URL}/en/cairo/apartments-for-rent-in-new-cairo/",
    }

    # ── live discovery ─────────────────────────────────────────────────────
    def discover(self) -> Iterable[Any]:
        """Yield search-page HTML for each configured search URL, page 1
        (bayut paginates via /page-N/ paths; only the first page is fetched
        per run to stay inside the pacing doctrine)."""
        for url in self.search_urls():
            try:
                resp = self.polite_get(url)
            except Exception as exc:  # noqa: BLE001 — one dead URL ≠ dead run
                self.notes.append(f"bayut search failed ({url}): {exc}")
                continue
            if resp.status_code == 200:
                yield resp.text
            else:
                self.notes.append(f"bayut search {url} -> HTTP {resp.status_code}")

    # ── parsing ────────────────────────────────────────────────────────────
    def parse(self, html_or_payload: Any) -> List[PropertyListing]:
        require_bs4()
        html = str(html_or_payload)
        soup = self._soup(html)
        listings = self._parse_jsonld(soup, html)
        if listings:
            return listings
        listings = self._parse_initial_state(html)
        if listings:
            return listings
        return self._parse_dom(soup)

    @staticmethod
    def _soup(html: str):
        from bs4 import BeautifulSoup

        return BeautifulSoup(html, "html.parser")

    # 1) JSON-LD ────────────────────────────────────────────────────────────
    def _parse_jsonld(self, soup: Any, html: str) -> List[PropertyListing]:
        out: List[PropertyListing] = []
        for item in extract_jsonld_items(soup):
            for node in self._walk_list_items(item):
                listing = self._jsonld_item_to_listing(node)
                if listing is not None:
                    out.append(listing)
        return out

    @staticmethod
    def _walk_list_items(node: Any) -> List[Dict[str, Any]]:
        """Collect candidate listing dicts from ItemList/ItemPage structures
        (itemListElement[].item, ItemPage.mainEntity, …) without assuming a
        single fixed shape."""
        found: List[Dict[str, Any]] = []
        if isinstance(node, dict):
            node_type = str(node.get("@type", "")).lower()
            if node_type in ("itemlist", "itempage") or "itemlistelement" in node:
                for element in node.get("itemListElement") or []:
                    if isinstance(element, dict):
                        candidate = element.get("item", element)
                        if isinstance(candidate, dict):
                            found.append(candidate)
                main = node.get("mainEntity")
                if isinstance(main, dict):
                    found.extend(BayutAdapter._walk_list_items(main))
        return found

    def _jsonld_item_to_listing(self, node: Dict[str, Any]) -> Optional[PropertyListing]:
        name = str(node.get("name") or "")
        url = str(node.get("url") or "")
        if not name and not url:
            return None
        text = " ".join(
            str(node.get(k) or "")
            for k in ("name", "description", "address", "disambiguatingDescription")
        )
        offers = node.get("offers") or {}
        if isinstance(offers, dict):
            text += " " + str(offers.get("price") or "") + " EGP"
        phones = extract_phones(
            to_western_digits(str(node.get("telephone") or "") + " " + text)
        )
        full_url = url if url.startswith("http") else BASE_URL + url
        return PropertyListing(
            source=self.source_id,
            external_id=self._external_id(full_url),
            listing_url=full_url,
            title=normalize_text(name),
            compound=extract_compound(text) or "",
            unit_type=parse_unit_type(text) or "",
            area_sqm=parse_area_sqm(text),
            price_egp=parse_price_egp(text) or (
                float(offers.get("price")) if isinstance(offers, dict) and offers.get("price") else None
            ),
            phone_raw=phones[0] if phones else "",
            photos=self._photos(node),
            raw={
                "owner_flagged": owner_badge_detected(name + " " + text),
                "parse_path": "jsonld",
            },
        )

    @staticmethod
    def _photos(node: Dict[str, Any]) -> List[str]:
        photos: List[str] = []
        raw_photo = node.get("photo") or node.get("image")
        candidates = raw_photo if isinstance(raw_photo, list) else [raw_photo]
        for candidate in candidates:
            if isinstance(candidate, dict):
                candidate = candidate.get("url") or candidate.get("contentUrl")
            if isinstance(candidate, str) and candidate.startswith("http"):
                photos.append(candidate)
        return photos

    # 2) embedded state ─────────────────────────────────────────────────────
    def _parse_initial_state(self, html: str) -> List[PropertyListing]:
        state = extract_embedded_json(html)
        if not isinstance(state, dict):
            return []
        # Walk the state for listing-shaped dicts (url + name/price keys);
        # the exact nesting differs between deployments so we search broadly
        # but shallowly (depth cap keeps this cheap on huge states).
        found: List[Dict[str, Any]] = []

        def walk(node: Any, depth: int = 0) -> None:
            if depth > 8 or len(found) > 200:
                return
            if isinstance(node, dict):
                if node.get("url") and (node.get("price") or node.get("title")):
                    found.append(node)
                    return
                for value in node.values():
                    walk(value, depth + 1)
            elif isinstance(node, list):
                for value in node:
                    walk(value, depth + 1)

        walk(state)
        out: List[PropertyListing] = []
        for node in found:
            text = " ".join(
                str(node.get(k) or "")
                for k in ("title", "price", "location", "description")
            )
            url = str(node.get("url") or "")
            full_url = url if url.startswith("http") else BASE_URL + url
            phones = extract_phones(to_western_digits(text))
            out.append(
                PropertyListing(
                    source=self.source_id,
                    external_id=self._external_id(full_url),
                    listing_url=full_url,
                    title=normalize_text(str(node.get("title") or "")),
                    compound=extract_compound(text) or "",
                    unit_type=parse_unit_type(text) or "",
                    area_sqm=parse_area_sqm(text) or self._num(node.get("area")),
                    price_egp=parse_price_egp(text) or self._num(node.get("price")),
                    phone_raw=phones[0] if phones else "",
                    raw={
                        "owner_flagged": owner_badge_detected(text),
                        "parse_path": "initial_state",
                    },
                )
            )
        return out

    @staticmethod
    def _num(value: Any) -> Optional[float]:
        try:
            if value is None or value == "":
                return None
            return float(str(value).replace(",", ""))
        except (TypeError, ValueError):
            return None

    # 3) DOM fallback ───────────────────────────────────────────────────────
    def _parse_dom(self, soup: Any) -> List[PropertyListing]:
        out: List[PropertyListing] = []
        og = extract_og_meta(soup)
        seen: set = set()
        containers = soup.find_all(["article", "li"])
        if not containers:
            containers = [soup]
        for container in containers:
            link = container.find("a", href=True) if container.name != "a" else container
            if link is None or not link.get("href"):
                continue
            href = str(link.get("href"))
            if "/cairo" not in href and "bayut" not in href and not href.startswith("/"):
                continue
            full_url = href if href.startswith("http") else BASE_URL + href
            if full_url in seen:
                continue
            heading = container.find(["h2", "h3", "a"])
            title = normalize_text(
                heading.get_text(" ", strip=True) if heading else og.get("og:title", "")
            )
            text = container.get_text(" ", strip=True)
            if not title or len(text) < 20:
                continue
            seen.add(full_url)
            bed = _BED_RE.search(text)
            bath = _BATH_RE.search(text)
            phones = extract_phones(to_western_digits(text))
            out.append(
                PropertyListing(
                    source=self.source_id,
                    external_id=self._external_id(full_url),
                    listing_url=full_url,
                    title=title,
                    compound=extract_compound(text) or "",
                    unit_type=parse_unit_type(text) or "",
                    area_sqm=parse_area_sqm(text),
                    price_egp=parse_price_egp(text),
                    bedrooms=int(bed.group(1)) if bed else None,
                    bathrooms=int(bath.group(1)) if bath else None,
                    phone_raw=phones[0] if phones else "",
                    photos=extract_photos(container, full_url),
                    raw={
                        "owner_flagged": owner_badge_detected(title + " " + text),
                        "agent_line": bool(_AGENT_RE.search(text)),
                        "parse_path": "dom",
                    },
                )
            )
        return out

    @staticmethod
    def _external_id(url: str) -> Optional[str]:
        """Bayut listing URLs end with a numeric id segment
        (…/apartment-150-sqm-1234567/)."""
        path = url.split("?")[0].rstrip("/")
        last = path.split("/")[-1]
        digits = re.findall(r"\d+", last)
        if digits:
            return max(digits, key=len)
        return None
