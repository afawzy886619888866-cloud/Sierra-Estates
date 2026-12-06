"""Parity guard: the Apps Script webapp must implement every action the
Python SheetsGateway client can issue.

The deployed webapp source lives in-repo at
``scripts/google-apps-script/GoogleAppsScript_SierraEstates_OS.gs`` (the
owner pastes it into the sheet's Apps Script editor and redeploys). v7.0
silently acked unknown actions with ``{ok: true, received: ...}`` — so
``append_rows`` calls "succeeded" while writing nothing. v7.1 dispatches all
four client actions and answers unknown actions with an explicit error.
This test is the CI tripwire for that whole class of drift (behavioral
coverage: ``scripts/google-apps-script/webapp-selftest.mjs`` + the vitest
twin ``__tests__/google-apps-script-webapp.test.ts``).
"""
from __future__ import annotations

import re
from pathlib import Path

from engines.common.sheets_gateway import SUPPORTED_ACTIONS

REPO_ROOT = Path(____file____).resolve().parents[2]
GS_PATH = (
    REPO_ROOT
    / "scripts"
    / "google-apps-script"
    / "GoogleAppsScript_SierraEstates_OS.gs"
)

#: Actions the webapp also implements outside the client's four.
PRE_SECRET_ACTIONS = ("easy_listing", "easy_poll", "easy_sent")
LEGACY_ACTIONS = ("outreach_feedback",)

#: Envelope keys read_tab must answer with (see webapp-selftest.mjs).
READ_TAB_FIELDS = ("headers", "rows", "row_count", "total_rows", "offset", "truncated")


def _gs_source() -> str:
    assert GS_PATH.is_file(), f"missing webapp source: {GS_PATH}"
    return GS_PATH.read_text(encoding="utf-8")


def test_webapp_reports_v71_and_dispatches_every_client_action():
    src = _gs_source()
    assert "v7.1" in src, "webapp header/engine string must carry the v7.1 marker"
    for action in SUPPORTED_ACTIONS:
        assert f'data.action === "{action}"' in src, (
            f"the webapp does not dispatch '{action}' — the Python client "
            "(engines/common/sheets_gateway.SUPPORTED_ACTIONS) can issue it, and an "
            "undispatched action silently no-ops (the v7.0 trap)"
        )
    for action in PRE_SECRET_ACTIONS + LEGACY_ACTIONS:
        assert f'data.action === "{action}"' in src, (
            f"the webapp no longer dispatches legacy action '{action}' — "
            "intake routes and easy-listing flows depend on it"
        )


def test_webapp_supported_actions_advertisement_matches_reality():
    src = _gs_source()
    match = re.search(r"supported_actions:\s*\[(.*?)\]", src, re.S)
    assert match, "the webapp must answer unknown actions with a supported_actions array"
    advertised = set(re.findall(r'"([a-z_]+)"', match.group(1)))
    expected = set(SUPPORTED_ACTIONS) | set(PRE_SECRET_ACTIONS) | set(LEGACY_ACTIONS)
    assert advertised == expected, (
        f"advertised supported_actions {sorted(advertised)} != actual dispatch set "
        f"{sorted(expected)} — the unknown-action error must not lie"
    )


def test_unknown_actions_are_explicit_errors_never_silent_ok():
    src = _gs_source()
    assert 'error: "unknown action' in src, (
        "unknown actions must answer an explicit error payload"
    )
    assert "{ ok: true, received" not in src, (
        "the v7.0 silent-ack fallback must stay gone — it made failed writes "
        "look like successes (e.g. append_rows acked while writing nothing)"
    )


def test_read_tab_envelope_fields_pinned():
    src = _gs_source()
    for field in READ_TAB_FIELDS:
        assert f"{field}:" in src, (
            f"read_tab response envelope must carry '{field}' (paging contract "
            "consumed by engines/common/sheets_gateway.read_tab)"
        )
    assert "tabs:" in src, "list_tabs response envelope must carry 'tabs'"


def test_webapp_selftest_and_vitest_twin_exist():
    selftest = (
        REPO_ROOT / "scripts" / "google-apps-script" / "webapp-selftest.mjs"
    )
    vitest_twin = REPO_ROOT / "__tests__" / "google-apps-script-webapp.test.ts"
    assert selftest.is_file(), "zero-dep plain-node selftest must exist (owner-runnable)"
    assert vitest_twin.is_file(), "vitest CI twin must exist"
    selftest_src = selftest.read_text(encoding="utf-8")
    assert "append_rows" in selftest_src and "read_tab" in selftest_src
    assert "truncated" in selftest_src, "selftest must pin the paging/truncation flag"
