import { describe, expect, it } from "vitest";
import { Notice, Row } from "../agentSession";
import {
  FOLD_MIN,
  arrangeTranscript,
  burstFacts,
  isFailure,
  namedSteps,
  plainLine,
  verifyTally,
} from "../transcript";

const WINDOW = { date_from: "2026-09-08", date_to: "2026-09-14" };
const pull = (id, source, extra = {}) => ({ id, kind: "data", status: "success", title: `${source}_x`, source, meta: { ...WINDOW }, ...extra });
const row = (activity) => ({ role: Row.ACTIVITY, activity });

describe("arrangeTranscript", () => {
  const ads = pull("1", "google_ads");
  const ga = pull("2", "ga4");
  const messages = [
    { role: Row.USER, text: "Why are signups down?" },
    { role: Row.MEMORY_RECALL, memories: [{ id: "m1", title: "Target CPA" }] },
    row(ads),
    row(ga),
    { role: Row.ASSISTANT, text: "Here is what it says." },
    row(pull("3", "stripe")),
  ];

  it("makes one burst of a run of recall and activity rows, and leaves the rest alone", () => {
    const out = arrangeTranscript(messages);
    expect(out).toHaveLength(4);
    expect(out[0]).toBe(messages[0]);
    expect(out[1].burst).toBe(true);
    expect(out[1].entries.map((e) => e.id)).toEqual(["recall-1", "1", "2"]);
    expect(out[1].entries[0].recall).toEqual(messages[1].memories);
    expect(out[3].entries.map((e) => e.id)).toEqual(["3"]);
  });

  it("keeps the last burst of a running turn open, and settles every burst once the run stops", () => {
    const live = arrangeTranscript(messages, { working: true });
    expect([live[1].settled, live[3].settled]).toEqual([true, false]);
    const done = arrangeTranscript(messages, { working: false });
    expect([done[1].settled, done[3].settled]).toEqual([true, true]);
  });

  it("hands back the same entry objects on every pass, so a burst's memo holds while a reply streams", () => {
    const first = arrangeTranscript(messages);
    const second = arrangeTranscript(messages);
    first[1].entries.forEach((entry, i) => expect(second[1].entries[i]).toBe(entry));
    expect(second[2]).toBe(messages[4]);
  });

  it("moves a finished reasoning into the burst before its reply, and says so on the reply", () => {
    const reply = { role: Row.ASSISTANT, text: "Sessions are flat.", thinking: "Compare like with like.", thinkingStartedAt: 1000, thinkingEndedAt: 7000 };
    const out = arrangeTranscript([row(ads), row(ga), reply]);
    expect(out[0].reasoning).toEqual({ text: "Compare like with like.", startedAt: 1000, endedAt: 7000 });
    expect(out[1].reasoningShown).toBe(true);
    expect(out[1].text).toBe(reply.text);
    // One copy per row, for the reply's memo.
    expect(arrangeTranscript([row(ads), row(ga), reply])[1]).toBe(out[1]);
  });

  it("leaves reasoning with its reply while it is still being thought", () => {
    const thinking = { role: Row.ASSISTANT, text: "", thinking: "Compare", streaming: true, thinkingStartedAt: 1000 };
    const out = arrangeTranscript([row(ads), row(ga), thinking], { working: true });
    expect(out[0].reasoning).toBeNull();
    expect(out[1]).toBe(thinking);
  });

  it("folds a pull that stopped for an account into the pull that followed", () => {
    const waited = pull("w", "ga4", { status: "error", reason: "needs_account", error: "Call SelectAccount first, then fetch again." });
    const [burst] = arrangeTranscript([row(ads), row(waited), row(ga)]);
    expect(burst.entries.map((e) => e.id)).toEqual(["1", "2"]);
    expect(burst.entries[1].meta.account_step).toBe(true);
    expect(ga.meta.account_step).toBeUndefined();
    // The same merged row each pass.
    expect(arrangeTranscript([row(ads), row(waited), row(ga)])[0].entries[1]).toBe(burst.entries[1]);
  });

  it("keeps a pull still waiting on an account, which nothing followed", () => {
    const waited = pull("w", "ga4", { status: "error", reason: "needs_account" });
    const [burst] = arrangeTranscript([row(ads), row(waited)]);
    expect(burst.entries.map((e) => e.id)).toEqual(["1", "w"]);
    expect(isFailure(waited)).toBe(false);
  });
});

describe("burstFacts", () => {
  it("names each source once, the window they share, and what failed", () => {
    const facts = burstFacts([
      { id: "recall-0", recall: [{}] },
      pull("1", "google_ads"),
      pull("2", "ga4"),
      pull("3", "ga4"),
      pull("4", "gsc", { status: "error", reason: "reauth_required" }),
    ]);
    expect(facts.sources).toEqual(["google_ads", "ga4"]);
    expect(facts.window).toEqual({ from: "2026-09-08", to: "2026-09-14" });
    expect(facts.failed).toBe(1);
    expect(facts.steps).toBe(5);
  });

  it("gives no window when the pulls disagree about it", () => {
    const facts = burstFacts([pull("1", "google_ads"), pull("2", "ga4", { meta: { date_from: "2026-08-01", date_to: "2026-08-31" } })]);
    expect(facts.window).toBeNull();
  });

  it("does not count a skip or a wait for an account as a failure", () => {
    const facts = burstFacts([
      pull("1", "ga4", { status: "error", reason: "needs_account" }),
      { id: "2", kind: "connected_tool", status: "error", reason: "skipped", meta: {} },
    ]);
    expect(facts.failed).toBe(0);
  });

  it("reads the verifier's count off its report", () => {
    const report = "**Trust these numbers**\n- Signups: 812\n- MRR: €18,400\n\n**Could not verify**\n- Churn: Stripe not connected";
    const facts = burstFacts([pull("1", "ga4"), { id: "v", kind: "subagent", status: "success", title: "verify", meta: { report } }]);
    expect(facts.tally).toEqual({ matched: 2, unchecked: 1 });
  });
});

