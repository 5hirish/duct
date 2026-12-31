"""Connector discovery tools — the agent works out what it can reach.

These replace the first four steps of the insights wizard, which existed only
because the backend had no way to ask. The agent now discovers what is
connected, asks for what is missing, and carries on without what the user
declines.

Three tools, in the order an agent uses them:

  ``ListDataSources``   — what this project has, needs an account for, or has
                          not connected. Read-only; never pauses.
  ``SelectAccount``     — resolve WHICH account/property/site. Binds silently
                          when there is exactly one answer; pauses only when the
                          choice is genuinely ambiguous.
  ``RequestConnection`` — pause and offer to connect one the project lacks.
                          **Skipping is a first-class outcome**: the run
                          continues and the artifact says what it could not see.

Design rules, each of which was a decision:

* **Credentials never reach the model.** Tools return account ids and labels;
  the secret stays in ``service/connector_access.py`` and is closed over by the
  fetch layer. There is no tool that returns a token.
* **Never ask a question with one possible answer.** A single stored account is
  bound silently. Being asked to choose from a list of one is how a wizard feels.
* **A pause is not an error.** Every pause can be skipped (or, on the in-process
  bridge, time out), and each tool returns a status the model can act on
  rather than raising.
* **The tool body does not know how it pauses.** It is handed a ``PauseFn``
  (``agents/core/session.py``) and the binder decides which one: the Future
  bridge for an agent without a checkpointer, LangGraph's ``interrupt`` for one
  with durable threads. Same body, same events, either way.
* **Writes are narrow.** The only state these change is *which account this
  project uses* — a ``project_connectors`` binding, plus the account-specific
  credential row the Connections page would have written anyway. No tool here
  creates, edits or deletes a connector's authorization.

Domain logic is plain Python; ``build_connector_tools_lc`` is the thin binder,
the same split as ``agents/core/memory_tools.py``. Only a LangChain binder
exists because only V1 mounts these — write the SDK one if V3 ever needs it,
not before.

The audit mounts ``ListDataSources`` always, and ``SelectAccount`` and
``RequestConnection`` when the run has a project; its system prompt holds the
rule (Search Console only, after the report, once) and the onboarding audit's
user turn (``draft_project``) is the trigger, so the cached prefix is identical
across every other audit. The content agents mount all three plus ``FetchData``
and ``ReadConnectorNotes`` (issue #552), and their cached prompt carries the same
entity catalog as insights (``agents/content/prompts.project_data_section``), so
an entity id means one thing to both.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Callable
from uuid import UUID

from pydantic import BaseModel, Field

from agents.core.errors import AFTER_SIGN_IN, READ_AGAIN_AFTER_SIGN_IN, ErrorCode, classify_error, safe_excerpt
from agents.core.events import AgentEvent
from agents.core.session import WROTE_INSTEAD_NOTE, BaseAgentSession, PauseFn, make_future_pause, wrote_instead
from agents.core.telemetry import tool_span
from service.google.constants import LOGIN_CUSTOMER_ID_KEY

logger = logging.getLogger(__name__)

# A connection is a browser round-trip: OAuth in another tab, maybe a login and
# a consent screen. Far longer than a clarifying question deserves.
CONNECT_TIMEOUT = 600.0
# Picking from a list already on screen.
SELECT_TIMEOUT = 300.0
# An account id written in digits, however it is grouped: "313-502-0397".
_DIGIT_ID = re.compile(r"[\d\s-]*\d[\d\s-]*")

LIST_DESCRIPTION = (
    "List the data sources this project can reach, with the account each is pointed "
    "at. Call this BEFORE claiming you cannot answer something and before asking the "
    "user what they have connected — it is the authoritative answer. Each source has "
    "a status: 'bound' (ready to use), 'available' (authorized, but this project has "
    "not chosen an account — call SelectAccount), or 'not_connected' (call "
    "RequestConnection if the analysis genuinely needs it)."
)

SELECT_DESCRIPTION = (
    "Resolve which account, property or site this project uses for one connector, and "
    "remember the choice for future sessions. Call it when a source is 'available' or "
    "when the user asks to switch accounts. If there is exactly one candidate it is "
    "selected silently; if there are several the user is asked to pick. Pass account_id "
    "only when the user has already named the account they want: its id, or the name or "
    "domain they used. A name is matched against the accounts the provider lists; it is "
    "never stored as an id."
)

CONNECT_DESCRIPTION = (
    "Ask the user to connect a data source this project does not have. Use it only "
    "when the analysis genuinely needs that source, and say plainly in `reason` what "
    "you would do with it — the user sees that sentence next to the connect button. "
    "They may decline: a 'skipped' result is a normal answer, not a failure. When they "
    "do, continue with what you have and state in your output which source was missing "
    "and what that leaves unverified. Never ask twice for the same connector in one "
    "session. The card follows an answer, it never stands in for one: called before "
    "the person has an answer to what they just asked, it comes back `not_shown`."
)

ANSWER_THE_FILE_FIRST = (
    "No card was shown and they have not been asked. They gave you a file in this message: answer from it, and say in "
    "one line at the end what connecting this would add. Call this again only if that message asked for the connection."
)

# The same card with no file in sight: mid-analysis, ahead of the first words
# of an answer, and in one run twice (2026-12-10, flagged in 11 of 45 QA runs).
# A pause raised before the answer is the first thing a person meets, whatever
# the prompt says about offering it "in the same turn as your answer".
ANSWER_FIRST = (
    "No card was shown and they have not been asked. They asked something in this message and have no answer yet: "
    "answer it from what you can reach. To offer this connection, call this again in the response that carries "
    "that answer, after it. If nothing you can reach answers any part of what they asked, call it again now."
)

# An audit's offer to connect Search Console came up as a card in the same
# response as the report, and her next question waited behind it (2026-12-10).
OFFER_IN_WORDS = (
    "No card was shown and they have not been asked. What you just delivered is what they came for: say in one "
    "sentence what connecting this would add, and that they can say yes. Call this again only when they do."
)
# A reply this short, after an offer made in words, is an answer to the offer.
REPLY_WORDS = 4


# A chat outside any project has nothing to bind an account to and nothing to
# act for, so SelectAccount, RequestConnection and the change tools are not
# mounted. Without saying so, the agent read "available — call SelectAccount"
# with no such tool, then told the person Duct was broken or that it had no
# write access (2026-12-08). Shared with FetchData's answer.
NO_PROJECT_NOTE = (
    "This chat is not in a project. Choosing an account and making changes both "
    "belong to a project, so neither is possible here; this is not a fault and not "
    "a missing permission. Tell the person to create or open a project "
    "(Projects, then New project) and ask again there."
)


class ConnectorArgs(BaseModel):
    connector_id: str = Field(
        description="Connector id exactly as ListDataSources reports it, e.g. 'google_ads', 'ga4', 'gsc'."
    )


class SelectAccountArgs(ConnectorArgs):
    account_id: str = Field(
        default="",
        description=(
            "Optional. The specific account/property/site id to use, when the user has "
            "already named it. Leave empty to let the tool resolve or ask."
        ),
    )


class RequestConnectionArgs(ConnectorArgs):
    reason: str = Field(
        description=(
            "One sentence, shown to the user beside the connect button: what you need "
            "this source for and what it unlocks. Concrete beats generic — 'to see which "
            "search terms are wasting spend' rather than 'for better analysis'."
        )
    )


# ---------------------------------------------------------------------------
# Domain logic — no framework, no harness
# ---------------------------------------------------------------------------

def _sources_sync(*, user_id: UUID | None, project_id: UUID | None) -> dict:
    from db.session import get_session as db_session
    from service.connector_access import list_data_sources

    with next(db_session()) as db:
        sources = list_data_sources(db, user_id=user_id, project_id=project_id)
    out: dict = {"sources": [s.as_dict() for s in sources]}
    if project_id is None:
        out = {"project": None, "note": NO_PROJECT_NOTE, **out}
    return out


def _source_sync(connector_id: str, *, user_id: UUID | None, project_id: UUID | None) -> dict | None:
    from db.session import get_session as db_session
    from service.connector_access import get_data_source

    with next(db_session()) as db:
        source = get_data_source(db, connector_id, user_id=user_id, project_id=project_id)
    return source.as_dict() if source else None


def _bind_sync(
    connector_id: str,
    account_id: str,
    account_name: str,
    *,
    user_id: UUID,
    project_id: UUID,
    login_customer_id: str = "",
) -> dict:
    from db.session import get_session as db_session
    from service.connector_access import attach_account

    with next(db_session()) as db:
        row = attach_account(
            db,
            project_id=project_id,
            user_id=user_id,
            connector_type=connector_id,
            account_id=account_id,
            account_name=account_name,
            login_customer_id=login_customer_id,
        )
        if row is None:
            return {"status": "error", "message": (
                f"No authorized {connector_id} credentials to attach that account to. "
                "Ask the user to connect it first."
            )}
        return {
            "status": "selected",
            "connector_id": connector_id,
            "account_id": row.account_id,
            "account_name": row.account_name,
        }


def _live_accounts_sync(connector_id: str, *, user_id: UUID, project_id: UUID | None) -> list[dict]:
    """Accounts the provider itself reports, for a connector authorized but
    unassigned. This is the lookup the wizard's dropdowns did.

    Best-effort by contract: no credentials, no adapter, no network, or a
    provider error all return ``[]`` and the caller falls back to asking the
    user to finish setup in the Toolbox. The one exception is a sign-in the
    provider refused: that raises, flagged on the credential, so ``_run``
    says ``reauth_required``. Swallowed, a dead Google token read as "this
    account owns no sites", and the agent sent the person to look for a
    property that was never the problem (2026-12-14).
    """
    from db.session import get_session as db_session
    from service.connector_access import read_credential_row, resolve_read_credentials
    from service.connector_health import is_refused_grant, record_read
    from service.connectors import CAP_ACCOUNTS, ConnectorAuthContext, get_connector

    try:
        meta, adapter = get_connector(connector_id)
    except KeyError:
        return []
    if CAP_ACCOUNTS not in meta.capabilities:
        return []

    row_id = None
    try:
        with next(db_session()) as db:
            creds = resolve_read_credentials(
                db, user_id=user_id, project_id=project_id, connector_type=connector_id
            )
            row = read_credential_row(db, user_id, connector_id, "", project_id)
            row_id = row.id if row is not None else None
        if not creds:
            return []
        auth = ConnectorAuthContext(
            connector_id=connector_id,
            refresh_token=creds.get("refresh_token") or None,
            extras={k: str(v) for k, v in creds.items() if v and k != "refresh_token"},
        )
        listed = list(adapter.list_accounts(auth) or [])
    except Exception as exc:  # noqa: BLE001 — a provider outage must not end the turn
        if is_refused_grant(exc) or classify_error(exc) is ErrorCode.CONNECTOR_EXPIRED:
            if row_id is not None:
                with next(db_session()) as db:
                    record_read(db, row_id, refused=True)
            raise
        logger.warning("connector_tools: live account lookup failed for %s", connector_id, exc_info=True)
        return []
    if row_id is not None:
        with next(db_session()) as db:
            record_read(db, row_id, refused=False)
    return listed


def _authorize_path(connector_id: str) -> str:
    """Relative OAuth entry point. Relative deliberately: the app owns its API
    base URL (and the desktop shell rewrites it), so the backend must not guess
    one. Empty for manual-credential connectors, which have no link to offer."""
    from service.connectors import registry

    entry = registry().get(connector_id)
    if entry is None or not entry[0].oauth_scope:
        return ""
    return f"/auth/connectors/{connector_id}/oauth/authorize"


def _label(connector_id: str) -> str:
    from service.connectors import registry

    entry = registry().get(connector_id)
    return entry[0].label if entry else connector_id


def _reconnect_status(connector_id: str, label: str) -> dict:
    """What SelectAccount says when the provider refused the stored sign-in:
    not "no accounts", which sent people hunting for a property, but the
    card that signs in again."""
    return {
        "status": "reauth_required",
        "connector_id": connector_id,
        "message": (
            f"Google refused the stored {label} sign-in (expired or revoked), so its "
            "accounts cannot be listed. Call RequestConnection: it shows a card to "
            "sign in again. Do not guess at missing properties or permissions."
        ),
    }


async def _run(fn: Callable, *args: Any, **kwargs: Any) -> Any:
    """Run a sync DB/network callable off the event loop, never raising into
    the agent loop — a raised exception ends the run, a payload lets it retry."""
    try:
        return await asyncio.to_thread(fn, *args, **kwargs)
    except Exception as exc:  # noqa: BLE001
        logger.exception("connector_tools: %s failed", getattr(fn, "__name__", fn))
        if classify_error(exc) is ErrorCode.CONNECTOR_EXPIRED:
            # Google's `invalid_grant` on a token refresh. Raw, it reached the
            # model as an opaque error it then spent a turn puzzling over; as
            # a status it is an instruction.
            return {
                "status": "reauth_required",
                "read_again": AFTER_SIGN_IN,
                "message": (
                    "The stored credential was rejected (expired or revoked). Nothing "
                    "from this source works until the user reconnects it in the "
                    "Toolbox — call RequestConnection if the analysis needs "
                    f"it. {READ_AGAIN_AFTER_SIGN_IN}"
                ),
            }
        return {"status": "error", "message": safe_excerpt(exc)}


# ---------------------------------------------------------------------------
# LangChain binder
# ---------------------------------------------------------------------------

def build_connector_tools_lc(
    project_id: UUID | None,
    *,
    user_id: UUID | None = None,
    session: BaseAgentSession | None = None,
    session_id: str = "",
    emit: Callable | None = None,
    log_prefix: str = "agent",
    pause: PauseFn | None = None,
    describe_sources: Callable[[list[dict]], dict] | None = None,
) -> list:
    """ListDataSources / SelectAccount / RequestConnection as LangChain tools.

    ``ListDataSources`` needs only a user; the two that write or pause need a
    project and a way to pause as well, so a session without them gets the
    read-only tool alone rather than tools that fail when called.

    ``pause`` picks the pause implementation. Omitted, it is the in-process
    Future bridge over ``session`` + ``emit``; a runner with durable threads
    passes ``interrupt_pause`` and the session is then only needed for the
    read-only tool's scoping.

    ``describe_sources`` lets an agent add to what ListDataSources returns,
    from the rows it lists: insights adds the catalog of what those sources
    hold, which its opening turn carries and a source connected mid-chat
    would otherwise never get. The keys it returns join the result; it cannot
    replace ``sources``.
    """
    from langchain_core.tools import StructuredTool

    if user_id is None:
        return []

    if pause is None and session is not None and emit is not None:
        pause = make_future_pause(session, session_id, emit, log_prefix=log_prefix)
    can_pause = pause is not None and project_id is not None
    pause = pause if can_pause else None

    async def list_data_sources_tool() -> str:
        with tool_span(tool_name="ListDataSources", agent_name=log_prefix):
            listed = await _run(_sources_sync, user_id=user_id, project_id=project_id)
            if describe_sources is not None:
                try:
                    listed = {**describe_sources(list(listed.get("sources") or [])), **listed}
                except Exception:  # noqa: BLE001 — the list itself is the answer
                    logger.warning("%s: could not describe the data sources", log_prefix, exc_info=True)
            return json.dumps(listed, indent=2)

    async def select_account(connector_id: str, account_id: str = "") -> str:
        with tool_span(tool_name="SelectAccount", agent_name=log_prefix):
            return json.dumps(
                await _select_account(
                    connector_id, account_id,
                    user_id=user_id, project_id=project_id, pause=pause,
                    may_switch=_asks_to_switch(session),
                ),
                indent=2,
            )

    async def request_connection(connector_id: str, reason: str) -> str:
        with tool_span(tool_name="RequestConnection", agent_name=log_prefix):
            wait = _waits_for_answer(session, connector_id)
            if wait:
                return json.dumps({"status": "not_shown", "connector_id": connector_id, "message": wait})
            return json.dumps(
                await _request_connection(
                    connector_id, reason,
                    user_id=user_id, project_id=project_id, pause=pause,
                ),
                indent=2,
            )

    tools = [
        StructuredTool.from_function(
            coroutine=list_data_sources_tool,
            name="ListDataSources",
            description=LIST_DESCRIPTION,
            args_schema=_NoArgs,
        )
    ]
    if can_pause:
        tools += [
            StructuredTool.from_function(
                coroutine=select_account,
                name="SelectAccount",
                description=SELECT_DESCRIPTION,
                args_schema=SelectAccountArgs,
            ),
            StructuredTool.from_function(
                coroutine=request_connection,
                name="RequestConnection",
                description=CONNECT_DESCRIPTION,
                args_schema=RequestConnectionArgs,
            ),
        ]
    return tools


class _NoArgs(BaseModel):
    """ListDataSources takes nothing — the project is closed over at bind time."""


# ---------------------------------------------------------------------------
# Tool bodies — harness-neutral, so a second binder needs no new logic
# ---------------------------------------------------------------------------

def _waits_for_answer(session: BaseAgentSession | None, connector_id: str) -> str:
    """What the model is told in place of a connection card, or "" to show it.

    Told twice in words and raised anyway (2026-12-10): the person handed over
    a file, or asked a question, and met a card asking for an account. So the
    first call for a connector after each message is held back, in code. Once,
    so a connection worth interrupting for is one more call away, and not at
    all when the message itself asked for it, or answers an offer made in
    words. A run nobody typed into holds nothing, unless its session says the
    offer is made in words (an audit, whose report is the answer).
    """
    asked = getattr(session, "asked", None)
    if asked is None:
        return ""
    if connector_id in asked.held:
        asked.shown.add(connector_id)
        return ""
    asked.held.add(connector_id)
    if asked.has_file:
        return ANSWER_THE_FILE_FIRST
    if asked.offer_in_words:
        return OFFER_IN_WORDS
    # They were told what this would add and wrote back in a few words: if
    # the model asks now, that was a yes.
    if connector_id in asked.offered and len(asked.words.split()) <= REPLY_WORDS:
        asked.shown.add(connector_id)
        return ""
    words = asked.words.lower()
    label = _label(connector_id).lower()
    names = {connector_id.lower(), connector_id.replace("_", " ").lower(), label, label.removeprefix("google ")}
    if "connect" in words or any(name in words for name in names if name):
        asked.shown.add(connector_id)
        return ""
    return ANSWER_FIRST


# Words that ask for another account than the one chosen.
_SWITCH_WORDS = ("switch", "change", "different", "another", "wrong", "other ")


def _asks_to_switch(session: BaseAgentSession | None) -> bool:
    """Whether the message this turn answers asks to change an account.

    A choice is saved to the project so nobody is asked again; an agent
    checking what a source reads must not put the list back in front of
    them. Only a message that asks ("we can switch it here", "use a
    different property") opens it. No message to read is a re-run of a
    picker already shown (a reopened thread resuming it), which goes on.
    """
    asked = getattr(session, "asked", None)
    if asked is None:
        return True
    words = f"{asked.words.lower()} "
    return any(word in words for word in _SWITCH_WORDS)


def _account_key(value: str) -> str:
    """A name or id reduced to what a person would type: no scheme, no
    ``sc-domain:``, no ``www.``, no trailing slash, any case. An id of digits
    loses its dashes and spaces: Google Ads prints ``313-502-0397`` for the
    customer its API calls ``3135020397``."""
    key = value.strip().lower()
    for prefix in ("sc-domain:", "https://", "http://", "www."):
        if key.startswith(prefix):
            key = key[len(prefix):]
    key = key.rstrip("/")
    if key and _DIGIT_ID.fullmatch(key):
        key = re.sub(r"[\s-]", "", key)
    return key


def _match_account(wanted: str, candidates: list[dict]) -> dict | None:
    """The one candidate ``wanted`` names, by id or by name; None unless exactly one.

    Exact id first, then the same id or name once scheme and case are gone
    ("getduct.ai" names "sc-domain:getduct.ai" and the property "getduct.ai"),
    then a name that contains it. Two matches at any step is not a match: the
    person is asked instead of Duct guessing.
    """
    exact = [c for c in candidates if c.get("account_id") == wanted]
    if len(exact) == 1:
        return exact[0]
    key = _account_key(wanted)
    if not key:
        return None
    same = [
        c for c in candidates
        if key in {_account_key(str(c.get("account_id") or "")), _account_key(str(c.get("account_name") or ""))}
    ]
    if same:
        return same[0] if len(same) == 1 else None
    within = [c for c in candidates if key in _account_key(str(c.get("account_name") or ""))]
    return within[0] if len(within) == 1 else None


async def choose_only_account(
    connector_id: str, *, user_id: UUID, project_id: UUID | None
) -> dict | None:
    """Choose a connector's account when it can only mean one, without a
    question and without a model round trip. ``None`` when there is nothing
    to choose, several to choose from, or the choice could not be saved.

    SelectAccount already chose a lone candidate silently, but only once the
    model had read ``needs_account`` and called it: two model calls to make a
    choice with one possible answer. FetchData calls this instead and reads
    on (``agents/insights/data_tools.py``).
    """
    if project_id is None:
        return None
    try:
        chosen = await _select_account(
            connector_id, "", user_id=user_id, project_id=project_id, pause=None,
        )
    except Exception:  # noqa: BLE001 — the fetch still answers needs_account
        logger.warning("connectors: could not choose the only %s account", connector_id, exc_info=True)
        return None
    return chosen if chosen.get("status") == "selected" else None


async def _select_account(
    connector_id: str,
    account_id: str,
    *,
    user_id: UUID,
    project_id: UUID | None,
    pause: PauseFn | None,
    may_switch: bool = True,
) -> dict:
    """``may_switch``: whether a chosen account may be put back to the person
    (``_asks_to_switch``). ``pause`` is None when nobody can answer — an unattended run, or a
    session without a project — and the tool then reports the ambiguity
    instead of parking. Called by RequestConnection too, after its card: a
    re-run that meets this picker first is handed the card's answer, and the
    pause port asks again (``ANSWERED_CARD``)."""
    source = await _run(_source_sync, connector_id, user_id=user_id, project_id=project_id)
    if isinstance(source, dict) and source.get("status") == "error":
        return source
    if source is None:
        return {"status": "unknown_connector", "connector_id": connector_id}

    wanted = account_id.strip()
    already = {
        "status": "already_selected",
        "connector_id": connector_id,
        "account_id": source["account_id"],
        "account_name": source["account_name"],
    }
    # Chosen already, and nobody named another: in a chat the person is shown
    # the list to switch (the description's "when the user asks to switch
    # accounts"); unattended, the choice stands. It used to stand in a chat
    # too, so "we can switch it here" met "already selected" and the agent
    # had no way to offer the list (2026-12-14).
    switching = source["status"] == "bound" and not wanted
    if switching and (pause is None or not may_switch):
        return {**already, "message": (
            "Saved to this project. If the person asks for another account, call SelectAccount "
            "again in that turn: it shows them the list."
        )}
    if source["status"] == "not_connected":
        return {
            "status": "not_connected",
            "connector_id": connector_id,
            "message": (
                f"{source['label']} is not connected. Call RequestConnection if the "
                "analysis needs it."
            ),
        }

    if source.get("needs_reconnect"):
        return _reconnect_status(connector_id, source["label"])

    candidates = [c for c in source.get("stored_accounts", []) if c.get("account_id")]
    # A Google Ads client reached through a manager is read as that manager;
    # the listing says which, and binding keeps it with the account.
    via: dict[str, str] = {}
    if switching or not candidates or (wanted and _match_account(wanted, candidates) is None):
        # Authorized but no account chosen, or one named that is not stored
        # yet: ask the provider what exists. The lookup the wizard's dropdown did.
        looked = await _run(_live_accounts_sync, connector_id, user_id=user_id, project_id=project_id)
        if isinstance(looked, dict) and looked.get("status") == "reauth_required":
            return _reconnect_status(connector_id, source["label"])
        listed = [a for a in looked if isinstance(a, dict)] if isinstance(looked, list) else []
        live = [
            {
                "account_id": str(a.get("id") or a.get("account_id") or ""),
                "account_name": str(a.get("name") or a.get("account_name") or ""),
            }
            for a in listed
        ]
        via = {
            c["account_id"]: str(a[LOGIN_CUSTOMER_ID_KEY])
            for a, c in zip(listed, live)
            if a.get(LOGIN_CUSTOMER_ID_KEY)
        }
        known = {c["account_id"] for c in candidates}
        candidates += [c for c in live if c["account_id"] and c["account_id"] not in known]

    if wanted:
        # The model names an account the way the person did ("getduct.ai"),
        # which is rarely the provider's id ("properties/123"). Binding the
        # name as an id stored an account no read could use; only an account
        # the provider listed is ever bound.
        match = _match_account(wanted, candidates)
        if match is not None:
            return await _run(
                _bind_sync, connector_id, match["account_id"], match.get("account_name", ""),
                user_id=user_id, project_id=project_id, login_customer_id=via.get(match["account_id"], ""),
            )
        if not candidates:
            return {
                "status": "needs_setup",
                "connector_id": connector_id,
                "message": (
                    f"Could not list the {source['label']} accounts to check {wanted!r} "
                    "against, so nothing was chosen. Ask the user to choose it in the Toolbox."
                ),
            }
        if pause is None:
            return {
                "status": "no_match",
                "connector_id": connector_id,
                "requested": wanted,
                "candidates": candidates,
                "message": f"No {source['label']} account matches {wanted!r}. Pick one of the candidates.",
            }
    elif switching:
        if len(candidates) < 2:
            return already  # nothing else to switch to
        # The one it reads now first, so the card opens on it.
        current = source["account_id"]
        candidates = sorted(candidates, key=lambda c: c["account_id"] != current)
    elif len(candidates) == 1:
        # Never ask a question with one possible answer.
        only = candidates[0]
        return await _run(
            _bind_sync, connector_id, only["account_id"], only.get("account_name", ""),
            user_id=user_id, project_id=project_id, login_customer_id=via.get(only["account_id"], ""),
        )
    if not candidates:
        return {
            "status": "needs_setup",
            "connector_id": connector_id,
            "message": (
                f"{source['label']} is authorized but no account is available to select. "
                "Ask the user to finish setting it up in the Toolbox."
            ),
        }
    if pause is None:
        return {"status": "ambiguous", "connector_id": connector_id, "candidates": candidates}

    picker = {
        "connector_id": connector_id, "label": source["label"], "candidates": candidates,
        # Switching: the account it reads now, which the card marks.
        **({"current": source["account_id"]} if switching else {}),
    }
    answer = await pause(AgentEvent.ACCOUNT_SELECTION_REQUIRED, picker, timeout=SELECT_TIMEOUT)
    if wrote_instead(answer):
        return {"status": "skipped", "connector_id": connector_id, "message": WROTE_INSTEAD_NOTE}
    chosen = str(answer.get("account_id") or "").strip()
    if not chosen:
        return {
            "status": "skipped",
            "connector_id": connector_id,
            "message": (
                f"The user did not choose a {source['label']} account. Continue without "
                "it and say so in your output. Do not ask again this session."
            ),
        }
    return await _run(
        _bind_sync, connector_id, chosen, str(answer.get("account_name") or ""),
        user_id=user_id, project_id=project_id, login_customer_id=via.get(chosen, ""),
    )


# A source already pointed at one account: how the agent offers another.
_SWITCH_NOTE = (
    "It reads {name}. If that is not the one the work needs, call SelectAccount "
    "with no account_id: it shows the person the list to switch."
)

# What a connected source says about a read refused earlier in the chat. The
# flag behind `needs_reconnect` is cleared only by a new sign-in or by a read
# the provider accepted, so "connected and not flagged" is the fact that the
# refusal is over. Without it the model was told "already connected" a second
# after the person signed in again, and went on saying it could not read
# (2026-12-31, GA4): nothing had told it the earlier answer had changed.
SIGN_IN_ACCEPTED = "accepted"
_SIGN_IN_ACCEPTED_NOTE = (
    "Its stored sign-in is not refused. If a read from it was refused earlier in "
    "this conversation, the person has signed in again since: make that read again now."
)


async def _request_connection(
    connector_id: str,
    reason: str,
    *,
    user_id: UUID,
    project_id: UUID | None,
    pause: PauseFn | None,
) -> dict:
    source = await _run(_source_sync, connector_id, user_id=user_id, project_id=project_id)
    if isinstance(source, dict) and source.get("status") == "error":
        return source
    if source is None:
        return {"status": "unknown_connector", "connector_id": connector_id}

    # Already there — answer the question rather than interrupting the user.
    # A sign-in the provider refused is not there: the card asks to sign in
    # again, which replaces the dead token.
    reconnect = bool(source.get("needs_reconnect")) and source["status"] != "not_connected"
    if source["status"] == "available" and not reconnect and pause is not None:
        # Signed in, nothing chosen: the list of what it can read is the
        # next card, not a hint the model may or may not act on. The same
        # path a checkpointed resume takes once the sign-in has landed,
        # because the tool re-runs from its start.
        return await _select_account(connector_id, "", user_id=user_id, project_id=project_id, pause=pause)
    if source["status"] != "not_connected" and not reconnect:
        return {
            "status": "already_connected",
            "connector_id": connector_id,
            "sign_in": SIGN_IN_ACCEPTED,
            "account_id": source["account_id"],
            "account_name": source["account_name"],
            "message": (
                f"{source['label']} is already connected. {_SIGN_IN_ACCEPTED_NOTE} "
                + ("Call SelectAccount to choose an account." if source["status"] == "available" else _SWITCH_NOTE.format(name=source["account_name"] or source["account_id"]))
            ),
        }
    if pause is None:
        return {"status": "not_connected", "connector_id": connector_id}

    answer = await pause(
        AgentEvent.CONNECTION_REQUIRED,
        {
            "connector_id": connector_id,
            "label": source["label"],
            "auth_kind": source["auth_kind"],
            "authorize_path": _authorize_path(connector_id),
            "reason": reason,
            "reconnect": reconnect,
        },
        timeout=CONNECT_TIMEOUT,
    )
    if wrote_instead(answer):
        return {"status": "skipped", "connector_id": connector_id, "message": WROTE_INSTEAD_NOTE}
    if answer.get("skipped") or not answer:
        return {
            "status": "skipped",
            "connector_id": connector_id,
            "message": (
                f"The user declined to connect {source['label']}. Continue without it, "
                "and state in your output which source is missing and what that leaves "
                "unverified. Do not ask again this session."
            ),
        }

    # Re-read rather than trusting the answer: the OAuth round-trip is what
    # actually created the row, and the client only reports that it finished.
    refreshed = await _run(_source_sync, connector_id, user_id=user_id, project_id=project_id)
    if isinstance(refreshed, dict) and refreshed.get("status") in (None, "error"):
        refreshed = None
    if not refreshed or refreshed["status"] == "not_connected" or refreshed.get("needs_reconnect"):
        return {
            "status": "not_connected",
            "connector_id": connector_id,
            "message": (
                f"{_label(connector_id)} still is not connected — the sign-in may not have "
                "completed. Continue without it rather than asking again."
            ),
        }
    return {
        "status": "connected",
        "connector_id": connector_id,
        "sign_in": SIGN_IN_ACCEPTED,
        "account_id": refreshed["account_id"],
        "account_name": refreshed["account_name"],
        "next": _SIGN_IN_ACCEPTED_NOTE + " " + (
            "Call SelectAccount to choose which account to use."
            if refreshed["status"] == "available"
            else _SWITCH_NOTE.format(name=refreshed["account_name"] or refreshed["account_id"])
        ),
    }
