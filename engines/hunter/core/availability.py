"""Daily availability re-checker — sold / rented / archived marking.

RECONSTRUCTION NOTE (2026-12-05): rebuilt to the exact contract pinned by
``engines/tests/test_availability.py`` after the original
``engines/hunter/core/`` package was silently dropped by the root
``.gitignore`` ``core`` pattern.

  * ``parse_status_from_page`` — page text → 'sold' | 'rented' | 'gone' |
    None (reserved «محجوزة» maps to 'gone'/archived, NOT sold).
  * ``AvailabilityChecker`` — re-checks every listing URL (injectable
    fetcher; default ``requests`` GET), with a PER-HOST circuit breaker on
    403 / 429 / captcha pages so a blocked portal never gets hammered.
    ``check(rows)`` produces a dry-run report (suggested_status +
    Sheets/Airtable notes); ``apply(report, supabase)`` is the ONLY write
    path (Supabase ``update_listing_status`` — service-role under --apply).
  * CLI ``main`` — ``--from-file rows.json [--out report.json] [--apply]``;
    exit 0 ok · 2 nothing to check · 1 error.
"""
from __future__ import annotations

import argparse
import json
import random
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from engines.common.config import ENGINE_STATE_DIR, get_settings
from engines.common.logging_utils import get_logger, mask_phone_in_text
from engines.hunter.core.stealth_browser import CircuitBreaker

logger = get_logger("hunter.availability")

DEFAULT_REPORT_PATH = ENGINE_STATE_DIR / "availability-report.json"

_SOLD_MARKERS = ("تم البيع", "اتباعت", "تم بيع", "sold", "no longer for sale")
_RENTED_MARKERS = ("تم الإيجار", "تم الايجار", "اتأجرت", "تم تأجير", "rented", "no longer for rent")
_GONE_MARKERS = (
    "محجوزة حالياً",
    "محجوزة حاليا",
    "الإعلان غير متاح",
    "الاعلان غير متاح",
    "تم حذف الإعلان",
    "تم حذف الاعلان",
    "listing has been removed",
    "listing removed",
    "no longer available",
    "ad removed",
    "page not found",
)

# suggested listing status per verdict (None = leave as-is)
_VERDICT_TO_STATUS: Dict[str, Optional[str]] = {
    "sold": "sold",
    "rented": "rented",
    "gone": "archived",
    "available": None,
    "unknown": None,
}


def parse_status_from_page(text: str, source: str = "") -> Optional[str]:
    """Page body → 'sold' | 'rented' | 'gone' | None (still live)."""
    if not text:
        return None
    hay = str(text).lower()
    for marker in _SOLD_MARKERS:
        if marker.lower() in hay:
            return "sold"
    for marker in _RENTED_MARKERS:
        if marker.lower() in hay:
            return "rented"
    for marker in _GONE_MARKERS:
        if marker.lower() in hay:
            return "gone"
    return None


def _host_of(url: str) -> str:
    try:
        from urllib.parse import urlparse

        return urlparse(url).netloc.lower()
    except Exception:  # noqa: BLE001
        return url


