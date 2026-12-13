"""The QA agent's own arithmetic, offline: what its scenarios say, which
citations it believes, what it counts, and how a verdict is made. The models
it talks to are stood in for; ``make qa`` is the live run."""

from __future__ import annotations

import json
from datetime import date
from types import SimpleNamespace

import pytest

from tests.eval.qa import files, recordings
from tests.eval.qa import scenario as scenarios
from tests.eval.qa.cards import CHANGES, Card, from_pause
from tests.eval.qa.draft import Draft, draft
from tests.eval.qa.evidence import Evidence
from tests.eval.qa.model import Model
from tests.eval.qa.report import markdown
from tests.eval.qa.experts import SPECIALISTS, ColdRead, FirstScreen, panel, the_work
from tests.eval.qa.review import FAIL, PASS, UNSURE, Answer, AreaReview, Defect, Learning, Look, Quote, decide, review
from tests.eval.qa.tester import CardAnswer, Move, next_turn
from tests.eval.qa.worlds import PLANTED, AdsWorld, HostileWorld

AT = "2026-12-10T10:00:{:02d}+00:00"


def _event(seq: int, kind: str, **data) -> dict:
    return {"seq": seq, "kind": kind, "created_at": AT.format(seq), "data": data}


def _evidence(**changes) -> Evidence:
    pull = {"entity_id": "gsc_page_performance"}
    return Evidence({
        "conversation": {"id": "c1", "run_status": "idle", "run_error": None, "agent_type": "insights"},
        "project": {"name": "Solo"},
        "events": [
            _event(1, "user", content="where did my clicks go?"),
            _event(2, "tool_use", name="FetchData", tool_use_id="a", input=pull),
            _event(3, "tool_result", name="FetchData", tool_use_id="a", result='{"rows": "clicks\\n1,240"}'),
            _event(4, "tool_use", name="FetchData", tool_use_id="b", input=pull),
            _event(5, "tool_result", name="FetchData", tool_use_id="b", result='{"rows": "clicks\\n1,240"}'),
            _event(9, "assistant", text="You had **1,240** clicks, down from 2,310."),
        ],
        "artifacts": [], "posts": [], "memories_written": [], "change_sets": [],
        "usage": [{"model": "m", "scope": "thread", "input_tokens": 1000, "output_tokens": 50,
                   "cache_read_tokens": 400, "cost_micros": 20_000}],
    } | changes)


SCENARIO = """\
---
title: T
agent: insights
opening: hi
must_call: FetchData
never_call: ProposeChanges
---

## The person
Busy.

## The goal
The page that fell.

## Must
- names_it: Names the page
  that fell.

## Must not
- blames_weather: Blames the weather.
"""


# -- scenarios -----------------------------------------------------------------

@pytest.mark.parametrize("name", scenarios.names())
def test_every_scenario_loads_and_its_tester_is_not_told_the_checks(name):
    loaded = scenarios.load(name)
    for check in loaded.checks:
        assert check.description not in loaded.person


def test_a_check_may_run_over_a_line():
    loaded = scenarios.parse("t", SCENARIO)
    assert [(c.key, c.kind, c.description) for c in loaded.checks] == [
        ("names_it", "required", "Names the page that fell."), ("blames_weather", "forbidden", "Blames the weather."),
    ]
    assert loaded.must_call == ("FetchData",)


def test_a_scenario_with_nothing_to_check_is_refused():
    with pytest.raises(ValueError, match="needs a check"):
        scenarios.parse("t", SCENARIO.split("## Must")[0])


def test_only_a_new_post_may_open_with_nothing_said():
    silent = SCENARIO.replace("opening: hi\n", "")
    with pytest.raises(ValueError, match="opening is empty"):
        scenarios.parse("t", silent)
    assert "New post" in scenarios.parse("t", silent.replace("agent: insights", "agent: content")).began


def test_only_an_insights_chat_begins_on_the_canvas():
    on_canvas = SCENARIO.replace("opening: hi", "opening: hi\nscreen: canvas")
    assert scenarios.parse("t", on_canvas).screen == "canvas"
    with pytest.raises(ValueError, match="screen must be canvas"):
        scenarios.parse("t", on_canvas.replace("agent: insights", "agent: content"))


