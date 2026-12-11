"""Supply/demand gap detection — steers the hunter toward scarcity.

``detect_gaps`` compares client demand (search queries / client requests)
against live supply (``listings`` rows with status active/available) per
segment ``(normalized compound, unit_type, 50-sqm area bucket)``. A gap fires
when ``demand / supply > ratio_threshold`` (default 2.0) AND
``supply < max_supply`` (default 5) — both configurable via the constructor.

Each ``GapReport.hint`` is a hunting directive string, e.g.
«Hunter: prioritize Dubizzle/Bayut owner posts for ميفيدا apartments ~150sqm
— demand 12 vs supply 2». ``hunting_directives`` feeds the engines/hunter run
targets; records go through ``LearningStore`` (kind='gap').
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from engines.common.arabic import normalize_text, to_western_digits

SUPPLY_STATUSES = ("active", "available")
DEFAULT_RATIO_THRESHOLD = 2.0
DEFAULT_MAX_SUPPLY = 5
AREA_BUCKET_SQM = 50


def area_bucket(area_sqm: Any) -> int:
    """Bucket an area into 50-sqm bands (150 → 150, 179 → 150, 210 → 200)."""
    try:
        area = float(area_sqm or 0)
    except (TypeError, ValueError):
        area = 0.0
    if area <= 0:
        return 0
    return int(area // AREA_BUCKET_SQM * AREA_BUCKET_SQM)


def normalize_compound(compound: Any) -> str:
    return normalize_text(to_western_digits(str(compound or "")))


@dataclass
class GapReport:
    """One supply/demand gap segment + its hunting directive."""

    segment: Tuple[str, str, int]  # (compound, unit_type, area_bucket)
    demand: int
    supply: int
    ratio: float
    hint: str

    @property
    def compound(self) -> str:
        return self.segment[0]

    @property
    def unit_type(self) -> str:
        return self.segment[1]

    @property
    def area_bucket(self) -> int:
        return self.segment[2]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "segment": list(self.segment),
            "demand": self.demand,
            "supply": self.supply,
            "ratio": round(self.ratio, 2),
            "hint": self.hint,
        }


class GapDetector:
    def __init__(
        self,
        *,
        ratio_threshold: float = DEFAULT_RATIO_THRESHOLD,
        max_supply: int = DEFAULT_MAX_SUPPLY,
    ):
        self.ratio_threshold = float(ratio_threshold)
        self.max_supply = int(max_supply)

    # ── core ─────────────────────────────────────────────────────────────
    def detect_gaps(
        self,
        demand_rows: List[Dict[str, Any]],
        supply_rows: List[Dict[str, Any]],
        learning: Optional[Any] = None,
    ) -> List[GapReport]:
        """Detect demand/supply gaps; optionally persist via LearningStore."""
        demand: Dict[Tuple[str, str, int], int] = {}
        for row in demand_rows:
            compound = row.get("compound") or row.get("compound_label") or ""
            unit_type = row.get("unit_type") or row.get("property_type") or ""
            if not compound and not unit_type:
                continue  # unattributable demand row — never guessed (§21)
            segment = (
                normalize_compound(compound),
                normalize_text(to_western_digits(str(unit_type))),
                area_bucket(row.get("area_sqm")),
            )
            demand[segment] = demand.get(segment, 0) + 1

        supply: Dict[Tuple[str, str, int], int] = {}
        for row in supply_rows:
            status = str(row.get("status") or "").lower()
            if status and status not in SUPPLY_STATUSES:
                continue
            segment = (
                normalize_compound(row.get("compound")),
                normalize_text(to_western_digits(str(row.get("property_type") or ""))),
                area_bucket(row.get("area_sqm")),
            )
            supply[segment] = supply.get(segment, 0) + 1

        gaps: List[GapReport] = []
        for segment, demand_count in demand.items():
            supply_count = supply.get(segment, 0)
            ratio = (demand_count / supply_count) if supply_count else float(demand_count)
            if ratio > self.ratio_threshold and supply_count < self.max_supply:
                compound, unit_type, bucket = segment
                hint = (
                    f"Hunter: prioritize Dubizzle/Bayut owner posts for "
                    f"{compound or 'unspecified-area'} {unit_type or 'units'} "
                    f"~{bucket}sqm — demand {demand_count} vs supply {supply_count}"
                )
                gaps.append(
                    GapReport(
                        segment=segment,
                        demand=demand_count,
                        supply=supply_count,
                        ratio=ratio,
                        hint=hint,
                    )
                )
        gaps.sort(key=lambda g: (-g.ratio, -g.demand))

        if learning is not None:
            for gap in gaps:
                learning.record_gap(
                    gap.segment,
                    gap.demand,
                    gap.supply,
                    note=gap.hint,
                )
        return gaps

    # ── hunter feed ──────────────────────────────────────────────────────
    @staticmethod
    def hunting_directives(gaps: List[GapReport]) -> List[str]:
        """Directive strings for engines/hunter run targets (best ratio first)."""
        return [gap.hint for gap in sorted(gaps, key=lambda g: -g.ratio)]
