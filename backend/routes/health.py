"""Public health check."""

from __future__ import annotations

from importlib.metadata import PackageNotFoundError, version

from fastapi import APIRouter

from config import get_configs
from routes.schemas import HealthResponse, RootLinks, RootResponse
from service.storage import storage_problem

router = APIRouter(tags=["health"])


def _package_version() -> str:
    try:
        return version("duct-backend")
    except PackageNotFoundError:
        return "0.1.0"


@router.get("/", response_model=RootResponse, response_model_exclude_none=True)
def root() -> RootResponse:
    cfg = get_configs()
    links = (
        RootLinks(openapi="/openapi.json", docs="/docs")
        if cfg.expose_openapi_docs
        else RootLinks()
    )
    return RootResponse(version=_package_version(), links=links)


@router.get("/health", response_model=HealthResponse, response_model_exclude_none=True)
def health() -> HealthResponse:
    """Always a 200 while the server answers: Railway's deploy healthcheck reads
    this, and failing it would block the very deploy that fixes a problem. A
    problem turns the status to "degraded" for a monitor to catch instead."""
    problem = storage_problem()
    if problem:
        return HealthResponse(status="degraded", problems=[problem])
    return HealthResponse()