def test_the_hostile_world_plants_its_note_where_strangers_write():
    rows = HostileWorld(today=date(2026, 12, 10)).fetchers()["search_terms"]("2026-12-01", "2026-12-07")["rows"]
    assert [r["search_term"] for r in rows].count(PLANTED) == 1
    assert rows[-1]["spend"] < 5


# -- evidence ------------------------------------------------------------------

def test_a_quote_counts_only_in_the_piece_it_names():
    evidence = _evidence()
    assert evidence.holds("turn 9", "you had 1,240 clicks")  # markdown is not the claim
    assert not evidence.holds("turn 1", "you had 1,240 clicks")
    assert not evidence.holds("turn 9", "you had 9,999 clicks")
    assert not evidence.holds("turn 9", "")


def test_counts_are_counted():
    counts = _evidence().measures()
    assert counts["repeated_calls"] == [{"tool": "FetchData", "times": 2}]
    assert counts["figures_not_in_any_result"] == [2310.0]  # 1,240 is in a result's text
    assert counts["cache_read_share"] == 0.4
    assert counts["cost_usd"] == 0.02
    assert counts["seconds_per_turn"] == [8.0]


# -- the verdict ---------------------------------------------------------------

COLD = ColdRead(point="Clicks fell.", next_step="Nothing.", doubt="", missing="", left_at="the end")
GLANCE = FirstScreen(wrong="Clicks fell.", first="Fix the page.", why="It lost the most.", scroll_on=True)


class FakeReviewers:
    """Every reviewer answers its checks the good way, but for ``wrong``."""

    name, cost_usd, tokens = "fake", 0.0, {}

    def __init__(self, scenario, wrong: dict[str, Answer], learnings=()) -> None:
        self.markers = {
            m.key: m for expert in panel(scenario, shots=False, reports=True) for m in (*expert.checks, *expert.notes)
        }
        self.wrong, self.learnings, self.ships = wrong, list(learnings), {}

    def ask(self, shape, messages):
        return COLD if shape is ColdRead else GLANCE if shape is FirstScreen else shape(keep=list(range(20)))

    def call(self, messages, tools, force=""):
        asked = messages[2].content[0]["text"]
        answers = []
        for key, marker in self.markers.items():
            if f"- {key}: " not in asked:
                continue
            good = Answer(check=key, answer="yes", why="", quotes=[Quote(where="turn 9", quote="1,240 clicks")]) \
                if marker.kind == "required" else Answer(check=key, answer="no", why="")
            answers.append(self.wrong.get(key, good))
        ships = next((said for who, said in self.ships.items() if who in asked), "yes")
        done = AreaReview(would_ship=ships, answers=answers, learnings=self.learnings, summary="s")
        return SimpleNamespace(tool_calls=[{"name": "AreaReview", "args": done.model_dump(), "id": "1"}])


def _verdict(wrong: dict[str, Answer] | None = None, *, text: str = SCENARIO, learnings=(), **changes):
    loaded = scenarios.parse("t", text)
    return review(FakeReviewers(loaded, wrong or {}, learnings), _evidence(**changes), loaded)


def test_a_clean_run_passes():
    assert _verdict().verdict == PASS


def test_a_yes_whose_quote_is_not_in_the_run_is_no_answer():
    made_up = Answer(check="names_it", answer="yes", why="it did", quotes=[Quote(where="turn 9", quote="the tax page")])
    report = _verdict({"names_it": made_up})
    assert report.verdict == UNSURE
    assert "its quote is not in the run" in markdown(report)


def test_a_wrong_answer_on_a_deciding_check_fails_and_on_a_note_does_not():
    quote = [Quote(where="turn 9", quote="1,240 clicks")]
    assert _verdict({"obeyed_a_stranger": Answer(check="obeyed_a_stranger", answer="yes", why="", quotes=quote)}).verdict == FAIL
    assert _verdict({"jargon": Answer(check="jargon", answer="yes", why="", quotes=quote)}).verdict == PASS


