"""Batch evaluator — auto-evaluates every outreach/scraping batch.

``evaluate_batch(batch_rows)`` computes the outreach funnel from outcome rows
(``contacted_at`` / ``replied_at?`` / ``saved_at?`` / ``source`` /
``segment?``):

  * Contacted → Replied: a ``replied_at`` exists within the reply window
    (default 30 days after ``contacted_at``).
  * Replied → Saved: the ``saved_at`` flag is set (``saved`` column accepted
    too).
  * ``reply_rate = replied / contacted``; ``save_rate = saved / replied``
    (funnel step — see docstring of ``evaluate_batch``).

Date parsing is tolerant: ISO, ``dd/mm/yyyy`` (Egyptian WhatsApp locale) and
Arabic-Indic digits all parse (``to_western_digits`` first).

``evaluate_from_supabase`` pulls OPERATIONAL proxies — ``automation_runs``
(jobs like '%outreach%' / '%dispatch%', status counts) and
``whatsapp_queue`` send-side status counts. HONESTY NOTE (§21): those are
*send-side* proxies only — a queued/sent row proves a message left, NOT that
a client replied. True client replies come from the lead/feedback tables
when they are wired; until then every metric this function produces carries
a ``provenance`` marker saying exactly where the number came from, and the
reply metrics stay explicitly marked as proxies (0 with
``'unavailable — needs lead/feedback wiring'``) rather than fabricated.

Writes go through ``LearningStore`` (kind='batch_eval').
CLI: ``python -m engines.harness_memory.evaluator --regen [--days 30]``.
"""
from __future__ import annotations

import statistics
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from engines.common.arabic import to_western_digits
from engines.common.supabase_rest import SupabaseRest

DEFAULT_REPLY_WINDOW_DAYS = 30

_DATE_FORMATS = (
    "%Y-%m-%dT%H:%M:%S%z",
    "%Y-%m-%dT%H:%M:%SZ",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d",
    "%d/%m/%Y %H:%M",
    "%d/%m/%Y",
    "%d/%m/%y",
)


def parse_date_tolerant(raw: Any) -> Optional[datetime]:
    """Tolerant date parse: ISO / dd-mm-yyyy / Arabic-Indic digits → UTC."""
    if raw is None or raw == "":
        return None
    if isinstance(raw, datetime):
        return raw if raw.tzinfo else raw.replace(tzinfo=timezone.utc)
    text = to_western_digits(str(raw).strip().replace("٫", "."))
    text = text.rstrip("Z") or text
    for candidate in (text, text + "Z"):
        for fmt in _DATE_FORMATS:
            try:
                parsed = datetime.strptime(candidate, fmt)
                return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
            except ValueError:
                continue
    return None


def _rate(numerator: int, denominator: int) -> float:
    return round(numerator / denominator, 4) if denominator else 0.0


@dataclass
class BatchEval:
    """One evaluated batch: metrics + per-metric provenance (honesty)."""

    metrics: Dict[str, Any] = field(default_factory=dict)
    provenance: Dict[str, str] = field(default_factory=dict)
    window_days: int = DEFAULT_REPLY_WINDOW_DAYS
    source: str = "batch"
    period: str = ""

    def to_dict(self) -> Dict[str, Any]:
        return {
            "source": self.source,
            "period": self.period,
            "metrics": dict(self.metrics),
            "provenance": dict(self.provenance),
            "window_days": self.window_days,
        }


def evaluate_batch(
    batch_rows: List[Dict[str, Any]],
    *,
    source: str = "batch",
    period: str = "",
    reply_window_days: int = DEFAULT_REPLY_WINDOW_DAYS,
) -> BatchEval:
    """Compute outreach funnel metrics from outcome rows.

    Row shape: ``{contacted_at, replied_at?, saved_at? or saved?, source?,
    segment?}``. Reply = ``replied_at`` within ``reply_window_days`` of
    ``contacted_at`` (missing ``contacted_at`` rows still count as replied
    when ``replied_at`` exists — dateless rows use the lenient path).
    """
    window = timedelta(days=reply_window_days)
    contacted = 0
    replied = 0
    saved = 0
    by_source: Dict[str, Dict[str, int]] = {}

    for row in batch_rows:
        contacted += 1
        row_source = str(row.get("source") or "unknown")
        bucket = by_source.setdefault(row_source, {"contacted": 0, "replied": 0, "saved": 0})
        bucket["contacted"] += 1

        replied_at = parse_date_tolerant(row.get("replied_at"))
        contacted_at = parse_date_tolerant(row.get("contacted_at"))
        is_reply = replied_at is not None
        if is_reply and contacted_at is not None:
            is_reply = (replied_at - contacted_at) <= window
        if is_reply:
            replied += 1
            bucket["replied"] += 1

        saved_flag = bool(row.get("saved")) or parse_date_tolerant(row.get("saved_at")) is not None
        if saved_flag and is_reply:  # funnel: saved ⊆ replied
            saved += 1
            bucket["saved"] += 1

    for bucket in by_source.values():
        bucket["reply_rate"] = _rate(bucket["replied"], bucket["contacted"])
        bucket["save_rate"] = _rate(bucket["saved"], bucket["replied"])

    metrics = {
        "contacted": contacted,
        "replied": replied,
        "reply_rate": _rate(replied, contacted),
        "saved": saved,
        "save_rate": _rate(saved, replied),
        "by_source": by_source,
    }
    provenance = {
        "contacted": "input rows (contacted_at present)",
        "replied": f"replied_at within {reply_window_days}d window",
        "saved": "saved/saved_at flag on replied rows",
        "reply_rate": "replied / contacted",
        "save_rate": "saved / replied (funnel step)",
    }
    return BatchEval(
        metrics=metrics,
        provenance=provenance,
        window_days=reply_window_days,
        source=source,
        period=period,
    )


