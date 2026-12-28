"""An app's storage, behind one interface: key-value pairs and a SQLite database.

``AppStore`` is the seam. Today one implementation keeps both in
``app_store_entries`` (``TableAppStore``); a paid "Duct storage" or "Duct DB"
with larger caps, or a database of its own per app, is a second class that
``store_for`` returns, and nothing that calls it changes.

The caps are the host's, checked here before a write and never trusted to the
frame:

* key-value: keys of up to 150 characters, a value of up to 256 KB of JSON,
  500 keys and 1 MB in all per app (per member, for a per-member store);
* the database: 5 MB per app, held by SQLite itself while it runs
  (``sqlite.py``: ``max_page_count``) and checked again on the bytes saved.

**Shared or per member.** An app's store is shared by the project's members,
unless the app calls a member's own MCP tools: then each member gets a store
of their own (``viewer``), keys under ``~<user_id>/``, so a result one
person's tools returned can never be read back by another member. The
member's yes and no to what it may use live here too (``grant_*``).

**What the host keeps for an app** sits beside what the app keeps, under
kinds the app cannot name: the addresses a search returned (``web_*``) and
the ideas ``post_ideas`` answered each day (``ideas_*``) and the checks
``site_check`` ran on a site each day (``checks_*``), always the project's,
never one member's.

Everything here takes the session it is given and commits nothing: the
caller commits once, with the activity row.
"""

from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any, Protocol
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlmodel import Session

from models.app_store import KIND_CHECK, KIND_DB, KIND_GRANT, KIND_IDEAS, KIND_KV, KIND_WEB, AppStoreEntry
from utils.dates import utcnow

KEY_MAX_CHARS = 150
#: A member's answer, as a grant row holds it.
_YES, _NO = b"{}", b"no"
#: Where a member's own store sits among the app's keys.
_MINE = "~"
# Beside a day's key, what a model was shown that day and passed on (``ideas_pass``).
# ``ideas_since`` leaves these out: they are not answers. They go with the day when it is pruned.
_PASSED = "#passed"
KV_VALUE_MAX_BYTES = 256_000
KV_MAX_KEYS = 500
KV_MAX_BYTES = 1_000_000
DB_MAX_BYTES = 5_000_000
#: Search results an app's `web_fetch` may open later, newest kept.
WEB_MAX_URLS = 200
#: How many days of answered ideas are kept: long enough that a story told
#: last week is not offered again, short enough that one worth telling twice
#: comes back within the month.
IDEAS_KEPT_DAYS = 14
#: How many days of a site's checks are kept: a month, so someone who looks
#: every week or two is still told what changed since last time, and what an
#: app holds for a site never grows past thirty small rows.
CHECKS_KEPT_DAYS = 30
#: The longest host a day of checks is kept under. The key is the host, a
#: slash and a ten-character day, in a column of 200.
CHECK_HOST_MAX_CHARS = 180
#: The most one kept day of checks may weigh. Twelve checks with their facts
#: cut to size come to a few kilobytes; past this something else is in the
#: entry, and it is refused before it is written.
CHECK_VALUE_MAX_BYTES = 32_000
# Between a host and its day in a check's key. No host holds one.
_CHECK_DAY = "/"
LIST_MAX = 200


class StorageRefused(Exception):
    """A write the caps refuse, as a code and a sentence the app can show."""

    def __init__(self, message: str, *, code: str = "too_large") -> None:
        super().__init__(message)
        self.code = code


class StaleWrite(Exception):
    """Someone saved the database since it was read: read again and retry."""


class AppStore(Protocol):
    """What an app keeps. One instance per app and project."""

    def kv_get(self, key: str) -> Any: ...
    def kv_set(self, key: str, value: Any, *, user_id: UUID | None) -> int: ...
    def kv_delete(self, key: str) -> bool: ...
    def kv_list(self, prefix: str = "") -> list[dict]: ...
    def kv_usage(self) -> tuple[int, int]: ...
    def db_read(self) -> tuple[bytes | None, int]: ...
    def db_write(self, blob: bytes, *, read_version: int, user_id: UUID | None) -> None: ...
    def web_found(self) -> list[str]: ...
    def web_add(self, urls: list[str]) -> None: ...
    def ideas_get(self, day: str) -> dict | None: ...
    def ideas_since(self, day: str) -> list[dict]: ...
    def ideas_set(self, day: str, entry: dict) -> None: ...
    def ideas_passed(self, day: str) -> list[str]: ...
    def ideas_pass(self, day: str, refs: list[str]) -> None: ...
    def checks_get(self, host: str) -> dict[str, dict]: ...
    def checks_set(self, host: str, day: str, entry: dict, *, replace: bool = False) -> None: ...
    def grants_of(self, user_id: UUID) -> dict[str, bool]: ...
    def grant_of(self, user_id: UUID, permission: str) -> bool | None: ...
    def grant_set(self, user_id: UUID, permission: str, allowed: bool) -> bool: ...


