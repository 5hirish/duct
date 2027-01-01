"""Public share links (#838): a member's routes and a stranger's.

``router`` (``/api/user/shares``, a signed-in member of the report's project)
previews a link, fixes what the preview found, publishes it and turns it off.
Publishing is a person's click: no agent tool reaches these routes.

``public_router`` (``/api/public/shares``, the app's key and nothing else) is
what the page behind a link reads. The token in the path is the only thing
that names a report there, and a link that is off, taken down or never
existed is the same 404. It reads ``artifact_shares`` and no other table, so
nothing a member did not publish can be reached from it. Each route carries a
per-address limit: there is no person to hold to one.

The one model call is the sample (``agents/artifacts/sample.py``): the
sharer's own model, at the tier that writes structured JSON, billed to them.
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlmodel import Session
from starlette.status import (
    HTTP_404_NOT_FOUND,
    HTTP_409_CONFLICT,
    HTTP_413_CONTENT_TOO_LARGE,
    HTTP_422_UNPROCESSABLE_CONTENT,
    HTTP_502_BAD_GATEWAY,
)

from agents.artifacts import sample
from agents.core.codex import is_plan_credential
from agents.engines import JobRun, ProviderKeyRequired, resolve_job_run
from agents.tiers import Job
from db.session import get_session
from models.artifact import Artifact
from models.auth import User
from models.share import MODE_REAL, MODE_SAMPLE, ArtifactShare
from service import analytics, shares
from service.app_versions import is_theirs
from service.auth import get_current_user, get_user_provider_keys
from service.membership import get_project_row_for_user
from service.model_settings import get_model_settings
from service.provider_keys import stored_keys_for
from service.ratelimit import RateLimit, client_address
from service.usage import recorded

logger = logging.getLogger(__name__)

router = APIRouter(tags=["shares"])
public_router = APIRouter(tags=["shares"])

# How the usage page names the sample's call (AGENT_LABELS in app/src/lib/usageApi.js).
USAGE_AGENT = "share"

# A sample is one or two calls on the sharer's key. A person previews a link a
# few times; a sheet stuck in a loop would ask for hundreds.
_SAMPLES_PER_USER = RateLimit(limit=12, window_seconds=600.0)
_SAMPLES_DETAIL = "That is a lot of previews in a row. Try again in a few minutes."
# A view is one stored row. The app's own server reads it too, for the link's
# preview card, and every reader's card comes from that one address.
_READS_BY_ADDRESS = RateLimit(limit=600, window_seconds=60.0)
_COUNTS_BY_ADDRESS = RateLimit(limit=30, window_seconds=60.0)
_REPORTS_BY_ADDRESS = RateLimit(limit=5, window_seconds=3600.0)
_BUSY = "Too many requests. Try again in a minute."

_GONE = "This report isn't here any more."


def _row(session: Session, user: User, artifact_id: UUID) -> Artifact:
    """The artifact a member asks about: one of a project of theirs, and
    never another member's own version of an app, which is not here for them."""
    row = get_project_row_for_user(session, user, Artifact, artifact_id, label="Artifact")
    if not is_theirs(row, user.id):
        raise HTTPException(HTTP_404_NOT_FOUND, detail="Artifact not found")
    return row


def _available() -> None:
    if not shares.available():
        raise HTTPException(HTTP_404_NOT_FOUND, detail="Share links are not available on this backend.")


def _own(session: Session, user: User, share_id: UUID) -> ArtifactShare:
    return get_project_row_for_user(session, user, ArtifactShare, share_id, label="Link")


def _refuse(exc: shares.ShareError) -> HTTPException:
    if exc.code == "leaks":
        return HTTPException(HTTP_409_CONFLICT, detail={"reason": "leaks", "message": "Something real is still in the sample."})
    if exc.code == "gone":
        return HTTPException(HTTP_404_NOT_FOUND, detail="The report this link was made from is gone.")
    return HTTPException(HTTP_409_CONFLICT, detail={"reason": exc.code, "message": "This link cannot be changed any more."})


# ---------------------------------------------------------------------------
# The sample
# ---------------------------------------------------------------------------

def _model_run(user: User, user_keys: dict) -> JobRun:
    """The model and key a sample is written on: the sharer's own, by the same
    resolution as every other run."""
    settings = get_model_settings(user.id)
    run = resolve_job_run(
        Job.SYNTHESIS,
        engine_override=settings.engine,
        user_keys=user_keys,
        stored_keys=stored_keys_for(user.id),
        tier_map=settings.tiers,
        auto_fallback=settings.auto_fallback,
        log_prefix="share",
    )
    if not run.api_key:
        raise ProviderKeyRequired(
            run.provider,
            f"A sample needs a {run.provider.value} API key. Add your key in Settings → Your AI.",
        )
    return run


