"""One JSON object per log line, for Railway.

Railway reads a line's severity from its ``level`` field, and files anything
else on stderr as an error. Python logs to stderr, so production showed every
line, health checks included, as an error: about 3,000 a day, with the real
ones among them. JSON also keeps a traceback in one entry instead of one entry
per line.

Only on Railway (``on_railway``): a terminal and ``DUCT_LOG_FILE`` keep the
readable format.
"""

from __future__ import annotations

import json
import logging
import os

# Railway's four severities (docs.railway.com/observability/logs).
_LEVELS = {
    logging.DEBUG: "debug",
    logging.INFO: "info",
    logging.WARNING: "warn",
    logging.ERROR: "error",
    logging.CRITICAL: "error",
}


def on_railway() -> bool:
    """Railway sets this in every deployment; nothing else does."""
    return bool(os.environ.get("RAILWAY_ENVIRONMENT_NAME"))


class RailwayFormatter(logging.Formatter):
    """``message`` and ``level`` as Railway expects them, plus what we search by
    (``@request_id:be0cf51b``, ``@logger:service.storage``)."""

    def format(self, record: logging.LogRecord) -> str:
        # The base class appends the traceback and the stack to the message.
        message = super().format(record)
        level = _LEVELS.get(record.levelno) or ("error" if record.levelno > logging.ERROR else "info")
        return json.dumps(
            {
                "message": message,
                "level": level,
                "logger": record.name,
                "request_id": getattr(record, "request_id", "-"),
            },
            ensure_ascii=False,
        )
