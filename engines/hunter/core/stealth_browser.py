"""Stealth browser, pacing scheduler and circuit breaker for the hunter.

RECONSTRUCTION NOTE (2026-12-05): rebuilt to the exact contract pinned by
``engines/tests/test_stealth.py`` and the adapters' usage
(``StealthBrowser(source).launch() → context`` / ``human_scroll(page)`` /
``close()``) after the original ``engines/hunter/core/`` package was
silently dropped by the root ``.gitignore`` ``core`` pattern.

  * ``PacingScheduler`` — the run-loop pacing we chose: randomized 18–42 min
    inter-run jitter, a 02:00–07:00 Africa/Cairo scraping pause (NO traffic at
    all) with ``sleep_until_action_allowed()`` deferral. The pause is our own
    precaution against a ban on his account, not an instruction from him.
  * ``CircuitBreaker`` — per-source trip on captcha / 403 / 429 with a
    randomized 4–6 h cooldown, state persisted to JSON so restarts keep the
    cooldown honest; a failure while OPEN extends the cooldown.
  * ``StealthBrowser`` — Playwright persistent-profile launcher with
    realistic viewport/UA randomization, ar-EG locale, Africa/Cairo
    timezone, optional residential-proxy rotation (``{session}``
    placeholder) and human scroll/click pacing. playwright-stealth is used
    when installed; a minimal init script keeps the baseline otherwise.
"""
from __future__ import annotations

import json
import random
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Optional, Tuple
from urllib.parse import urlparse, unquote

from engines.common.config import ENGINE_STATE_DIR, HunterConfig, get_settings
from engines.common.logging_utils import get_logger, mask_phone_in_text

logger = get_logger("hunter.stealth")

# Realistic desktop viewports (kept in sync with adapters/base.py REALISTIC_UAS).
REALISTIC_VIEWPORTS: Tuple[Tuple[int, int], ...] = (
    (1280, 720),
    (1366, 768),
    (1440, 900),
    (1536, 864),
    (1600, 900),
    (1920, 1080),
)

REALISTIC_UAS: Tuple[str, ...] = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
)

# Minimal anti-fingerprint baseline when playwright-stealth is unavailable
# (kept deliberately tiny — it only smooths the loudest navigator signals).
_STEALTH_FALLBACK_JS = (
    "Object.defineProperty(navigator, 'webdriver', {get: () => undefined});"
    "Object.defineProperty(navigator, 'languages', {get: () => ['ar-EG', 'ar', 'en-US', 'en']});"
    "Object.defineProperty(navigator, 'plugins', {get: () => [1, 2, 3, 4, 5]});"
    "window.chrome = window.chrome || {runtime: {}};"
)

# Fixed-offset fallback when zoneinfo/tzdata is unavailable (UTC+2 = Egypt
# standard time; DST months shift to +3 but the quiet-hours window is wide
# enough that the fallback stays safe).
_FIXED_OFFSETS: Dict[str, timedelta] = {
    "Africa/Cairo": timedelta(hours=2),
    "UTC": timedelta(hours=0),
}


def _local_timezone(name: str):
    """zoneinfo handle when available, else None (caller falls back)."""
    try:
        from zoneinfo import ZoneInfo

        return ZoneInfo(name)
    except Exception:  # noqa: BLE001 — ImportError or missing tzdata
        return None


# ── run-loop pacing ─────────────────────────────────────────────────────────
class PacingScheduler:
    """Jitter + quiet hours for the hunter RUN loop (not intra-page fetches)."""

    def __init__(
        self,
        config: Optional[HunterConfig] = None,
        rng: Optional[random.Random] = None,
    ):
        self._config = config or HunterConfig()
        self._rng = rng or random.Random()
        # Injectable for tests / daemon loops.
        self.now_fn: Callable[[], datetime] = datetime.now
        self.sleep_fn: Callable[[float], None] = time.sleep

    # ── jitter ────────────────────────────────────────────────────────────
    def next_delay_seconds(self) -> float:
        """Randomized inter-run delay inside [jitter_min, jitter_max] minutes."""
        low = max(self._config.jitter_min_minutes, 0) * 60
        high = max(self._config.jitter_max_minutes * 60, low)
        return self._rng.uniform(low, high)

    # ── quiet hours ───────────────────────────────────────────────────────
    def _to_local(self, moment: datetime) -> datetime:
        """Aware datetimes convert to the configured zone; naive datetimes
        are interpreted as local (Cairo) wall time already."""
        if moment.tzinfo is None:
            return moment
        tz = _local_timezone(self._config.timezone)
        if tz is not None:
            try:
                return moment.astimezone(tz)
            except (OverflowError, ValueError):
                pass
        offset = _FIXED_OFFSETS.get(self._config.timezone, timedelta(hours=2))
        return (moment + offset).replace(tzinfo=None)

    def is_quiet_hour(self, now: Optional[datetime] = None) -> bool:
        """True inside [quiet_hour_start, quiet_hour_end) local time; a window
        wrapping midnight (start > end) is supported."""
        start = self._config.quiet_hour_start
        end = self._config.quiet_hour_end
        if start == end:
            return False
        moment = now if now is not None else self.now_fn()
        hour = self._to_local(moment).hour
        if start < end:
            return start <= hour < end
        return hour >= start or hour < end

    def sleep_until_action_allowed(self) -> bool:
        """Sleep until the quiet window ends. Returns True when a sleep
        happened (quiet hours active), False when action is allowed now."""
        if not self.is_quiet_hour():
            return False
        now_local = self._to_local(self.now_fn())
        target = now_local.replace(
            hour=self._config.quiet_hour_end % 24, minute=0, second=0, microsecond=0
        )
        if target <= now_local:
            target += timedelta(days=1)
        seconds = (target - now_local).total_seconds()
        if seconds > 0:
            self.sleep_fn(seconds)
        return True


