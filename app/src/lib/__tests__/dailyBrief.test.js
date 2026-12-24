import { describe, expect, it } from "vitest";
import {
  ASK_MAX_CHARS, CHANNEL, CODE, MAX_FACTS, MAX_IDEAS, MAX_SOURCES, VIEW,
  doneTitle, draftRequest, failureLine, ideasOf, localDay, passedKey, passedOf, sourceLine, sourcesOf, viewOf, windowWords,
} from "../../shipped-apps/daily-brief/brief.jsx";
import { ASK_MAX_CHARS as HOST_ASK_MAX_CHARS, REFUSAL } from "../appHost.js";
import { DAILY_BRIEF } from "../__fixtures__/dailyBrief.mjs";

const idea = (n, extra = {}) => ({
  id: `0000000${n}`,
  audience: "Solo marketers checking their site's visibility",
  idea: `Idea number ${n}.`,
  facts: [{ text: "The checker shipped.", source: "GitHub · merged 22 Dec", kind: "pull_request", at: "2026-12-22", url: "https://github.com/x/y/pull/1" }],
  post_line: "One line she could post as it is.",
  check_first: "",
  ...extra,
});
const answer = (ideas, extra = {}) => ({ status: "ideas", day: "2026-12-24", window: { from: "2026-12-18", to: "2026-12-24" }, ideas, sources: [], ...extra });
const see = (state) => viewOf({ loading: false, refusal: null, passed: [], ...state });

describe("which screen the Daily brief draws", () => {
  it("waits until there is an answer", () => {
    expect(see({ loading: true, brief: null }).view).toBe(VIEW.loading);
    expect(see({ brief: null }).view).toBe(VIEW.loading);
  });

  it("shows the first idea not passed on, with its place among today's", () => {
    const brief = answer([idea(1), idea(2), idea(3)]);
    expect(see({ brief })).toMatchObject({ view: VIEW.idea, index: 1, total: 3, idea: { id: "00000001" } });
    expect(see({ brief, passed: ["00000001"] })).toMatchObject({ view: VIEW.idea, index: 2, total: 3, idea: { id: "00000002" } });
    // Passed out of order (another member, an older tab): still the first one left.
    expect(see({ brief, passed: ["00000002"] })).toMatchObject({ index: 1, idea: { id: "00000001" } });
  });

  it("ends when every idea was passed on, and comes back when the list is cleared", () => {
    const brief = answer([idea(1), idea(2)]);
    expect(see({ brief, passed: ["00000001", "00000002"] })).toMatchObject({ view: VIEW.done, total: 2 });
    expect(see({ brief, passed: [] }).view).toBe(VIEW.idea);
  });

  it("ignores ids kept for ideas that are not today's", () => {
    expect(see({ brief: answer([idea(1)]), passed: ["deadbeef", "cafecafe", "f00df00d"] })).toMatchObject({ view: VIEW.idea, index: 1, total: 1 });
  });

  it("tells a quiet day from nothing connected", () => {
    expect(see({ brief: answer([], { status: "quiet" }) }).view).toBe(VIEW.quiet);
    expect(see({ brief: answer([], { status: "empty" }) }).view).toBe(VIEW.empty);
  });

  it("draws a quiet day, never a blank one, for an answer it cannot read", () => {
    expect(see({ brief: {} }).view).toBe(VIEW.quiet);
    expect(see({ brief: answer([]) }).view).toBe(VIEW.quiet);
    expect(see({ brief: answer([{ id: "", idea: "No id." }, { id: "00000009" }, null, "x"]) }).view).toBe(VIEW.quiet);
    expect(see({ brief: answer([idea(1)], { status: "later" }) }).view).toBe(VIEW.quiet);
  });

  it("gives each refusal its own screen, and any other the failure", () => {
    const refused = (code) => see({ refusal: { code, message: "" }, brief: null }).view;
    expect(refused(CODE.noHost)).toBe(VIEW.cover);
    expect(refused(CODE.noKey)).toBe(VIEW.noKey);
    expect(refused(CODE.turnedOff)).toBe(VIEW.turnedOff);
    for (const code of ["failed", "internal", "timeout", "rate_limited", "not_declared", "", undefined]) expect(refused(code)).toBe(VIEW.failed);
    // A refusal wins over waiting: the cover never sits behind a skeleton.
    expect(viewOf({ loading: true, refusal: { code: CODE.noHost }, brief: null, passed: [] }).view).toBe(VIEW.cover);
  });

  it("names the host's own code for no host as the host does", () => {
    expect(CODE.noHost).toBe(REFUSAL.noHost);
  });
});

