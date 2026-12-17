---
name: report
description: Designs a report as a page of its own, when they want something creative or a better design overall. Not for an ordinary report: that is BuildReport's sections, with no skill.
metadata:
  title: Report
  publisher: Duct
  include_tools: BuildReport
  loads: ui-ux readability accessibility
---

## Writing a report as a page

A report answers one question someone asked, so they can act on it. People decide in its first line whether to read on, and close a page that looks long. You write one HTML page that draws the run Duct sends it.

**Pick it** when the person asked for a design of its own ("make it look special", "redesign this report"). Any other report, and a change to part of one (an order, a chart, a highlight), is BuildReport's `sections`. A designed page they will check every week is a **dashboard**.

**The data contract.** The run is the data; the page holds none. Duct derives a schema from the run you send and keeps both, and a refresh sends a new run of the same shape to the same page.
- The report's own fields: `title`, `window: {from, to}`, `verdict`, `summary`, `sources: [{id, label?, status}]`, `could_not_check`, `method_note`.
- Then one key per part you draw, lowercase with `_`. Numbers as numbers (a share as 0.55), words as strings, a list where there may be more next time.
- Every figure from this conversation (FetchData, a file, a page you opened, the person). Duct refuses a page whose text holds a figure the run does not, that loads anything, or whose run says more than the readability budgets allow.

**Shape it to the question.** There is no fixed list of parts. Start from what the person must take away, and add a part only when it changes what they do.
- *Should I keep or do X?* The verdict, one picture that settles it (X against the target and the alternative), the action and what it saves. A doubt that could flip the answer gets one line, folded.
- *Why did X change?* The verdict naming the cause, a line with the date marked, the fix.
- *Where do I start?* A short ranked list with the first pick in orange and why; the rest folded.
- *Are we on track?* One bar to the goal, what moved it most, the next step.

For "Should I keep paying for Performance Max?" that is about 90 words: the headline "Pause Performance Max: €19.55 a sign-up against your €12 target"; one bar chart of cost per sign-up for Performance Max, all Google Ads and brand search, with the target line; one sentence that 40% of its money buys searches for your own name, which brand search buys at €8.73; "Pause it for 14 days and watch total sign-ups"; and, folded, why the conversion counts may be off. Not seven bar pairs that all say the same thing, and not four sections in identical boxes.

**The verdict** is the headline: the answer, its number and what to do, 12 words or fewer, so it fits two lines on a phone. `summary`, if you use it, is the one line of "so what" under it. **Actions** start with a verb, 12 words or fewer, each with what it saves or costs in a few words; one to three, the rest folded.

**The bridge** (MCP Apps over `postMessage`):

```js
const send = (m) => parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*");
let data = null, meta = {}, ctx = {};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (v, o) => new Intl.NumberFormat(ctx.locale || "en", o).format(v);
const bars = (f, top = Math.max(...f.rows.map((r) => r.value))) => f.rows.map((r) =>
  `<div ${r.label === f.highlight ? `class="hl" data-highlight="${esc(r.label)}"` : ""}>${esc(r.label)} <i style="width:${(100 * r.value / top).toFixed(1)}%"></i> ${num(r.value)}</div>`).join("");
const fit = () => send({ method: "ui/notifications/size-changed", params: { height: document.documentElement.scrollHeight } });
function draw() {
  if (!data) return;
  const v = (ctx.styles && ctx.styles.variables) || {}, t = meta["ai.getduct/theme"] || {}, r = document.documentElement.style;
  r.setProperty("--ink", v["--color-text-primary"]); r.setProperty("--soft", v["--color-text-secondary"]);
  r.setProperty("--fill", t.primary); r.setProperty("--brand", t.brand || t.primary);
  r.colorScheme = ctx.theme === "dark" ? "dark" : "light";
  document.body.style.background = v["--color-background-primary"] || "Canvas"; // an explicit ground, light or dark
  // Your own parts here; this draws a headline, one chart and the steps.
  document.querySelector("main").innerHTML = `<h1 data-role="verdict">${esc(data.verdict)}</h1>` +
    `<section data-role="finding"><h2>${esc(data.proof.title)}</h2>${bars(data.proof)}</section>` +
    data.actions.slice(0, 3).map((a) => `<p data-role="action">${esc(a.title)}</p>`).join("");
  fit();
}
addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data || {};
  if (m.id === 1 && m.result) { ctx = m.result.hostContext || {}; send({ method: "ui/notifications/initialized" }); }
  else if (m.method === "ui/notifications/tool-result") { data = m.params.structuredContent; meta = m.params._meta || {}; draw(); }
  else if (m.method === "ui/notifications/host-context-changed") { Object.assign(ctx, m.params); draw(); }
  else if (m.method === "ui/resource-teardown") send({ id: m.id, result: {} });
});
send({ id: 1, method: "ui/initialize", params: { appCapabilities: { availableDisplayModes: ["inline"] } } });
new ResizeObserver(fit).observe(document.body);
```

One document, CSS and JS inline, `<!doctype html>` to `</html>`; escape every string from the run. Mark the parts, so Duct's checks read them as you meant: `data-role="verdict"` on the headline (Duct refuses a page without it), `data-role="finding"` on each finding, `data-role="action"` on each step, `data-highlight="<what it marks>"` on a chart's highlighted mark. Duct hydrates `duct://assets/<id>` in `<img>`/`<video>`/`<audio>`, `<div data-mermaid>` diagrams, and project brand fonts (`--duct-font-heading`, `--duct-font-body`) inside the sealed frame without external requests. Then call **BuildReport** with `title`, `run`, `page` and `manifest: {"description": what it answers and for whom, "display": ["page"]}`, no sections. Write the run first, verdict first, then the page: the person watches the report form on the board, and the answer lands in seconds. Fix what it lists with `edits`, not the whole report. After two failed tries, send the same run as sections (BuildReport's catalogue).

**Before you send it**
1. The first screen alone answers the question and says what to do.
2. The readability budgets: 250 words of prose, 25 a line, each figure once, three pictures at most.
3. Each picture: one message, one orange mark its title names, every label inside its box.
4. Every number beside a comparison; no figure typed into the page.
5. The parts are marked: `data-role` verdict, finding and action, `data-highlight` on each chart's mark.
6. The ui-ux and accessibility checks: 390px and 1440px, light and dark, an explicit background from the host, words on orange in `onPrimary`.

**Done when:** the report is stored, its verdict answers what the person asked, and you told them so in one line of chat.
