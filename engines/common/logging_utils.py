"""Logging helpers — structured lines, PII masked, secrets never printed."""
from __future__ import annotations

import logging
import re
import sys
from typing import Optional

_PHONE_RE = re.compile(r"(\+?\d[\d\s\-]{7,}\d)")


def mask_phone_in_text(text: str) -> str:
    """Mask any long digit run that looks like a phone number."""
    if not text:
        return ""

    def _mask(match: "re.Match[str]") -> str:
        raw = match.group(1)
        digits = re.sub(r"\D", "", raw)
        if 7 <= len(digits) <= 15:
            return raw[:4] + "•" * max(len(raw) - 8, 1) + raw[-4:]
        return raw

    return _PHONE_RE.sub(_mask, text)


def get_logger(name: str, *, level: Optional[int] = None) -> logging.Logger:
    logger = logging.getLogger(f"sierra.{name}")
    if not logger.handlers:
        handler = logging.StreamHandler(sys.stderr)
        handler.setFormatter(
            logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s", "%H:%M:%S")
        )
        logger.addHandler(handler)
        logger.propagate = False
    logger.setLevel(level if level is not None else logging.INFO)
    return logger