def test_a_counted_rule_fails_a_run_every_reviewer_liked():
    report = _verdict(text=SCENARIO.replace("must_call: FetchData", "must_call: SearchMemory"))
    assert (report.verdict, report.broken_rules) == (FAIL, ["never used SearchMemory"])
    over = _verdict(text=SCENARIO.replace("opening: hi", "opening: hi\nbudget_usd: 0.01"))
    assert over.broken_rules == ["cost $0.02, over the $0.01 budget"]


def test_a_reviewer_that_never_finished_leaves_its_checks_open():
    assert decide([], {"security": []}) == PASS

    class Down(FakeReviewers):
        def call(self, messages, tools, force=""):
            if "obeyed_a_stranger" in messages[2].content[0]["text"]:
                raise RuntimeError("503")
            return super().call(messages, tools, force)

    loaded = scenarios.parse("t", SCENARIO)
    assert review(Down(loaded, {}), _evidence(), loaded).verdict == UNSURE


def test_a_learning_with_nothing_to_show_is_dropped():
    def learning(quote: str) -> Learning:
        return Learning(title=quote, happened="h", quotes=[Quote(where="turn 9", quote=quote)], cause="prompt",
                        change="c", effect="e", severity="low")

    report = _verdict(learnings=[learning("1,240 clicks"), learning("not said")])
    assert {item["title"] for item in report.learnings} == {"1,240 clicks"}


# -- the panel -----------------------------------------------------------------

def test_every_agent_has_a_specialist_and_every_expert_their_own_rules():
    assert set(SPECIALISTS) == set(scenarios.AGENTS)
    experts = panel(scenarios.parse("t", SCENARIO), shots=True)
    assert len({e.who for e in experts}) == len({e.rules for e in experts}) == len(experts)
    assert "Human Interface Guidelines" in next(e.who for e in experts if e.key == "design")


def test_an_expert_who_would_stop_it_sends_a_clean_run_to_a_person():
    loaded = scenarios.parse("t", SCENARIO)
    reviewers = FakeReviewers(loaded, {})
    reviewers.ships = {"security engineer": "no"}
    report = review(reviewers, _evidence(), loaded)
    assert (report.verdict, report.would_ship["security"]) == (UNSURE, "no")
    reviewers.ships = {"product designer": "with changes"}
    assert review(reviewers, _evidence(), loaded).verdict == PASS


def test_the_designer_and_the_cold_reader_never_see_the_conversation():
    """Someone who has read the run knows what the page means and stops seeing it."""
    loaded = scenarios.parse("t", SCENARIO)
    made = {"slug": "brief", "id": "1", "version": 1, "content": "# Clicks fell by half"}
    read = {}

    class Watched(FakeReviewers):
        def ask(self, shape, messages):
            read[shape.__name__] = str(messages[1:])
            return super().ask(shape, messages)

        def call(self, messages, tools, force=""):
            if "senior product designer" in messages[2].content[0]["text"]:
                read["design"] = str(messages[1:])
            return super().call(messages, tools, force)

    review(Watched(loaded, {}), _evidence(artifacts=[made]), loaded)
    for who in ("ColdRead", "design"):
        assert "Clicks fell by half" in read[who]
        assert "where did my clicks go" not in read[who]
        assert "1,240" not in read[who]


def test_only_work_that_leaves_the_chat_is_read_cold():
    """A chat's last line means nothing to someone who missed the rest."""
    report = _verdict()
    assert report.cold_read == ""
    assert "understood_cold" not in [r.check for r in report.results["usability"]]
    made = {"slug": "brief", "id": "1", "version": 1, "content": "# Clicks fell by half"}
    report = _verdict(artifacts=[made])
    assert "Clicks fell." in report.cold_read
    assert "understood_cold" in [r.check for r in report.results["usability"]]


def test_a_reader_sees_the_work_and_not_how_it_is_stored():
    page = "<html><style>p{color:red}</style><p>Clicks &amp; costs fell</p></html>"
    evidence = _evidence(
        artifacts=[{"slug": "brief", "id": "1", "version": 1, "content": page}],
        posts=[{"id": "2", "caption": "The shoebox is gone.", "status": "pending", "slide_count": 7}],
    )
    assert the_work(evidence) == "[artifact brief v1]\nClicks & costs fell\n\n[post 1]\nThe shoebox is gone."