class AvailabilityChecker:
    """Daily listing-URL re-checker with per-host breakers + dry-run reports."""

    def __init__(
        self,
        fetch_fn: Optional[Callable[[str], Tuple[int, str]]] = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        rng: Optional[random.Random] = None,
        *,
        polite_delay: Tuple[float, float] = (2.0, 5.0),
        breaker: Optional[CircuitBreaker] = None,
    ):
        self._fetch = fetch_fn
        self._sleep = sleep_fn
        self._rng = rng or random.Random()
        self._polite_delay = polite_delay
        # Per-host circuit breakers (state kept in memory — this checker runs
        # for a few minutes once a day, not across restarts).
        self._host_breakers: Dict[str, Dict[str, Any]] = {}
        self._breaker = breaker

    # ── fetching ─────────────────────────────────────────────────────
    def _default_fetch(self, url: str) -> Tuple[int, str]:
        """requests-backed default fetcher (returns (status_code, body))."""
        import requests

        try:
            resp = requests.get(
                url,
                timeout=15,
                headers={
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    ),
                    "Accept-Language": "ar-EG,ar;q=0.9,en;q=0.8",
                },
            )
            return resp.status_code, resp.text or ""
        except requests.RequestException as exc:
            logger.warning("availability fetch failed (%s): %s", url, exc)
            return 0, ""

    def _fetch_url(self, url: str) -> Tuple[int, str]:
        if self._fetch is not None:
            return self._fetch(url)
        return self._default_fetch(url)

    # ── per-host breaker ────────────────────────────────────────────
    def _host_is_blocked(self, host: str) -> bool:
        state = self._host_breakers.get(host)
        if not state:
            return False
        return datetime.now(timezone.utc) < state["until"]

    def _trip_host(self, host: str, reason: str) -> None:
        cooldown = timedelta(hours=self._rng.uniform(4.0, 6.0))
        self._host_breakers[host] = {
            "until": datetime.now(timezone.utc) + cooldown,
            "reason": reason,
        }
        logger.warning("availability host breaker OPEN (%s): %s — %.1fh", host, reason, cooldown.total_seconds() / 3600)

    # ── single URL check ────────────────────────────────────────────
    def check_url(self, url: str, source: str = "") -> Tuple[str, str]:
        """One URL → (verdict, evidence). verdict ∈ available | sold | rented
        | gone | unknown (blocked / fetch failure)."""
        host = _host_of(url)
        if self._host_is_blocked(host):
            return "unknown", f"skipped — host circuit-breaker open ({host})"

        status, body = self._fetch_url(url)
        if CircuitBreaker.should_trip(status) or CircuitBreaker.should_trip(body):
            self._trip_host(host, f"HTTP {status}" if status else "block page")
            return "unknown", f"blocked (HTTP {status or 'page'}) — host circuit-breaker opened for {host}"
        if status in (404, 410):
            return "gone", f"HTTP {status}"
        if status != 200:
            return "unknown", f"HTTP {status}"
        verdict = parse_status_from_page(body, source)
        if verdict is not None:
            return verdict, f"page marker ({verdict})"
        return "available", "HTTP 200"

    # ── batch ─────────────────────────────────────────────────────
    def check(self, rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Re-check every row (``listing_url`` required) → report entries with
        suggested statuses + Sheets/Airtable notes. Never writes."""
        report: List[Dict[str, Any]] = []
        total = len(rows or [])
        for index, row in enumerate(rows or []):
            url = str(row.get("listing_url") or "").strip()
            listing_id = str(row.get("id") or row.get("listing_id") or "")
            source = str(row.get("sync_source") or row.get("source") or "")
            code = str(row.get("code") or row.get("unit_code") or "")
            checked_at = datetime.now(timezone.utc).isoformat()
            if not url:
                report.append(
                    {
                        "listing_id": listing_id,
                        "verdict": "unknown",
                        "evidence": "no listing_url on file",
                        "checked_at": checked_at,
                        "suggested_status": None,
                        "sheet_note": "لا يوجد رابط إعلان للفحص",
                        "airtable_note": "No listing URL on file — manual check required",
                    }
                )
                continue
            verdict, evidence = self.check_url(url, source)
            suggested = _VERDICT_TO_STATUS.get(verdict)
            entry: Dict[str, Any] = {
                "listing_id": listing_id,
                "listing_url": url,
                "source": source,
                "verdict": verdict,
                "evidence": evidence,
                "checked_at": checked_at,
                "suggested_status": suggested,
                "sheet_note": self._sheet_note(verdict, code or listing_id),
                "airtable_note": self._airtable_note(verdict, code or listing_id, evidence),
            }
            if code:
                entry["sheet_update"] = {
                    "key_column": "Unit_Code",
                    "key_value": code,
                    "tab": "Master_Inventory",
                    "status": suggested,
                }
            report.append(entry)
            if index < total - 1:
                self._sleep(self._rng.uniform(*self._polite_delay))
        return report

    @staticmethod
    def _sheet_note(verdict: str, key: str) -> str:
        mapping = {
            "sold": "تم البيع — تحديث الحالة",
            "rented": "تم الإيجار — تحديث الحالة",
            "gone": "الإعلان غير متاح — أرشفة",
            "available": "متاحة",
            "unknown": "غير مؤكد — إعادة فحص لاحقاً",
        }
        return f"{key}: {mapping.get(verdict, verdict)}"

    @staticmethod
    def _airtable_note(verdict: str, key: str, evidence: str) -> str:
        return f"Unit {key}: {verdict} ({evidence}) — availability re-check"

    # ── apply (opt-in writes) ─────────────────────────────────────
    def apply(self, report: List[Dict[str, Any]], supabase: Any) -> Dict[str, Any]:
        """Write suggested statuses through ``update_listing_status`` only —
        the single audited path (service-role clients, --apply runs)."""
        applied: List[Dict[str, str]] = []
        errors: List[Dict[str, str]] = []
        for entry in report or []:
            status = entry.get("suggested_status")
            listing_id = str(entry.get("listing_id") or "")
            if not status or not listing_id:
                continue  # available / unknown / no id — nothing to write
            try:
                supabase.update_listing_status(listing_id, status, str(entry.get("evidence") or ""))
                applied.append({"listing_id": listing_id, "status": status})
            except Exception as exc:  # noqa: BLE001 — collect, never abort
                errors.append({"listing_id": listing_id, "error": str(exc)[:300]})
        return {"applied": applied, "errors": errors}


# ── CLI ─────────────────────────────────────────────────────────────────
def _load_rows(path: Path) -> List[Dict[str, Any]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []
    except (OSError, ValueError) as exc:
        print(f"error: cannot read rows file {path}: {exc}", file=sys.stderr)
        return []


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(
        prog="engines.hunter.core.availability",
        description="Daily listing-URL availability re-checker (dry-run by default)",
    )
    parser.add_argument("--from-file", default="", help="JSON file of listing rows (id, listing_url, source)")
    parser.add_argument("--from-supabase", action="store_true", help="pull recent owner-hunter listings from Supabase (read-only)")
    parser.add_argument("--apply", action="store_true", help="write suggested statuses through Supabase (server envs only)")
    parser.add_argument("--out", default="", help="report path (default engines/hunter/state/availability-report.json)")
    args = parser.parse_args(argv)

    out_path = Path(args.out) if args.out else DEFAULT_REPORT_PATH
    settings = get_settings()

    rows: List[Dict[str, Any]] = []
    if args.from_file:
        rows = _load_rows(Path(args.from_file))
    elif args.from_supabase:
        if not settings.supabase_url:
            print("error: --from-supabase needs SUPABASE_URL", file=sys.stderr)
            return 1
        try:
            from engines.common.supabase_rest import SupabaseRest

            supabase = SupabaseRest(settings)
            rows = supabase.select(
                "listings",
                columns="id,code,listing_url,sync_source,status",
                params={
                    "sync_source": "like.owner-hunter-*",
                    "listing_url": "not.is.null",
                    "order": "updated_at.desc",
                    "limit": "200",
                },
            )
        except Exception as exc:  # noqa: BLE001
            print(f"error: supabase read failed: {exc}", file=sys.stderr)
            return 1
    else:
        print("usage: --from-file rows.json | --from-supabase [--apply] [--out report.json]", file=sys.stderr)
        return 1

    if not rows:
        print("[availability] nothing to check")
        try:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(
                json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(), "results": []}, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
        except OSError:
            pass
        return 2

    checker = AvailabilityChecker()
    results = checker.check(rows)

    report: Dict[str, Any] = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "mode": "apply" if args.apply else "dry-run",
        "checked": len(results),
        "results": results,
    }

    if args.apply:
        if not settings.can_write_supabase:
            print("error: --apply needs SUPABASE_SERVICE_ROLE_KEY (server env)", file=sys.stderr)
            return 1
        try:
            from engines.common.supabase_rest import SupabaseRest

            supabase = SupabaseRest(settings, allow_service_writes=True)
            report["apply"] = checker.apply(results, supabase)
        except Exception as exc:  # noqa: BLE001
            print(f"error: apply failed: {exc}", file=sys.stderr)
            return 1

    try:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    except OSError as exc:
        print(f"error: cannot write report: {exc}", file=sys.stderr)
        return 1

    counts: Dict[str, int] = {}
    for entry in results:
        counts[entry["verdict"]] = counts.get(entry["verdict"], 0) + 1
    print("═" * 60)
    print(f"[availability] mode={report['mode'].upper()} checked={len(results)} {counts}")
    print(f"[availability] report: {out_path}")
    print("═" * 60)
    return 0


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
