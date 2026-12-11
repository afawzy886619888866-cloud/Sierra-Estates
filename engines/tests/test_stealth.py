"""Stealth browser / scheduler / circuit breaker tests — deterministic, no sleeping."""
from __future__ import annotations

import random
from datetime import datetime, timedelta, timezone

from engines.common.config import HunterConfig
from engines.hunter.core.stealth_browser import (
    REALISTIC_VIEWPORTS,
    CircuitBreaker,
    PacingScheduler,
    StealthBrowser,
)


# ── jitter ──────────────────────────────────────────────────────────────────
def test_next_delay_seconds_within_jitter_bounds():
    config = HunterConfig(jitter_min_minutes=18, jitter_max_minutes=42)
    scheduler = PacingScheduler(config=config, rng=random.Random(42))
    for _ in range(200):
        delay = scheduler.next_delay_seconds()
        assert 18 * 60 <= delay <= 42 * 60


def test_next_delay_seconds_degenerate_window():
    scheduler = PacingScheduler(
        config=HunterConfig(jitter_min_minutes=5, jitter_max_minutes=5), rng=random.Random(1)
    )
    assert scheduler.next_delay_seconds() == 5 * 60


# ── quiet hours ─────────────────────────────────────────────────────────────
def make_scheduler() -> PacingScheduler:
    return PacingScheduler(
        config=HunterConfig(quiet_hour_start=2, quiet_hour_end=7, timezone="Africa/Cairo")
    )


def test_quiet_hour_boundaries_local():
    s = make_scheduler()
    # naive datetimes are interpreted as local (Cairo) wall time
    assert not s.is_quiet_hour(datetime(2026, 12, 4, 1, 59))  # open
    for hour in range(2, 7):
        assert s.is_quiet_hour(datetime(2026, 12, 4, hour, 30))  # 02:00–06:59 quiet
    assert not s.is_quiet_hour(datetime(2026, 12, 4, 7, 0))  # open again


def test_quiet_hour_boundaries_utc_aware():
    s = make_scheduler()
    # 04:30 UTC == 06:30 Cairo (UTC+2) → quiet
    assert s.is_quiet_hour(datetime(2026, 12, 4, 4, 30, tzinfo=timezone.utc))
    # 05:00 UTC == 07:00 Cairo → open
    assert not s.is_quiet_hour(datetime(2026, 12, 4, 5, 0, tzinfo=timezone.utc))


def test_quiet_hour_wrapping_midnight():
    s = PacingScheduler(
        config=HunterConfig(quiet_hour_start=22, quiet_hour_end=6, timezone="Africa/Cairo")
    )
    assert s.is_quiet_hour(datetime(2026, 12, 4, 23, 0))
    assert s.is_quiet_hour(datetime(2026, 12, 5, 2, 0))
    assert not s.is_quiet_hour(datetime(2026, 12, 4, 12, 0))


def test_sleep_until_action_allowed_never_sleeps_when_open():
    s = make_scheduler()
    slept: list = []
    s.sleep_fn = lambda seconds: slept.append(seconds)
    assert s.sleep_until_action_allowed() is False
    assert slept == []


def test_sleep_until_action_allowed_sleeps_in_quiet_hours():
    s = make_scheduler()
    slept: list = []
    s.sleep_fn = lambda seconds: slept.append(seconds)
    s.now_fn = lambda: datetime(2026, 12, 4, 3, 0, tzinfo=timezone.utc)  # 05:00 Cairo
    assert s.sleep_until_action_allowed() is True
    assert len(slept) == 1
    # 05:00 Cairo → quiet ends 07:00 Cairo → ~2h wait
    assert 1.9 * 3600 <= slept[0] <= 2.1 * 3600


# ── circuit breaker (fake clock, no real sleeping) ─────────────────────────
class FakeClock:
    def __init__(self, start: datetime) -> None:
        self.now = start

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **kwargs) -> None:
        self.now = self.now + timedelta(**kwargs)


def test_should_trip_detection():
    assert CircuitBreaker.should_trip(403)
    assert CircuitBreaker.should_trip(429)
    assert not CircuitBreaker.should_trip(200)
    assert not CircuitBreaker.should_trip(404)  # gone listing ≠ blocked source
    assert CircuitBreaker.should_trip("<html>please complete the CAPTCHA</html>")
    assert CircuitBreaker.should_trip("Access Denied — unusual traffic from your network")
    assert not CircuitBreaker.should_trip("<html>شقة للبيع 150 متر</html>")
    assert not CircuitBreaker.should_trip(None)


