"""Who may spend an agent run.

Starting a session costs model tokens — a crawl, enrichment and synthesis for an
audit; a plan or a draft for content. The route took an optional user, so the
only thing between the open internet and an unbounded provider bill was
`X-API-Key`, which ships in the browser bundle as `NEXT_PUBLIC_DUCT_API_KEY`. A
key everybody has is not a payer.

There is no anonymous run. One existed until #123: the marketing site's
email-gated teaser audit, which presented a 24-hour lead token where a session
would go and ran on Duct's key. The site's SEO check now hands off to `/start`,
where the visitor is a guest, and a guest is a user. These tests hold the rule
that is left, and that the teaser's old request buys nothing.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import routes.agents as agent_routes
from agents.audit.schema import AuditRequest


class _User:
    """Stand-in for a resolved User row — the gate only checks for not-None."""

    id = uuid.uuid4()


def test_a_signed_in_caller_may_start_a_run():
    user = _User()
    assert agent_routes._require_caller(user) is user


def test_nobody_runs_an_agent_signed_out():
    with pytest.raises(HTTPException) as exc:
        agent_routes._require_caller(None)
    assert exc.value.status_code == 401


def test_the_teasers_old_request_is_not_an_audit_request():
    """The flag put a run on Duct's key and the token stood in for a caller.
    Both are gone from the schema, which forbids unknown fields, so a page
    cached from before cannot ask for either."""
    for stale in ({"lead_magnet": True}, {"lead_token": str(uuid.uuid4())}):
        with pytest.raises(ValidationError):
            AuditRequest.model_validate({"url": "https://example.com", **stale})
