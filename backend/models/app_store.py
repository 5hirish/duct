"""What an app the agent built keeps between visits: its key-value pairs and its
SQLite database, per app and per project.

An app (``agents/artifacts/app.py``) runs in a frame with no origin, so it has
no ``localStorage`` and no network. What it keeps goes through Duct's host:
the frame asks the app, the app asks ``POST /api/user/apps/{id}/call`` as a
member, and ``service/app_host/store.py`` writes here. One row is one value:

* ``kind = "kv"``: one key the app set, its JSON as UTF-8 bytes.
* ``kind = "db"``: the app's whole SQLite database (``key = ""``), as
  SQLite's own serialised bytes. ``service/app_host/sqlite.py`` runs the
  app's SQL on a copy in memory and writes the bytes back.
* ``kind = "web"``: the addresses a search returned to this app
  (``key = ""``, a JSON list), so its ``web_fetch`` may open them later
  (``agents/core/web_reach.py``). Duct's, never the app's to read or write.
* ``kind = "grant"``: a member allowing this app to call one of their own MCP
  servers (``key = "<user_id>/<server>"``), revocable. The person's, never
  the app's.
* ``kind = "ideas"``: the ideas ``post_ideas`` answered on one day
  (``key = "2026-12-24"``), as JSON, so opening the app again that day makes
  no second model call (``service/app_host/ideas.py``). Duct's, never the
  app's to read or write; a fortnight is kept.
* ``kind = "check"``: the free checks ``site_check`` ran on one site on one
  day (``key = "solobudget.app/2026-12-27"``), as JSON, so opening the app
  again that day fetches nothing and the next visit can say what changed
  (``service/app_host/site_check.py``). Duct's, never the app's to read or
  write; thirty days are kept.

* ``kind = "own"``: which version of this app one member sees in its place
  (``key = "<user_id>"``), as JSON: the version they had the agent write, and
  whether it is on, undone or waiting for a yes
  (``service/app_versions.py``, #982). The person's, never the app's.

An app that calls a member's own MCP tools keeps its key-value pairs and its
database per member (keys under ``~<user_id>/``): what one person's tools
returned can never land where another member reads it.

Keyed by the artifact's ``group_id``, not a version's id, so what an app keeps
survives a weekly refresh and a new version of its code; deleting the app
deletes it (``service/artifact_store.delete_artifact_group``). Every member of
the project reads and writes the same values, as they share the app.

``version`` counts writes, so two members saving the same database at once
cannot silently drop one write: the second is refused and tried again.
The caps (``store.py``) are checked before a write, never trusted to the frame.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy import Column, ForeignKey, Index, Integer, LargeBinary, String, UniqueConstraint
from sqlmodel import Field, SQLModel

from models.columns import utc_datetime
from utils.dates import utcnow

KIND_KV = "kv"
KIND_DB = "db"
KIND_WEB = "web"
KIND_GRANT = "grant"
KIND_IDEAS = "ideas"
KIND_CHECK = "check"
KIND_OWN = "own"
APP_STORE_KINDS = frozenset({KIND_KV, KIND_DB, KIND_WEB, KIND_GRANT, KIND_IDEAS, KIND_CHECK, KIND_OWN})


class AppStoreEntry(SQLModel, table=True):
    __tablename__ = "app_store_entries"
    __table_args__ = (
        UniqueConstraint("project_id", "app_id", "kind", "key", name="uq_app_store_entries_key"),
        Index("ix_app_store_entries_app", "project_id", "app_id"),
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(sa_column=Column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False))
    # The artifact group the app is: every version shares it. No foreign key,
    # as a group is not a row (models/artifact.py).
    app_id: UUID = Field(sa_column=Column(sa.dialects.postgresql.UUID(as_uuid=True), nullable=False))
    kind: str = Field(sa_column=Column(String(8), nullable=False))
    key: str = Field(default="", sa_column=Column(String(200), nullable=False, server_default=""))
    # (the app's own keys are at most 150 characters, so a member's prefix fits)
    value: bytes = Field(sa_column=Column(LargeBinary(), nullable=False))
    size_bytes: int = Field(default=0, sa_column=Column(Integer, nullable=False, server_default="0"))
    version: int = Field(default=1, sa_column=Column(Integer, nullable=False, server_default="1"))
    updated_by: UUID | None = Field(
        default=None, sa_column=Column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    )
    created_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
    updated_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