describe("verifyTally", () => {
  it("counts the two lists the verifier's prompt asks for, however they are marked up", () => {
    expect(verifyTally("## Trust these numbers\n1. Signups: 812\n2. MRR: €18,400\n\n## Could not verify\n* None")).toEqual({ matched: 2, unchecked: 0 });
    expect(verifyTally("- **Trust these numbers**:\n  - Signups: 812\n- **Could not verify**:\n  - Churn\n  - 2 further checks need Stripe")).toEqual({ matched: 1, unchecked: 2 });
  });

  it("is null for a report with no list to count, so the row falls back to its words", () => {
    expect(verifyTally("Checked 9 figures. Two were stated without their window; both corrected.")).toBeNull();
    expect(verifyTally("")).toBeNull();
  });
});

describe("plainLine", () => {
  it("is the first line of substance with the markdown taken off", () => {
    expect(plainLine("### Verification\n**CPA, PMax · Freelancers:** €19.40, matches Google Ads")).toBe("CPA, PMax · Freelancers: €19.40, matches Google Ads");
    expect(plainLine("- `ga4_landing_pages` has 842 rows")).toBe("ga4_landing_pages has 842 rows");
    expect(plainLine("### Only a heading")).toBe("Only a heading");
    expect(plainLine(null)).toBe("");
  });
});

describe("the fold threshold", () => {
  it("is two rows: one row is already one line", () => {
    expect(FOLD_MIN).toBe(2);
  });
});


describe("what Duct did mid-work rides in the burst", () => {
  const remembered = { role: Row.MEMORY_NOTE, memories: [{ memory_id: "m1", title: "GA4 is property 528408137" }] };
  const compacted = { role: Row.NOTICE, kind: Notice.COMPACTED, before: null, after: null, summary: "" };
  const switched = { role: Row.NOTICE, kind: Notice.MODEL, label: "Claude Opus 5.5" };
  const tool = (id, server, extra = {}) => ({ id, kind: "connected_tool", status: "success", title: "exec", source: server, subtitle: server === "posthog" ? "PostHog" : "OpenSEO", meta: {}, ...extra });

  it("joins two runs of work a compaction cut apart, with the memory written after them", () => {
    const out = arrangeTranscript([
      { role: Row.USER, text: "Where is Duct with organic growth?" },
      row(tool("a", "openseo")),
      compacted,
      row(tool("b", "posthog")),
      remembered,
      { role: Row.NOTICE, kind: Notice.STOPPED, text: "Stopped" },
    ]);
    expect(out).toHaveLength(3);
    expect(out[1].entries.map((e) => e.id)).toEqual(["a", "note-2", "b", "note-4"]);
    expect(out[2].kind).toBe(Notice.STOPPED);
  });

  it("carries a model switch said before the work into it", () => {
    const out = arrangeTranscript([{ role: Row.USER, text: "Again" }, switched, row(pull("1", "ga4"))]);
    expect(out).toHaveLength(2);
    expect(out[1].entries[0].note).toBe(switched);
  });

  it("leaves a note with no work beside it as its own row", () => {
    const out = arrangeTranscript([{ role: Row.USER, text: "Hi" }, switched, { role: Row.ASSISTANT, text: "Hello" }]);
    expect(out[1]).toBe(switched);
  });

  it("says nothing of a model nothing has run on yet", () => {
    const to = (model, from) => ({ role: Row.NOTICE, kind: Notice.MODEL, label: model, model, from });
    const answer = { role: Row.ASSISTANT, text: "Done" };
    const asked = { role: Row.USER, text: "And now?" };
    const stopped = { role: Row.NOTICE, kind: Notice.STOPPED, text: "Stopped" };
    // Reopened on another model, with nothing asked since.
    expect(arrangeTranscript([answer, stopped, to("opus", "flash")])).toEqual([answer, stopped]);
    // Opened on one, then on another, then used: the last is the one that ran.
    expect(arrangeTranscript([answer, to("opus", "flash"), to("sol", "opus"), asked]).map((m) => m.model)).toEqual([undefined, "sol", undefined]);
    // There and back before anything ran is no switch.
    expect(arrangeTranscript([answer, to("opus", "flash"), to("flash", "opus"), asked])).toEqual([answer, asked]);
  });

  it("counts the memories and the model, and not the notes as steps", () => {
    const facts = burstFacts([tool("a", "openseo"), { id: "n", note: remembered }, { id: "m", note: switched }]);
    expect(facts).toMatchObject({ steps: 1, remembered: 1, model: "Claude Opus 5.5", tools: ["OpenSEO"] });
  });

  it("names each act once, a listing of tools once whatever server it listed", () => {
    const listing = (id, server) => tool(id, server, { meta: { listing: true } });
    const named = namedSteps([listing("1", "openseo"), listing("2", "posthog"), tool("3", "openseo"), tool("4", "openseo"), { id: "n", note: remembered }], 3);
    expect(named.map((e) => e.id)).toEqual(["1", "3"]);
  });
});