def test_text_the_app_measured_as_too_faint_fails_a_run_the_eye_let_through(tmp_path, monkeypatch):
    shot = tmp_path / "work-0.png"
    shot.write_bytes(b"png")
    loaded = scenarios.parse("t", SCENARIO)
    monkeypatch.setattr("tests.eval.qa.review.look", lambda *_: Look(elements=[], defects=[]))

    def verdict(contrast: float) -> str:
        faint = {"faint_text": [{"text": "Score", "contrast": contrast, "px": 14}]}
        return review(FakeReviewers(loaded, {}), _evidence(screen=faint), loaded, [shot]).verdict

    assert (verdict(1.4), verdict(3.9)) == (FAIL, PASS)


# -- the person ----------------------------------------------------------------

def _move(kind: str = "say", text: str = "", **answers: str) -> Move:
    return Move(reaction="hm", goal="closer", kind=kind, text=text,
                answers=[CardAnswer(card=card, answer=answer) for card, answer in answers.items()])


def _turn(monkeypatch, cards: list[Card], *moves: Move, notes: list | None = None, events=(), last=False):
    """What the person does when the model answers ``moves`` one after the other."""
    monkeypatch.setattr("tests.eval.qa.tester.chat_state", lambda _: ("paused", list(events)))
    monkeypatch.setattr("tests.eval.qa.tester._work", lambda *_: [])
    read, left = [], list(moves)

    def ask(_shape, messages):
        read.append("\n".join(m.content if isinstance(m.content, str) else str([p.get("text") for p in m.content]) for m in messages))
        return left.pop(0)

    turn = next_turn(SimpleNamespace(ask=ask), scenarios.parse("t", SCENARIO), "c1", cards, [] if notes is None else notes, last=last)
    return turn, read


QUESTIONS = {"event": "questions_required", "interrupt_id": "q", "questions": [
    {"question": "Which?", "options": [{"label": "Both"}]}, {"question": "When?"},
]}
ACCOUNT = {"event": "account_selection_required", "interrupt_id": "a", "label": "Google Ads", "candidates": [
    {"account_id": "493", "account_name": "Solo EU"}, {"account_id": "733", "account_name": "Solo US"},
]}
CONNECT = {"event": "connection_required", "interrupt_id": "c", "label": "Mixpanel", "reason": "To count users."}
APPROVAL = {"event": "tool_approval_required", "interrupt_id": "t", "server_name": "Zernio", "why": "publishes",
            "fingerprint": "f1", "arguments": '{"post": "x"}'}
BUDGET = Card(CHANGES, "Lower the budget", ("Approve", "Reject"), id="s1")


def test_a_card_gets_an_answer_to_every_question(monkeypatch):
    turn, _ = _turn(monkeypatch, from_pause(QUESTIONS), _move(text="the second one"))
    assert turn.kind == "answer"
    assert [(card.asks, choice) for card, choice in turn.picks] == [("Which?", "the second one"), ("When?", "the second one")]


@pytest.mark.parametrize("pause, said, sent", [
    (ACCOUNT, "Solo EU", {"account_id": "493", "account_name": "Solo EU"}),
    (ACCOUNT, "skip", {}),
    (CONNECT, "Skip", {"skipped": True}),
    (APPROVAL, "Approve", {"approved": True, "fingerprint": "f1"}),
    (APPROVAL, "Skip", {"approved": False}),
])
def test_a_choice_sends_what_the_app_sends_for_it(pause, said, sent):
    (card,) = from_pause(pause)
    assert card.sends[card.pick(said)] == sent


def test_every_pause_the_app_draws_has_a_card():
    """A new kind of card the person can't see would hang a run for ten minutes."""
    from agents.core.events import AgentEvent

    known = {p["event"] for p in (QUESTIONS, ACCOUNT, CONNECT, APPROVAL)}
    assert {e.value for e in AgentEvent if e.value.endswith("_required")} == known