# ── circuit breaker ─────────────────────────────────────────────────────────
class CircuitBreaker:
    """Per-source breaker: captcha / 403 / 429 ⇒ randomized 4–6 h cooldown.

    State persists to a JSON file (default under engines/hunter/state/) so
    restarts keep the cooldown honest. A failure recorded while OPEN extends
    the cooldown from that moment. ``record_success()`` closes the breaker
    but keeps the trip count for observability.
    """

    _DEFAULT_STATE_PATH = ENGINE_STATE_DIR / "circuit-breaker.json"

    def __init__(
        self,
        state_path: Optional[Path] = None,
        *,
        config: Optional[HunterConfig] = None,
        rng: Optional[random.Random] = None,
        now_fn: Optional[Callable[[], datetime]] = None,
    ):
        self._config = config or HunterConfig()
        self._rng = rng or random.Random()
        self._now_fn = now_fn or datetime.now
        self._path = Path(state_path) if state_path is not None else self._DEFAULT_STATE_PATH
        self._state: Dict[str, Any] = self._load()

    # ── state I/O ─────────────────────────────────────────────────────────
    def _load(self) -> Dict[str, Any]:
        try:
            if self._path.is_file():
                data = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
        except (OSError, ValueError) as exc:
            logger.warning("circuit-breaker state unreadable (%s) — starting clean", exc)
        return {"open_until": None, "reason": None, "trips": 0}

    def _persist(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            self._path.write_text(
                json.dumps(self._state, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except OSError as exc:  # persisted state is best-effort
            logger.warning("circuit-breaker state not persisted: %s", exc)

    def _open_until_dt(self) -> Optional[datetime]:
        raw = self._state.get("open_until")
        if not raw:
            return None
        try:
            parsed = datetime.fromisoformat(str(raw))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            return None

    # ── API ───────────────────────────────────────────────────────────────
    @staticmethod
    def should_trip(signal: Any) -> bool:
        """True when an HTTP status / page body means 'source is blocking us':
        403, 429, captcha pages, access-denied WAF pages. A 404 (gone
        listing) or an ordinary page never trips."""
        if signal is None:
            return False
        if isinstance(signal, bool):
            return False
        if isinstance(signal, int):
            return signal in (403, 429)
        text = str(signal).lower()
        if "captcha" in text:
            return True
        if "access denied" in text or "unusual traffic" in text:
            return True
        return False

    def is_open(self) -> bool:
        deadline = self._open_until_dt()
        if deadline is None:
            return False
        now = self._now()
        return now < deadline

    def open_until(self) -> Optional[datetime]:
        """The active cooldown deadline (None when closed)."""
        deadline = self._open_until_dt()
        if deadline is None:
            return None
        return deadline if self._now() < deadline else None

    def record_failure(self, reason: str) -> datetime:
        """Trip (or extend) the cooldown. Returns the new deadline."""
        masked = mask_phone_in_text(str(reason or "blocked"))[:280]
        cooldown_hours = self._rng.uniform(
            self._config.cooldown_min_hours, max(self._config.cooldown_max_hours, self._config.cooldown_min_hours)
        )
        deadline = self._now() + timedelta(hours=cooldown_hours)
        self._state["open_until"] = deadline.isoformat()
        self._state["reason"] = masked
        self._state["trips"] = int(self._state.get("trips") or 0) + 1
        self._persist()
        logger.warning("circuit breaker OPEN for %.1fh: %s", cooldown_hours, masked)
        return deadline

    def record_success(self) -> None:
        """Close the breaker (trip count kept for observability)."""
        self._state["open_until"] = None
        self._state["reason"] = None
        self._persist()

    def snapshot(self) -> Dict[str, Any]:
        """Log-safe state projection (reason stays PII-masked)."""
        deadline = self._open_until_dt()
        return {
            "open": bool(deadline and self._now() < deadline),
            "open_until": deadline.isoformat() if deadline else None,
            "reason": self._state.get("reason"),
            "trips": int(self._state.get("trips") or 0),
        }

    def _now(self) -> datetime:
        now = self._now_fn()
        return now if now.tzinfo else now.replace(tzinfo=timezone.utc)


# ── stealth browser ─────────────────────────────────────────────────────────
class StealthBrowser:
    """Playwright persistent-profile browser with human pacing.

    Offline-safe: Playwright is imported lazily inside ``launch()`` — the
    tests import this module without Playwright installed.
    """

    def __init__(
        self,
        source: str,
        *,
        config: Optional[HunterConfig] = None,
        rng: Optional[random.Random] = None,
        sleep_fn: Callable[[float], None] = time.sleep,
    ):
        self.source = source
        self._config = config or HunterConfig()
        self._rng = rng or random.Random()
        self._sleep = sleep_fn
        self._playwright: Any = None
        self._context: Any = None

    # ── profile / options ──────────────────────────────────────────────
    @property
    def profile_dir(self) -> Path:
        """Persistent per-source profile (engines/hunter/state/<source>_profile)."""
        return ENGINE_STATE_DIR / f"{self.source}_profile"

    def context_options(self) -> Dict[str, Any]:
        """Randomized, realistic context options (locale ar-EG, Cairo tz)."""
        width, height = self._rng.choice(REALISTIC_VIEWPORTS)
        return {
            "locale": "ar-EG",
            "timezone_id": self._config.timezone or "Africa/Cairo",
            "viewport": {"width": width, "height": height},
            "user_agent": self._rng.choice(REALISTIC_UAS),
        }

    def proxy_url(self) -> Optional[str]:
        """Rotating residential-proxy URL or None. A ``{session}`` placeholder
        is replaced with a stable-per-launch ``sierra-<source>-<token>`` id so
        every launch rotates the exit IP; a fixed pool URL passes through."""
        pool = (self._config.proxy_pool_url or "").strip()
        if not pool:
            return None
        if "{session}" not in pool:
            return pool
        token = format(self._rng.getrandbits(24), "06x")
        return pool.replace("{session}", f"sierra-{self.source}-{token}")

    # ── lifecycle ─────────────────────────────────────────────────────
    def launch(self):
        """Start Playwright and open the persistent context. Returns the
        context (``context.new_page()`` for pages). Never called in tests."""
        from playwright.sync_api import sync_playwright  # lazy — offline-safe

        self._playwright = sync_playwright().start()
        options = self.context_options()
        proxy = self.proxy_url()
        kwargs: Dict[str, Any] = {
            "headless": False,
            "locale": options["locale"],
            "timezone_id": options["timezone_id"],
            "viewport": options["viewport"],
            "user_agent": options["user_agent"],
        }
        if proxy:
            kwargs["proxy"] = _playwright_proxy(proxy)
        self._context = self._playwright.chromium.launch_persistent_context(
            str(self.profile_dir), **kwargs
        )
        # playwright-stealth when available; tiny baseline otherwise.
        stealth_applied = False
        try:
            from playwright_stealth import Stealth  # type: ignore

            Stealth().apply_stealth_sync(self._context)
            stealth_applied = True
        except Exception:  # noqa: BLE001 — optional dependency / API drift
            pass
        if not stealth_applied:
            try:
                self._context.add_init_script(_STEALTH_FALLBACK_JS)
            except Exception:  # noqa: BLE001
                pass
        return self._context

    def human_scroll(self, page: Any, screens: int = 4) -> None:
        """Scroll the page the way a human skims results: wheel bursts with
        randomized pauses (lazy-loaded cards need the scroll)."""
        for _ in range(max(1, int(screens))):
            try:
                page.mouse.wheel(0, self._rng.randint(350, 800))
            except Exception:  # noqa: BLE001 — page may navigate mid-scroll
                break
            self._sleep(self._rng.uniform(0.4, 1.4))

    def human_pause(self, low: float = 0.8, high: float = 2.6) -> None:
        """A randomized think-time pause between interactions."""
        self._sleep(self._rng.uniform(low, high))

    def close(self) -> None:
        """Close the context + stop Playwright (idempotent)."""
        for closer, target in ((self._context, "context"), (self._playwright, "playwright")):
            if closer is None:
                continue
            try:
                if target == "context":
                    closer.close()
                else:
                    closer.stop()
            except Exception as exc:  # noqa: BLE001 — close must never raise
                logger.warning("stealth browser %s close failed: %s", target, exc)
        self._context = None
        self._playwright = None

    def __enter__(self) -> "StealthBrowser":
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.close()


def _playwright_proxy(proxy_url: str) -> Dict[str, str]:
    """URL → Playwright proxy dict ({server, username?, password?})."""
    parsed = urlparse(proxy_url)
    server = f"{parsed.scheme}://{parsed.hostname}" + (f":{parsed.port}" if parsed.port else "")
    out: Dict[str, str] = {"server": server}
    if parsed.username:
        out["username"] = unquote(parsed.username)
    if parsed.password:
        out["password"] = unquote(parsed.password)
    return out
