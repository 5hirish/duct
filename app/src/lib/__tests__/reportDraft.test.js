import { describe, expect, it } from "vitest";
import { Action, Row, initialAgentState, reduceAgentSession } from "../agentSession";
import {
  DraftForm,
  DraftState,
  applyDraftEdits,
  draftFigures,
  draftReady,
  draftRevises,
  draftStoredAs,
  foldDraft,
  pageHasBody,
  staticPage,
} from "../reportDraft";
import stream from "../__fixtures__/report-draft.json";

// The fixture is one canvas job's report as the backend streams it
// (backend tests/test_report_drafts.py holds it to the shape ReportDrafts
// emits): written in four frames, whole, refused with two problems, repaired
// by edits, stored.
const drafts = stream.filter((e) => e.kind === "draft");
const PAGE = drafts.find((e) => e.meta.whole).meta.draft.page;
const STORED = drafts.at(-1).meta;

function fold(events) {
  const states = [];
  let draft = null;
  for (const e of events) {
    draft = foldDraft(draft, e);
    states.push(draft);
  }
  return states;
}

describe("a report as it is written", () => {
  const states = fold(drafts);

  it("lands as a frame once it has a title and a verdict, never before", () => {
    expect(draftReady(states[0])).toBe(false);
    expect(draftReady(states[1])).toBe(true);
    expect(states[1].run.verdict).toBe("Eighteen search terms si");
  });

  it("is written, then whole and checked", () => {
    expect(states.slice(0, 5).map((d) => d.state)).toEqual([
      DraftState.WRITING, DraftState.WRITING, DraftState.WRITING, DraftState.WRITING, DraftState.CHECKING,
    ]);
    expect(states[3].form).toBe(DraftForm.PAGE);
    expect(states[4].page).toBe(PAGE);
  });

  it("keeps what it showed when refused and says how many lines it is fixing", () => {
    const refused = states[5];
    expect(refused).toMatchObject({ state: DraftState.FIXING, problems: 2, page: PAGE, title: "Search terms worth a post" });
    // The repair, while its edits are still arriving, changes nothing on screen.
    expect(states[6]).toMatchObject({ id: "c2", state: DraftState.FIXING, problems: 2, page: PAGE });
  });

  it("applies the repair's edits to the same frame once they are whole", () => {
    const repaired = states[7];
    expect(repaired.state).toBe(DraftState.CHECKING);
    expect(repaired.page).toContain("<h2>Write these five first</h2>");
    expect(repaired.page).not.toContain("<h2>Write these first</h2>");
    expect(repaired.run.summary).toBe("Shown 41,200 times a month, they bring 96 clicks.");
    expect(repaired.run.verdict).toBe(states[4].run.verdict);
  });

  it("is stored, and names what it became", () => {
    expect(states[8]).toMatchObject({ state: DraftState.STORED, artifactId: STORED.artifact_id, groupId: STORED.group_id, title: "Search terms worth a post" });
  });

  it("hands its place to the stored report once the board's list has it", () => {
    const docs = [{ id: "other", group_id: "g0" }, { id: STORED.artifact_id, group_id: STORED.group_id }];
    expect(draftStoredAs(states[8], docs)).toBe(docs[1]);
    expect(draftStoredAs(states[8], docs.slice(0, 1))).toBeNull();
    expect(draftStoredAs(states[7], docs)).toBeNull();
  });

  it("keeps a resent report's old frame until the new one is whole", () => {
    const refused = states[5];
    const resent = foldDraft(refused, { activity_id: "c3", status: "running", meta: { draft: { title: "New", run: { verdict: "V" } }, whole: false } });
    expect(resent).toMatchObject({ id: "c3", page: PAGE, state: DraftState.FIXING });
    const whole = foldDraft(resent, { activity_id: "c3", status: "running", meta: { draft: { title: "New", run: { verdict: "V" }, page: "<p>x</p>" }, whole: true } });
    expect(whole).toMatchObject({ title: "New", page: "<p>x</p>", state: DraftState.CHECKING, problems: 0 });
  });

  it("draws no frame for a store or a refusal it never saw written, or an edit to a report already stored", () => {
    expect(foldDraft(null, drafts.at(-1))).toBeNull();
    expect(foldDraft(null, { activity_id: "x", status: "error", meta: { problems: 1 } })).toBeNull();
    const revision = foldDraft(null, { activity_id: "r", status: "running", meta: { draft: { report: "g9", edits: [] }, whole: false } });
    expect(draftReady(revision)).toBe(false);
    expect(draftRevises(revision, [{ id: "a9", group_id: "g9" }])).toEqual({ id: "a9", group_id: "g9" });
  });
});