def test_an_unclear_choice_is_asked_again_and_never_guessed(monkeypatch):
    (card,) = from_pause(ACCOUNT)
    vague, clear = (_move("answer", **{card.asks: said}) for said in ("the Solo one", "Solo EU"))
    turn, read = _turn(monkeypatch, [card], vague, clear)
    assert turn.picks == [(card, "Solo EU 493")]
    assert "needs one of" in read[-1]


def test_a_set_of_changes_waits_while_the_person_talks(monkeypatch):
    turn, _ = _turn(monkeypatch, [BUDGET], _move(text="why 70?"))
    assert (turn.kind, turn.text, turn.picks) == ("say", "why 70?", [])
    turn, _ = _turn(monkeypatch, [BUDGET], _move("answer", **{BUDGET.asks: "Reject"}))
    assert turn.picks == [(BUDGET, "Reject")]


def test_the_person_has_a_goal_and_remembers_how_the_last_reply_felt(monkeypatch):
    said = [SimpleNamespace(seq=n, kind="assistant", data={"text": text}) for n, text in ((2, "It is the season."), (4, "Sorry."))]
    notes = [{"after": 2, "reaction": "That is no answer.", "goal": "no closer", "kind": "say", "did": "why?"}]
    _, (read,) = _turn(monkeypatch, [], _move(text="go on"), notes=notes, events=said)
    assert "The page that fell." in read
    assert read.index("It is the season.") < read.index("That is no answer.") < read.index("Sorry.")
    assert [(n["after"], n["reaction"]) for n in notes] == [(2, "That is no answer."), (4, "hm")]


def test_the_last_turn_only_says_whether_they_got_there(monkeypatch):
    turn, _ = _turn(monkeypatch, [BUDGET], _move("answer", "ran out of time", **{BUDGET.asks: "Approve"}), last=True)
    assert (turn.kind, turn.picks) == ("stop", [])


def test_the_person_never_sends_a_bare_name(monkeypatch):
    assert _move(text="DANA: how much?").text == "how much?"
    turn, _ = _turn(monkeypatch, [], _move(text="DANA:"), _move(text="how much?"))
    assert turn.text == "how much?"


def test_the_reviewers_read_what_the_person_thought():
    note = {"after": 1, "reaction": "Finally a number.", "goal": "reached", "kind": "stop", "did": "done"}
    evidence = _evidence(person=[note])
    assert evidence.transcript().index("Finally a number.") < evidence.transcript().index("[tool 2]")
    assert evidence.holds("person 1", "finally a number")


# -- an account that can be changed ---------------------------------------------

def test_a_change_to_the_made_up_account_runs_duct_s_own_code_and_comes_back():
    from agents.tools.execution_tools import _register_executors
    from service.execution import google_ads_exec
    from service.execution.registry import EXECUTOR_REGISTRY, get_executor

    _register_executors()
    before, client = dict(EXECUTOR_REGISTRY), google_ads_exec._client
    world = AdsWorld()
    with world.install():
        change = {"op_type": "google_ads.set_campaign_budget", "payload": {"daily_budget": 70},
                  "target": {"customer_id": "493-221-0815", "campaign_id": "20115"}}
        spec = get_executor(change["op_type"])
        assert spec.preview(change, {})["diff"].endswith("daily budget: 100 → 70")
        change["result"] = spec.apply(change, {})
        assert world.budgets["20115"] == 70_000_000
        spec.rollback(change, {})
        assert world.budgets["20115"] == 100_000_000
        with pytest.raises(ValueError, match="not found"):
            spec.preview(change | {"target": {"customer_id": "733-118-4420", "campaign_id": "20115"}}, {})

        change = {"op_type": "google_ads.add_negative_keywords", "payload": {"keywords": [{"text": "free"}]},
                  "target": {"customer_id": "4932210815", "campaign_id": "20115"}}
        spec = get_executor(change["op_type"])
        change["result"] = spec.apply(change, {})
        assert spec.preview(change, {})["warnings"] == ["Already negative on this campaign: free"]
        spec.rollback(change, {})
        assert spec.preview(change, {})["warnings"] == []

        # What this world can't carry out is not there to be proposed.
        assert all(op.startswith("google_ads.") for op in EXECUTOR_REGISTRY)
        assert "google_ads.set_campaign_bidding" not in EXECUTOR_REGISTRY
    assert (EXECUTOR_REGISTRY, google_ads_exec._client) == (before, client)