describe("what it reads off an answer", () => {
  it("keeps at most three ideas and three facts each, and drops what cannot be drawn", () => {
    const facts = [1, 2, 3, 4, 5].map((n) => ({ text: `Fact ${n}`, source: "GitHub" }));
    const ideas = ideasOf(answer([idea(1, { facts: [...facts, { text: " " }, null] }), idea(2), idea(3), idea(4)]));
    expect(ideas).toHaveLength(MAX_IDEAS);
    expect(ideas[0].facts).toHaveLength(MAX_FACTS);
    expect(ideas[0].facts[0]).toEqual({ text: "Fact 1", source: "GitHub" });
  });

  it("never shows a fact's address: the source is words", () => {
    const [only] = ideasOf(answer([idea(1)]));
    expect(JSON.stringify(only)).not.toContain("https://");
    expect(Object.keys(only.facts[0])).toEqual(["text", "source"]);
  });

  it("reads an idea with nothing but its sentence", () => {
    expect(ideasOf({ ideas: [{ id: "0000000a", idea: "Just this." }] })).toEqual([{ id: "0000000a", idea: "Just this.", audience: "", post_line: "", check_first: "", facts: [] }]);
    expect(ideasOf(null)).toEqual([]);
    expect(ideasOf({ ideas: "none" })).toEqual([]);
  });

  it("lists the sources that have a name, and says how each fared in a word", () => {
    const sources = sourcesOf({ sources: [
      { label: "GitHub", status: "read", note: "50 merged pull requests." },
      { label: "Your blog", status: "quiet", note: "" },
      { label: "Milestones", status: "not_connected", note: "ignored" },
      { label: "Duct reports and changes", status: "failed" },
      { status: "read" },
    ] });
    expect(sources.map(sourceLine)).toEqual(["50 merged pull requests.", "Nothing new this week", "Not connected", "Couldn't be read today"]);
    expect(sourcesOf({ sources: Array.from({ length: 20 }, (_, i) => ({ label: `S${i}` })) })).toHaveLength(MAX_SOURCES);
    expect(sourcesOf({})).toEqual([]);
  });

  it("takes whatever the store hands back for the ids passed on", () => {
    expect(passedOf(["a", 3, null, "b"])).toEqual(["a", "b"]);
    expect(passedOf(null)).toEqual([]);
    expect(passedOf({ 0: "a" })).toEqual([]);
    expect(passedOf(2)).toEqual([]);
  });
});

describe("the day", () => {
  it("is the reader's own date, and is in the key the place is kept under", () => {
    expect(localDay(new Date(2026, 11, 24, 23, 59))).toBe("2026-12-24");
    expect(localDay(new Date(2027, 0, 5, 0, 1))).toBe("2027-01-05");
    expect(passedKey("2026-12-24")).toBe("passed:2026-12-24");
    expect(passedKey("2026-12-25")).not.toBe(passedKey("2026-12-24"));
  });

  it("says a window the way the reader's language writes a span of dates", () => {
    // The browser puts a thin space either side of its dash; any white space will do here.
    expect(windowWords({ from: "2026-12-18", to: "2026-12-24" }, "en")).toMatch(/^Dec 18\s\u2013\s24$/);
    expect(windowWords({ from: "2026-11-28", to: "2026-12-04" }, "en")).toMatch(/^Nov 28\s\u2013\sDec 4$/);
    expect(windowWords({ from: "2026-12-18", to: "2026-12-24" }, "de")).toMatch(/^18\.\u201324\. Dez\.?$/);
    expect(windowWords({ from: "2026-12-24", to: "2026-12-24" }, "en")).toBe("Dec 24");
    expect(windowWords({ from: "2026-12-18", to: "2026-12-24" }, "not a locale")).toMatch(/^Dec 18\s\u2013\s24$/);
    for (const bad of [null, {}, { from: "yesterday", to: "today" }, { from: "2026-13-45", to: "2026-12-24" }]) expect(windowWords(bad, "en")).toBe("");
  });
});

