"""Facebook groups scanner — New Cairo / Fifth Settlement owner posts.

Configuration (owner-set env var, see engines/hunter/README.md)::

    SIERRA_HUNTER_FB_GROUP_URLS="https://facebook.com/groups/12345,https://…"

Flow (live mode only — fixture mode parses local HTML):

  1. launch a PERSISTENT Playwright context (profile under
     ``engines/hunter/state/facebook_profile/`` — cookies survive runs, so
     the owner logs in ONCE interactively; credentials are never stored or
     typed by this code);
  2. if a login form is detected → print instructions and exit cleanly
     (return no results — never attempt to log in ourselves);
  3. for each group URL: navigate → human-scroll several screens → collect
     post elements → parse with the PURE function :func:`parse_feed_posts`
     (also used by tests on fixture HTML);
  4. posts → phones (extract_phones) + owner keywords + unit details →
     PropertyListing / OwnerCandidate candidates tagged source='facebook'.

Safety doctrine:
  * NEVER auto-accept dialogs (a dismiss handler is installed — dismissing
    is safe, accepting could trigger notifications);
  * images/fonts/media are route-blocked for speed and bandwidth kindness;
  * per-group pacing goes through PacingScheduler (quiet hours + the
    18–42 min jitter between groups);
  * scan bookkeeping (last scan / last seen posts per group) persists to
    ``engines/hunter/state/fb_state.json`` (gitignored) so re-runs resume.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from engines.common.arabic import (
    OWNER_KEYWORDS,
    contains_any,
    parse_area_sqm,
    parse_price_egp,
    parse_unit_type,
    to_western_digits,
)
from engines.common.config import ENGINE_STATE_DIR, HunterConfig, get_settings
from engines.common.logging_utils import get_logger
from engines.common.models import OwnerCandidate, PropertyListing
from engines.hunter.adapters.base import (
    BaseAdapter,
    extract_phones,
    owner_badge_detected,
    require_bs4,
)
from engines.hunter.core.broker_filter import extract_compound, parse_floor, parse_finishing

logger = get_logger("hunter.facebook")

FB_STATE_PATH = ENGINE_STATE_DIR / "fb_state.json"

# Login-form markers — when any of these render, we are NOT logged in.
_LOGIN_MARKERS = (
    "login_form",
    "loginform",
    "m_login",
    "email",
    "pass",
)

_POST_URL_RES = (
    re.compile(r"story\.php"),
    re.compile(r"/posts/"),
    re.compile(r"/permalink/"),
    re.compile(r"groups/\d+/posts/"),
)


def parse_feed_posts(html: str) -> List[Dict[str, Any]]:
    """PURE fixture-testable parser: rendered feed HTML → post dicts.

    Keys: ``text`` / ``author`` / ``timestamp_text`` / ``post_url`` /
    ``reactions_count``. Works on the mobile-feed structure
    (``div.story_body_container`` with ``<header><h3><strong>author`` and an
    ``<abbr>`` timestamp) and degrades to ``[data-sierra-post]`` test hooks
    — never assumes a single rigid shape.
    """
    require_bs4()
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(html, "html.parser")
    posts: List[Dict[str, Any]] = []
    containers = soup.find_all(
        "div", class_=re.compile("story_body_container")
    ) or soup.find_all(attrs={"data-sierra-post": True})
    for container in containers:
        header = container.find(["header", "h3"])
        author = ""
        if header is not None:
            strong = header.find("a") or header.find("strong")
            if strong is not None:
                author = strong.get_text(" ", strip=True)
        abbr = container.find("abbr")
        timestamp_text = abbr.get_text(" ", strip=True) if abbr is not None else ""
        ts_attr = abbr.get("data-store") or abbr.get("data-utime") if abbr is not None else ""
        body = (
            container.find(attrs={"data-testid": "post_message"})
            or container.find(class_=re.compile("story_body|user_content"))
            or container
        )
        text = body.get_text("\n", strip=True)
        post_url = ""
        for link in container.find_all("a", href=True):
            href = str(link.get("href", ""))
            if any(rx.search(href) for rx in _POST_URL_RES):
                post_url = href
                break
        footer = container.find("footer")
        footer_text = footer.get_text(" ", strip=True) if footer is not None else ""
        m = re.search(r"(\d[\d,.]*)", footer_text)
        reactions = 0
        if m:
            try:
                reactions = int(m.group(1).replace(",", "").replace(".", ""))
            except ValueError:
                reactions = 0
        posts.append(
            {
                "text": text,
                "author": author,
                "timestamp_text": timestamp_text,
                "timestamp_unix": _parse_ts_attr(ts_attr),
                "post_url": post_url,
                "reactions_count": reactions,
                "container_id": container.get("id") or container.get("data-sierra-post") or "",
            }
        )
    return posts


def _parse_ts_attr(raw: Any) -> Optional[int]:
    """Facebook abbr data-utime / data-store {\"time\":N} → unix seconds."""
    if not raw:
        return None
    s = str(raw)
    m = re.search(r"\d{9,}", s)
    if m:
        try:
            return int(m.group(0))
        except ValueError:
            return None
    return None


def posts_to_listings(posts: List[Dict[str, Any]], group_url: str = "") -> List[PropertyListing]:
    """Feed posts → PropertyListing candidates (source='facebook').

    Phones + owner keywords + unit details are extracted; owner evidence is
    kept in ``raw`` (the BrokerFilter decides owner/broker downstream).
    Posts with neither phone nor unit evidence are skipped — group chatter
    ("bump", "متاح؟") would otherwise flood the pipeline.
    """
    listings: List[PropertyListing] = []
    for post in posts:
        text = str(post.get("text") or "")
        if len(text) < 20:
            continue
        western = to_western_digits(text)
        phones = extract_phones(western)
        price = parse_price_egp(western)
        area = parse_area_sqm(western)
        compound = extract_compound(western)
        if not phones and not (price or area or compound):
            continue
        listed_at = None
        ts = post.get("timestamp_unix")
        if isinstance(ts, int) and ts > 0:
            listed_at = datetime.fromtimestamp(ts, tz=timezone.utc)
        owner_flag = owner_badge_detected(text) or contains_any(text, OWNER_KEYWORDS)
        listings.append(
            PropertyListing(
                source="facebook",
                external_id=str(post.get("container_id") or "") or None,
                listing_url=str(post.get("post_url") or "") or None,
                title=text[:140],
                description=text[:2000],
                compound=compound or "",
                unit_type=parse_unit_type(western) or "",
                area_sqm=area,
                price_egp=price,
                floor=parse_floor(western),
                finishing=parse_finishing(western),
                phone_raw=phones[0] if phones else "",
                owner_name=str(post.get("author") or ""),
                listed_at=listed_at,
                raw={
                    "owner_flagged": owner_flag,
                    "author": post.get("author", ""),
                    "timestamp_text": post.get("timestamp_text", ""),
                    "reactions_count": post.get("reactions_count", 0),
                    "group_url": group_url,
                },
            )
        )
    return listings


def posts_to_owner_candidates(posts: List[Dict[str, Any]], group_url: str = "") -> List[OwnerCandidate]:
    """Posts with direct-owner evidence + a phone → OwnerCandidate rows."""
    out: List[OwnerCandidate] = []
    for post in posts:
        text = str(post.get("text") or "")
        phones = extract_phones(to_western_digits(text))
        if not phones:
            continue
        if not (owner_badge_detected(text) or contains_any(text, OWNER_KEYWORDS)):
            continue
        ts = post.get("timestamp_unix")
        seen = datetime.fromtimestamp(ts, tz=timezone.utc) if isinstance(ts, int) and ts > 0 else None
        out.append(
            OwnerCandidate(
                name=str(post.get("author") or ""),
                phone_raw=phones[0],
                chat_name=group_url,
                source="facebook",
                message_text=text[:2000],
                last_seen=seen,
                evidence={
                    "post_url": post.get("post_url", ""),
                    "reactions_count": post.get("reactions_count", 0),
                    "group_url": group_url,
                },
            )
        )
    return out


class FacebookAdapter(BaseAdapter):
    source_id = "facebook"

    SEARCH_URL_TEMPLATES: Dict[str, str] = {}  # groups come from HunterConfig

    def __init__(self, *, config: Optional[HunterConfig] = None, **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.config = config or get_settings().hunter
        self.state_path = FB_STATE_PATH

    # ── configuration ──────────────────────────────────────────────────────
    def search_urls(self) -> List[str]:
        """Group URLs come from HunterConfig.facebook_group_urls (env
        SIERRA_HUNTER_FB_GROUP_URLS) — the standard env-URL override also
        wins when the operator sets it directly."""
        override = super().search_urls()
        return override or [u for u in self.config.facebook_group_urls if u]

    # ── BaseAdapter contract ───────────────────────────────────────────────
    def discover(self) -> Any:
        """Live mode: launch, login-check, then yield each group's rendered
        feed HTML (after human scrolling). Exits cleanly with no yields when
        not logged in — instructions are printed, never credentials."""
        from engines.hunter.core.stealth_browser import (
            PacingScheduler,
            StealthBrowser,
        )

        groups = self.search_urls()
        if not groups:
            self.notes.append(
                "facebook: no groups configured — set SIERRA_HUNTER_FB_GROUP_URLS"
            )
            return

        scheduler = PacingScheduler(config=self.config, sleep_fn=self._sleep)
        browser = StealthBrowser(self.source_id, config=self.config)
        try:
            context = browser.launch()
            # Speed + bandwidth kindness: block images / fonts / media.
            context.route(
                "**/*",
                lambda route: (
                    route.abort()
                    if route.request.resource_type in ("image", "font", "media")
                    else route.continue_()
                ),
            )
            page = context.new_page()
            # NEVER auto-accept dialogs — dismiss is the safe default.
            page.on("dialog", lambda dialog: dialog.dismiss())
            page.goto("https://www.facebook.com/", wait_until="domcontentloaded", timeout=45000)
            if self._login_form_present(page):
                self._print_login_instructions()
                return
            for index, group_url in enumerate(groups):
                if index > 0:
                    # Per-group pacing via the scheduler (jitter + quiet hours).
                    delay = scheduler.next_delay_seconds()
                    logger.info("pacing: sleeping %d s before next group", delay)
                    self._sleep(delay)
                scheduler.sleep_until_action_allowed()
                try:
                    page.goto(group_url, wait_until="domcontentloaded", timeout=45000)
                    browser.human_scroll(page, screens=5)
                    yield page.content()
                except Exception as exc:  # noqa: BLE001 — one group ≠ the run
                    self.notes.append(f"facebook group failed ({group_url}): {exc}")
        finally:
            browser.close()

    def parse(self, html_or_payload: Any) -> List[PropertyListing]:
        """Feed HTML → listings (pure; same path as fixtures)."""
        posts = parse_feed_posts(str(html_or_payload))
        return posts_to_listings(posts)

    # ── run (fixture-aware) ────────────────────────────────────────────────
    def run(self, max_items=None, since=None):  # type: ignore[override]
        listings: List[PropertyListing] = []
        if self.live:
            payloads = self.discover()
        else:
            payloads = self._fixture_payloads()
            if not payloads:
                self.notes.append(
                    "no facebook fixtures — live plan: " + self.would_do_description()
                )
                return []
            self.used_fixtures = True
        for payload in payloads:
            for listing in self.parse(payload):
                listing.source_type = "unknown"
                listings.append(listing)
                if max_items is not None and len(listings) >= max_items:
                    return self._finalize(listings, since)
        return self._finalize(listings, since)

    # ── owner candidates (person-level output) ─────────────────────────────
    def run_owner_candidates(self) -> List[OwnerCandidate]:
        """All owner-evidence posts as person-level candidates (live mode
        drives the browser; fixture mode reads local fixtures)."""
        candidates: List[OwnerCandidate] = []
        payloads = (
            self.discover() if self.live else self._fixture_payloads()
        )
        group_urls = self.search_urls()
        for index, payload in enumerate(payloads):
            group_url = group_urls[index] if index < len(group_urls) else ""
            candidates.extend(
                posts_to_owner_candidates(parse_feed_posts(str(payload)), group_url)
            )
        return candidates

    # ── login handling ─────────────────────────────────────────────────────
    @staticmethod
    def _login_form_present(page: Any) -> bool:
        """Login-form heuristic: password inputs / login form ids visible."""
        try:
            if page.query_selector("input[type='password']") is not None:
                return True
            html = page.content().lower()
            return any(marker in html for marker in ("m_login", "login_form", "log into facebook"))
        except Exception:  # noqa: BLE001 — treat render errors as not-logged-in
            return True

    @staticmethod
    def _print_login_instructions() -> None:
        print(
            "\n" + "=" * 68
            + "\nFacebook session not logged in."
            + "\nThis tool NEVER enters credentials for you. Once, manually:"
            + "\n  1. python -m engines.hunter.run --sources facebook --live"
            + "\n     (a non-headless window opens — or run a headed chromium"
            + "\n      against state/facebook_profile/)"
            + "\n  2. log in with the OWNER's account + 2FA in that window,"
            + "\n  3. close the window — cookies persist in the profile dir,"
            + "\n  4. re-run the scan headless."
            + "\nNo passwords are stored or logged by this code."
            + "\n" + "=" * 68 + "\n"
        )

    # ── state bookkeeping ──────────────────────────────────────────────────
    def load_state(self) -> Dict[str, Any]:
        try:
            if self.state_path.is_file():
                data = json.loads(self.state_path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
        except (OSError, ValueError):
            pass
        return {"groups": {}}

    def save_state(self, scanned_groups: List[str]) -> None:
        """Persist last-scan timestamps so re-runs can resume/pace."""
        state = self.load_state()
        now = datetime.now(timezone.utc).isoformat()
        for group in scanned_groups:
            state["groups"][group] = {"last_scan_at": now}
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            self.state_path.write_text(
                json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except OSError as exc:
            logger.warning("fb_state.json not persisted: %s", exc)
