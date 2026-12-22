"""Engine configuration — environment-driven, secret-safe.

Reads the same env contract as the Next.js app (see repo ``.env.example``):
``SUPABASE_URL``, ``NEXT_PUBLIC_SUPABASE_ANON_KEY``, ``SUPABASE_SERVICE_ROLE_KEY``
(server envs only), ``AIRTABLE_API_KEY`` / ``AIRTABLE_BASE_ID`` /
``AIRTABLE_TABLE_NAME``, ``GOOGLE_GENAI_API_KEY``, ``DEEPSEEK_API_URL`` /
``DEEPSEEK_API_KEY``, ``WF_SHEET_WRITE_URL`` / ``WF_SHEET_WRITE_SECRET``,
``TELEGRAM_BOT_TOKEN``, plus the ``SIERRA_HUNTER_*`` tuning keys.

Rules:
  * ``.env`` files are loaded (python-dotenv, never overriding real env).
  * Secret values are NEVER logged — ``Settings.mask()`` reports presence.
  * ``SUPABASE_SERVICE_ROLE_KEY`` must only exist in server/worker
    environments (repo security doctrine, migration 058); the clients here
    refuse to use it for anything other than the audited write helpers.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import List, Optional

try:  # optional dependency — engines degrade gracefully without it
    from dotenv import load_dotenv  # type: ignore
except ImportError:  # pragma: no cover
    load_dotenv = None  # type: ignore

REPO_ROOT = Path(__file__).resolve().parents[2]
ENGINE_STATE_DIR = Path(__file__).resolve().parents[1] / "hunter" / "state"

_SECRET_SUFFIXES = ("KEY", "SECRET", "TOKEN", "PASSWORD", "PASSCODE")


def _load_env_files() -> None:
    if load_dotenv is None:
        return
    for candidate in (REPO_ROOT / ".env", Path.cwd() / ".env"):
        try:
            if candidate.is_file():
                load_dotenv(candidate, override=False)
        except OSError:
            continue


_load_env_files()


def env_str(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    return default if value is None or value == "" else value


def env_int(name: str, default: int) -> int:
    try:
        return int(str(os.environ.get(name, default)).strip())
    except (TypeError, ValueError):
        return default


def env_float(name: str, default: float) -> float:
    try:
        return float(str(os.environ.get(name, default)).strip())
    except (TypeError, ValueError):
        return default


def env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def env_list(name: str, default: Optional[List[str]] = None) -> List[str]:
    raw = os.environ.get(name)
    if raw is None or raw.strip() == "":
        return list(default or [])
    return [item.strip() for item in raw.split(",") if item.strip()]


@dataclass(frozen=True)
class HunterConfig:
    """Pacing, quiet hours, circuit breaker and target windows."""

    # Randomized inter-request jitter (minutes) - a conservative default we
    # chose, not an instruction from him (see the note on quiet_hour_start).
    jitter_min_minutes: int = 18
    jitter_max_minutes: int = 42
    # Quiet hours (Africa/Cairo local time, hour numbers) — no traffic at all.
    # Scraping pause for THIS engine, not the outreach rule.
    #
    # Two windows exist and they are not the same thing (engines/hunter/README.md,
    # "Two different quiet hours"):
    #   - outreach quiet hours 21:00-09:00 Cairo stop messages and calls TO
    #     OWNERS. They never stopped reading, research or internal work;
    #   - this 02:00-07:00 window stops this scraper's traffic to third-party
    #     sites under the owner's own accounts. It is OUR precaution, not his
    #     instruction: it was recorded for three weeks as "owner directive
    #     2026-12-04", and on 2026-12-22 he was asked for that sentence and there
    #     is none. The reason stands without him: an account browsing a property
    #     site at 3am looks like what it is, and a ban costs him the source.
    # On 2026-12-22 the two were confused and this one was read as a blanket
    # night-time work ban. If you are about to stop work because of "quiet
    # hours", ask who receives it: a person being contacted is the outreach
    # rule, a third-party site is this one, nobody means there is no quiet hour.
    quiet_hour_start: int = 2
    quiet_hour_end: int = 7
    # Circuit-breaker cooldown (hours) after captcha / 403 / 429.
    cooldown_min_hours: int = 4
    cooldown_max_hours: int = 6
    # Optional residential proxy rotation endpoint (https://…{session}…).
    proxy_pool_url: str = ""
    # Facebook groups (New Cairo / Fifth Settlement) to scan.
    facebook_group_urls: List[str] = field(default_factory=list)
    # WhatsApp DM window (individual chats only, groups skipped).
    whatsapp_since: str = "2026-06-01"
    whatsapp_until: str = "2026-12-04"
    whatsapp_exports_dir: str = "dm-exports"
    # OpenWA gateway live mode (optional; mobile-synced exports stay primary).
    whatsapp_api_url: str = ""
    whatsapp_api_key_env: str = "WHATSAPP_API_KEY"
    # Minimum AI owner-confidence (0-100) to tag source_type='owner'.
    owner_min_confidence: int = 55
    # Broker history gate: >N distinct units across different areas in window.
    broker_max_distinct_units: int = 3
    broker_history_days: int = 60
    # Timezone for quiet hours / scheduling.
    timezone: str = "Africa/Cairo"


@dataclass(frozen=True)
class ClassifierConfig:
    """Stage-2 AI intent classifier."""

    # 'heuristic' (offline, always available) | 'deepseek' | 'openai-compatible'
    provider: str = "heuristic"
    base_url: str = ""
    model: str = ""
    timeout_seconds: float = 20.0
    # Phones are masked before any text leaves this machine for classification.
    mask_phones_in_llm_calls: bool = True


@dataclass(frozen=True)
class RagConfig:
    """Hybrid retrieval tuning (mirrors migration 061 RPC defaults)."""

    tolerance_pct: float = 10.0
    default_limit: int = 20
    max_limit: int = 50
    # Performance budget for end-to-end query (spec: <800 ms).
    latency_budget_ms: int = 800
    embed_provider: str = "gemini"  # 'gemini' | 'none' (FTS-only fallback)


@dataclass(frozen=True)
class Settings:
    supabase_url: str
    supabase_anon_key: str
    supabase_service_role_key: str
    airtable_api_key: str
    airtable_base_id: str
    airtable_table_name: str
    gemini_api_key: str
    deepseek_api_url: str
    deepseek_api_key: str
    sheets_write_url: str
    sheets_write_secret: str
    inventory_sheet_id: str
    telegram_bot_token: str
    sbr_secret_key: str
    cron_secret: str
    python_api_url: str
    hunter: HunterConfig = field(default_factory=HunterConfig)
    classifier: ClassifierConfig = field(default_factory=ClassifierConfig)
    rag: RagConfig = field(default_factory=RagConfig)

    @property
    def can_write_supabase(self) -> bool:
        """True only inside server/worker envs carrying the service key."""
        return bool(self.supabase_url and self.supabase_service_role_key)

    @staticmethod
    def mask(name: str, value: str) -> str:
        """Presence-only report — the value itself never appears in logs."""
        if not value:
            return f"{name}=<not set>"
        return f"{name}=<set:{len(value)} chars>"

    def summary(self) -> str:
        lines = [
            self.mask("SUPABASE_URL", self.supabase_url),
            self.mask("SUPABASE_ANON", self.supabase_anon_key),
            self.mask("SUPABASE_SERVICE_ROLE", self.supabase_service_role_key),
            self.mask("AIRTABLE_API_KEY", self.airtable_api_key),
            self.mask("GEMINI_API_KEY", self.gemini_api_key),
            self.mask("DEEPSEEK_API_KEY", self.deepseek_api_key),
            self.mask("TELEGRAM_BOT_TOKEN", self.telegram_bot_token),
            f"hunter.jitter={self.hunter.jitter_min_minutes}-{self.hunter.jitter_max_minutes}min "
            f"quiet={self.hunter.quiet_hour_start:02d}-{self.hunter.quiet_hour_end:02d} "
            f"cooldown={self.hunter.cooldown_min_hours}-{self.hunter.cooldown_max_hours}h "
            f"wa_window={self.hunter.whatsapp_since}..{self.hunter.whatsapp_until} "
            f"fb_groups={len(self.hunter.facebook_group_urls)}",
        ]
        return "\n".join(lines)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    hunter = HunterConfig(
        jitter_min_minutes=env_int("SIERRA_HUNTER_JITTER_MIN_MIN", 18),
        jitter_max_minutes=max(env_int("SIERRA_HUNTER_JITTER_MAX_MIN", 42), 1),
        quiet_hour_start=env_int("SIERRA_HUNTER_QUIET_START", 2),
        quiet_hour_end=env_int("SIERRA_HUNTER_QUIET_END", 7),
        cooldown_min_hours=env_int("SIERRA_HUNTER_COOLDOWN_MIN_H", 4),
        cooldown_max_hours=env_int("SIERRA_HUNTER_COOLDOWN_MAX_H", 6),
        proxy_pool_url=env_str("SIERRA_HUNTER_PROXY_POOL_URL"),
        facebook_group_urls=env_list("SIERRA_HUNTER_FB_GROUP_URLS"),
        whatsapp_since=env_str("SIERRA_HUNTER_WA_SINCE", "2026-06-01"),
        whatsapp_until=env_str("SIERRA_HUNTER_WA_UNTIL", "2026-12-04"),
        whatsapp_exports_dir=env_str("SIERRA_HUNTER_WA_EXPORTS_DIR", "dm-exports"),
        whatsapp_api_url=env_str("WHATSAPP_API_URL"),
        owner_min_confidence=env_int("SIERRA_HUNTER_OWNER_MIN_CONFIDENCE", 55),
        broker_max_distinct_units=env_int("SIERRA_HUNTER_BROKER_MAX_UNITS", 3),
        broker_history_days=env_int("SIERRA_HUNTER_BROKER_HISTORY_DAYS", 60),
        timezone=env_str("SIERRA_TIMEZONE", "Africa/Cairo"),
    )
    classifier_provider = env_str("SIERRA_CLASSIFIER_PROVIDER", "heuristic").lower()
    if classifier_provider in ("deepseek", "openai", "openai-compatible"):
        base_url = env_str("DEEPSEEK_API_URL", "https://api.deepseek.com")
        model = env_str("SIERRA_CLASSIFIER_MODEL", "deepseek-chat")
    else:
        base_url = ""
        model = ""
    return Settings(
        supabase_url=env_str("SUPABASE_URL", env_str("NEXT_PUBLIC_SUPABASE_URL")),
        supabase_anon_key=env_str(
            "NEXT_PUBLIC_SUPABASE_ANON_KEY", env_str("SUPABASE_ANON_KEY")
        ),
        supabase_service_role_key=env_str("SUPABASE_SERVICE_ROLE_KEY"),
        airtable_api_key=env_str("AIRTABLE_API_KEY"),
        airtable_base_id=env_str("AIRTABLE_BASE_ID"),
        airtable_table_name=env_str("AIRTABLE_TABLE_NAME", "Units"),
        gemini_api_key=env_str(
            "GOOGLE_GENAI_API_KEY",
            env_str("GEMINI_API_KEY", env_str("GOOGLE_AI_API_KEY")),
        ),
        deepseek_api_url=env_str("DEEPSEEK_API_URL"),
        deepseek_api_key=env_str("DEEPSEEK_API_KEY"),
        sheets_write_url=env_str("WF_SHEET_WRITE_URL"),
        sheets_write_secret=env_str("WF_SHEET_WRITE_SECRET"),
        inventory_sheet_id=env_str("INVENTORY_SHEET_ID", env_str("MASTER_SHEET_ID")),
        telegram_bot_token=env_str("TELEGRAM_BOT_TOKEN"),
        sbr_secret_key=env_str("SBR_SECRET_KEY"),
        cron_secret=env_str("CRON_SECRET"),
        python_api_url=env_str("PYTHON_API_URL", "http://localhost:8000"),
        hunter=hunter,
        classifier=ClassifierConfig(
            provider=classifier_provider if classifier_provider in ("deepseek", "openai-compatible") else "heuristic",
            base_url=base_url,
            model=model,
            timeout_seconds=env_float("SIERRA_CLASSIFIER_TIMEOUT_S", 20.0),
            mask_phones_in_llm_calls=env_bool("SIERRA_CLASSIFIER_MASK_PHONES", True),
        ),
        rag=RagConfig(
            tolerance_pct=env_float("SIERRA_RAG_TOLERANCE_PCT", 10.0),
            default_limit=env_int("SIERRA_RAG_DEFAULT_LIMIT", 20),
            max_limit=env_int("SIERRA_RAG_MAX_LIMIT", 50),
            latency_budget_ms=env_int("SIERRA_RAG_LATENCY_BUDGET_MS", 800),
            embed_provider=env_str("SIERRA_RAG_EMBED_PROVIDER", "gemini"),
        ),
    )
