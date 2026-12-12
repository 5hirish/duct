"""An app's SQL, run on a copy of its database in memory, with no way to the disk.

An app that keeps rows (scenarios, a shortlist, notes against a keyword)
gets a real SQLite database: the frame sends SQL over the bridge and this
runs it on the standard library's SQLite. The database is SQLite's own
serialised bytes in ``app_store_entries``: loaded into a connection to
``:memory:`` (``deserialize``), run, and written back (``serialize``) only when
a statement changed something.

Why here and not sql.js in the frame. The frame's policy allows no WASM
compilation and no fetch (``app/src/lib/framePolicy.js``); running SQLite there
would mean loosening both, inlining a 640 KB binary into every app, and sending
the whole file through the host on each save. Here it costs nothing to load,
the caps hold whatever the frame does, and a desktop sidecar runs the same
code. The frame's API (``db.query``, ``db.exec``, ``db.batch`` in ``duct/host``)
would not change if it moved.

What an app's SQL cannot do, each held by SQLite rather than by reading the SQL:

* **Reach a file**: no database may be attached (``SQLITE_LIMIT_ATTACHED`` 0,
  which also stops ``VACUUM INTO``), and the authorizer refuses ``ATTACH``,
  ``DETACH``, extensions and virtual tables.
* **Change how SQLite runs**: every ``PRAGMA`` is refused but a few that only
  read the schema.
* **Grow past the cap**: ``max_page_count`` is set from the cap before the
  app's SQL runs, so an insert past 5 MB fails as "database or disk is full".
* **Fill the server's memory**: one value is at most the size of one stored
  value (``SQLITE_LIMIT_LENGTH``) and a row at most ``MAX_COLUMNS`` of them, rows come back one at a time and a call
  stops once its results pass ``MAX_RESULT_BYTES``, nothing may be written to
  the ``temp`` database (which the page cap does not cover), and a sort that
  outgrows the cache spills to a file rather than the heap. SQLite's own heap
  limits are process-wide, so they are not used: they would cap the sidecar's
  database too.
* **Run forever**: a progress handler stops a statement after
  ``MAX_SECONDS``; statement length, parameters, rows returned and statements
  in a batch are capped.
* **Leave a transaction open**: a batch runs in one transaction Duct opens and
  closes; the app's own ``BEGIN`` and ``SAVEPOINT`` are refused.
"""

from __future__ import annotations

import base64
import sqlite3
import time
from dataclasses import dataclass, field
from typing import Any

from service.app_host.store import DB_MAX_BYTES, KV_VALUE_MAX_BYTES

MAX_SQL_CHARS = 16_000
MAX_PARAMS = 100
MAX_ROWS = 1_000
MAX_BATCH = 20
MAX_SECONDS = 1.5
#: What one call's results may hold in all, counted as they are read.
MAX_RESULT_BYTES = 2_000_000
#: Columns in a table or a result: with the value cap, one row is at most
#: 64 x 256 KB before it is counted, never SQLite's default of 2,000 columns.
MAX_COLUMNS = 64
#: How many virtual machine steps between two looks at the clock.
_STEPS = 10_000
#: The pragmas an app may run: they read the schema and nothing else.
_READ_PRAGMAS = frozenset({"table_info", "table_xinfo", "table_list", "index_list", "index_info", "foreign_key_list", "user_version"})
#: The authorizer's codes for what changes a database (sqlite3.h).
_WRITES = frozenset({
    sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_CREATE_TABLE, sqlite3.SQLITE_CREATE_TEMP_INDEX,
    sqlite3.SQLITE_CREATE_TEMP_TABLE, sqlite3.SQLITE_CREATE_TEMP_TRIGGER, sqlite3.SQLITE_CREATE_TEMP_VIEW,
    sqlite3.SQLITE_CREATE_TRIGGER, sqlite3.SQLITE_CREATE_VIEW, sqlite3.SQLITE_DELETE, sqlite3.SQLITE_DROP_INDEX,
    sqlite3.SQLITE_DROP_TABLE, sqlite3.SQLITE_DROP_TEMP_INDEX, sqlite3.SQLITE_DROP_TEMP_TABLE,
    sqlite3.SQLITE_DROP_TEMP_TRIGGER, sqlite3.SQLITE_DROP_TEMP_VIEW, sqlite3.SQLITE_DROP_TRIGGER,
    sqlite3.SQLITE_DROP_VIEW, sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_ALTER_TABLE,
    sqlite3.SQLITE_REINDEX, sqlite3.SQLITE_ANALYZE,
})
_REFUSED = frozenset({
    sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH, sqlite3.SQLITE_TRANSACTION, sqlite3.SQLITE_SAVEPOINT,
    sqlite3.SQLITE_CREATE_VTABLE, sqlite3.SQLITE_DROP_VTABLE,
    # The temp database lives in memory outside max_page_count.
    sqlite3.SQLITE_CREATE_TEMP_INDEX, sqlite3.SQLITE_CREATE_TEMP_TABLE, sqlite3.SQLITE_CREATE_TEMP_TRIGGER,
    sqlite3.SQLITE_CREATE_TEMP_VIEW,
})