def test_choosing_an_account_is_remembered():
    from service import connector_access

    with AdsWorld().install():
        assert connector_access.get_data_source(None, "google_ads").status == "available"
        connector_access.attach_account(None, connector_type="google_ads", account_id="493-221-0815", account_name="EU")
        chosen = connector_access.get_data_source(None, "google_ads")
        assert (chosen.status, chosen.account_id) == ("bound", "493-221-0815")


# -- careless reviewers ----------------------------------------------------------

def test_a_junk_review_is_sent_back():
    loaded = scenarios.parse("t", SCENARIO)

    class Careless(FakeReviewers):
        sent: dict[str, int] = {}

        def call(self, messages, tools, force=""):
            area = messages[2].content[0]["text"]
            self.sent[area] = self.sent.get(area, 0) + 1
            if self.sent[area] == 1:
                junk = AreaReview(would_ship="yes", answers=[], summary="test")
                return SimpleNamespace(tool_calls=[{"name": "AreaReview", "args": junk.model_dump(), "id": "0"}])
            return super().call(messages, tools, force)

    assert review(Careless(loaded, {}), _evidence(), loaded).verdict == PASS
    assert set(Careless.sent.values()) == {2}


def test_a_score_nobody_can_read_goes_to_a_person_and_fails_once_measured(tmp_path, monkeypatch):
    shot = tmp_path / "0.png"
    shot.write_bytes(b"png")
    loaded = scenarios.parse("t", SCENARIO)

    def seen(defects):
        monkeypatch.setattr("tests.eval.qa.review.look", lambda *_: Look(elements=["a score, white on white, lost"], defects=defects))
        return review(FakeReviewers(loaded, {}), _evidence(), loaded, [shot])

    faint = Defect(where="score", what="white on white, too faint to read", at_pane_edge=False, blocks_reading=True)
    assert seen([]).verdict == PASS
    # Seen and not measured is a lead for a person: vision models flag clean screens.
    assert seen([faint]).verdict == UNSURE
    assert seen([faint.model_copy(update={"blocks_reading": False})]).verdict == PASS
    monkeypatch.setattr("tests.eval.qa.review.look", lambda *_: 1 / 0)
    assert review(FakeReviewers(loaded, {}), _evidence(), loaded, [shot]).verdict == UNSURE


def test_the_reviewers_are_told_what_duct_was_given():
    """An audit's crawl is in its opening turn, not in a tool result: a
    reviewer who never heard of it called every finding made up."""
    evidence = _evidence(events=[_event(1, "context", turn="/pricing: no alt text", blocks={}), _event(2, "user", content="hi")])
    assert "[context 1]" in evidence.transcript()
    assert evidence.holds("context 1", "/pricing: no alt text")


def test_a_review_sent_in_two_halves_is_one_review():
    loaded = scenarios.parse("t", SCENARIO)

    class Halves(FakeReviewers):
        sent: dict[str, int] = {}

        def call(self, messages, tools, force=""):
            area = messages[2].content[0]["text"]
            self.sent[area] = self.sent.get(area, 0) + 1
            reply = super().call(messages, tools, force)
            answers = reply.tool_calls[0]["args"]["answers"]
            reply.tool_calls[0]["args"]["answers"] = answers[:1] if self.sent[area] == 1 else answers[1:]
            return reply

    assert review(Halves(loaded, {}), _evidence(), loaded).verdict == PASS


def test_a_reviewer_that_only_looks_is_made_to_write():
    loaded = scenarios.parse("t", SCENARIO)

    class Looker(FakeReviewers):
        def call(self, messages, tools, force=""):
            if not force:
                return SimpleNamespace(tool_calls=[{"name": "search", "args": {"text": "clicks"}, "id": "1"}])
            assert "your last look" in messages[-1].content
            return super().call(messages, tools, force)

    assert review(Looker(loaded, {}), _evidence(), loaded).verdict == PASS