def test_breaker_trip_cooldown_and_expiry(tmp_path):
    clock = FakeClock(datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc))
    config = HunterConfig(cooldown_min_hours=4, cooldown_max_hours=4)  # deterministic
    breaker = CircuitBreaker(
        tmp_path / "cb.json", config=config, rng=random.Random(1), now_fn=clock
    )
    assert not breaker.is_open()

    deadline = breaker.record_failure("captcha page")
    assert breaker.is_open()
    assert 3.9 <= (deadline - clock.now).total_seconds() / 3600 <= 4.1

    clock.advance(hours=3)
    assert breaker.is_open()
    clock.advance(hours=1, minutes=1)
    assert not breaker.is_open()  # cooldown expired

    breaker.record_success()
    assert breaker.snapshot()["trips"] == 1
    assert not breaker.is_open()


def test_breaker_trip_while_open_extends_cooldown(tmp_path):
    clock = FakeClock(datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc))
    config = HunterConfig(cooldown_min_hours=4, cooldown_max_hours=4)
    breaker = CircuitBreaker(
        tmp_path / "cb.json", config=config, rng=random.Random(2), now_fn=clock
    )
    breaker.record_failure("403")
    first_deadline = breaker.open_until()

    clock.advance(hours=2)
    breaker.record_failure("429 again")  # still open → must extend
    assert breaker.open_until() > first_deadline
    assert breaker.snapshot()["trips"] == 2
    # past the OLD deadline but before the EXTENDED one → still open
    clock.advance(hours=2, minutes=30)  # 14:30 (old deadline 14:00, new 16:00)
    assert breaker.is_open()
    clock.advance(hours=1, minutes=31)  # 16:01 — past the extended deadline
    assert not breaker.is_open()


def test_breaker_state_persists_across_instances(tmp_path):
    clock = FakeClock(datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc))
    config = HunterConfig(cooldown_min_hours=4, cooldown_max_hours=6)
    path = tmp_path / "cb.json"
    breaker = CircuitBreaker(path, config=config, rng=random.Random(3), now_fn=clock)
    breaker.record_failure("captcha")

    # a fresh instance (same state file, real clock injected) sees it open
    reloaded = CircuitBreaker(path, config=config, rng=random.Random(4), now_fn=clock)
    assert reloaded.is_open()
    assert reloaded.snapshot()["reason"] == "captcha"
    reloaded.record_success()
    assert not CircuitBreaker(path, config=config, rng=random.Random(5), now_fn=clock).is_open()


def test_breaker_masks_pii_in_reason(tmp_path):
    clock = FakeClock(datetime(2026, 12, 4, 10, 0, tzinfo=timezone.utc))
    breaker = CircuitBreaker(
        tmp_path / "cb.json",
        config=HunterConfig(cooldown_min_hours=4, cooldown_max_hours=4),
        rng=random.Random(1),
        now_fn=clock,
    )
    breaker.record_failure("blocked for phone 01001234567")
    assert "01001234567" not in breaker.snapshot()["reason"]
    assert "•" in breaker.snapshot()["reason"]


# ── StealthBrowser (no launch — offline configuration checks) ───────────────
def test_context_options_locale_timezone_viewport():
    browser = StealthBrowser(
        "dubizzle", config=HunterConfig(timezone="Africa/Cairo"), rng=random.Random(3)
    )
    options = browser.context_options()
    assert options["locale"] == "ar-EG"
    assert options["timezone_id"] == "Africa/Cairo"
    assert (options["viewport"]["width"], options["viewport"]["height"]) in REALISTIC_VIEWPORTS
    assert options["user_agent"].startswith("Mozilla/5.0")
    # randomization actually varies across instances
    other = StealthBrowser(
        "dubizzle", config=HunterConfig(), rng=random.Random(99)
    ).context_options()
    assert options["viewport"] != other["viewport"] or options["user_agent"] != other["user_agent"]


def test_proxy_rotation_with_session_placeholder():
    config = HunterConfig(
        proxy_pool_url="http://user-cc-eg-sessid-{session}:pass@gate.example.com:7000"
    )
    browser = StealthBrowser("dubizzle", config=config, rng=random.Random(5))
    first = browser.proxy_url()
    second = browser.proxy_url()
    assert first and second
    assert first != second  # session token rotates per launch
    assert "{session}" not in first
    assert first.startswith("http://user-cc-eg-sessid-sierra-dubizzle-")
    # no pool configured → no proxy (no-op)
    assert StealthBrowser("dubizzle", config=HunterConfig()).proxy_url() is None
    # pool without placeholder is passed through as-is
    fixed = HunterConfig(proxy_pool_url="http://gate.example.com:7000")
    assert StealthBrowser("dubizzle", config=fixed).proxy_url() == "http://gate.example.com:7000"


def test_profile_dir_per_source():
    browser = StealthBrowser("facebook", config=HunterConfig())
    assert browser.profile_dir.name == "facebook_profile"
    assert "state" in str(browser.profile_dir)