async def write_sample(llm, row: Artifact, own: list[str]) -> tuple[dict | None, dict[str, str]]:
    """A sample run of ``row`` and the real names it replaced: one structured
    call, and one more with the exact problems when the first cannot be used.
    ``(None, {})`` when neither gave a run that fits the report."""
    from agents.core.lc import structured_output

    real = row.structured_json or {}
    meta = row.meta or {}
    schema = meta.get("schema") or {}
    typed = sample.page_text(meta["page"]) if isinstance(meta.get("page"), str) else ""
    messages: list = [("human", sample.build_prompt(real, schema, own, typed))]
    ask = structured_output(llm, sample.SampleReply)
    for attempt in (1, 2):
        try:
            reply: sample.SampleReply | None = await ask.ainvoke(messages)
        except Exception:  # noqa: BLE001 — the report is unchanged either way; the sharer can ask again
            logger.warning("share: sample call failed", exc_info=True)
            return None, {}
        run, problems = sample.parse_reply(reply, schema)
        swaps = {swap.real: swap.sample for swap in reply.names} if reply is not None else {}
        if run is not None:
            names = sample.clean_terms([*own, *swaps])
            problems = sample.leak_lines(sample.find_leaks({"run": run, "meta": {}}, real, names))
            if attempt == 1:
                problems += sample.unchanged_figures(real, run)
            # Asked twice: what is still real is shown to the sharer, because
            # the draft's own check finds it again.
            if not problems or attempt == 2:
                return run, swaps
        if attempt == 1:
            messages += [("ai", reply.model_dump_json() if reply is not None else "{}"), ("human", sample.repair_prompt(problems))]
    return None, {}


# ---------------------------------------------------------------------------
# A member's routes
# ---------------------------------------------------------------------------

class PreviewBody(BaseModel):
    artifact_id: UUID
    mode: str = Field(default=MODE_SAMPLE, pattern=f"^({MODE_SAMPLE}|{MODE_REAL})$")


class FixBody(BaseModel):
    # "Change it to": a real name and what replaces it.
    replace: dict[str, str] = Field(default_factory=dict, max_length=20)
    # "That is not my number": figures the check flagged, to let through.
    keep: list[str] = Field(default_factory=list, max_length=20)


class PublishBody(BaseModel):
    # Real numbers go public only when the sharer said so a second time.
    confirm_real: bool = False


