"""A deployed server on its own disk says it is losing files.

Production and staging ran for months without R2 settings or a volume: every
redeploy wiped every brief and image while /health said "ok". These pin the
check that says so, and that it stays quiet where local disk is durable.
"""

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from config import Configs
from routes import health as health_route
from service import storage

NO_R2 = dict(r2_account_id="", r2_access_key_id="", r2_secret_access_key="", r2_bucket="", r2_public_base_url="")
R2 = dict(
    r2_account_id="acct", r2_access_key_id="id", r2_secret_access_key="secret",
    r2_bucket="media", r2_public_base_url="https://media.example.com",
)


def _use(monkeypatch, **overrides):
    cfg = Configs(storage_backend="", **overrides)
    monkeypatch.setattr(storage, "get_configs", lambda: cfg)


@pytest.mark.parametrize(
    "where",
    [dict(app_env="production", duct_local=False), dict(app_env="staging", duct_local=False)],
)
def test_a_deployment_on_local_disk_is_a_problem(monkeypatch, where):
    _use(monkeypatch, **where, **NO_R2)
    assert storage.storage_problem() == storage.EPHEMERAL_STORAGE


@pytest.mark.parametrize(
    "where",
    [
        dict(app_env="local", duct_local=False, **NO_R2),  # a developer's machine
        dict(app_env="production", duct_local=True, **NO_R2),  # the desktop sidecar: the user's disk
        dict(app_env="production", duct_local=False, **R2),  # a deployment on R2
    ],
)
def test_durable_storage_is_not(monkeypatch, tmp_path, where):
    # duct_data_dir: desktop mode otherwise creates its data folder in the home directory.
    _use(monkeypatch, duct_data_dir=str(tmp_path), **where)
    assert storage.storage_problem() is None


def _health() -> TestClient:
    app = FastAPI()
    app.include_router(health_route.router)
    return TestClient(app)


def test_health_stays_ok_and_200_when_storage_is_durable(monkeypatch):
    monkeypatch.setattr(health_route, "storage_problem", lambda: None)
    res = _health().get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_health_says_degraded_but_still_200_on_scratch_disk(monkeypatch):
    # A 200 still: Railway's deploy healthcheck reads this, and the deploy
    # that adds the R2 settings must not be the one it refuses.
    monkeypatch.setattr(health_route, "storage_problem", lambda: storage.EPHEMERAL_STORAGE)
    res = _health().get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "degraded", "problems": ["ephemeral_storage"]}


def test_r2_settings_without_boto3_fall_back_to_local_disk(monkeypatch):
    # The desktop sidecar reads the dev API's env file; frozen without boto3,
    # R2 settings there made every artifact read a 404 and every write fail.
    _use(monkeypatch, app_env="local", duct_local=False, **R2)
    monkeypatch.setattr(storage, "_r2_client_available", lambda: False)
    assert storage.storage_backend() == "local"


def test_r2_settings_with_boto3_use_r2(monkeypatch):
    _use(monkeypatch, app_env="local", duct_local=False, **R2)
    monkeypatch.setattr(storage, "_r2_client_available", lambda: True)
    assert storage.storage_backend() == "r2"
