"""A report or app shared by a public link (#838).

One row is one link, from the moment a member previews it to the day it is
turned off. It holds a **copy** of what the link shows (``snapshot``), never a
pointer to the artifact: a link shows the report as it was when it was
published, and in sample mode the copy is the only place the sample numbers
exist. Nothing a stranger can reach reads the ``artifacts`` table.

``status`` moves one way: ``draft`` (previewed, no address yet) to ``live``
(has a token) to ``off`` (turned off by a member, or taken down by the
operator, ``taken_down_at``). A link that is off never comes back; sharing
again is a new row with a new token, so an old address cannot be revived.

The token is kept as written. It is the address of a page meant for anyone who
has it, and the sharer copies it again a week later, so a hash alone would not
do. A reader of this table already reads ``artifacts``, which holds the real
numbers the snapshot left out. Compare ``project_invitations``, where a token
grants membership and only its hash is stored.

``views`` and ``runs`` are counts and nothing else: who opened a link is never
recorded. ``service/shares.py`` owns every write.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy import Column, ForeignKey, Index, Integer, String, Text
from sqlmodel import Field, SQLModel

from models.columns import json_column, utc_datetime
from utils.dates import utcnow

STATUS_DRAFT = "draft"
STATUS_LIVE = "live"
STATUS_OFF = "off"

MODE_SAMPLE = "sample"
MODE_REAL = "real"
SHARE_MODES = frozenset({MODE_SAMPLE, MODE_REAL})


class ArtifactShare(SQLModel, table=True):
    __tablename__ = "artifact_shares"
    __table_args__ = (
        Index("ix_artifact_shares_group", "project_id", "group_id"),
        # A public read is one lookup by the token. Partial, because a draft
        # has none ("") and many drafts may exist at once.
        Index(
            "uq_artifact_shares_token",
            "token",
            unique=True,
            postgresql_where=sa.text("token <> ''"),
            sqlite_where=sa.text("token <> ''"),
        ),
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(
        sa_column=Column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    )
    # The artifact group that was shared, and the version the copy was taken
    # from. No foreign keys: a group is not a row (models/artifact.py), and a
    # link outlives nothing — deleting the group deletes its shares
    # (service/artifact_store.delete_artifact_group).
    group_id: UUID = Field(sa_column=Column(sa.dialects.postgresql.UUID(as_uuid=True), nullable=False))
    artifact_id: UUID = Field(sa_column=Column(sa.dialects.postgresql.UUID(as_uuid=True), nullable=False))
    user_id: UUID | None = Field(
        default=None, sa_column=Column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    )

    status: str = Field(
        default=STATUS_DRAFT, sa_column=Column(String(8), nullable=False, server_default=STATUS_DRAFT)
    )
    mode: str = Field(
        default=MODE_SAMPLE, sa_column=Column(String(8), nullable=False, server_default=MODE_SAMPLE)
    )
    token: str = Field(default="", sa_column=Column(String(64), nullable=False, server_default=""))

    # What the link shows: the title, the run and the parts of the row's meta
    # the app draws from (``service/shares.snapshot_of``).
    snapshot: dict = Field(
        default_factory=dict, sa_column=Column(json_column(), nullable=False, server_default="{}")
    )
    # What still stands between a sample-mode draft and publishing: the real
    # names and figures found in the copy (``service/shares.find_leaks``).
    leaks: list = Field(
        default_factory=list, sa_column=Column(json_column(), nullable=False, server_default="[]")
    )
    # The private words a sample must not show, each with what replaces it:
    # the project's own names, and the real names the model swapped out.
    # Never sent whole to any client.
    guarded: dict = Field(
        default_factory=dict, sa_column=Column(json_column(), nullable=False, server_default="{}")
    )

    # Figures the check flagged that the sharer said are not theirs (a "30"
    # typed into a page that happens to equal a real count). Names are never
    # kept this way: a name is changed or the link is not published.
    kept: list = Field(
        default_factory=list, sa_column=Column(json_column(), nullable=False, server_default="[]")
    )

    views: int = Field(default=0, sa_column=Column(Integer, nullable=False, server_default="0"))
    runs: int = Field(default=0, sa_column=Column(Integer, nullable=False, server_default="0"))
    reports: int = Field(default=0, sa_column=Column(Integer, nullable=False, server_default="0"))
    # The newest "report this page" note, for the operator who reads it.
    last_report: str = Field(default="", sa_column=Column(Text, nullable=False, server_default=""))

    created_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
    published_at: datetime | None = Field(default=None, sa_column=Column(utc_datetime(), nullable=True))
    turned_off_at: datetime | None = Field(default=None, sa_column=Column(utc_datetime(), nullable=True))
    taken_down_at: datetime | None = Field(default=None, sa_column=Column(utc_datetime(), nullable=True))