@router.get("")
def get_share(
    artifact_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """The link this report has now, if any, and whether it can have one."""
    row = _row(session, user, artifact_id)
    if not shares.available() or not shares.shareable(row):
        return {"available": False, "share": None}
    share = shares.current(session, row.group_id)
    return {"available": True, "share": shares.member_view(share) if share else None}


@router.post("", status_code=201)
async def preview_share(
    body: PreviewBody,
    user: User = Depends(get_current_user),
    user_keys: dict = Depends(get_user_provider_keys),
    session: Session = Depends(get_session),
) -> dict:
    """A draft of the link: the exact copy it would show, and what is still
    real in it. Nothing is public yet."""
    _available()
    row = _row(session, user, body.artifact_id)
    if not shares.shareable(row):
        raise HTTPException(HTTP_422_UNPROCESSABLE_CONTENT, detail="Only a report or an app Duct made can be shared.")
    if body.mode == MODE_REAL:
        share = shares.start_draft(session, row, user_id=user.id, mode=MODE_REAL, snapshot=shares.snapshot_of(row))
        return shares.member_view(share, with_snapshot=True)

    if len(str(row.structured_json)) > sample.RUN_MAX_CHARS:
        raise HTTPException(HTTP_413_CONTENT_TOO_LARGE, detail="This report holds too much data to make a sample of.")
    _SAMPLES_PER_USER.enforce(str(user.id), _SAMPLES_DETAIL)
    run = _model_run(user, user_keys)
    own = shares.own_terms(session, row)
    bill = recorded(
        user_id=user.id, project_id=row.project_id, agent_type=USAGE_AGENT,
        provider=run.provider.value, on_plan=is_plan_credential(run.provider, run.api_key),
    )
    # Hand the connection back before the model call (routes/editor._release).
    session.commit()
    from agents.core.lc import resolve_chat_model

    with bill:
        made, swaps = await write_sample(resolve_chat_model(run.provider, run.model, run.api_key, temperature=0), row, own)
    if made is None:
        raise HTTPException(HTTP_502_BAD_GATEWAY, detail={"reason": "sample_failed", "message": "The sample could not be written. Try again."})
    row = _row(session, user, body.artifact_id)
    # The names the model changed in the data are changed in the page's own
    # words too; what a script holds is left for the check to find.
    snapshot = sample.swap_names(shares.snapshot_of(row, made), swaps)
    share = shares.start_draft(
        session, row, user_id=user.id, mode=MODE_SAMPLE, snapshot=snapshot, guarded=shares.guard(own, swaps),
    )
    return shares.member_view(share, with_snapshot=True)


@router.get("/{share_id}")
def read_own_share(
    share_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """One link with the copy it shows: a draft opened again, to look at
    before publishing."""
    _available()
    return shares.member_view(_own(session, user, share_id), with_snapshot=True)


@router.post("/{share_id}/fix")
def fix_share(
    share_id: UUID,
    body: FixBody,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Change a name the preview found, or let a figure through that is not
    the sharer's, and check the copy again."""
    _available()
    try:
        share = shares.fix_draft(session, _own(session, user, share_id), body.replace, body.keep)
    except shares.ShareError as exc:
        raise _refuse(exc) from exc
    return shares.member_view(share, with_snapshot=True)


@router.post("/{share_id}/publish")
def publish_share(
    share_id: UUID,
    body: PublishBody | None = None,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Turn the link on. The copy is checked once more at this moment."""
    _available()
    share = _own(session, user, share_id)
    if share.mode == MODE_REAL and not (body and body.confirm_real):
        raise HTTPException(HTTP_409_CONFLICT, detail={"reason": "confirm_real", "message": "Confirm that this link shows your real numbers."})
    try:
        share = shares.publish(session, share, by=user.id)
    except shares.ShareError as exc:
        raise _refuse(exc) from exc
    # The link's id and its mode: nothing about what it shows.
    analytics.capture_event("share_published", {"share_id": str(share.id), "mode": share.mode})
    return shares.member_view(share)


@router.delete("/{share_id}")
def turn_off_share(
    share_id: UUID,
    user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> dict:
    """Turn the link off. Its address is a 404 from this response on."""
    _available()
    share = shares.turn_off(session, _own(session, user, share_id), by=user.id)
    return shares.member_view(share)


# ---------------------------------------------------------------------------
# A stranger's routes
# ---------------------------------------------------------------------------

class CountBody(BaseModel):
    event: str = Field(pattern=f"^({shares.EVENT_VIEW}|{shares.EVENT_RUN})$")


class ReportBody(BaseModel):
    note: str = Field(default="", max_length=shares.REPORT_MAX_CHARS)


def _live(session: Session, token: str) -> ArtifactShare:
    share = shares.by_token(session, token) if shares.available() else None
    if share is None:
        raise HTTPException(HTTP_404_NOT_FOUND, detail=_GONE)
    return share


@public_router.get("/{token}")
def read_share(token: str, request: Request, session: Session = Depends(get_session)) -> dict:
    """What the link shows."""
    _READS_BY_ADDRESS.enforce(client_address(request), _BUSY)
    return shares.public_payload(_live(session, token))


@public_router.get("/{token}/card")
def read_share_card(token: str, request: Request, session: Session = Depends(get_session)) -> dict:
    """The title and the verdict, for the preview a pasted link unfurls into.
    The app's own server asks, once per page it renders."""
    _READS_BY_ADDRESS.enforce(client_address(request), _BUSY)
    return shares.card(_live(session, token))


@public_router.post("/{token}/events", status_code=204)
def count_share(token: str, body: CountBody, request: Request, session: Session = Depends(get_session)) -> None:
    """One view, or one press of "Run this with your project"."""
    _COUNTS_BY_ADDRESS.enforce(client_address(request), _BUSY)
    shares.count(session, _live(session, token), body.event)


@public_router.post("/{token}/report", status_code=204)
def report_share(token: str, body: ReportBody, request: Request, session: Session = Depends(get_session)) -> None:
    """A reader reports the page. The operator reads it and decides."""
    _REPORTS_BY_ADDRESS.enforce(client_address(request), _BUSY)
    share = _live(session, token)
    shares.report(session, share, body.note)
    analytics.capture_event("share_reported", {"share_id": str(share.id)})
