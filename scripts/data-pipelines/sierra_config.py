"""
Python face of the one configuration module.

Reads config/sierra.config.json — the same file the Node loaders read — so a
Python pipeline cannot drift from the JavaScript ones.

    from sierra_config import master_sheet, sheet_url, owner_lane, supabase_url

Values are resolved on every call (os.environ may be populated after import by
a runner that loads .env first).
"""

from __future__ import annotations

import json
import os
from pathlib import Path

CONFIG_PATH = Path(__file__).resolve().parents[2] / "config" / "sierra.config.json"

with CONFIG_PATH.open(encoding="utf-8") as fh:
    RAW = json.load(fh)

RETIRED_WORKBOOKS = set(RAW.get("retired", {}).get("workbookIds", []))
RETIRED_GIDS = {str(g) for g in RAW.get("retired", {}).get("tabGids", [])}
RETIRED_REFS = set(RAW.get("retired", {}).get("supabaseRefs", []))

WORKBOOK_ENV = [
    "MASTER_SHEET_ID",
    "UNITS_SHEET_ID",
    "INVENTORY_SHEET_ID",
    "GOOGLE_SHEET_ID",
    "TELEGRAM_MASTER_SHEET_ID",
]
GID_ENV = [
    "MASTER_SHEET_GID",
    "UNITS_SHEET_GID",
    "OWNERS_SHEET_GID",
    "INVENTORY_SHEET_GID",
    "GOOGLE_SHEET_GID",
]
TAB_NAME_ENV = ["MASTER_INVENTORY_TAB"]
SUPABASE_URL_ENV = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SIERRA_SUPABASE_URL"]


def _from_env(names):
    for name in names:
        value = os.environ.get(name, "").strip()
        if value:
            return value, name
    return None, None


def _refuse(kind, value, source, fix):
    raise SystemExit(
        f"[sierra-config] {source} sets a retired {kind} ({value}). {fix} "
        "See config/sierra.config.json (retired) and config/README.md."
    )


def workbook_id():
    value, name = _from_env(WORKBOOK_ENV)
    if not value:
        return RAW["master"]["workbookId"]
    if value in RETIRED_WORKBOOKS:
        _refuse("workbook id", value, name, f"Unset it or point it at {RAW['master']['workbookId']}.")
    return value


def tab_gid():
    value, name = _from_env(GID_ENV)
    if not value:
        return str(RAW["master"]["tabGid"])
    if str(value) in RETIRED_GIDS:
        _refuse("tab gid", value, name, f"Unset it or use {RAW['master']['tabGid']}.")
    return str(value)


def tab_name():
    value, _ = _from_env(TAB_NAME_ENV)
    return value or RAW["master"]["tabName"]


def master_sheet():
    return {
        "workbook_id": workbook_id(),
        "workbook_title": RAW["master"]["workbookTitle"],
        "tab_name": tab_name(),
        "tab_gid": tab_gid(),
    }


def sheet_url():
    """The edit URL of the master tab, gid included."""
    return (
        f"https://docs.google.com/spreadsheets/d/{workbook_id()}/edit"
        f"#gid={tab_gid()}"
    )


def owner_lane():
    filt = RAW.get("ownerLane", {}).get("filter", {})
    return {
        "workbook_id": workbook_id(),
        "tab_name": tab_name(),
        "tab_gid": tab_gid(),
        "filter_column": filt.get("column", ""),
        "filter_equals": filt.get("equals", ""),
    }


def supabase_url(allow_default=True):
    value, name = _from_env(SUPABASE_URL_ENV)
    if not value:
        return RAW["supabase"]["url"] if allow_default else ""
    value = value.rstrip("/")
    if value.rsplit("/", 1)[-1].split(".")[0] in RETIRED_REFS:
        print(
            f"[sierra-config] {name} points at a retired Supabase project; "
            f"the canonical one is {RAW['supabase']['ref']}."
        )
    return value


if __name__ == "__main__":
    print(json.dumps(master_sheet(), indent=2))
