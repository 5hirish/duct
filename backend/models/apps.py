"""What is under Apps in a project, and which of them each person pinned.

Apps have their own place in the sidebar (#915). An app the agent built is an
artifact like any other and stays on its board; it appears under Apps only
once it is *listed*, which is one ``app_listings`` row. Two things list an
app: Duct shipping one (``source = "duct"``) and a member publishing one of
theirs (``source = "member"``). ``service/apps.py`` is the only writer.

* ``app_listings``: one row per listed app of a project. ``icon`` is a name
  from the short list the sidebar can draw (``service/apps.APP_ICONS``), or
  ``""`` for the default one.
* ``app_pins``: one row per app a person keeps in their sidebar. A pin is one
  person's, on one project: two members of the same project pin differently.
  ``position`` is the order they chose, counted from 0.

Both are keyed by the artifact's ``group_id``, not a version's id, for the
reason ``models/app_store.py`` gives: a listing and a pin survive a refresh
and a new version of the app's code. Deleting the app deletes both
(``service/artifact_store.delete_artifact_group``).
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

import sqlalchemy as sa
from sqlalchemy import Column, ForeignKey, Integer, String, UniqueConstraint
from sqlmodel import Field, SQLModel

from models.columns import utc_datetime
from utils.dates import utcnow

# Who put an app under Apps. The strings cross the wire (the Apps page reads
# ``source``), so add a member, never change one.
SOURCE_DUCT = "duct"
SOURCE_MEMBER = "member"
APP_SOURCES = frozenset({SOURCE_DUCT, SOURCE_MEMBER})


class AppListing(SQLModel, table=True):
    __tablename__ = "app_listings"
    __table_args__ = (
        # One listing per app. Its leading column also serves the page's read,
        # every listing of one project.
        UniqueConstraint("project_id", "app_id", name="uq_app_listings_project_app"),
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(sa_column=Column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False))
    # The artifact group the app is: every version shares it. No foreign key,
    # as a group is not a row (models/artifact.py).
    app_id: UUID = Field(sa_column=Column(sa.dialects.postgresql.UUID(as_uuid=True), nullable=False))
    source: str = Field(sa_column=Column(String(16), nullable=False))
    icon: str = Field(default="", sa_column=Column(String(40), nullable=False, server_default=""))
    # Who listed it; empty for an app Duct ships, and after that person leaves.
    created_by: UUID | None = Field(
        default=None, sa_column=Column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    )
    created_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))


class AppPin(SQLModel, table=True):
    __tablename__ = "app_pins"
    __table_args__ = (
        # A person pins an app once. Its leading columns also serve the
        # sidebar's read, one person's pins on one project.
        UniqueConstraint("project_id", "user_id", "app_id", name="uq_app_pins_member_app"),
    )

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(sa_column=Column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False))
    user_id: UUID = Field(sa_column=Column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False))
    # The same group id as ``app_listings.app_id``; no foreign key either.
    app_id: UUID = Field(sa_column=Column(sa.dialects.postgresql.UUID(as_uuid=True), nullable=False))
    position: int = Field(sa_column=Column(Integer, nullable=False))
    created_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
