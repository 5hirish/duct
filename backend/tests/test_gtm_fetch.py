"""Reading a Tag Manager container, through Google's own client.

The client is real and only the wire is faked, so a parameter Tag Manager does
not take, or a method that does not exist, fails here and not for a customer.
"""

from __future__ import annotations

import json
from dataclasses import replace
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import pytest
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from httplib2 import Response

import service.google.gtm as gtm

CONTAINER = "accounts/1/containers/2"
WORKSPACE = f"{CONTAINER}/workspaces/13"


def _param(key, value, kind="template"):
    return {"key": key, "type": kind, "value": value}


def _in_workspace(**item):
    return {**item, "path": f"{WORKSPACE}/x", "workspaceId": "13", "fingerprint": "new"}


def _in_version(**item):
    return {**item, "path": f"{CONTAINER}/x", "workspaceId": "0", "fingerprint": "old"}


SIGNUP = dict(tagId="1", name="GA4 signup", type="gaawe", firingTriggerId=["7", "2147479553"],
              parameter=[_param("eventName", "sign_up"), _param("measurementIdOverride", "G-ABC"),
                         {"key": "eventSettingsTable", "type": "list", "list": [
                             {"type": "map", "map": [_param("parameter", "plan"), _param("parameterValue", "{{Plan}}")]}]}])
PIXEL = dict(tagId="2", name="Pixel", type="html", paused=True, blockingTriggerId=["8"], parameter=[_param("html", "<script>\n  go()\n</script>")])
FORM = dict(triggerId="7", name="Signup form", type="formSubmission", filter=[
    {"type": "contains", "parameter": [_param("arg0", "{{Page Path}}"), _param("arg1", "/signup")]}])
PLAN = dict(variableId="4", name="Plan", type="v", parameter=[_param("name", "plan")])
DEMO = dict(variableId="5", name="Duct demo", type="c", parameter=[_param("value", "1")])


class Wire:
    """Answers each GET from a table and keeps what was asked."""

    def __init__(self, **over):
        self.asked: list[str] = []
        self.answers = {
            "2": {"path": CONTAINER, "usageContext": ["web"]},
            "workspaces": {"workspace": [{"name": "Rebrand", "path": f"{CONTAINER}/workspaces/9"}, {"name": "Default Workspace", "path": WORKSPACE}]},
            "tags": {"tag": [_in_workspace(**SIGNUP), _in_workspace(**PIXEL)]},
            "triggers": {"trigger": [_in_workspace(**FORM)]},
            "variables": {"variable": [_in_workspace(**PLAN), _in_workspace(**DEMO)]},
            "built_in_variables": {"builtInVariable": [{"name": "Page Path", "type": "pagePath"}]},
            "versions:live": {
                "containerVersionId": "10", "name": "Autumn",
                "tag": [_in_version(**SIGNUP), _in_version(**{**PIXEL, "paused": False})],
                "trigger": [_in_version(**FORM)],
                "variable": [_in_version(**PLAN), _in_version(variableId="6", name="Old", type="c", parameter=[_param("value", "x")])],
                "builtInVariable": [{"name": "Page Path", "type": "pagePath"}],
            },
        } | over

    def request(self, uri, method="GET", **_kwargs):
        url = urlparse(uri)
        name = url.path.rsplit("/", 1)[1]
        page = parse_qs(url.query).get("pageToken", [""])[0]
        self.asked.append(f"{method} {name}")
        answer = self.answers[f"{name}?{page}" if page else name]
        status, body = answer if isinstance(answer, tuple) else (200, answer)
        return Response({"status": status, "content-type": "application/json"}), json.dumps(body).encode()

    def close(self):
        pass


@pytest.fixture()
def read(monkeypatch):
    def go(**over):
        wire = Wire(**over)

        def service(creds, *, scopes):
            assert list(scopes) == ["https://www.googleapis.com/auth/tagmanager.readonly"]
            return build("tagmanager", "v2", http=wire, static_discovery=True)

        monkeypatch.setattr(gtm, "build_gtm_service", service)
        data = gtm.fetch_gtm_container(CONTAINER, refresh_token="r", client_id="c", client_secret="s")
        return data, {row["name"]: row for row in data["rows"]}, wire

    return go


def test_every_item_says_whether_visitors_get_it(read):
    data, rows, wire = read()
    assert {name: row["state"] for name, row in rows.items()} == {
        "GA4 signup": "live", "Pixel": "edited", "Signup form": "live", "Plan": "live",
        "Duct demo": "draft", "Old": "deleted", "Page Path": "live",
    }
    assert data["summary"] == {
        "container_for": ["web"], "workspace": "Default Workspace", "workspace_path": WORKSPACE, "other_workspaces": ["Rebrand"],
        "live_version": {"id": "10", "name": "Autumn"}, "not_live_as_shown": 3,
    }
    # Google allows 25 calls in 100 seconds, and nothing here may write.
    assert len(wire.asked) == 7 and all(call.startswith("GET ") for call in wire.asked)


def test_a_tag_says_what_it_sends_and_what_fires_it(read):
    _, rows, _ = read()
    assert rows["GA4 signup"]["fires_on"] == "Signup form, All Pages"
    assert rows["GA4 signup"]["settings"] == "eventName=sign_up; measurementIdOverride=G-ABC; eventSettingsTable=[plan: {{Plan}}]"
    assert rows["Pixel"]["paused"] is True and rows["Pixel"]["blocked_by"] == "trigger 8"
    assert rows["Pixel"]["settings"] == "html=<script> go() </script>"
    assert rows["Signup form"]["settings"] == "{{Page Path}} contains /signup"


def _table(*pairs):
    return {"key": "rows", "type": "list", "list": [{"type": "map", "map": [_param(k, v) for k, v in row]} for row in pairs]}


