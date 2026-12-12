// How a page reads before anyone scrolls, and whether it can be read at all,
// measured in the browser: the headline, the first screen, findings and
// actions on show, charts and their forms, text that does not fit, the page's
// height and figures said again. The QA camera (board.mjs) reads every
// document it draws with it, and the web driver (drive.mjs) any local page.
// backend/tests/eval/qa/story.py holds a page to what `story` returns.

/** How a report reads before anyone scrolls, from the page as drawn: the
 *  app's blocks and every frame inside the document (a page the report
 *  brought, or a brief), each read in its own document and placed by where
 *  its frame sits. story.py holds a report to what this returns.
 *
 *  A page can say what its parts are, and then nothing is guessed. Agent-
 *  written pages and Duct's own blocks both do, so the roles are read first:
 *    data-role="verdict"   the headline       data-role="finding"  one finding
 *    data-role="action"    one action         data-highlight="…"   a chart's marked point
 *    data-role="title"     a finding's or a chart's own title
 *  Only without them: the verdict is found by its words (or is the first h1,
 *  then h2), findings and actions are the list items under a heading that
 *  names them, and a chart is an svg, canvas or picture of at least 120×60
 *  pixels, or a group of bars (boxes with a fill, no words, 3 to 48 pixels
 *  tall). A finding's title skips its tag ("Risk", "Win"), and a chart whose
 *  own figure holds the only mark takes it, so a page's second chart is not
 *  read as unmarked. */
export async function story(page, { doc, frames, verdict = "" }) {
  const fold = page.viewportSize().height;
  const contexts = [{ at: page, doc, top: 0 }];
  for (const handle of await page.$$(frames)) {
    const frame = await handle.contentFrame();
    const box = await handle.boundingBox();
    if (frame && box) contexts.push({ at: frame, doc: "body", top: box.y });
  }
  const parts = [];
  for (const { at, doc, top } of contexts) {
    const read = await at.evaluate(readStory, { doc, verdict: verdict || "", top, fold }).catch(() => null);
    if (read) parts.push({ ...read, offset: top });
  }
  if (!parts.length) return null;
  // What a page marked first, wherever it is; else the verdict by its words; else its first heading.
  const rank = { marked: 0, words: 1, h1: 2, h2: 3 };
  const headline = parts.map((p) => p.headline).filter(Boolean).sort((a, b) => rank[a.how] - rank[b.how] || a.top - b.top)[0] || null;
  const visuals = parts.flatMap((p) => p.visuals).sort((a, b) => a.top - b.top);
  const counted = (key) => {
    const marked = parts.filter((p) => p[key]?.how === "marked");
    const found = marked.length ? marked : parts.filter((p) => p[key]);
    if (!found.length) return null;
    return { shown: found.reduce((n, p) => n + p[key].shown, 0), titles: found.flatMap((p) => p[key].titles), how: found[0][key].how };
  };
  const times = new Map();
  for (const figure of parts.flatMap((p) => p.figures)) times.set(figure, (times.get(figure) || 0) + 1);
  const forms = visuals.filter((v) => v.form && v.form !== "picture").map((v) => v.form);
  // How tall the whole page is at this width: the document, frames included
  // (a frame is drawn at its page's full height).
  const tallest = Math.max(...parts.map((p) => p.height + p.offset), 0);
  return {
    page_height: tallest,
    clipped: [...new Set(parts.flatMap((p) => p.clipped))].slice(0, 12),
    chart_forms: forms,
    repeated_figures: [...times].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 8)
      .map(([figure, n]) => ({ figure, times: n })),
    headline_lines: headline?.lines ?? null,
    headline_text: headline?.text ?? "",
    headline_found_by: headline?.how ?? "",
    words_above_fold: parts.reduce((n, p) => n + p.words, 0),
    fold,
    visual_on_first_screen: visuals.some((v) => v.top >= 0 && v.top < fold),
    first_visual_top: visuals[0]?.top ?? null,
    visuals: visuals.length,
    charts: visuals.filter((v) => v.title).map(({ title, highlight, kind }) => ({ title, highlight, kind })),
    findings: counted("findings"),
    actions: counted("actions"),
  };
}

