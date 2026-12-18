# The Duct doctrine

**Author:** Shirish Kadam · **Updated:** 2026-12-17

Seven positions Duct is built on. Each one has a file that makes it true. If
the code ever disagrees with this page, that is a bug: [open an
issue](https://github.com/5hirish/duct/issues).

This was a page on getduct.ai until December 2026. The site now answers the
same trust question in plain words, on the
[open source page](https://getduct.ai/open-source). The detail lives here, for
contributors.

## At a glance

| Position | Held by |
|---|---|
| The agent proposes. You approve | [`backend/service/execution/policy.py`](../../backend/service/execution/policy.py) |
| Rent the agent framework. Never marry it | [`backend/agents/core/ports/__init__.py`](../../backend/agents/core/ports/__init__.py) |
| Abstract on the second use | [`backend/tests/test_harness_boundaries.py`](../../backend/tests/test_harness_boundaries.py) |
| An API key is not permission | [`backend/tests/test_route_auth_boundaries.py`](../../backend/tests/test_route_auth_boundaries.py) |
| Your keys, your choice of model | [`backend/agents/tiers.py`](../../backend/agents/tiers.py) |
| Comments carry the why | [`STYLE.md`](../../STYLE.md#comments-and-docstrings--write-down-the-why) |
| Agent-written pull requests are welcome | [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) |

## The agent proposes. You approve

Duct can prepare a change to your ads or analytics. No tool lets it approve
one, so it cannot be talked into it.

- Anything destructive waits for a person's click, at every setting.
- A short allowlist of reversible changes may apply on their own, and only if
  the person turns that on. `change_auto_eligible` in `policy.py` refuses
  anything destructive or without a rollback, whatever the allowlist says.

## Rent the agent framework. Never marry it

Agent frameworks change every week. Duct's prompts, tools and scoring are plain
Python. A test fails if a framework import appears outside the few adapter
files.

There is deliberately no shared harness interface: harnesses differ in what
they can do, not just in their API, so a common interface either drops the
features worth renting or becomes a framework of its own. The ports module's
docstring holds the full argument.

## Abstract on the second use

One implementation is a guess. Two is a fact. The shared adapters were pulled
out when a second agent needed them, and the allowlist in
`test_harness_boundaries.py` names which agent that was, beside each file.

## An API key is not permission

The app's key ships to the browser, so it proves which app is calling, never
who. Every project route checks that the caller is a member, and a stranger
gets a 404.

A test walks every route and fails on one without a signed-in user, unless a
written reason sits beside it in `UNGATED`.

## Your keys, your choice of model

Bring a key from Anthropic, OpenAI, Google, xAI or OpenRouter, sign in with a
ChatGPT plan, or run a local model. The person picks three models; `JOB_TIER`
decides which job needs which.

The desktop app keeps model keys in the OS keychain. For no Duct servers at
all, [the self-host build](../../desktop/README.md#two-builds-one-shell) runs
the whole backend on the person's machine.

## Comments carry the why

A comment that restates the line below it teaches people to skip comments. The
ones worth writing name the threat, the failure or the option that lost. In
code agents help write, that reasoning is what the next change gets checked
against.

`STYLE.md` cites the token-length comment in
[`backend/service/membership.py`](../../backend/service/membership.py) as the
model.

## Agent-written pull requests are welcome

The pull request template asks where an agent helped, so the reviewer knows
where to look hardest. Nothing is rejected for ticking it.