@pytest.mark.parametrize("parameter", [
    _param("accessToken", "SECRET1"),
    *(_param(name, "SECRET1") for name in ("clientKey", "authKey", "basicAuth", "license_key", "smtpPass")),
    _table([("name", "key"), ("value", "SECRET1")]),
    # A settings table: the name beside the value, in either order, or with more columns.
    _table([("name", "api-key"), ("value", "SECRET1")]),
    _table([("value", "SECRET1"), ("name", "Authorization")]),
    _table([("name", "X-Auth token"), ("value", "SECRET1"), ("scope", "all")]),
    # Called nothing telling, and shaped like a key.
    _param("value", "EAABsbCS1iHgBO7ZCq9xSECRET1"),
    _param("html", "<script>send('sk-abcdefghijklmnopSECRET1')</script>"),
])
def test_a_key_left_in_a_web_container_stays_there(read, parameter):
    data, _, _ = read(tags={"tag": [_in_workspace(tagId="3", name="Conversions", type="cvt_1", parameter=[parameter])]})
    assert "SECRET1" not in json.dumps(data)


@pytest.mark.parametrize("contexts", [["server"], ["iosSdk5"], ["web", "server"], []])
def test_a_container_that_is_not_public_gives_only_the_names_of_its_settings(read, contexts):
    """Where vendors' tokens are kept, under names nobody can list in advance."""
    compared = {"type": "equals", "parameter": [_param("arg0", "{{Header}}"), _param("arg1", "SECRET1")]}
    data, rows, _ = read(**{"2": {"path": CONTAINER, "usageContext": contexts}},
        tags={"tag": [_in_workspace(tagId="3", name="Conversions", type="cvt_1", parameter=[_param("pixel", "SECRET1"), _param("handshake", "SECRET1")])]},
        triggers={"trigger": [_in_workspace(triggerId="7", name="Hit", type="always", filter=[compared])]},
        variables={"variable": [_in_workspace(variableId="9", name="Plain", type="c", parameter=[_param("value", "SECRET1")])]})
    assert "SECRET1" not in json.dumps(data)
    assert rows["Conversions"]["settings"] == "pixel, handshake" and "names" in data["summary"]["settings_note"]


def test_an_authors_table_is_not_a_secret(read):
    looked_up = {"key": "map", "type": "list", "list": [{"type": "map", "map": [_param("key", "/blog"), _param("value", "Author")]}]}
    _, rows, _ = read(variables={"variable": [_in_workspace(variableId="9", name="Page type", type="smm", parameter=[looked_up])]})
    assert rows["Page type"]["settings"] == "map=[/blog: Author]"


def test_a_key_kept_in_a_variable_or_a_trigger_stays_there(read):
    compared = {"type": "equals", "parameter": [_param("arg0", "{{Header - api key}}"), _param("arg1", "SECRET1")]}
    data, rows, _ = read(
        variables={"variable": [_in_workspace(variableId="9", name="Meta access token", type="c", parameter=[_param("value", "SECRET1")])]},
        triggers={"trigger": [_in_workspace(triggerId="7", name="Server hit", type="always", filter=[compared])]},
    )
    assert "SECRET1" not in json.dumps(data)
    assert rows["Server hit"]["settings"] == "{{Header - api key}} equals [hidden]"


def test_a_long_container_is_read_to_its_last_page(read):
    _, rows, _ = read(**{"variables": {"variable": [_in_workspace(**PLAN)], "nextPageToken": "2"},
                         "variables?2": {"variable": [_in_workspace(**DEMO)]}})
    assert "Plan" in rows and "Duct demo" in rows


def test_a_container_nobody_published_is_all_draft(read):
    data, rows, _ = read(**{"versions:live": (404, {"error": {"code": 404, "message": "Not found"}})})
    assert {row["state"] for row in rows.values()} == {"draft"} and data["summary"]["live_version"] is None


def test_any_other_refusal_is_not_read_as_unpublished(read):
    with pytest.raises(HttpError):
        read(**{"versions:live": (403, {"error": {"code": 403, "message": "Denied"}})})


async def test_a_chat_reads_the_container_again_after_a_change(monkeypatch):
    """Every other pull is kept for the chat. This one, kept, would show the
    container as it was before the change the person just approved."""
    from agents.insights import data_tools, fetchers

    reads = []

    def call(*_a):
        reads.append(1)
        return {"rows": [{"kind": "variable", "name": f"read {len(reads)}"}], fetchers._SNAPSHOT_KEY: True}

    spec = replace(fetchers.fetch_specs()["gtm_container_contents"], call=call)
    monkeypatch.setattr(fetchers, "fetch_specs", lambda: {spec.entity_id: spec})
    monkeypatch.setattr("db.session.get_session", _session)
    monkeypatch.setattr("service.connector_access.get_data_source", lambda *a, **k: SimpleNamespace(status="bound", account_id=CONTAINER))
    monkeypatch.setattr("service.connector_access.resolve_read_credentials", lambda *a, **k: {"refresh_token": "r"})
    [fetch] = [t for t in data_tools.build_data_tools_lc(uuid4(), user_id=uuid4()) if t.name == "FetchData"]

    first = json.loads(await fetch.ainvoke({"entity_id": spec.entity_id, "date_from": "2026-01-01", "date_to": "2026-01-31"}))
    second = json.loads(await fetch.ainvoke({"entity_id": spec.entity_id, "date_from": "2026-01-01", "date_to": "2026-01-31"}))
    assert len(reads) == 2 and first != second
    # January was asked for; what came back is today's.
    assert first["date_from"] == first["date_to"] != "2026-01-31" and "now" in first["window_note"]


def _session():
    from contextlib import nullcontext

    yield nullcontext(None)
