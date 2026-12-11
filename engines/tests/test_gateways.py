"""Offline gateway tests: SheetsGateway + AirtableClient (monkeypatched requests)."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import engines.common.airtable_client as airtable_module  # noqa: E402
import engines.common.sheets_gateway as sheets_module  # noqa: E402
from engines.common.airtable_client import AirtableClient  # noqa: E402
from engines.common.sheets_gateway import (  # noqa: E402
    ConfigUnavailableError,
    GatewayError,
    SheetsGateway,
)

SHEET_URL = "https://script.google.com/macros/s/ABC123/exec"
SHEET_SECRET = "s3cret-sheet-token"
AIRTABLE_KEY = "keyAAAA1111BBBB"
AIRTABLE_BASE = "appBase123"


class FakeResponse:
    def __init__(self, status_code=200, json_data=None, text=None, headers=None):
        self.status_code = status_code
        self._json = json_data
        self.text = text if text is not None else json.dumps(json_data or {})
        self.headers = headers or {}

    def json(self):
        if self._json is None:
            raise ValueError("no json")
        return self._json


class RequestRecorder:
    """Captures every requests.request/post call the client makes."""

    def __init__(self, responses=None):
        self.calls = []
        self._responses = list(responses or [])

    def __call__(self, method, url, **kwargs):
        self.calls.append({"method": method, "url": url, **kwargs})
        if self._responses:
            response = self._responses.pop(0)
            if isinstance(response, Exception):
                raise response
            return response
        return FakeResponse(200, {})

    # requests.post shim (SheetsGateway uses requests.post directly)
    def post(self, url, **kwargs):
        return self("POST", url, **kwargs)

    def request(self, method, url, **kwargs):
        return self(method, url, **kwargs)


def _sheets_settings(url=SHEET_URL, secret=SHEET_SECRET):
    return SimpleNamespace(sheets_write_url=url, sheets_write_secret=secret)


def _airtable_settings(key=AIRTABLE_KEY, base=AIRTABLE_BASE, table="Units"):
    return SimpleNamespace(
        airtable_api_key=key,
        airtable_base_id=base,
        airtable_table_name=table,
    )


# ── SheetsGateway ───────────────────────────────────────────────────────────
def test_sheets_unconfigured_raises_config_unavailable():
    with pytest.raises(ConfigUnavailableError) as excinfo:
        SheetsGateway(_sheets_settings(url=""))
    assert "WF_SHEET_WRITE_URL" in str(excinfo.value)


def test_sheets_upsert_units_request_shape(monkeypatch):
    recorder = RequestRecorder([FakeResponse(200, {"ok": True})])
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    gateway.upsert_units("Master_Inventory", [["SE-1", "2026-12-04", "Rent", "Mivida"]])

    assert len(recorder.calls) == 1
    call = recorder.calls[0]
    assert call["method"] == "POST"
    assert call["url"] == SHEET_URL
    assert call["headers"]["Content-Type"] == "application/json"
    assert call["timeout"] == 20.0
    body = call["json"]
    assert body["secret"] == SHEET_SECRET
    assert body["action"] == "upsert_units"
    assert body["tab"] == "Master_Inventory"
    assert body["rows"] == [["SE-1", "2026-12-04", "Rent", "Mivida"]]


def test_sheets_append_rows_and_list_tabs_actions(monkeypatch):
    responses = [
        FakeResponse(200, {"ok": True}),
        FakeResponse(200, {"tabs": ["Master_Inventory", "Owners Master"]}),
    ]
    recorder = RequestRecorder(responses)
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    gateway.append_rows("Owners Master", [["+201001234567", "مالك جديد"]])
    tabs = gateway.list_tabs()

    assert recorder.calls[0]["json"]["action"] == "append_rows"
    assert recorder.calls[0]["json"]["tab"] == "Owners Master"
    assert recorder.calls[1]["json"]["action"] == "list_tabs"
    assert "tab" not in recorder.calls[1]["json"]  # list_tabs needs no tab
    assert tabs == ["Master_Inventory", "Owners Master"]


def test_sheets_read_tab_unsupported_action_lists_supported(monkeypatch):
    recorder = RequestRecorder(
        [FakeResponse(400, {"error": "unknown action 'read_tab'"})]
    )
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    with pytest.raises(GatewayError) as excinfo:
        gateway.read_tab("Master_Inventory")
    message = str(excinfo.value)
    assert "read_tab" in message
    for action in ("upsert_units", "append_rows", "read_tab", "list_tabs"):
        assert action in message
    assert SHEET_SECRET not in message


def test_sheets_read_tab_returns_rows(monkeypatch):
    recorder = RequestRecorder([FakeResponse(200, {"rows": [["a", "b"], ["c"]]})])
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    assert gateway.read_tab("Master_Inventory") == [["a", "b"], ["c"]]


def test_sheets_secret_never_in_errors(monkeypatch):
    # HTTP error path
    recorder = RequestRecorder([FakeResponse(500, {"error": "boom"})])
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    with pytest.raises(GatewayError) as excinfo:
        gateway.upsert_units("Master_Inventory", [])
    assert SHEET_SECRET not in str(excinfo.value)
    assert "500" in str(excinfo.value)

    # network error path
    recorder = RequestRecorder([requests.ConnectionError("connection reset")])
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    with pytest.raises(GatewayError) as excinfo:
        gateway.upsert_units("Master_Inventory", [])
    assert SHEET_SECRET not in str(excinfo.value)
    assert "network error" in str(excinfo.value)


def test_sheets_non_json_payload_surfaces_gateway_error(monkeypatch):
    recorder = RequestRecorder([FakeResponse(200, None, text="<html>apps script page</html>")])
    monkeypatch.setattr(sheets_module.requests, "post", recorder.post)
    gateway = SheetsGateway(_sheets_settings())
    with pytest.raises(GatewayError) as excinfo:
        gateway.list_tabs()
    assert "non-JSON" in str(excinfo.value)


# ── AirtableClient ──────────────────────────────────────────────────────────
def test_airtable_unconfigured_raises_config_unavailable():
    with pytest.raises(ConfigUnavailableError) as excinfo:
        AirtableClient(_airtable_settings(key=""))
    assert "AIRTABLE_API_KEY" in str(excinfo.value)
    with pytest.raises(ConfigUnavailableError):
        AirtableClient(_airtable_settings(base=""))


def test_airtable_upsert_patches_existing_record(monkeypatch):
    responses = [
        FakeResponse(200, {"records": [{"id": "recXYZ", "fields": {"Code": "SE-1"}}]}),
        FakeResponse(200, {"id": "recXYZ", "fields": {"Code": "SE-1"}}),
    ]
    recorder = RequestRecorder(responses)
    monkeypatch.setattr(airtable_module.requests, "request", recorder.request)
    client = AirtableClient(_airtable_settings())

    outcome = client.upsert_unit({"Code": "SE-1", "Compound": "Mivida"}, "SE-1")
    assert outcome["action"] == "updated"

    find, patch = recorder.calls[0], recorder.calls[1]
    assert find["method"] == "GET"
    assert find["url"] == f"https://api.airtable.com/v0/{AIRTABLE_BASE}/Units"
    assert find["params"]["filterByFormula"] == "{Code}='SE-1'"
    assert find["headers"]["Authorization"] == f"Bearer {AIRTABLE_KEY}"
    assert find["timeout"] == 20.0

    assert patch["method"] == "PATCH"
    assert patch["url"] == f"https://api.airtable.com/v0/{AIRTABLE_BASE}/Units/recXYZ"
    assert patch["json"]["fields"]["Code"] == "SE-1"
    assert patch["json"]["typecast"] is True


def test_airtable_upsert_posts_when_not_found(monkeypatch):
    responses = [
        FakeResponse(200, {"records": []}),  # filter miss
        FakeResponse(200, {"id": "recNEW", "fields": {"Code": "SE-2"}}),
    ]
    recorder = RequestRecorder(responses)
    monkeypatch.setattr(airtable_module.requests, "request", recorder.request)
    client = AirtableClient(_airtable_settings())

    outcome = client.upsert_unit({"Code": "SE-2"}, "SE-2")
    assert outcome["action"] == "created"
    create = recorder.calls[1]
    assert create["method"] == "POST"
    assert create["url"] == f"https://api.airtable.com/v0/{AIRTABLE_BASE}/Units"
    assert create["json"] == {"fields": {"Code": "SE-2"}, "typecast": True}


def test_airtable_429_retries_once_honoring_retry_after(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr(airtable_module.time, "sleep", lambda s: sleep_calls.append(s))
    responses = [
        FakeResponse(429, {"error": "rate limited"}, headers={"Retry-After": "3"}),
        FakeResponse(200, {"records": []}),
        FakeResponse(200, {"id": "recOK", "fields": {}}),
    ]
    recorder = RequestRecorder(responses)
    monkeypatch.setattr(airtable_module.requests, "request", recorder.request)
    client = AirtableClient(_airtable_settings())

    outcome = client.upsert_unit({"Code": "SE-3"}, "SE-3")
    assert outcome["action"] == "created"
    assert sleep_calls == [3.0]  # single retry, honoring Retry-After
    assert len(recorder.calls) == 3  # GET (429→retry) + GET (200) + POST


def test_airtable_retry_after_capped_at_10s(monkeypatch):
    sleep_calls = []
    monkeypatch.setattr(airtable_module.time, "sleep", lambda s: sleep_calls.append(s))
    responses = [
        FakeResponse(429, {"error": "rate limited"}, headers={"Retry-After": "120"}),
        FakeResponse(200, {"records": []}),
        FakeResponse(200, {"id": "recOK", "fields": {}}),
    ]
    recorder = RequestRecorder(responses)
    monkeypatch.setattr(airtable_module.requests, "request", recorder.request)
    client = AirtableClient(_airtable_settings())
    client.upsert_unit({"Code": "SE-4"}, "SE-4")
    assert sleep_calls == [10.0]  # capped


def test_airtable_key_never_in_errors(monkeypatch):
    recorder = RequestRecorder([FakeResponse(403, {"error": "invalid api key"})])
    monkeypatch.setattr(airtable_module.requests, "request", recorder.request)
    client = AirtableClient(_airtable_settings())
    from engines.common.airtable_client import AirtableError

    with pytest.raises(AirtableError) as excinfo:
        client.upsert_unit({"Code": "SE-5"}, "SE-5")
    assert AIRTABLE_KEY not in str(excinfo.value)
    assert "403" in str(excinfo.value)


def test_airtable_attach_photos_caps_at_30():
    client = AirtableClient.__new__(AirtableClient)
    urls = [f"https://cdn.example/{i}.jpg" for i in range(45)]
    attachments = client.attach_photos(urls)
    assert len(attachments) == 30
    assert attachments[0] == {"url": "https://cdn.example/0.jpg"}
    assert attachments[29] == {"url": "https://cdn.example/29.jpg"}


def test_unit_to_airtable_fields_mapping():
    row = {
        "id": "supabase-id-1",
        "code": "SE-100",
        "compound": "Mivida",
        "property_type": "apartment",
        "area_sqm": 150,
        "price": 8_000_000,
        "bedrooms": 3,
        "deal_type": "sale",
        "status": "available",
        "owner_name": "مالك",
        "owner_phone": "+201001234567",
        "photos": ["https://cdn.example/1.jpg"],
    }
    fields = AirtableClient.unit_to_airtable_fields(row)
    assert fields["Code"] == "SE-100"
    assert fields["Compound"] == "Mivida"
    assert fields["Unit_Type"] == "apartment"
    assert fields["Area_SQM"] == 150
    assert fields["Price_EGP"] == 8_000_000
    assert fields["Bedrooms"] == 3
    assert fields["Deal_Type"] == "sale"
    assert fields["Status"] == "available"
    assert fields["Owner_Name"] == "مالك"
    assert fields["Owner_Phone"] == "+201001234567"
    assert fields["Supabase ID"] == "supabase-id-1"
    assert fields["Photos"] == [{"url": "https://cdn.example/1.jpg"}]
    assert fields["Sheets Tab"] == "Master_Inventory"