/** One document's half of `story`, run inside it. `top` is where its frame
 *  sits on the screen, `fold` the screen's height. */
export function readStory({ doc, verdict, top, fold }) {
  const root = document.querySelector(doc);
  if (!root) return null;
  const plain = (text) => (text || "").replace(/\s+/g, " ").trim();
  const sees = (box) => box.width > 0 && box.top >= 0 && box.bottom <= Math.min(innerHeight, fold - top);
  // Folded away counts as not shown: a closed <details> still gives its content a box.
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    const folded = el.closest("[hidden]") || (el.closest("details:not([open])") && !el.closest("summary"));
    return !folded && box.width > 1 && box.height > 1 && getComputedStyle(el).visibility !== "hidden";
  };
  const linesOf = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const style = getComputedStyle(el);
    const step = (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2) / 2;
    const tops = [...range.getClientRects()].filter((b) => b.width > 1).map((b) => b.top).sort((a, b) => a - b);
    return tops.filter((t, i) => i === 0 || t - tops[i - 1] > step).length;
  };
  const headlineOf = () => {
    const byWords = verdict ? [...root.querySelectorAll("*")].filter((el) => shown(el) && plain(el.innerText) === plain(verdict)) : [];
    const inner = byWords.find((el) => !byWords.some((o) => o !== el && el.contains(o)));
    const marked = [...root.querySelectorAll("[data-role=verdict]")].find(shown);
    const [el, how] = marked ? [marked, "marked"]
      : inner ? [inner, "words"]
      : root.querySelector("h1") ? [root.querySelector("h1"), "h1"]
      : root.querySelector("h2") ? [root.querySelector("h2"), "h2"] : [null, ""];
    return el && shown(el) ? { text: plain(el.innerText), lines: linesOf(el), how, top: el.getBoundingClientRect().top + top } : null;
  };
  // Word by word, so a paragraph cut by the fold counts only what shows.
  let words = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest("[aria-hidden=true], svg, script, style")) continue;
    for (const hit of node.textContent.matchAll(/\S+/g)) {
      range.setStart(node, hit.index);
      range.setEnd(node, hit.index + hit[0].length);
      if (sees(range.getBoundingClientRect())) words += 1;
    }
  }
  // What a chart is called: its own label, its caption, else the heading before it.
  const titles = [...root.querySelectorAll("h1, h2, h3, h4, figcaption, [data-role=title]")];
  const titleOf = (el) => {
    const own = el.getAttribute("aria-label") || el.querySelector?.(":scope > title")?.textContent
      || el.closest("figure")?.querySelector("figcaption")?.textContent;
    const before = titles.filter((t) => t !== el && !el.contains(t) && (t.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    return plain(own || before.at(-1)?.innerText || "");
  };
  const said = (mark) => plain(mark.getAttribute("data-highlight") || mark.textContent);
  const markOf = (el) => {
    const mark = el.closest("[data-highlight]") || el.querySelector("[data-highlight]");
    if (mark) return said(mark);
    // The mark sits beside the chart, in the chart's own figure: take it when
    // that figure holds this one chart and one mark.
    for (let box = el.parentElement; box && box !== root; box = box.parentElement) {
      const marks = box.querySelectorAll("[data-highlight]");
      const charts = box.querySelectorAll("svg:not(svg svg), canvas, img");
      if (charts.length > 1) return "";
      if (marks.length === 1) return said(marks[0]);
      if (marks.length > 1 || box.matches("figure, [data-role=chart], [data-role=finding], section, article")) return "";
    }
    return "";
  };
  const filled = (el) => {
    const fill = getComputedStyle(el).backgroundColor;
    return Boolean(fill) && fill !== "transparent" && !/,\s*0\)$/.test(fill);
  };
  // A chart's form, so a page that draws one form again and again can be told.
  const formOf = (el, tag) => {
    if (tag === "img" || tag === "video") return "picture";
    if (tag === "canvas") return "canvas chart";
    const bars = [...el.querySelectorAll("rect")].map((r) => r.getBoundingClientRect()).filter((b) => b.width > 2 && b.height > 2);
    const wide = bars.filter((b) => b.width > b.height * 1.5).length;
    const tall = bars.filter((b) => b.height > b.width * 1.5).length;
    if (wide >= 2 && wide >= tall) return "horizontal bars";
    if (tall >= 2) return "vertical bars";
    if (el.querySelector("polyline") || [...el.querySelectorAll("path")].some((d) => /[LlCc]/.test(d.getAttribute("d") || ""))) return "line";
    if (el.querySelector("circle, path")) return "pie or dots";
    return "drawing";
  };
  const visuals = [];
  const groups = new Map();
  for (const el of root.querySelectorAll("svg, canvas, img, video, div, span")) {
    // A chart is often hidden from screen readers behind its own words: size, not that, says it is a picture.
    if (!shown(el) || el.closest("button, a")) continue;
    const box = el.getBoundingClientRect();
    const tag = el.tagName.toLowerCase();
    if (["svg", "canvas", "img", "video"].includes(tag)) {
      if (tag === "svg" && el.parentElement?.closest("svg")) continue;
      if (box.width >= 120 && box.height >= 60) visuals.push({ top: box.top + top, kind: tag, title: titleOf(el), highlight: markOf(el), form: formOf(el, tag) });
    } else if (!el.children.length && !el.textContent.trim() && filled(el) && box.height >= 3 && box.height <= 48 && box.width >= 24) {
      // One chart, however many rows of bars: grouped by the title above it.
      const group = el.parentElement?.parentElement || el;
      const title = titleOf(group);
      const key = title || group;
      if (!groups.has(key)) {
        groups.set(key, { top: box.top + top, kind: "bars", title, highlight: markOf(group), form: box.width > box.height ? "horizontal bars" : "vertical bars" });
      }
    }
  }
  visuals.push(...groups.values());
  // Its title: what the page marked as one, else its heading, else the first
  // line of three words or more, past a badge ("Risk") or a number.
  const TAG = /^(risk|win|watch|wins?|risks?|new|up|down|action|finding|\d+[.)]?)$/i;
  const firstLine = (el) => {
    const named = el.querySelector("[data-role=title], h1, h2, h3, h4, h5");
    if (named && plain(named.innerText) && !TAG.test(plain(named.innerText))) return plain(named.innerText).slice(0, 200);
    const lines = el.innerText.split("\n").map(plain).filter((l) => l && !TAG.test(l));
    return (lines.find((l) => l.split(" ").length >= 3) || lines[0] || "").slice(0, 200);
  };
  const listed = (role, named) => {
    const marked = [...root.querySelectorAll(`[data-role=${role}]`)].filter(shown);
    if (marked.length) return { shown: marked.length, titles: marked.map(firstLine), how: "marked" };
    const heads = [...root.querySelectorAll("h2, h3, h4")].filter((h) => named.test(h.innerText));
    if (!heads.length) return null;
    // The list items under it, else the cards in the block right after it.
    const items = heads.flatMap((h) => {
      const listed = [...(h.closest("section, article") || h.parentElement).querySelectorAll("li, [role=listitem]")].filter(shown);
      const next = h.nextElementSibling;
      return listed.length ? listed : next && next.children.length >= 2 ? [...next.children].filter(shown) : [];
    });
    return { shown: items.length, titles: items.map(firstLine), how: "heading" };
  };
  // Text that does not fit, measured: a box holding more than it shows,
  // words past the edge of the page or of a box that cuts them, and a chart
  // label outside its chart.
  const clipped = [];
  const snippet = (el) => plain(el.textContent).slice(0, 40);
  const holdsText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  for (const el of root.querySelectorAll("*")) {
    if (clipped.length >= 12) break;
    if (!holdsText(el) || !shown(el) || el.closest("svg, script, style, [aria-hidden=true]")) continue;
    const style = getComputedStyle(el);
    // A part made to scroll is measured as scrolling sideways, elsewhere.
    if (/auto|scroll/.test(style.overflowX)) continue;
    if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
      clipped.push(`“${snippet(el)}” needs ${el.scrollWidth}px and has ${el.clientWidth}px`);
      continue;
    }
    const box = el.getBoundingClientRect();
    if (box.right > innerWidth + 1 || box.left < -1) {
      clipped.push(`“${snippet(el)}” crosses the edge of the page (${Math.round(box.left)} to ${Math.round(box.right)} of ${innerWidth}px)`);
      continue;
    }
    for (let up = el.parentElement; up && root.contains(up); up = up.parentElement) {
      const cut = getComputedStyle(up).overflowX;
      if (cut === "visible") continue;
      const edge = up.getBoundingClientRect();
      if (/hidden|clip/.test(cut) && (box.right > edge.right + 1 || box.left < edge.left - 1)) {
        clipped.push(`“${snippet(el)}” runs ${Math.round(Math.max(box.right - edge.right, edge.left - box.left))}px past the box that holds it`);
      }
      break;
    }
  }
  for (const label of root.querySelectorAll("svg text")) {
    if (clipped.length >= 12) break;
    let chart = label.ownerSVGElement;
    while (chart?.ownerSVGElement) chart = chart.ownerSVGElement;
    const [b, c] = [label.getBoundingClientRect(), chart?.getBoundingClientRect()];
    if (!c || !b.width || !snippet(label)) continue;
    const past = Math.max(b.right - c.right, c.left - b.left, c.top - b.top, b.bottom - c.bottom);
    if (past > 1) clipped.push(`the chart label “${snippet(label)}” runs ${Math.round(past)}px outside its chart`);
  }
  // Every figure written on the page, for counting repeats. A chart's own
  // labels count when they carry a unit or a decimal: round axis ticks repeat
  // on every chart by design.
  const FIGURE = /(?<![\w.\/:\-–—])[€$£]?\d[\d,]*(?:\.\d+)?\s?(?:%|k\b|m\b|×)?(?![\w\/:\-–—])/g;
  // A date or a length of time is not a figure: "28 Nov", "12 days", "27–28".
  const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
  const AFTER = new RegExp(`^\\s*(?:${MONTH}\\b|(?:days?|weeks?|months?|years?|hours?|minutes?)\\b)`, "i");
  const BEFORE = new RegExp(`\\b${MONTH}\\.?\\s*$`, "i");
  const figures = [];
  const count = (text, chart) => {
    for (const hit of text.matchAll(FIGURE)) {
      const after = text.slice(hit.index + hit[0].length, hit.index + hit[0].length + 12);
      if (AFTER.test(after) || BEFORE.test(text.slice(Math.max(0, hit.index - 12), hit.index))) continue;
      // A comma after it ends the sentence, not the number.
      const figure = hit[0].replace(/\s+/g, "").replace(/,+$/, "");
      const unit = /[€$£%×km]|\./.test(figure);
      if (/^(19|20)\d\d$/.test(figure) || (!unit && Number(figure.replace(/,/g, "")) < 10)) continue;
      if (chart && !unit) continue;
      figures.push(figure);
    }
  };
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const el = node.parentElement;
    if (!el || el.closest("script, style, [aria-hidden=true]:not(svg)") || !shown(el)) continue;
    count(node.textContent, Boolean(el.closest("svg")));
  }
  const height = Math.ceil(Math.max(root.scrollHeight, root.getBoundingClientRect().height));
  return {
    headline: headlineOf(),
    words,
    visuals,
    clipped,
    figures,
    height,
    findings: listed("finding", /\b(found|findings?|signals?|risks?|what (moved|changed))\b/i),
    actions: listed("action", /\b(to do|do next|next steps?|actions?|do this|do first)\b/i),
  };
}
