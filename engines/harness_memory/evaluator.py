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

``evaluate_from_supabase`` combines two sources:

  * SEND-SIDE (proxy): ``automation_runs`` (jobs like '%outreach%' /
    '%dispatch%') and ``whatsapp_queue`` status counts. Those prove a message
    left — never that a client answered.
  * CLIENT-SIDE (TRUE, migration 061 ``client_interactions``): a row with a
    non-``shown`` action (``inquired`` / ``saved`` / ``rejected``) proves the
    client actually responded to what we served. ``replied`` counts DISTINCT
    client keys with such an action; ``saved`` counts distinct client keys
    with ``action='saved'``. When the table is readable, these are real
    measured signals — including honest measured zeros when it is empty; a
    FAILED read keeps the explicit ``unavailable`` marker instead of guessing
    (§21 no-fabrication).

Writes go through ``LearningStore`` (kind='batch_eval').
CLI: ``python -m engines.harness_memory.evaluator --regen [--days 30]``.
"""
from __future__ import annotations

import statistics
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set

from engines.common.arabic import to_western_digits
from engines.common.supabase_rest import SupabaseRest

DEFAULT_REPLY_WINDOW_DAYS = 30

# Actions that prove a client responded (anything except a bare 'shown').
RESPONSE_ACTIONS = ("inquired", "saved", "rejected")
SAVED_ACTION = "saved"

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


def _client_response_sets(
    interactions: List[Dict[str, Any]],
) -> tuple:
    """Reduce client_interactions rows to (responding_clients, saved_clients,
    action_counts). Only actions in RESPONSE_ACTIONS prove a response; a bare
    'shown' row means the unit was served with no client reaction."""
    responding: Set[str] = set()
    saved: Set[str] = set()
    action_counts: Dict[str, int] = {}
    for row in interactions:
        action = str(row.get("action") or "unknown").lower()
        client_key = str(row.get("client_key") or "").strip()
        action_counts[action] = action_counts.get(action, 0) + 1
        if not client_key:
            continue
        if action in RESPONSE_ACTIONS:
            responding.add(client_key)
            if action == SAVED_ACTION:
                saved.add(client_key)
    return responding, saved, action_counts


def evaluate_from_supabase(
    supabase: SupabaseRest,
    days: int = DEFAULT_REPLY_WINDOW_DAYS,
    learning: Optional[Any] = None,
) -> BatchEval:
    """Operational evaluation: send-side proxies + TRUE client-side signals.

    Send side (PROXY): ``automation_runs`` job health + ``whatsapp_queue``
    status counts tell us whether the outreach/dispatch machinery worked and
    how many messages actually left. Neither proves a client answered.

    Client side (TRUE — migration 061 ``client_interactions``): rows with a
    non-``shown`` action (``inquired`` / ``saved`` / ``rejected``) prove the
    client responded to what we served; ``action='saved'`` proves a saved
    unit. When the table is readable, ``replied`` / ``saved`` come from here
    — measured values including honest measured zeros. When the read fails,
    they stay 0 with the explicit ``unavailable`` provenance — never guessed
    (§21 no-fabrication).
    """
    cutoff = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    runs: List[Dict[str, Any]] = []
    queue_rows: List[Dict[str, Any]] = []
    interactions: List[Dict[str, Any]] = []
    interactions_ok = True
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
    try:
        interactions = supabase.select(
            "client_interactions",
            columns="client_key,action,created_at",
            params={"created_at": f"gte.{cutoff}", "limit": "10000"},
        )
    except Exception:
        interactions_ok = False
        interactions = []

    run_status: Dict[str, int] = {}
    for run in runs:
        status = str(run.get("status") or "unknown")
        run_status[status] = run_status.get(status, 0) + 1
    queue_status: Dict[str, int] = {}
    for row in queue_rows:
        status = str(row.get("status") or "unknown")
        queue_status[status] = queue_status.get(status, 0) + 1

    responding_clients, saved_clients, action_counts = _client_response_sets(interactions)
    responses = len(responding_clients)
    saved_count = len(saved_clients)

    contacted = queue_status.get("sent", 0) + queue_status.get("delivered", 0) + queue_status.get("read", 0)
    if interactions_ok:
        if interactions:
            replied_provenance = (
                "client_interactions: DISTINCT client keys with a response action "
                f"(in {'|'.join(RESPONSE_ACTIONS)}) within {days}d — TRUE client-side signal"
            )
            saved_provenance = (
                "client_interactions: DISTINCT client keys with action='saved' "
                f"within {days}d — TRUE client-side signal"
            )
            rate_provenance = (
                "responses (client_interactions distinct clients) / contacted "
                "(whatsapp_queue sends) — client-vs-send unit mismatch, upper bound"
            )
            save_rate_provenance = "saved clients / responding clients (funnel step)"
        else:
            replied_provenance = (
                f"0 measured — no client_interactions response rows in the {days}d window"
            )
            saved_provenance = f"0 measured — no client_interactions 'saved' rows in the {days}d window"
            rate_provenance = "0 by construction: no client_interactions rows in window"
            save_rate_provenance = "0 by construction: no responding clients in window"
    else:
        replied_provenance = "unavailable — client_interactions read failed (never fabricated)"
        saved_provenance = "unavailable — client_interactions read failed (never fabricated)"
        rate_provenance = "0 by construction: client_interactions unreadable"
        save_rate_provenance = "0 by construction: client_interactions unreadable"

    metrics = {
        "contacted": contacted,
        "replied": responses if interactions_ok else 0,
        "reply_rate": _rate(responses, contacted) if interactions_ok else 0.0,
        "saved": saved_count if interactions_ok else 0,
        "save_rate": _rate(saved_count, responses) if interactions_ok else 0.0,
        "automation_runs": run_status,
        "queue_status": queue_status,
        "interaction_actions": action_counts,
        "jobs_succeeded": run_status.get("success", 0),
        "jobs_failed": run_status.get("failed", 0),
    }
    provenance = {
        "contacted": "whatsapp_queue sent/delivered/read counts (SEND-SIDE PROXY — a send is not a reply)",
        "replied": replied_provenance,
        "saved": saved_provenance,
        "reply_rate": rate_provenance,
        "save_rate": save_rate_provenance,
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
