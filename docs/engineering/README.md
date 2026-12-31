# Engineering

**Author:** Shirish Kadam · **Updated:** 2026-12-17

How Duct is built, by what you want to do. References are kept current;
dated records are frozen on the day they were written (the rule is in
[`../README.md`](../README.md#naming)).

Start with [the doctrine](doctrine.md): the seven positions the project is built on, each beside the file that enforces it.

## Build and change an agent

| To | Read |
|---|---|
| Add an agent, or change a prompt, tool, model default, middleware or pin: each rule, what enforces it, the open gaps | [Building and changing agents](agent-engineering.md) |
| Understand the harness seam: the six agent ports and the event stream the app reads. The code is the source of truth; this explains the shape | [Agent ports and the event contract](agent-ports-and-events.md) |
| Test an agent whose output is subjective: the LLM-as-judge harness, the eval gate on agent PRs, judge biases and their mitigations | [Agent output QA](agent-evaluation.md) |
| Judge the canvas agent as its customer: personas, pictures, suites of jobs, and how sure an arm comparison is | [The canvas eval](canvas-eval.md) |
| Know what we measure an agent by and which public benchmarks we aim for | [The agent scorecard](agent-scorecard.md) |
| Have an agent play a customer, talk to one of Duct's agents and judge the run: reasoning, facts, looks, safety, cost | [The QA agent](qa-agent.md), by hand |
| Know how the QA agent's reviewers judge a run, the pictures of the board included, and when to believe them | [How the QA agent judges](qa-agent-review.md) |
| Wire the QA agent into pytest, a coding agent (MCP) or the web app, and check its judges against a person | [The QA core](qa-core.md) |
| Decide between one agent with skills and a lead with specialists, on the same jobs and by a rule set in advance | [One agent, or a team of specialists](one-agent-or-specialists.md), by hand and paid |
| Read what every agent is told: its system prompt and a sample turn | [Agent prompts](agent-prompts.md), **generated** by `make dump-prompts`. CI fails a prompt change that skips it |
| See which harnesses we read for answers (Codex, OpenCode, pi), the revision last read and the findings pinned to `file:line` | [Agent harnesses we learn from](agent-harness-references.md) |

## Store, secure and run

| To | Read |
|---|---|
| Decide where something is recorded before proposing a table, event kind or log | [Data model](data-model.md) |
| Know where every secret lives, what protects it, and exactly when macOS prompts | [Credential storage](credential-storage.md) |
| Run the local security gate: audit skill, leak scanner, policy | [Local security audit](security-audit-skill-and-hooks.md) |
| Run Claude Code in the cloud against this repo | [Claude Code on the web](claude-code-on-the-web.md) |
| Add a skill or plugin, edit an MCP or editor config, or debug the local stack | [Agent setup](agent-setup.md) |
| Ship a desktop release, or change release CI: signing, updater, installer names | [Desktop release](desktop-release.md) |
| Click through the real desktop window by script, and check that switching model mid-chat works | [Testing the desktop window](desktop-e2e.md) |
| Debug the desktop shell: crash reports, E0463, the sidecar build | [Desktop debugging](desktop-debugging.md) |
| Change how the desktop app downloads and runs a model on the person's computer | [Models that run on this computer](local-models.md) |
| Change how a recording's words are put on their real start and end | [Where each word really starts and stops](word-edges.md) |
| Change an app route: what each one does and why | [App routes](app-routes.md) |
| Change an agent workspace in the app: protocol, composer, document pane, transcript | [App agent workspace](app-agent-workspace.md) |
| Add a row or a card to a chat: the layout rules, the parts, how tool calls fold | [The chat transcript](app-chat-transcript.md) |
| Understand what an artifact is: the folder, the data contract, the two kinds of block, the tests that travel with it | [The artifact format](artifact-format.md) |

Deployment (Cloudflare and Railway) and the retired TestFlight channel's
Apple-account notes are runbooks in a separate private repository.

## Records

Dated `YYYY-MM-DD-<slug>.md|html` files in this folder: reviews, plans,
research, decisions. `ls` sorts them into a timeline and each says at the top
what it is.

They are not indexed here on purpose. A summary of a frozen document goes
stale the moment the code moves, while the document itself never claims to be
current. Ones a reader should no longer follow move to
[`../archive/`](../archive/2026-Q2/).