class SqlRefused(Exception):
    """SQL the app may not run, or that failed, in one line it can show."""

    def __init__(self, message: str, *, code: str = "sql_error") -> None:
        super().__init__(message)
        self.code = code


@dataclass
class SqlResult:
    #: One entry per statement: {"columns", "rows", "truncated"} for a read,
    #: {"changes", "last_insert_rowid"} for a write.
    results: list[dict] = field(default_factory=list)
    #: The database to save, or None when nothing changed.
    blob: bytes | None = None


def _value(v: Any) -> Any:
    if isinstance(v, bytes):
        return {"base64": base64.b64encode(v).decode("ascii")}
    return v


def _size(v: Any) -> int:
    """What a value costs in the answer: bytes go out as base64, text as UTF-8 (at most 4 per character)."""
    if isinstance(v, bytes):
        return len(v) * 4 // 3 + 4
    if isinstance(v, str):
        return len(v) * 4 if not v.isascii() else len(v)
    return 8


def _param(v: Any) -> Any:
    if v is None or isinstance(v, (str, int, float)) and not isinstance(v, bool):
        return v
    if isinstance(v, bool):
        return int(v)
    raise SqlRefused("a parameter is text, a number, true or false, or null", code="bad_arguments")


def statements_of(arguments: dict) -> list[tuple[str, list]]:
    """The statements a `db` call carries: `{sql, params}` or `{batch: [...]}`."""
    batch = arguments.get("batch")
    items = batch if isinstance(batch, list) else [{"sql": arguments.get("sql"), "params": arguments.get("params")}]
    if not items or len(items) > MAX_BATCH:
        raise SqlRefused(f"send one statement as sql, or up to {MAX_BATCH} as batch", code="bad_arguments")
    out = []
    for item in items:
        sql = item.get("sql") if isinstance(item, dict) else None
        params = item.get("params") if isinstance(item, dict) else None
        if not isinstance(sql, str) or not sql.strip():
            raise SqlRefused("each statement is {\"sql\": \"…\", \"params\": [...]}", code="bad_arguments")
        if len(sql) > MAX_SQL_CHARS:
            raise SqlRefused(f"a statement is at most {MAX_SQL_CHARS} characters", code="bad_arguments")
        params = [] if params is None else params
        if not isinstance(params, list) or len(params) > MAX_PARAMS:
            raise SqlRefused(f"params is a list of at most {MAX_PARAMS} values", code="bad_arguments")
        out.append((sql, [_param(p) for p in params]))
    return out


