"""Adapter contract + shared extraction helpers for the owner hunt.

Every source adapter (dubizzle / bayut / aqarmap / facebook / whatsapp)
follows the same shape so ``engines.hunter.run`` can drive them uniformly:

  * ``source_id``       — stable id, also the env/fixture key;
  * ``discover()``      — live mode: yields raw fetched payloads (HTML pages,
                          URLs, JSON) one at a time;
  * ``parse(payload)``  — pure payload → listings conversion (no network);
  * ``run(max_items, since)`` — discover→parse, normalize, dedupe, cut off.

Doctrine pinned by the owner spec:
  * adapters NEVER decide ``source_type`` — everything is tagged
    ``'unknown'`` here and owner/broker is decided downstream by
    ``engines.hunter.core.broker_filter.BrokerFilter``;
  * owner *evidence* (badges, keywords) is preserved in ``listing.raw``;
  * no network side effects beyond fetching the public pages themselves;
  * offline-first: without ``live=True`` adapters run on local fixtures
    under ``engines/tests/fixtures/`` (tests never touch the network);
  * per-request politeness: realistic UA, hard timeout, small randomized
    delay between fetches (the 18–42 min scheduler jitter lives in
    ``stealth_browser.PacingScheduler`` for *run-loop* pacing, not
    intra-page fetches).

Note: ``parse()`` returns a *list* of PropertyListing. The base contract in
the spec says ``parse(html_or_payload) -> PropertyListing`` but one fetched
search page legitimately carries 20–40 cards — returning a list keeps
fetching honest (one fetch in, one payload out) and mirrors how ``run``
consumes it. Documented deviation, see engines/hunter/README.md.
"""
from __future__ import annotations

import json
import os
import random
import re
import time
from abc import ABC, abstractmethod
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urljoin

import requests

from engines.common.arabic import contains_any, normalize_egypt_phone, to_western_digits
from engines.common.logging_utils import get_logger
from engines.common.models import PropertyListing

logger = get_logger("hunter.adapters")

try:  # bs4 is a guarded dependency: fixtures/tests must run without it.
    from bs4 import BeautifulSoup  # type: ignore
except ImportError:  # pragma: no cover
    BeautifulSoup = None  # type: ignore


def require_bs4() -> None:
    """Raise a clear error when BeautifulSoup is missing (only when a parser
    that needs it is actually invoked)."""
    if BeautifulSoup is None:
        raise RuntimeError(
            "beautifulsoup4 is not installed — run: pip install -r engines/requirements.txt"
        )


REPO_ROOT = Path(__file__).resolve().parents[3]
FIXTURES_DIR = REPO_ROOT / "engines" / "tests" / "fixtures"

# Realistic desktop UAs (kept in sync with core.stealth_browser — duplicated
# deliberately so the requests path has zero Playwright imports).
REALISTIC_UAS: Tuple[str, ...] = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
)

# Owner badge vocabulary — «من المالك», «Direct From Owner», plain "owner"
# badge in meta/title. The bare word is matched with word boundaries so
# "homeowner"/"ownership" don't false-positive.
OWNER_BADGE_MARKERS: Tuple[str, ...] = (
    "من المالك",
    "من مالك",
    "مالك مباشر",
    "direct from owner",
    "direct owner",
    "by owner",
    "fsbo",
)
_OWNER_WORD_RE = re.compile(r"\bowner\b", re.IGNORECASE)

# Egyptian mobile shapes: 01xxxxxxxxx / +201… / 00201… (with separators).
_EG_PHONE_RE = re.compile(r"(?:\+?00?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}")
_INTL_PHONE_RE = re.compile(r"\+\d[\d\s\-]{7,14}\d")


# ── shared extraction helpers (pure, testable) ──────────────────────────────
def extract_jsonld_items(soup: Any) -> List[Dict[str, Any]]:
    """All JSON-LD objects on a page, flattened (@graph expanded).

    Portals embed listings as schema.org ``ItemList``/``Product`` graphs;
    parsing is fully defensive because real pages routinely carry one broken
    script tag (trailing commas, HTML entities) — one bad block must not
    kill the good ones.
    """
    items: List[Dict[str, Any]] = []
    if soup is None:
        return items
    for tag in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw = tag.string or tag.get_text() or ""
        raw = raw.strip()
        if not raw:
            continue
        try:
            data = json.loads(raw)
        except (ValueError, TypeError):
            continue
        queue = data if isinstance(data, list) else [data]
        for node in queue:
            if not isinstance(node, dict):
                continue
            items.append(node)
            graph = node.get("@graph")
            if isinstance(graph, list):
                items.extend(g for g in graph if isinstance(g, dict))
    return items


