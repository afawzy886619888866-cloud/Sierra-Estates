"""Harness learning store — ``harness_learnings`` persistence + living doc.

Two outputs per learning event:
  1. a ``harness_learnings`` row (kind = batch_eval | gap | rule) written via
     the audited ``SupabaseRest.insert_harness_learning`` — service-enabled
     clients only (``--apply``); dry runs keep rows in memory for the report.
  2. the regenerated markdown living doc
     ``engines/harness_memory/ANALYTICS_AND_LEARNING.md`` (bilingual EN
     headings with Arabic labels) — the human-facing memory surface.

Regenerate after a run::

    python -m engines.harness_memory.evaluator --regen
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from engines.common.supabase_rest import SupabaseRest

DEFAULT_DOC_PATH = Path(__file__).resolve().parents[2] / "harness_memory" / "ANALYTICS_AND_LEARNING.md"
VALID_KINDS = ("batch_eval", "gap", "rule")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _split_period(period: Any) -> tuple:
    """``'2026-12-01..2026-12-07'`` / ``('2026-12-01','2026-12-07')`` → tuple."""
    if isinstance(period, (tuple, list)) and len(period) == 2:
        return str(period[0]), str(period[1])
    text = str(period or "")
    if ".." in text:
        start, _, end = text.partition("..")
        return start.strip(), end.strip()
    return text, text


class LearningStore:
    """Persists batch evaluations / inventory gaps / hunting rules."""

    def __init__(
        self,
        supabase: Optional[SupabaseRest] = None,
        *,
        allow_service_writes: bool = False,
        doc_path: Optional[Path] = None,
    ):
        self._supabase = supabase
        self._allow_service_writes = allow_service_writes
        self.doc_path = Path(doc_path) if doc_path else DEFAULT_DOC_PATH
        self.queued: List[Dict[str, Any]] = []  # dry-run rows (report payload)
        self.written: List[Dict[str, Any]] = []

    # ── write path ───────────────────────────────────────────────────────
    def _persist(self, kind: str, source: str, period: Any, payload: Dict[str, Any], summary: str) -> Dict[str, Any]:
        if kind not in VALID_KINDS:
            raise ValueError(f"invalid harness_learnings kind {kind!r} (use {VALID_KINDS})")
        period_start, period_end = _split_period(period)
        row = {
            "id": str(uuid.uuid4()),
            "kind": kind,
            "source": source,
            "period_start": period_start or None,
            "period_end": period_end or None,
            "payload": payload,
            "summary": summary,
            "created_at": _now().isoformat(),
        }
        can_write = bool(
            self._supabase is not None
            and self._allow_service_writes
            and getattr(self._supabase, "_allow_service_writes", False)
        )
        if can_write:
            self._supabase.insert_harness_learning(row)  # audited write helper
            self.written.append(row)
        else:
            self.queued.append(row)
        return row

    def record_batch_eval(self, source: str, period: Any, metrics: Dict[str, Any]) -> Dict[str, Any]:
        """kind='batch_eval' — outreach/scraping batch outcome metrics."""
        summary = (
            f"{source}: contacted={metrics.get('contacted', 0)} "
            f"replied={metrics.get('replied', 0)} ({metrics.get('reply_rate', 0):.0%}) "
            f"saved={metrics.get('saved', 0)} ({metrics.get('save_rate', 0):.0%})"
        )
        return self._persist("batch_eval", source, period, dict(metrics), summary)

    def record_gap(self, segment: Any, demand: int, supply: int, note: str = "") -> Dict[str, Any]:
        """kind='gap' — one supply/demand gap segment (see gap_detector)."""
        if not isinstance(segment, str):
            segment = " / ".join(str(part) for part in segment)
        payload = {"segment": segment, "demand": int(demand), "supply": int(supply)}
        if note:
            payload["note"] = note
        summary = f"gap: {segment} — demand {demand} vs supply {supply}"
        return self._persist("gap", "gap_detector", "", payload, summary)

    def record_rule(self, rule_text: str, origin: str, evidence: Any) -> Dict[str, Any]:
        """kind='rule' — an active hunting rule for the hunter run targets."""
        payload = {"rule": rule_text, "origin": origin, "evidence": evidence}
        return self._persist("rule", origin, "", payload, rule_text)

    # ── read path ────────────────────────────────────────────────────────
    def load_history(self, supabase: Optional[SupabaseRest] = None, limit: int = 200) -> List[Dict[str, Any]]:
        """Read back recent harness_learnings rows for regeneration."""
        client = supabase or self._supabase
        if client is None:
            return []
        try:
            return client.select(
                "harness_learnings",
                columns="id,kind,source,period_start,period_end,payload,summary,created_at",
                params={"order": "created_at.desc", "limit": str(limit)},
            )
        except Exception:
            return []

    # ── living doc ───────────────────────────────────────────────────────
    def regenerate_doc(
        self,
        rows: Optional[List[Dict[str, Any]]] = None,
        *,
        queue_fallback: bool = True,
    ) -> Path:
        """Regenerate ``ANALYTICS_AND_LEARNING.md`` from learning rows."""
        if rows is None:
            rows = self.load_history()
            if not rows and queue_fallback:
                rows = self.queued + self.written
        markdown = render_learning_doc(rows, generated_at=_now().isoformat())
        self.doc_path.parent.mkdir(parents=True, exist_ok=True)
        self.doc_path.write_text(markdown, encoding="utf-8")
        return self.doc_path


# ── markdown rendering ───────────────────────────────────────────────────────
def _fmt_pct(value: Any) -> str:
    try:
        return f"{float(value) * 100:.0f}%"
    except (TypeError, ValueError):
        return "—"


def _derive_patterns(batch_rows: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    """Success/failure patterns: sources above/below the median reply rate."""
    rates: Dict[str, float] = {}
    for row in batch_rows:
        payload = row.get("payload") or {}
        source = row.get("source") or "unknown"
        try:
            rate = float(payload.get("reply_rate") or 0.0)
        except (TypeError, ValueError):
            rate = 0.0
        # newest row wins per source
        rates[source] = rate
    if not rates:
        return {"success": [], "failure": []}
    ordered = sorted(rates.values())
    mid = len(ordered) // 2
    median = ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2
    success = [
        f"{source}: reply rate {rate:.0%} (above median {median:.0%}) — keep feeding the hunter"
        for source, rate in sorted(rates.items(), key=lambda kv: -kv[1])
        if rate > median
    ]
    failure = [
        f"{source}: reply rate {rate:.0%} (below median {median:.0%}) — tighten targeting or drop"
        for source, rate in sorted(rates.items(), key=lambda kv: kv[1])
        if rate < median
    ]
    return {"success": success, "failure": failure}


def render_learning_doc(rows: List[Dict[str, Any]], *, generated_at: str) -> str:
    """Render the living doc from harness_learnings-shaped rows."""
    batch_rows = [r for r in rows if r.get("kind") == "batch_eval"]
    gap_rows = [r for r in rows if r.get("kind") == "gap"]
    rule_rows = [r for r in rows if r.get("kind") == "rule"]

    lines: List[str] = []
    lines.append("# Analytics & Learning — Harness Memory | التحليلات والتعلّم")
    lines.append("")
    lines.append("> LIVING DOCUMENT — regenerated by "
                 "`python -m engines.harness_memory.evaluator --regen` (LearningStore).")
    lines.append("> Never hand-edit: the next regeneration overwrites this file.")
    lines.append("")

    # ── Batch evaluations table ─────────────────────────────────────────
    lines.append("## Batch Evaluations | تقييم الدفعات")
    lines.append("")
    lines.append("| Source | Period | Contacted | Replied | Reply % | Saved | Save % |")
    lines.append("|---|---|---|---|---|---|---|")
    if not batch_rows:
        lines.append("| _no data yet — placeholder (first real run fills this)_ | — | — | — | — | — | — |")
    for row in batch_rows:
        payload = row.get("payload") or {}
        period = f"{row.get('period_start') or '—'}..{row.get('period_end') or '—'}"
        lines.append(
            f"| {row.get('source') or '—'} | {period} "
            f"| {payload.get('contacted', 0)} | {payload.get('replied', 0)} "
            f"| {_fmt_pct(payload.get('reply_rate'))} | {payload.get('saved', 0)} "
            f"| {_fmt_pct(payload.get('save_rate'))} |"
        )
    lines.append("")

    # ── Success / failure patterns ──────────────────────────────────────
    patterns = _derive_patterns(batch_rows)
    lines.append("## Success Patterns | أنماط النجاح")
    lines.append("")
    if patterns["success"]:
        lines.extend(f"- {p}" for p in patterns["success"])
    else:
        lines.append("- _no data yet — first real run fills this_ | لا توجد بيانات بعد")
    lines.append("")
    lines.append("## Failure Patterns | أنماط التعثر")
    lines.append("")
    if patterns["failure"]:
        lines.extend(f"- {p}" for p in patterns["failure"])
    else:
        lines.append("- _no data yet — first real run fills this_ | لا توجد بيانات بعد")
    lines.append("")

    # ── Inventory gaps table ────────────────────────────────────────────
    lines.append("## Inventory Gaps | فجوات المخزون")
    lines.append("")
    lines.append("| Segment | Demand | Supply | Ratio | Hunting hint |")
    lines.append("|---|---|---|---|---|")
    if not gap_rows:
        lines.append("| _no data yet — placeholder (first real run fills this)_ | — | — | — | — |")
    for row in gap_rows:
        payload = row.get("payload") or {}
        demand = int(payload.get("demand") or 0)
        supply = int(payload.get("supply") or 0)
        ratio = (demand / supply) if supply else float(demand)
        hint = payload.get("note") or row.get("summary") or ""
        lines.append(
            f"| {payload.get('segment') or row.get('summary') or '—'} "
            f"| {demand} | {supply} | {ratio:.1f} | {hint} |"
        )
    lines.append("")

    # ── Active hunting rules ────────────────────────────────────────────
    lines.append("## Active Hunting Rules | قواعد الصيد النشطة")
    lines.append("")
    if not rule_rows:
        lines.append("- _no data yet — first real run fills this_ | لا توجد بيانات بعد")
    for row in rule_rows:
        payload = row.get("payload") or {}
        rule = payload.get("rule") or row.get("summary") or ""
        origin = row.get("source") or payload.get("origin") or "—"
        lines.append(f"- {rule} _(origin: {origin})_")
    lines.append("")
    lines.append("---")
    lines.append(f"_Generated at {generated_at} by engines/harness_memory (LearningStore)._")
    lines.append("")
    return "\n".join(lines)