def _connect(blob: bytes | None, max_bytes: int) -> tuple[sqlite3.Connection, dict]:
    conn = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
    if blob:
        try:
            conn.deserialize(blob)
        except sqlite3.DatabaseError:
            conn.close()
            raise SqlRefused("the app's saved database could not be read", code="corrupt")
    # Limits first, then the cap, then the authorizer: nothing the app sends
    # runs before all three hold.
    conn.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
    conn.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, MAX_SQL_CHARS)
    conn.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, MAX_PARAMS)
    conn.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, min(max_bytes, KV_VALUE_MAX_BYTES))
    conn.setlimit(sqlite3.SQLITE_LIMIT_TRIGGER_DEPTH, 10)
    conn.setlimit(sqlite3.SQLITE_LIMIT_COLUMN, MAX_COLUMNS)
    page = conn.execute("PRAGMA page_size").fetchone()[0]
    # A PRAGMA takes no parameters; %d holds the value to an integer Duct computed.
    conn.execute("PRAGMA max_page_count = %d" % max(1, max_bytes // page))
    conn.execute("PRAGMA temp_store = FILE")
    seen: dict[str, Any] = {"wrote": False}

    def authorize(action: int, arg1: Any, arg2: Any, _db: Any, _trigger: Any) -> int:
        if action in _REFUSED:
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_PRAGMA:
            # arg2 is a table's name for these, or user_version's new value,
            # which only the app reads.
            return sqlite3.SQLITE_OK if str(arg1).lower() in _READ_PRAGMAS else sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION and str(arg2).lower() in ("load_extension", "readfile", "writefile", "fts3_tokenizer"):
            return sqlite3.SQLITE_DENY
        if action in _WRITES:
            if _db not in (None, "main"):
                return sqlite3.SQLITE_DENY
            seen["wrote"] = True
        return sqlite3.SQLITE_OK

    conn.enable_load_extension(False)
    seen["authorize"] = authorize
    return conn, seen


def run(blob: bytes | None, statements: list[tuple[str, list]], *, max_bytes: int = DB_MAX_BYTES) -> SqlResult:
    """Run ``statements`` in one transaction on a copy of ``blob``."""
    conn, seen = _connect(blob, max_bytes)
    deadline = time.monotonic() + MAX_SECONDS
    conn.set_progress_handler(lambda: 1 if time.monotonic() > deadline else 0, _STEPS)
    out = SqlResult()
    size = 0
    try:
        # Duct's own transaction, opened and closed outside the authorizer,
        # which refuses the app's.
        conn.execute("BEGIN")
        conn.set_authorizer(seen["authorize"])
        for sql, params in statements:
            try:
                cursor = conn.execute(sql, params)
            except sqlite3.Warning:
                raise SqlRefused("send one statement at a time, or several as batch", code="bad_arguments")
            if cursor.description is not None:
                rows, truncated = [], False
                for row in cursor:
                    if len(rows) == MAX_ROWS:
                        truncated = True
                        break
                    size += sum(_size(v) for v in row)
                    if size > MAX_RESULT_BYTES:
                        raise SqlRefused(f"the results passed {MAX_RESULT_BYTES // 1_000_000} MB; ask for fewer rows or columns", code="too_large")
                    rows.append([_value(v) for v in row])
                out.results.append({"columns": [d[0] for d in cursor.description], "rows": rows, "truncated": truncated})
            else:
                out.results.append({"changes": max(cursor.rowcount, 0), "last_insert_rowid": cursor.lastrowid})
        conn.set_authorizer(None)
        conn.execute("COMMIT")
    except SqlRefused:
        conn.close()
        raise
    except sqlite3.Error as exc:
        conn.close()
        message = str(exc).split("\n")[0][:200]
        if "interrupted" in message:
            raise SqlRefused(f"the query ran past {MAX_SECONDS} seconds and was stopped; ask for less", code="timeout")
        if "full" in message:
            raise SqlRefused(f"the app's database is at most {max_bytes // 1_000_000} MB", code="too_large")
        if "not authorized" in message or "prohibited" in message or "max 0" in message:
            raise SqlRefused("that statement is not allowed in an app's database", code="refused")
        raise SqlRefused(message)
    if seen["wrote"]:
        out.blob = conn.serialize()
    conn.close()
    return out


__all__ = ["MAX_BATCH", "MAX_PARAMS", "MAX_RESULT_BYTES", "MAX_ROWS", "MAX_SECONDS", "MAX_SQL_CHARS", "SqlRefused", "SqlResult", "run", "statements_of"]
