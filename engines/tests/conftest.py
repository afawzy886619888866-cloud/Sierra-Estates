"""Shared pytest setup for the engines test suite.

Puts the repo root on sys.path so ``engines.*`` imports work regardless of
where pytest is invoked from (same convention as test_common.py).
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