def extract_og_meta(soup: Any) -> Dict[str, str]:
    """OpenGraph (+ fallback name=) meta properties → dict."""
    out: Dict[str, str] = {}
    if soup is None:
        return out
    for tag in soup.find_all("meta"):
        key = tag.get("property") or tag.get("name")
        content = tag.get("content")
        if key and content:
            key = str(key)
            if key.startswith("og:") or key in ("title", "description"):
                out.setdefault(key, str(content))
    return out


def extract_phones(text: str) -> List[str]:
    """Extract + normalize + dedupe phone numbers from free text.

    Egyptian shapes first (matching the WhatsApp parse engine), then a
    generic international pass. Dedupe is by normalized value, order kept —
    the first number in a listing is the one the advertiser wants called.
    """
    if not text:
        return []
    western = to_western_digits(str(text))
    seen: set = set()
    out: List[str] = []
    candidates: List[str] = []
    candidates.extend(m.group(0) for m in _EG_PHONE_RE.finditer(western))
    candidates.extend(m.group(0) for m in _INTL_PHONE_RE.finditer(western))
    for raw in candidates:
        normalized = normalize_egypt_phone(raw)
        if not normalized or len(normalized) < 7:
            continue
        if normalized not in seen:
            seen.add(normalized)
            out.append(normalized)
    return out


def extract_photos(soup: Any, base_url: str = "") -> List[str]:
    """Photo URLs from <img> tags (src / data-src / srcset first candidate),
    absolutized against ``base_url``; data URIs, icons and sprites skipped.
    """
    photos: List[str] = []
    if soup is None:
        return photos
    for img in soup.find_all("img"):
        url = img.get("data-src") or img.get("data-lazy-src") or img.get("src")
        if not url and img.get("srcset"):
            url = str(img.get("srcset")).split(",")[0].split(" ")[0]
        if not url:
            continue
        url = str(url).strip()
        if url.startswith("data:") or url.endswith(".svg"):
            continue
        if any(hint in url.lower() for hint in ("logo", "icon", "sprite", "avatar", "placeholder")):
            continue
        if base_url:
            url = urljoin(base_url, url)
        if url not in photos:
            photos.append(url)
    return photos


def owner_badge_detected(text: str) -> bool:
    """True when the text/meta/title carries an owner badge («من المالك»,
    «Direct From Owner», or a standalone English "owner" badge word)."""
    if not text:
        return False
    if contains_any(text, OWNER_BADGE_MARKERS):
        return True
    return bool(_OWNER_WORD_RE.search(str(text)))