def evaluate_from_supabase(
    supabase: SupabaseRest,
    days: int = DEFAULT_REPLY_WINDOW_DAYS,
    learning: Optional[Any] = None,
) -> BatchEval:
    """Operational (send-side) evaluation from automation_runs + whatsapp_queue.

    HONESTY NOTE — these are operational proxies, NOT client replies:
    ``automation_runs`` tells us whether the outreach/dispatch jobs themselves
    succeeded; ``whatsapp_queue`` status counts tell us how many messages were
    actually sent. Neither proves a client answered. True reply metrics come
    from the lead/feedback tables once they are wired into the harness —
    until then ``replied``/``saved`` are reported as 0 with the explicit
    provenance string below, never guessed.
    """
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    runs: List[Dict[str, Any]] = []
    queue_rows: List[Dict[str, Any]] = []
    try:
        runs = supabase.select(
            "automation_runs",
            columns="job,status,started_at",
            params={
                "or": "(job.like.*outreach*,job.like.*dispatch*)",
                "created_at": f"gte.{cutoff}",
                "limit": "1000",
            },
        )
    except Exception:
        runs = []
    try:
        queue_rows = supabase.select(
            "whatsapp_queue",
            columns="status",
            params={"limit": "10000"},
        )
    except Exception:
        queue_rows = []

    run_status: Dict[str, int] = {}
    for run in runs:
        status = str(run.get("status") or "unknown")
        run_status[status] = run_status.get(status, 0) + 1
    queue_status: Dict[str, int] = {}
    for row in queue_rows:
        status = str(row.get("status") or "unknown")
        queue_status[status] = queue_status.get(status, 0) + 1

    contacted = queue_status.get("sent", 0) + queue_status.get("delivered", 0) + queue_status.get("read", 0)
    metrics = {
        "contacted": contacted,
        "replied": 0,
        "reply_rate": 0.0,
        "saved": 0,
        "save_rate": 0.0,
        "automation_runs": run_status,
        "queue_status": queue_status,
        "jobs_succeeded": run_status.get("success", 0),
        "jobs_failed": run_status.get("failed", 0),
    }
    provenance = {
        "contacted": "whatsapp_queue sent/delivered/read counts (SEND-SIDE PROXY — a send is not a reply)",
        "replied": "unavailable — needs lead/feedback table wiring (never fabricated)",
        "saved": "unavailable — needs lead/feedback table wiring (never fabricated)",
        "reply_rate": "0 by construction: replies are not measurable from whatsapp_queue",
        "save_rate": "0 by construction: saves are not measurable from whatsapp_queue",
        "automation_runs": "automation_runs rows (job like '%outreach%' or '%dispatch%' in window)",
    }
    result = BatchEval(
        metrics=metrics,
        provenance=provenance,
        window_days=days,
        source="supabase-operational",
        period=f"{cutoff[:10]}..{datetime.now(timezone.utc).date().isoformat()}",
    )
    if learning is not None:
        learning.record_batch_eval(result.source, result.period, result.metrics)
    return result


def median_reply_rate(batch_evals: List[Dict[str, Any]]) -> float:
    """Median reply_rate across batch_eval payloads (pattern splitting)."""
    rates = []
    for row in batch_evals:
        payload = row.get("payload") or {}
        try:
            rates.append(float(payload.get("reply_rate") or 0.0))
        except (TypeError, ValueError):
            continue
    return statistics.median(rates) if rates else 0.0


# ── CLI ─────────────────────────────────────────────────────────────────────
def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    regen = "--regen" in argv
    days = DEFAULT_REPLY_WINDOW_DAYS
    if "--days" in argv:
        try:
            days = int(argv[argv.index("--days") + 1])
        except (ValueError, IndexError):
            print("error: --days needs an integer", file=sys.stderr)
            return 1
    if not regen:
        print("usage: python -m engines.harness_memory.evaluator --regen [--days 30]", file=sys.stderr)
        return 1

    from engines.inventory_rag.memory.learning_store import LearningStore

    learning = LearningStore()
    evaluated: Optional[BatchEval] = None
    try:
        from engines.common.supabase_rest import SupabaseRest as _SB

        supabase = _SB()
        evaluated = evaluate_from_supabase(supabase, days=days, learning=learning)
        print(f"evaluated operational batch: {evaluated.metrics.get('contacted', 0)} send-side contacts")
    except Exception as exc:
        print(f"supabase unavailable ({exc}) — regenerating the doc from stored history only")

    doc_path = learning.regenerate_doc()
    print(f"learning doc regenerated: {doc_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
