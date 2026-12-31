"""A recording being edited in Editor Studio (issue #599): one row per video.

The recording never leaves the person's computer, so this row holds no file
and no path on a disk: the folder is the desktop shell's grant id and the name
it showed, and ``path`` is relative to that folder. What does live here is the
text the cloud works on, per the issue's split of where things run: the
transcript's words, the cut list, the publishing kit, and what the computer
reported back about a compile and a render.

Who pressed Apply, and when, is not a column of its own: it is an
``activity_logs`` row (category ``editor``), because "who did what to a
project, when" already has a store. ``applied`` keeps only the list that was
applied, so the edit can be reopened and compared with what is on screen.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import Column, ForeignKey, String
from sqlmodel import Field, SQLModel

from models.columns import json_column, utc_datetime
from utils.dates import utcnow


class EditorStatus(StrEnum):
    """How far a video has got. It crosses the wire; ``app/src/lib/editorEnums.js``
    mirrors it. Each value is set by the one function in ``service/editor.py``
    that takes the video there. A video moves forward, except that a new or
    changed cut list takes it back to ``PROPOSED``: the applied list is then
    not the one on screen, and Apply has to be pressed again."""

    NEW = "new"                  # picked, nothing known but its length
    TRANSCRIBED = "transcribed"  # the words are in
    PROPOSED = "proposed"        # a cut list is on screen, nothing is cut
    APPLIED = "applied"          # the person pressed Apply on this list
    RENDERED = "rendered"        # the finished file is in their folder


class PublishState(StrEnum):
    """How far a video's way out has got. It crosses the wire;
    ``app/src/lib/editorEnums.js`` mirrors it."""

    UPLOADING = "uploading"    # a ticket was handed out; the computer is sending the file
    PUBLISHING = "publishing"  # the scheduler has the post and is putting it up
    PUBLISHED = "published"    # it is up, and ``url`` says where
    FAILED = "failed"          # the scheduler gave up; ``reason`` is its own words


class EditorVideo(SQLModel, table=True):
    __tablename__ = "editor_videos"

    id: UUID = Field(default_factory=uuid4, primary_key=True, nullable=False)
    project_id: UUID = Field(
        sa_column=Column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    )
    # Who picked the recording. Kept when they leave: the video is the project's.
    created_by: UUID | None = Field(
        default=None,
        sa_column=Column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    title: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    status: str = Field(
        default=EditorStatus.NEW.value,
        sa_column=Column(String, nullable=False, server_default=EditorStatus.NEW.value),
    )
    # {grant_id, name}: which attached folder, as the shell knows it. A grant is
    # per computer, so another member sees the name and attaches their own copy.
    folder: dict = Field(default_factory=dict, sa_column=Column(json_column(), nullable=False, server_default="{}"))
    # The recording, relative to the folder. Never absolute, never with "..".
    path: str = Field(default="", sa_column=Column(String, nullable=False, server_default=""))
    # What the helper's probe said: seconds, width, height, fps, audioStreams, bytes.
    probe: dict = Field(default_factory=dict, sa_column=Column(json_column(), nullable=False, server_default="{}"))
    # {model, seconds, captions: [{text, startMs, endMs, soundEndMs?}]}. A word's
    # index in captions is its name everywhere after this, so the list is never
    # rewritten. soundEndMs is only on a word a computer listened for (#966).
    transcript: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # The cut list on screen: {level, cuts: [{words: [a, b], text, why, off}],
    # chapters: [{word, title}], notes}. `off` is a cut the person struck back in.
    cut: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # The list Apply was pressed on, with what the computer made of it:
    # {cut, compiled: {seconds, ranges, counts, chapters, chapterProblem}}.
    applied: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # {titles: [..], description, tags: [..]}: written after Apply, edited by hand.
    kit: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # {out, seconds, list_id, srt}: the finished file, relative to the folder,
    # and the list it was rendered from. No list once a word it shows was
    # respelled. ``srt`` is the caption file that render wrote beside it,
    # absent where it wrote none (a helper from before captions, no words).
    render: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    # Where the finished file went: {state, link_id, platform, username,
    # publisher, media: {id, mime_type}, bytes, list_id, post_id, url, reason,
    # title, visibility, captions, at, views, views_read_at}. ``state`` is PublishState;
    # ``media`` is the scheduler's name for the file the computer sent it,
    # kept here so the page never names one; ``captions`` is the language of
    # the caption file that went with the post, "" when none did; ``views``
    # is what the scheduler last reported, absent while unknown.
    publish: dict | None = Field(default=None, sa_column=Column(json_column(), nullable=True))
    created_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
    updated_at: datetime = Field(default_factory=utcnow, sa_column=Column(utc_datetime(), nullable=False))