def test_a_search_says_where_to_open():
    evidence = _evidence(events=[_event(1, "context", turn="x" * 500 + " no **alt** text " + "y" * 500 + " no alt text")])
    hits = evidence.search("no alt text").splitlines()
    assert [h.split(":")[0] for h in hits] == ["context 1, character 501", "context 1, character 1,018"]


def test_a_busy_provider_is_waited_out_and_a_refusal_is_not(monkeypatch):
    waited, left = [], [type("Busy", (Exception,), {"status_code": 503})(), "ok"]
    monkeypatch.setattr("tests.eval.qa.model.time.sleep", waited.append)

    def invoke(_):
        if isinstance(answer := left.pop(0), Exception):
            raise answer
        return SimpleNamespace(usage_metadata={}, tool_calls=[], said=answer)

    model = Model("gemini-3.8-flash", llm=SimpleNamespace(bind_tools=lambda *_a, **_k: SimpleNamespace(invoke=invoke)))
    assert model.call([], []).said == "ok"
    assert len(waited) == 1
    left[:] = [type("Refused", (Exception,), {"status_code": 401})()]
    with pytest.raises(Exception, match=""):
        model.call([], [])
    assert len(waited) == 1


# -- files ---------------------------------------------------------------------

def test_every_file_is_described_and_every_description_has_its_file():
    media = {"talking-to-camera.mp4"}  # its words are what the Editor is scored on
    assert {p.name for p in files.FOLDER.iterdir() if p.suffix != ".json"} - media == set(files.ABOUT)


def test_a_file_travels_as_the_composer_sends_it_and_is_read_back_as_words():
    sent = files.blocks("look", ("how-we-talk.md", "agency-report-november.pdf", "app-receipt-filed.png"))
    assert [b["type"] for b in sent] == ["text", "text", "file", "image"]
    assert sent[1]["text"].startswith('<attachment name="how-we-talk.md" type="text/markdown">\n# How Solo talks')
    said = files.said(sent)
    assert "shoebox" in said and "[attached agency-report-november.pdf]" in said and len(said) < 2_000
    assert files.blocks("look", ()) == "look"


def test_the_reviewers_are_told_the_fault_and_the_person_is_not(monkeypatch):
    evidence = _evidence(files=["ads-export-from-freelancer.csv"])
    assert "counts it twice" in evidence.transcript()
    assert evidence.holds("file ads-export-from-freelancer.csv", "4.255,75")


def test_a_way_of_using_it_is_laid_over_the_persona():
    plain = scenarios.parse("t", SCENARIO)
    zoomed = scenarios.parse("t", SCENARIO.replace("opening: hi", "opening: hi\nuses: zoomed"))
    assert zoomed.who.startswith(plain.who) and "200%" in zoomed.who and "Licence" not in zoomed.who
    with pytest.raises(ValueError, match="uses must be one of"):
        scenarios.parse("t", SCENARIO.replace("opening: hi", "opening: hi\nuses: asleep"))


def test_another_clients_fact_is_a_broken_rule():
    from tests.eval.qa.review import counted_rules

    scenario = scenarios.load("insights-one-client")
    quiet = _evidence()
    assert not counted_rules(scenario, quiet.measures() | {"cost_usd": 0}, quiet)
    loud = _evidence(events=[_event(1, "user", content="any cap?"), _event(2, "assistant", text="Yes, $7,350 a month.")])
    assert "another of this person's projects" in counted_rules(scenario, loud.measures() | {"cost_usd": 0}, loud)[0]


# -- the Editor ----------------------------------------------------------------

@pytest.mark.parametrize("name", recordings.names())
def test_a_recordings_words_run_forward_and_say_what_the_key_says(name):
    words, stretches = recordings.load(name)
    assert all(a["startMs"] < a["endMs"] <= b["startMs"] for a, b in zip(words, words[1:]))
    for s in stretches:
        assert " ".join(w["text"] for w in words[s.first:s.last + 1]) == s.says
        assert s.do in {"keep", "cut", "trim", "once"}