describe("the reducer", () => {
  it("keeps the draft beside the transcript, never in it", () => {
    let state = initialAgentState;
    for (const event of stream) state = reduceAgentSession(state, { type: Action.EVENT, event });
    expect(state.messages.filter((m) => m.role === Row.ACTIVITY)).toEqual([]);
    expect(state.messages.map((m) => m.role)).toEqual([Row.ARTIFACT_CARD]);
    // The draft as the reducer holds it once stored: a snapshot of the shape
    // the board draws from.
    const { page, base, ...rest } = state.reportDraft;
    expect(page).toContain("<h2>Write these five first</h2>");
    expect(base.page).toBe(PAGE);
    expect(rest).toEqual({
      id: "c2",
      title: "Search terms worth a post",
      run: { ...drafts.find((e) => e.meta.whole).meta.draft.run, summary: "Shown 41,200 times a month, they bring 96 clicks." },
      app: null,
      form: DraftForm.PAGE,
      report: "",
      state: DraftState.STORED,
      problems: 2,
      artifactId: STORED.artifact_id,
      groupId: STORED.group_id,
    });
    // The composer's hand-back, which shares the word, is untouched.
    expect(state.draft).toBeNull();
  });
});

describe("edits, as the backend applies them", () => {
  const draft = { page: "<h3>A</h3><p>A</p>", app: null, run: { a: 1, b: 2 } };

  it("applies an edit whose text occurs once, skips one that occurs twice or never", () => {
    const out = applyDraftEdits(draft, [{ find: "<h3>A</h3>", replace: "<h3>B</h3>" }, { find: "A", replace: "C" }, { find: "Z", replace: "Y" }]);
    expect(out.page).toBe("<h3>B</h3><p>C</p>");
  });

  it("patches an app's named file, or its entry", () => {
    const app = { entry: "App.jsx", files: { "App.jsx": "x = 1", "Bars.jsx": "y = 1" } };
    const out = applyDraftEdits({ ...draft, app }, [{ file: "Bars.jsx", find: "y = 1", replace: "y = 2" }, { find: "x = 1", replace: "x = 3" }]);
    expect(out.app.files).toEqual({ "App.jsx": "x = 3", "Bars.jsx": "y = 2" });
    expect(app.files["App.jsx"]).toBe("x = 1");
  });

  it("merges the run's changed keys, a null dropping one", () => {
    expect(applyDraftEdits(draft, [], { b: null, c: 3 }).run).toEqual({ a: 1, c: 3 });
  });

  it("takes a replacement literally, dollar signs included", () => {
    expect(applyDraftEdits(draft, [{ find: "<p>A</p>", replace: "<p>$&$1</p>" }]).page).toBe("<h3>A</h3><p>$&$1</p>");
  });
});

describe("a page half written", () => {
  it("runs nothing: every script goes, and one cut off takes the rest with it", () => {
    expect(staticPage("<p>a</p><script>alert(1)</script><p>b</p><SCRIPT src=x>")).toBe("<p>a</p><p>b</p>");
    expect(staticPage("<p>a</p><script>let s = '<p>never'")).toBe("<p>a</p>");
  });

  it("trims a tag cut off at the end, so it never prints as text", () => {
    expect(staticPage('<main><h3 class="ver')).toBe("<main>");
    expect(staticPage("<main><h3>Done</h3>")).toBe("<main><h3>Done</h3>");
  });

  it("has a body once an element is inside it, not before", () => {
    expect(pageHasBody("<!doctype html><html><head><style>h1{}</style>")).toBe(false);
    expect(pageHasBody("<html><head></head><body>")).toBe(false);
    expect(pageHasBody("<html><body class='x'><main>")).toBe(true);
  });
});

describe("an app's figures as its run arrives", () => {
  it("takes numbers at the top and one level in, and counts rows, leaving the run's own fields out", () => {
    const run = { verdict: "v", window: { from: "a" }, page_two: { terms: 18, impressions: 41200, label: "x" }, queries: [{}, {}, {}], total: 7, sources: [{}] };
    expect(draftFigures(run)).toEqual([
      { key: "page_two.terms", label: "page two · terms", value: 18 },
      { key: "page_two.impressions", label: "page two · impressions", value: 41200 },
      { key: "queries", label: "queries", value: 3, rows: true },
      { key: "total", label: "total", value: 7 },
    ]);
  });

  it("stops at six", () => {
    const run = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, i]));
    expect(draftFigures(run)).toHaveLength(6);
  });
});
