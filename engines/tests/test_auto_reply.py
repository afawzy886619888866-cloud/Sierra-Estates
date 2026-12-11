"""Char-for-char pin of the owner-approved first reply (Python twin).

The TS CI test ``apps/sierra-estates-realty/__tests__/approved-first-reply.test.ts``
pins the same text; this file keeps the Python side honest so accidental drift
fails in ``engines`` tests too. Only an explicit owner instruction may change
the copy — in BOTH twins in the same change.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from engines.clients.auto_reply import (  # noqa: E402
    APPROVED_FIRST_REPLY_AR,
    REQUEST_FORM_URL,
    approved_first_reply,
)

#: The approved text, verbatim from the owner (2026-12-04 brief). Duplicated
#: here ON PURPOSE — drift in auto_reply.py must fail loudly.
EXPECTED_APPROVED_COPY = (
    "مساء الخير يا فندم، شكراً لتواصلك مع Sierra Estates.\n"
    "تم التواصل مع المالك بالفعل للتأكيد على إتاحة الوحدة وتنسيق أقرب ميعاد للمعاينة يناسب حضرتك، وهيتم الرد على حضرتك في أسرع وقت.\n"
    "\n"
    "وحتى نضمن لحضرتك أفضل نتيجة، بنستأذنك تسجل تفاصيل طلبك بالكامل معانا على الرابط ده: https://sierra-estates.net/request\n"
    "وبتسجيلك ده هتحصل فوراً على خصم 20% على أي خدمة تُقدَّم من خلالنا.\n"
    "\n"
    "الخطوة دي بتساعدنا نوفر لحضرتك الأفضل، لأننا بنعتمد على الذكاء الاصطناعي (AI) وشبكة تعاون بتضم أكتر من 300 شركة تسويق عقاري و300 فري لانس بروكر، وده بيخلينا نمتلك أكبر مخزون (Inventory) للإيجار والريسيل في التجمع الخامس بالكامل، وبتطلّعاتنا لحضرتك إنك تحصل على أفضل وحدة بأفضل قيمة وفق احتياج حضرتك وفي أسرع وقت."
)


def test_matches_owner_approved_text_char_for_char():
    assert APPROVED_FIRST_REPLY_AR == EXPECTED_APPROVED_COPY


def test_request_form_url_is_verified_production_url():
    assert REQUEST_FORM_URL == "https://sierra-estates.net/request"
    assert REQUEST_FORM_URL in APPROVED_FIRST_REPLY_AR


def test_carries_the_approved_claims():
    copy = APPROVED_FIRST_REPLY_AR
    assert "تم التواصل مع المالك بالفعل" in copy
    assert "خصم 20%" in copy
    assert "300 شركة تسويق عقاري" in copy
    assert "التجمع الخامس" in copy
    # Plain text only: no markdown emphasis WhatsApp would render.
    for ch in "*_[]{}":
        assert ch not in copy


def test_language_gating():
    assert approved_first_reply("ar") == APPROVED_FIRST_REPLY_AR
    assert approved_first_reply("en") is None
    assert approved_first_reply("fr") is None
    assert approved_first_reply() == APPROVED_FIRST_REPLY_AR  # default ar