def check_key(key: Any) -> str:
    if not isinstance(key, str) or not key.strip() or len(key) > KEY_MAX_CHARS or key.startswith(_MINE):
        raise StorageRefused(f"a key is text of 1 to {KEY_MAX_CHARS} characters, not starting with {_MINE}", code="bad_arguments")
    return key


class TableAppStore:
    """Both stores in ``app_store_entries``, one row a value."""

    def __init__(self, session: Session, project_id: UUID, app_id: UUID, *, viewer: UUID | None = None) -> None:
        self._db = session
        self._project = project_id
        self._app = app_id
        # A member's own store: every key of theirs under this prefix.
        self._prefix = f"{_MINE}{viewer}/" if viewer is not None else ""

    def _k(self, key: str) -> str:
        return self._prefix + key

    def _kv_scope(self):
        """Rows of this store's key-value pairs: the member's own, or the
        shared ones (none of which starts with the member prefix)."""
        base = (AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app, AppStoreEntry.kind == KIND_KV)
        if self._prefix:
            return (*base, AppStoreEntry.key.startswith(self._prefix, autoescape=True))
        return (*base, ~AppStoreEntry.key.startswith(_MINE, autoescape=True))

    def _row(self, kind: str, key: str = "") -> AppStoreEntry | None:
        return self._db.execute(
            select(AppStoreEntry).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == kind, AppStoreEntry.key == key,
            )
        ).scalars().first()

    # -- key-value -------------------------------------------------------------

    def kv_get(self, key: str) -> Any:
        row = self._row(KIND_KV, self._k(check_key(key)))
        return None if row is None else json.loads(row.value.decode("utf-8"))

    def kv_usage(self) -> tuple[int, int]:
        """(keys, bytes) this app holds."""
        count, size = self._db.execute(
            select(func.count(AppStoreEntry.id), func.coalesce(func.sum(AppStoreEntry.size_bytes), 0)).where(*self._kv_scope())
        ).one()
        return int(count), int(size)

    def kv_set(self, key: str, value: Any, *, user_id: UUID | None) -> int:
        key = check_key(key)
        try:
            data = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
        except (TypeError, ValueError):
            raise StorageRefused("a value is JSON: text, numbers, true or false, null, lists and objects", code="bad_arguments")
        if len(data) > KV_VALUE_MAX_BYTES:
            raise StorageRefused(f"one value is at most {KV_VALUE_MAX_BYTES // 1000} KB; this one is {len(data) // 1000} KB")
        row = self._row(KIND_KV, self._k(key))
        count, used = self.kv_usage()
        grows = len(data) - (row.size_bytes if row else 0)
        if row is None and count >= KV_MAX_KEYS:
            raise StorageRefused(f"an app keeps at most {KV_MAX_KEYS} keys; delete some first")
        if used + grows > KV_MAX_BYTES:
            raise StorageRefused(f"an app keeps at most {KV_MAX_BYTES // 1_000_000} MB of key-value data; delete some first")
        now = utcnow()
        if row is None:
            self._db.add(AppStoreEntry(
                project_id=self._project, app_id=self._app, kind=KIND_KV, key=self._k(key), value=data,
                size_bytes=len(data), updated_by=user_id, created_at=now, updated_at=now,
            ))
        else:
            row.value, row.size_bytes, row.updated_by, row.updated_at = data, len(data), user_id, now
            row.version += 1
            self._db.add(row)
        self._db.flush()
        return len(data)

    def kv_delete(self, key: str) -> bool:
        row = self._row(KIND_KV, self._k(check_key(key)))
        if row is None:
            return False
        self._db.delete(row)
        self._db.flush()
        return True

    def kv_list(self, prefix: str = "") -> list[dict]:
        stmt = select(AppStoreEntry.key, AppStoreEntry.size_bytes, AppStoreEntry.updated_at).where(*self._kv_scope())
        if prefix:
            stmt = stmt.where(AppStoreEntry.key.startswith(self._k(prefix), autoescape=True))
        rows = self._db.execute(stmt.order_by(AppStoreEntry.key).limit(LIST_MAX)).all()
        return [{"key": k[len(self._prefix):], "bytes": s, "updated_at": u.isoformat()} for k, s, u in rows]

    # -- the database ------------------------------------------------------------

    def db_read(self) -> tuple[bytes | None, int]:
        row = self._row(KIND_DB, self._prefix)
        return (None, 0) if row is None else (bytes(row.value), row.version)

    def db_write(self, blob: bytes, *, read_version: int, user_id: UUID | None) -> None:
        if len(blob) > DB_MAX_BYTES:
            raise StorageRefused(f"an app's database is at most {DB_MAX_BYTES // 1_000_000} MB")
        now = utcnow()
        if read_version == 0:
            if self._row(KIND_DB, self._prefix) is not None:
                raise StaleWrite()
            self._db.add(AppStoreEntry(
                project_id=self._project, app_id=self._app, kind=KIND_DB, key=self._prefix, value=blob,
                size_bytes=len(blob), updated_by=user_id, created_at=now, updated_at=now,
            ))
            self._db.flush()
            return
        done = self._db.execute(
            update(AppStoreEntry)
            .where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_DB, AppStoreEntry.key == self._prefix, AppStoreEntry.version == read_version,
            )
            .values(value=blob, size_bytes=len(blob), version=read_version + 1, updated_by=user_id, updated_at=now)
        )
        if done.rowcount != 1:
            raise StaleWrite()

    # -- what a search returned ----------------------------------------------------

    def web_found(self) -> list[str]:
        row = self._row(KIND_WEB)
        return [] if row is None else list(json.loads(row.value.decode("utf-8")))

    def web_add(self, urls: list[str]) -> None:
        kept = list(dict.fromkeys([*[u for u in urls if u], *self.web_found()]))[:WEB_MAX_URLS]
        data = json.dumps(kept).encode("utf-8")
        row = self._row(KIND_WEB)
        if row is None:
            self._db.add(AppStoreEntry(project_id=self._project, app_id=self._app, kind=KIND_WEB, key="", value=data, size_bytes=len(data)))
        else:
            row.value, row.size_bytes, row.updated_at = data, len(data), utcnow()
            self._db.add(row)
        self._db.flush()

    # -- what post_ideas answered, by day --------------------------------------------

    def ideas_get(self, day: str) -> dict | None:
        """The entry kept for ``day`` (an ISO date), or None."""
        row = self._row(KIND_IDEAS, day)
        return None if row is None else json.loads(row.value.decode("utf-8"))

    def ideas_since(self, day: str) -> list[dict]:
        """Every answer kept for ``day`` or later, oldest first. ISO dates sort
        as text, so the key is compared as it is stored."""
        rows = self._db.execute(
            select(AppStoreEntry.value).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_IDEAS, AppStoreEntry.key >= day,
                ~AppStoreEntry.key.endswith(_PASSED, autoescape=True),
            ).order_by(AppStoreEntry.key)
        ).scalars().all()
        return [json.loads(bytes(value).decode("utf-8")) for value in rows]

    def ideas_set(self, day: str, entry: dict) -> None:
        """Keep ``day``'s entry, and drop every one older than
        ``IDEAS_KEPT_DAYS`` before it. A day is written once: a second write
        for the same day breaks the table's unique key, which is how two
        members opening the app in the same minute are told apart, and the
        caller reads the first one back (``ideas.py``)."""
        data = json.dumps(entry, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        oldest = (date.fromisoformat(day) - timedelta(days=IDEAS_KEPT_DAYS)).isoformat()
        self._db.execute(
            delete(AppStoreEntry).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_IDEAS, AppStoreEntry.key < oldest,
            )
        )
        self._db.add(AppStoreEntry(
            project_id=self._project, app_id=self._app, kind=KIND_IDEAS, key=day, value=data, size_bytes=len(data),
        ))
        self._db.flush()

    def ideas_passed(self, day: str) -> list[str]:
        """The refs a model was shown on ``day`` and found nothing to post in,
        or ``[]``. Kept beside the day's answer, under its own key, because a
        day's answer is written once and this one grows through the day."""
        row = self._row(KIND_IDEAS, day + _PASSED)
        return [] if row is None else list(json.loads(row.value.decode("utf-8")))

    def ideas_pass(self, day: str, refs: list[str]) -> None:
        """Keep what a model passed on today, replacing what was kept."""
        data = json.dumps(sorted(set(refs)), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        row = self._row(KIND_IDEAS, day + _PASSED)
        if row is None:
            row = AppStoreEntry(project_id=self._project, app_id=self._app, kind=KIND_IDEAS, key=day + _PASSED, value=data)
            self._db.add(row)
        row.value, row.size_bytes, row.updated_at = data, len(data), utcnow()
        self._db.flush()

    # -- what site_check found, by site and day ---------------------------------------

    def _check_host(self, host: str) -> str:
        if not host or len(host) > CHECK_HOST_MAX_CHARS or _CHECK_DAY in host:
            raise StorageRefused("a site is named by its host", code="bad_arguments")
        return host + _CHECK_DAY

    def checks_get(self, host: str) -> dict[str, dict]:
        """Every day kept for ``host``, as ``{day: entry}``. A month of small
        rows at most, read whole: the caller wants today's and the one before."""
        mine = self._check_host(host)
        rows = self._db.execute(
            select(AppStoreEntry.key, AppStoreEntry.value).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_CHECK, AppStoreEntry.key.startswith(mine, autoescape=True),
            )
        ).all()
        return {key[len(mine):]: json.loads(bytes(value).decode("utf-8")) for key, value in rows}

    def checks_set(self, host: str, day: str, entry: dict, *, replace: bool = False) -> None:
        """Keep ``host``'s entry for ``day``, and drop every kept day, of any
        site, older than ``CHECKS_KEPT_DAYS`` before it.

        A day is written once: a second write breaks the table's unique key,
        which is how two members checking a site in the same minute are told
        apart, and the caller reads the first one back (``site_check.py``).
        ``replace`` writes over the day instead: the person asked for the
        check again."""
        key = self._check_host(host) + day
        data = json.dumps(entry, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(data) > CHECK_VALUE_MAX_BYTES:
            raise StorageRefused(f"a day of checks is at most {CHECK_VALUE_MAX_BYTES // 1000} KB; this one is {len(data) // 1000} KB")
        oldest = (date.fromisoformat(day) - timedelta(days=CHECKS_KEPT_DAYS)).isoformat()
        kept = self._db.execute(
            select(AppStoreEntry.id, AppStoreEntry.key).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_CHECK,
            )
        ).all()
        # The day is read off each key here, never compared in SQL: a host
        # leads the key, and a database's collation orders dots and hyphens
        # its own way.
        if old := [row_id for row_id, kept_key in kept if kept_key.rsplit(_CHECK_DAY, 1)[-1] < oldest]:
            self._db.execute(delete(AppStoreEntry).where(AppStoreEntry.id.in_(old)))
        row = self._row(KIND_CHECK, key) if replace else None
        if row is None:
            row = AppStoreEntry(project_id=self._project, app_id=self._app, kind=KIND_CHECK, key=key, value=data)
        else:
            row.version += 1
        row.value, row.size_bytes, row.updated_at = data, len(data), utcnow()
        self._db.add(row)
        self._db.flush()

    # -- what a member said yes or no to --------------------------------------------

    def grants_of(self, user_id: UUID) -> dict[str, bool]:
        """``{permission: allowed}``, only what this member answered."""
        mine = f"{user_id}/"
        rows = self._db.execute(
            select(AppStoreEntry.key, AppStoreEntry.value).where(
                AppStoreEntry.project_id == self._project, AppStoreEntry.app_id == self._app,
                AppStoreEntry.kind == KIND_GRANT, AppStoreEntry.key.startswith(mine, autoescape=True),
            )
        ).all()
        return {key[len(mine):]: value != _NO for key, value in rows}

    def grant_of(self, user_id: UUID, permission: str) -> bool | None:
        """Their answer, or None when they were never asked."""
        row = self._row(KIND_GRANT, f"{user_id}/{permission}")
        return None if row is None else row.value != _NO

    def grant_set(self, user_id: UUID, permission: str, allowed: bool) -> bool:
        """Keep an answer; False when it already was that."""
        if self.grant_of(user_id, permission) is allowed:
            return False
        row = self._row(KIND_GRANT, f"{user_id}/{permission}") or AppStoreEntry(
            project_id=self._project, app_id=self._app, kind=KIND_GRANT, key=f"{user_id}/{permission}", value=_YES, size_bytes=0,
        )
        row.value, row.updated_by, row.updated_at = _YES if allowed else _NO, user_id, utcnow()
        self._db.add(row)
        self._db.flush()
        return True


def store_for(session: Session, project_id: UUID, app_id: UUID, *, viewer: UUID | None = None) -> AppStore:
    """The store an app's calls use: shared, or ``viewer``'s own. The one
    place a second backend is chosen."""
    return TableAppStore(session, project_id, app_id, viewer=viewer)


def delete_app_data(session: Session, project_id: UUID, app_id: UUID) -> int:
    """Everything an app kept, when the app is deleted. Commits nothing."""
    rows = session.execute(
        select(AppStoreEntry).where(AppStoreEntry.project_id == project_id, AppStoreEntry.app_id == app_id)
    ).scalars().all()
    for row in rows:
        session.delete(row)
    return len(rows)


__all__ = [
    "CHECK_HOST_MAX_CHARS", "CHECK_VALUE_MAX_BYTES", "CHECKS_KEPT_DAYS", "DB_MAX_BYTES", "IDEAS_KEPT_DAYS", "KEY_MAX_CHARS", "KV_MAX_BYTES",
    "KV_MAX_KEYS", "KV_VALUE_MAX_BYTES",
    "AppStore", "StaleWrite", "StorageRefused", "TableAppStore", "delete_app_data", "store_for",
]
