from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

TEST_DUCT_API_KEY = "test-duct-api-key"


@pytest.fixture
def client_with_env(monkeypatch):
    """A client whose credential environment is exactly what the test sets.

    Credentials are set to "" rather than deleted so they override anything
    pydantic-settings would read from backend/.env / .env.local. `app_env` is
    forced non-local so the ~/.claude OAuth fallback is off and only the
    explicit credentials under test count.

    `monkeypatch` is the point: the previous version wrote `os.environ` by hand
    and never restored it, so every test after this module ran with blank
    provider keys and no DATABASE_URL — an order dependency nothing declared.
    It also reloaded `server` per test, the slowest fixture in the suite; the
    route reads `get_configs()` per request, so clearing that cache is enough.
    """
    import config
    import server

    def make(**overrides: str) -> TestClient:
        creds = {
            "GEMINI_API_KEY": "",
            "OPENAI_API_KEY": "",
            "ANTHROPIC_API_KEY": "",
            **overrides,
        }
        for var, value in creds.items():
            monkeypatch.setenv(var, value)
        for var in ("GENERATE_PROVIDER", "GENERATE_MODEL", "DATABASE_URL"):
            monkeypatch.delenv(var, raising=False)
        monkeypatch.setenv("DUCT_API_KEY", TEST_DUCT_API_KEY)
        monkeypatch.setenv("APP_ENV", "production")
        config.get_configs.cache_clear()
        return TestClient(server.app)

    yield make
    # A config built from the environment above must not outlive the test.
    config.get_configs.cache_clear()


def _status_map(client: TestClient) -> dict[str, dict]:
    res = client.get("/api/engines/status", headers={"X-API-Key": TEST_DUCT_API_KEY})
    assert res.status_code == 200, res.text
    return {e["key"]: e for e in res.json()["engines"]}


def test_requires_api_key(client_with_env):
    client = client_with_env()
    res = client.get("/api/engines/status")
    assert res.status_code in (401, 403)


def test_no_credentials(client_with_env):
    engines = _status_map(client_with_env())
    # No key, no engine: there is no credential path that does not start with one.
    assert engines["v1"]["status"] == "inactive"
    assert engines["v1"]["detail"]


def test_gemini_key_activates_v1(client_with_env):
    engines = _status_map(client_with_env(GEMINI_API_KEY="g-key"))
    assert engines["v1"]["status"] == "active"
    assert engines["v1"]["auth_method"] == "api_key"


def test_the_removed_adk_engine_is_not_advertised(client_with_env):
    """The status endpoint is what the UI builds its engine picker from.

    v2 was removed because nothing dispatched its runner while the UI still
    offered it — a user could pick "Google ADK" and be served v1. v3 went the
    same way once V1 could do everything it did. Re-adding an engine here
    without a runner behind it would recreate exactly that.
    """
    engines = _status_map(client_with_env(GEMINI_API_KEY="g-key"))
    assert "v2" not in engines
    assert "v3" not in engines
    assert set(engines) == {"v1"}




def test_the_composer_is_told_the_model_its_tier_runs_on(client_with_env):
    """It described the engine's default model whatever the tier and the key, so
    the panel offered Gemini's efforts to somebody running on Claude."""
    client = client_with_env()
    headers = {"X-API-Key": TEST_DUCT_API_KEY, "X-Provider-Anthropic": "sk-ant-api03-unused"}

    def runs_on(**params):
        body = client.get("/api/engines/thinking", params=params, headers=headers).json()
        assert body["supported"] and body["levels"]
        return body["model_label"]

    assert runs_on(tier="light", agent="insights") == "Claude Haiku 5.5"
    # Auto is Duct's pick for the job, and the agents' jobs differ.
    assert runs_on(agent="insights") == runs_on(agent="audit_seo") == "Claude Opus 5.5"
    assert runs_on(agent="tiktok_studio") == "Claude Sonnet 5.5"


def test_the_composer_offers_max_only_where_a_key_reaches_a_top_model(client_with_env):
    client = client_with_env()

    def top(headers, **params):
        body = client.get("/api/engines/thinking", params=params, headers={"X-API-Key": TEST_DUCT_API_KEY, **headers}).json()
        return body["top_model_label"], body["model_label"]

    claude = {"X-Provider-Anthropic": "sk-ant-api03-unused"}
    assert top(claude, agent="insights") == ("Claude Fable 5.2", "Claude Opus 5.5")
    assert top(claude, agent="insights", tier="max") == ("Claude Fable 5.2", "Claude Fable 5.2")
    gemini = {"X-Provider-Gemini": "AIza-unused"}
    assert top(gemini, agent="insights") == ("Gemini 4 Carbon", "Gemini 4 Neon")
    # xAI sells nothing above Heavy: no Max, and a stale "max" runs as Heavy.
    xai = {"X-Provider-XAI": "xai-unused"}
    label, heavy = top(xai, agent="insights", tier="max")
    assert label == "" and heavy == top(xai, agent="insights", tier="heavy")[1]


def test_the_composer_names_no_model_before_there_is_a_key(client_with_env):
    body = client_with_env().get("/api/engines/thinking", headers={"X-API-Key": TEST_DUCT_API_KEY}).json()
    assert body["model_label"] == "" and body["supported"]