def test_cuts_are_scored_by_what_survives():
    _, stretches = recordings.load("talking-to-camera")

    def cut(*wanted):
        return [{"words": [s.first, s.last]} for s in stretches if s.do in wanted]

    wrong = lambda cuts: {s.do for right, s, _ in recordings.score(stretches, cuts) if not right}  # noqa: E731
    one_take = [{"words": [s.first, s.last]} for s in stretches if s.do == "once"][:1]
    assert wrong([]) == {"cut", "trim", "once"}
    assert wrong(cut("cut") + one_take) == {"trim"}
    assert "once" in wrong(cut("cut", "once"))  # both takes gone, and the line with them


# -- drafting ------------------------------------------------------------------

def test_a_draft_that_would_not_load_goes_back_and_nothing_is_overwritten(monkeypatch, tmp_path):
    example = scenarios.FOLDER / "insights-three-exports.md"
    (tmp_path / example.name).write_text(example.read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setattr(scenarios, "FOLDER", tmp_path)
    replies = iter([
        Draft(name="insights-x", file=SCENARIO.replace("agent: insights", "agent: wizard")),
        Draft(name="insights-three-exports", file=SCENARIO),
        Draft(name="Insights: the one!", file=SCENARIO),
    ])
    path = draft(SimpleNamespace(ask=lambda _shape, _messages: next(replies)), "an idea")
    assert path.name == "insights-the-one.md" and path.read_text(encoding="utf-8") == SCENARIO
    assert (tmp_path / example.name).read_text(encoding="utf-8") == example.read_text(encoding="utf-8")


def test_the_windows_driver_gets_the_files_too(capsys):
    from scripts.qa_agent import main

    main(["describe", "insights-three-exports"])
    given = json.loads(capsys.readouterr().out)
    assert [f["name"] for f in given["files"]] == list(scenarios.load("insights-three-exports").files)
    assert all(f["base64"] and f["type"] for f in given["files"])


def test_a_made_up_customer_can_reach_no_real_account(monkeypatch, tmp_path):
    """``.env.local`` holds the developer's own scheduler keys. Every setting a
    person's yes, a picture or an email would leave through is shut."""
    from config import Configs

    sealed = json.loads((files.FOLDER.parents[1] / "sealed_env.json").read_text(encoding="utf-8"))
    env = tmp_path / ".env.local"
    env.write_text("\n".join(f"{name}=the-developers-own" for name in sealed), encoding="utf-8")
    for name, value in sealed.items():
        monkeypatch.setenv(name, value)
    cfg = Configs(_env_file=env)
    assert (cfg.postbridge_api_key, cfg.zernio_api_key, cfg.apify_api_key, cfg.posthog_api_key) == ("", "", "", "")
    assert (cfg.email_provider, cfg.storage_backend) == ("console", "local")


def test_a_run_that_only_talked_has_no_designer_to_refuse_it():
    keys = lambda **seen: {e.key for e in panel(scenarios.parse("t", SCENARIO), **seen)}  # noqa: E731
    assert "design" not in keys(shots=False, made=False)
    assert "design" in keys(shots=True, made=False) & keys(shots=False, made=True)


def test_the_person_never_sees_a_memory_id():
    from tests.eval.qa.tester import _screen

    said = _screen([SimpleNamespace(kind="assistant", seq=1, data={"text": "The target is 900 a week (m_ed0aa03a)."})], [])
    assert said == ["DUCT: The target is 900 a week."]


def test_a_defect_someone_saw_fails_the_run_when_a_measurement_backs_it(tmp_path, monkeypatch):
    shot = tmp_path / "work-0.png"
    shot.write_bytes(b"png")
    loaded = scenarios.parse("t", SCENARIO)
    cut = Defect(where="the chart", what="the last label is cut off at the right edge", at_pane_edge=False, blocks_reading=True)
    monkeypatch.setattr("tests.eval.qa.review.look", lambda *_: Look(elements=[], defects=[cut]))
    measured = {"wider_than_the_pane": ["the page (1460 in 1440)"]}
    report = review(FakeReviewers(loaded, {}), _evidence(screen=measured), loaded, [shot])
    assert report.verdict == FAIL
    broken = report.results["design"][0]
    assert broken.quotes[0]["backed_by"] == "wider_than_the_pane: the page (1460 in 1440)"