# ── base adapter ────────────────────────────────────────────────────────────
class BaseAdapter(ABC):
    """Abstract source adapter — see module docstring for the contract."""

    source_id: str = "base"
    #: default search endpoints; overridden per-source via SIERRA_HUNTER_<SOURCE>_URL
    SEARCH_URL_TEMPLATES: Dict[str, str] = {}

    def __init__(
        self,
        *,
        live: bool = False,
        timeout: float = 15.0,
        polite_delay: Tuple[float, float] = (2.0, 5.0),
        rng: Optional[random.Random] = None,
        sleep_fn=time.sleep,
        session: Optional[requests.Session] = None,
    ) -> None:
        self.live = live
        self.timeout = timeout
        self.polite_delay = polite_delay
        self.rng = rng or random.Random()
        self._sleep = sleep_fn
        self._session = session or requests.Session()
        self._session.headers.update(
            {
                "User-Agent": self.rng.choice(REALISTIC_UAS),
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "ar-EG,ar;q=0.9,en;q=0.8",
            }
        )
        self._last_fetch_at: Optional[float] = None
        # Populated in fixture mode when nothing was found (run.py prints it).
        self.notes: List[str] = []
        # True after a run() that actually consumed local fixture payloads
        # (lets the CLI distinguish "plan-only" offline runs from empty hunts).
        self.used_fixtures = False

    # ── URL configuration ────────────────────────────────────────────────
    def env_url_key(self) -> str:
        return f"SIERRA_HUNTER_{self.source_id.upper()}_URL"

    def search_urls(self) -> List[str]:
        """Search endpoints: env override (comma-separated) first, then the
        built-in templates. Empty when neither is configured."""
        raw = os.environ.get(self.env_url_key(), "").strip()
        if raw:
            return [u.strip() for u in raw.split(",") if u.strip()]
        return [u for u in self.SEARCH_URL_TEMPLATES.values() if u]

    # ── abstract contract ────────────────────────────────────────────────
    @abstractmethod
    def discover(self) -> Iterable[Any]:
        """Yield raw payloads (HTML strings / URLs / JSON dicts) to parse."""

    @abstractmethod
    def parse(self, html_or_payload: Any) -> List[PropertyListing]:
        """Convert ONE raw payload into listings (pure, no network)."""

    # ── fixture support (offline mode) ───────────────────────────────────
    def fixture_paths(self) -> List[Path]:
        """Fixture payloads for this source (``<source_id>*.html``/``*.json``
        under engines/tests/fixtures/), sorted for determinism."""
        if not FIXTURES_DIR.is_dir():
            return []
        paths: List[Path] = []
        for pattern in (f"{self.source_id}*.html", f"{self.source_id}*.json", f"{self.source_id}*.txt"):
            paths.extend(sorted(FIXTURES_DIR.glob(pattern)))
        seen = set()
        unique = []
        for p in paths:
            if p not in seen:
                seen.add(p)
                unique.append(p)
        return unique

    def _fixture_payloads(self) -> List[Any]:
        payloads: List[Any] = []
        for path in self.fixture_paths():
            try:
                if path.suffix == ".json":
                    payloads.append(json.loads(path.read_text(encoding="utf-8")))
                else:
                    payloads.append(path.read_text(encoding="utf-8", errors="replace"))
            except (OSError, ValueError) as exc:
                self.notes.append(f"fixture {path.name} unreadable: {exc}")
        return payloads

    def would_do_description(self) -> str:
        """Human description of the live plan (printed in offline dry-runs)."""
        urls = self.search_urls()
        if not urls:
            return f"{self.source_id}: no search URLs configured (set {self.env_url_key()})"
        return f"{self.source_id}: would fetch {len(urls)} search URL(s): " + ", ".join(urls)

    # ── polite fetching (live mode) ──────────────────────────────────────
    def polite_get(self, url: str, **kwargs: Any) -> requests.Response:
        """GET with realistic UA, timeout and a randomized polite delay since
        the previous fetch. Raises requests exceptions (callers decide how
        graceful to be)."""
        now = time.monotonic()
        if self._last_fetch_at is not None:
            wait = self.rng.uniform(*self.polite_delay) - (now - self._last_fetch_at)
            if wait > 0:
                self._sleep(wait)
        self._last_fetch_at = time.monotonic()
        kwargs.setdefault("timeout", self.timeout)
        return self._session.get(url, **kwargs)

    # ── pipeline entrypoint ──────────────────────────────────────────────
    def run(
        self,
        max_items: Optional[int] = None,
        since: Optional[datetime] = None,
    ) -> List[PropertyListing]:
        """discover → parse → normalize → dedupe (→ max_items cutoff).

        In fixture mode (default) payloads come from local fixtures; with
        none present the adapter returns [] and leaves a note describing what
        it *would* fetch, so the CLI can print-and-exit-0 offline.
        """
        listings: List[PropertyListing] = []
        if self.live:
            payloads = self.discover()
        else:
            payloads = self._fixture_payloads()
            if not payloads:
                self.notes.append(f"no fixtures for {self.source_id} — live plan: {self.would_do_description()}")
                return []
            self.used_fixtures = True
        for payload in payloads:
            try:
                parsed = self.parse(payload)
            except Exception as exc:  # noqa: BLE001 — one bad page never kills the run
                logger.warning("%s: parse failed on one payload: %s", self.source_id, exc)
                continue
            for listing in parsed:
                # Adapters never decide owner/broker — always 'unknown' here.
                listing.source_type = "unknown"
                listings.append(listing)
                if max_items is not None and len(listings) >= max_items:
                    return self._finalize(listings, since)
        return self._finalize(listings, since)

    @staticmethod
    def _finalize(listings: List[PropertyListing], since: Optional[datetime]) -> List[PropertyListing]:
        """Dedupe by unit_code + apply the ``since`` cutoff."""
        deduped: List[PropertyListing] = []
        seen: set = set()
        for listing in listings:
            key = listing.unit_code
            if key in seen:
                continue
            if since is not None and listing.listed_at is not None:
                listed = listing.listed_at
                if listed.tzinfo is None:
                    from datetime import timezone

                    listed = listed.replace(tzinfo=timezone.utc)
                if listed < since:
                    continue
            seen.add(key)
            deduped.append(listing)
        return deduped