describe("the request Draft this types into Canvas", () => {
  it("holds the idea, who it is for, each fact with its source, the line and the channel", () => {
    const request = draftRequest(ideasOf(answer([idea(1, { check_first: "Is the checker live for everyone?" })]))[0]);
    expect(request).toBe([
      `Draft a ${CHANNEL} post for me from this idea.`,
      "",
      "The idea: Idea number 1.",
      "Who it's for: Solo marketers checking their site's visibility",
      "",
      "What it's based on:",
      "- The checker shipped. (GitHub · merged 22 Dec)",
      "",
      "A line to start from: One line she could post as it is.",
      "Check first: Is the checker live for everyone?",
      "",
      "Use only these facts, keep it in my voice, and show me the draft before anything is posted.",
    ].join("\n"));
    expect(request).toContain("LinkedIn");
  });

  it("leaves out what an idea does not have, with no empty paragraph", () => {
    const request = draftRequest({ id: "0000000a", idea: "Just this.", audience: "", post_line: "", check_first: "", facts: [] });
    expect(request).toBe("Draft a LinkedIn post for me from this idea.\n\nThe idea: Just this.\n\nUse only these facts, keep it in my voice, and show me the draft before anything is posted.");
  });

  it("always fits what the host will type, dropping facts from the end before cutting a word", () => {
    expect(ASK_MAX_CHARS).toBe(HOST_ASK_MAX_CHARS);
    const long = { id: "0000000a", idea: "An idea.", audience: "Everyone", post_line: "A line.", check_first: "", facts: [1, 2, 3].map((n) => ({ text: `${n} ${"word ".repeat(180)}`, source: "GitHub" })) };
    const request = draftRequest(long);
    expect(request.length).toBeLessThanOrEqual(ASK_MAX_CHARS);
    expect(request).toContain("- 1 word");
    expect(request).not.toContain("- 3 word");
    expect(request.endsWith("before anything is posted.")).toBe(true);
    expect(draftRequest({ ...long, idea: "x".repeat(5000) }).length).toBe(ASK_MAX_CHARS);
  });

  it("fits for every idea of the fixtures, the long one included", () => {
    for (const brief of [DAILY_BRIEF.ideas, DAILY_BRIEF.long, DAILY_BRIEF.one]) {
      for (const each of ideasOf(brief)) expect(draftRequest(each).length).toBeLessThanOrEqual(ASK_MAX_CHARS);
    }
  });
});

describe("its words", () => {
  it("counts the ideas it ends on", () => {
    expect([1, 2, 3].map(doneTitle)).toEqual(["That's the one for today", "That's both for today", "That's all three for today"]);
  });

  it("says why an idea did not arrive in one line, in its own words or Duct's short ones", () => {
    expect(failureLine({ code: "timeout" })).toContain("took too long");
    expect(failureLine({ code: "rate_limited" })).toContain("Give it a minute");
    expect(failureLine({ code: "failed", message: "Your AI provider turned the request down." })).toBe("Your AI provider turned the request down.");
    expect(failureLine({ code: "internal", message: "x".repeat(400) })).toContain("not yours");
    expect(failureLine({ code: "failed", message: "" })).toContain("not yours");
    expect(failureLine(null)).toContain("not yours");
  });
});
