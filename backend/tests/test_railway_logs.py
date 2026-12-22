"""On Railway a log line says how serious it is, on one line, traceback included."""

from __future__ import annotations

import json
import logging
import sys

import pytest

from utils.railway_logs import RailwayFormatter, on_railway


def _record(level: int, message: str = "pulled %s rows", args=(3,), exc_info=None) -> logging.LogRecord:
    return logging.LogRecord("service.rest", level, __file__, 1, message, args, exc_info)


@pytest.mark.parametrize(
    ("level", "expected"),
    [(logging.DEBUG, "debug"), (logging.INFO, "info"), (logging.WARNING, "warn"), (logging.ERROR, "error"), (logging.CRITICAL, "error")],
)
def test_the_level_is_the_records_not_the_streams(level, expected):
    line = json.loads(RailwayFormatter().format(_record(level)))
    assert line["level"] == expected
    assert line["message"] == "pulled 3 rows"
    assert line["logger"] == "service.rest"


def test_a_traceback_stays_in_one_entry():
    try:
        raise ValueError("no such account")
    except ValueError:
        text = RailwayFormatter().format(_record(logging.ERROR, exc_info=sys.exc_info()))
    assert "\n" not in text
    assert "ValueError: no such account" in json.loads(text)["message"]


def test_only_a_railway_deployment_logs_json(monkeypatch):
    monkeypatch.delenv("RAILWAY_ENVIRONMENT_NAME", raising=False)
    assert on_railway() is False
    monkeypatch.setenv("RAILWAY_ENVIRONMENT_NAME", "production")
    assert on_railway() is True
