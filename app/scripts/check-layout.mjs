#!/usr/bin/env node
/**
 * The page frame, measured in a real browser.
 *
 * `check:design` and `check-page-frame` read the source. This one renders
 * every framed screen and three workspaces, signed in against the fixture backend, at a phone, the
 * desktop app's default width and a laptop, and fails on what the 2026-11-02
 * UI audit found by looking:
 *
 *   - a screen that does not say its name once, in the top bar (#992): a
 *     title band under the bar, a second heading repeating the name, or a
 *     page that starts lower than the bar plus its own padding. Every screen
 *     used to spend 180px and more on naming itself before its content;
 *   - a top bar that is not one row: something in it wrapped, ran past its
 *     end, or the name and the buttons ran into each other;
 *   - a headline (Home, the first site check) that is not where the other is,
 *     or not the same size (six left edges, three sizes, three weights, before);
 *   - a page wider than the window (Models was 56px wider than a phone);
 *   - a page wider than a phone when the reader's text is at 150% (the front
 *     door ran 67px off it, because a button's label could not wrap);
 *   - a headline's status that wraps (one line of state on a desktop, two on
 *     a phone; it is not a paragraph);
 *   - cards in one row of a grid whose footers do not share a baseline (the
 *     "Not connected" lines stepped 17px across the Connections grid);
 *   - a title truncated to a few letters because its row crushed it rather
 *     than wrapping (a change set's title read "Ac" on a phone);
 *   - a wide column centred inside a left-aligned page, so the content starts
 *     somewhere other than under its title;
 *   - on a dev server, the desk in every generated situation: more than one
 *     lead, a headline that wraps, a row or a lead title its clamp let go.
 *
 * It needs the app running (APP, default http://localhost:3003) and starts the
 * fixture backend itself (scripts/mock-agent-backend.mjs on MOCK_PORT, 8012),
 * with the story from scripts/shots so the screens have something on them.
 * Playwright comes from site/, which already installs it.
 *
 *   npm run dev                          # in app/, once
 *   npm run check:layout                 # every screen, three widths
 *   ROUTES=/connections npm run check:layout
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { pastTheSide } from "./large-text.mjs";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const req = createRequire(import.meta.url);
// site/ installs Playwright for its own E2E tests; PLAYWRIGHT_FROM points at
// another install (a worktree without its own site/node_modules).
const playwright = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));
// Both engines by default. The desktop app is WKWebView and Safari is WebKit,
// so a screen judged only in Chromium is judged in the engine nobody ships:
// on 2026-11-23 a logo that Chromium drew was a blank tile in the desktop
// window. ENGINES=chromium for a quick local pass.
const ENGINES = (process.env.ENGINES || "chromium,webkit").split(",").map((e) => e.trim()).filter(Boolean);
const fixtures = await import(join(REPO, "scripts/shots/fixtures.mjs"));
const { STORY } = await import(join(REPO, "app/src/lib/__fixtures__/solo-story.mjs"));
const { SOLO_APPS } = await import(join(REPO, "app/src/lib/__fixtures__/apps.mjs"));
const { DESK_SCENARIOS } = await import(join(REPO, "app/src/lib/__fixtures__/deskScenarios.mjs"));
const { KANBAN_SCENARIO_IDS, PLAN_SCENARIOS } = await import(join(REPO, "app/src/lib/__fixtures__/planScenarios.mjs"));
// PlanKanban's `max-w-sm`. An ended plan once put thirty cards in one lane two
// thirds of the window wide, and nothing here measured a lane.
const LANE_MAX_REM = 24;
// A desk row: one line of text plus its padding is ~57px and a second line
// ~77, so one line is held under 64. Stacked (a phone-narrow row), the verb's
// line plus a two-line title is ~83, so that is held under 92.
const ROW_MAX = 64;
const ROW_MAX_NARROW = 92;

const APP = process.env.APP || "http://localhost:3003";
const API = process.env.API || "http://localhost:8002";
const MOCK_PORT = Number(process.env.MOCK_PORT || 8012);
const MOCK = `http://localhost:${MOCK_PORT}`;
const P = STORY.project.id;

// An app Duct ships, on its own page (#915).
const APP_PAGE = `/apps/${SOLO_APPS.find((app) => app.shipped === "post-studio").app_id}`;
/** Opens Duct's chat beside the app (#981): the split takes the window's width, and a phone shows the chat. */
async function askDuct(page) {
  await page.getByRole("button", { name: "Ask Duct" }).click();
  await page.getByLabel("Message Duct").waitFor({ timeout: 15000 });
  await page.waitForTimeout(400);
}

// A screen is its address, or `{ route, name, then }` for a state reached by a press.
const SCREENS = [
  // The SEO hub as onboarding reaches it: without a parameter it sends a person on to the SEO audit app (#950).
  "/insights/organic-growth", "/audit/seo?session=none", "/content", "/content?tab=brand", "/execute", "/connections",
  "/apps", "/artifacts", "/activity", "/usage", "/projects", `/project/${P}`,
  "/settings/models", "/settings/profile", "/settings/agents",
  "/memory", `/project/${P}/memory`,
  // Editor Studio as a browser draws it: the list, and one video read-only.
  "/editor", `/editor/${fixtures.SHOWCASE.editorVideoId}`,
  // Workspaces have the same header (#992): the plan board, a post, and
  // Canvas, whose name is its row of conversations.
  "/content/plan", `/content/posts/${fixtures.SHOWCASE.postedPostId}`, "/canvas",
  APP_PAGE, { route: APP_PAGE, name: `${APP_PAGE}+chat`, then: askDuct },
];
const nameOf = (screen) => (typeof screen === "string" ? screen : screen.name);
// ROUTES=/connections,/apps/<id>+chat checks those alone.
const ROUTES = process.env.ROUTES
  ? process.env.ROUTES.split(",").map((wanted) => SCREENS.find((screen) => nameOf(screen) === wanted) || wanted)
  : SCREENS;
// The design canvas's sizes (design/tools/screens.mjs VARIANTS). WebKit runs
// where WebKit ships: the phone and the iPad (Safari) and the desktop app's
// window (WKWebView). The wide screens are Chromium's alone, since nobody
// runs the desktop app at 3840 and Safari's layout there is Chromium's.
const WIDTHS = [
  { width: 390, height: 844, webkit: true },
  { width: 820, height: 1180, webkit: true },
  { width: 1100, height: 760, webkit: true },
  { width: 1180, height: 820, webkit: true },
  { width: 1440, height: 900 },
  { width: 2560, height: 1440 },
  { width: 3840, height: 2160 },
];
const PX = 1; // sub-pixel rounding
// The reader's text size, in percent, that every screen still fits a phone at.
const LARGE_TEXT = 150;
// The top bar's height, its name's size, and how far under the bar a page may
// start: its own top padding (1.25rem, 1rem on a phone). Anything more is a
// band back between the bar and the work. In rem, like the app: past 3000px
// the root grows (styles/base.css), so at 3840 the same bar is 78px, and a
// rule in pixels failed every screen there in CI (#1002).
const BAR_REM = 3.25;
const BAR_NAME_REM = 0.875;
const PAGE_PAD_REM = 1.25;
// What measure() answers for a name that is in the bar for a screen reader only.
const READ_OUT = "(read out)";

const build = mkdtempSync(join(tmpdir(), "duct-layout-"));
writeFileSync(join(build, "insights-pause.json"), JSON.stringify(fixtures.insightsFrames()));
writeFileSync(join(build, "content-plan.json"), JSON.stringify(fixtures.contentFrames()));
writeFileSync(join(build, "audit-run.json"), JSON.stringify(fixtures.auditFrames()));
writeFileSync(join(build, "routes.json"), JSON.stringify(fixtures.routes()));
const mock = spawn(process.execPath, [join(REPO, "app/scripts/mock-agent-backend.mjs"), String(MOCK_PORT)], {
  env: { ...process.env, FIXTURES_DIR: build, ROUTES_FILE: join(build, "routes.json"), FRAME_MS: "20" },
  stdio: ["ignore", "ignore", "inherit"],
});

const failures = [];
const fail = (where, what) => failures.push(`${where}  ${what}`);

try {
  await waitFor(`${MOCK}/api/agents`, 15000);
  for (const engine of ENGINES) {
    const tag = engine === "chromium" ? "" : ` ${engine}`;
    const browser = await playwright[engine].launch({ headless: true });
    const deskScenes = (await fetch(`${APP}/preview`).then((r) => r.ok).catch(() => false))
      ? DESK_SCENARIOS.map((s) => s.id)
      : null;
    if (!deskScenes) console.log("desk scenarios skipped: /preview is dev-only");
    try {
      for (const { webkit: inWebKit, ...viewport } of WIDTHS) {
        if (engine === "webkit" && !inWebKit) continue;
        const context = await browser.newContext({ viewport, colorScheme: "dark", locale: "en-GB" });
        await context.route(new RegExp(`^${API.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`), (route) =>
          route.continue({ url: route.request().url().replace(API, MOCK) }));
        await context.addCookies([{ name: "duct_consent", value: "rejected", url: APP }]);
        const page = await context.newPage();
        page.setDefaultTimeout(30000);
        await signIn(page);

        const titles = [];
        for (const screen of ROUTES) {
          const { route, name = route, then } = typeof screen === "string" ? { route: screen } : screen;
          const where = `${name} @${viewport.width}${tag}`;
          await open(page, `${APP}${route}`);
          await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
          await page.waitForSelector('.app-header h1, [data-slot="page-header"] h1', { timeout: 20000 }).catch(() => {});
          if (then) await then(page);
          await page.waitForTimeout(400);
          const m = await page.evaluate(measure);
          if (m.h1Count !== 1) fail(where, `${m.h1Count} visible <h1>, expected 1`);
          // The bar is every screen's header: one row, nothing past its end.
          if (Math.abs(m.bar.height - BAR_REM * m.rem) > PX) fail(where, `the top bar is ${m.bar.height}px tall, expected ${BAR_REM}rem (${BAR_REM * m.rem}px)`);
          if (m.bar.overflow > PX) fail(where, `the top bar's contents run ${m.bar.overflow}px past its end`);
          for (const text of m.bar.outside) fail(where, `"${text}" is not on the top bar's one row`);
          if (m.bar.collide > PX) fail(where, `the top bar's name and its buttons overlap by ${m.bar.collide}px`);
          if (!m.header) {
            // Named in the bar, and the page starts with its work.
            if (!m.bar.title) {
              fail(where, "no PageHeader: the top bar does not say what this screen is");
              continue;
            }
            // Canvas's name is its row of conversations, and its <h1> is read out only.
            if (m.bar.title !== READ_OUT && Math.abs(parseFloat(m.bar.fontSize) - BAR_NAME_REM * m.rem) > PX / 2) {
              fail(where, `the bar's name is ${m.bar.fontSize}, expected ${BAR_NAME_REM}rem (${BAR_NAME_REM * m.rem}px)`);
            }
            if (m.page && m.page.top > (BAR_REM + PAGE_PAD_REM) * m.rem + PX) fail(where, `the page starts ${m.page.top}px down: a band between the top bar and the work`);
            for (const text of m.repeats) fail(where, `"${text}" is said again in the page: the name is said once, in the top bar`);
          } else if (m.bar.title) {
            fail(where, `the top bar names the page ("${m.bar.title}") over a headline of its own`);
          }
          if (!m.header) {
            // No headline to place.
          } else if (m.header.centred) {
            // A single-action page centres its hero (Page width="focus" with
            // PageHeader align="center"), so it is held to the middle of its
            // page instead of the shared edge, and kept out of the edge set.
            if (!m.page.focus) fail(where, "a centred title on a page that is not width=\"focus\"");
            if (Math.abs(m.header.centre - m.page.centre) > PX) {
              fail(where, `centred title's middle is at ${m.header.centre}px, its page's at ${m.page.centre}px`);
            }
          } else if (Math.abs(m.header.left - m.page.left) > PX) {
            fail(where, `title starts at ${m.header.left}px, its page at ${m.page.left}px`);
          }
          if (m.header && !m.header.centred) titles.push({ route, ...m.header });
          if (m.overflow > PX) fail(where, `page is ${m.overflow}px wider than the window`);
          if (viewport.width < 640) {
            const { past, culprits } = await pastTheSide(page, LARGE_TEXT);
            if (past > PX) fail(where, `page runs ${past}px off the side at ${LARGE_TEXT}% text: ${culprits.join(", ")}`);
          }
          // One line of state on a desktop; a phone may take two.
          const maxLines = viewport.width < 640 ? 2 : 1;
          if (m.statusLines > maxLines) fail(where, `header status wraps to ${m.statusLines} lines`);
          for (const row of m.misalignedRows) {
            fail(where, `card footers in one grid row differ by ${row}px`);
          }
          for (const block of m.centred) {
            fail(where, `a ${block}px column is centred inside a left-aligned page — it moves the content's left edge off the title's`);
          }
          for (const text of m.squeezed) {
            fail(where, `"${text.text}" is cut to ${text.width}px — the layout should wrap, not crush it`);
          }
        }

        // The desk in every generated situation (lib/__fixtures__/deskScenarios.mjs),
        // through /preview, which only a dev server has: under `next start` this
        // half is skipped and says so. The arrangement's counts are held by
        // check:desk; this holds what only a browser can see — the clamps.
        if (deskScenes) {
          for (const id of deskScenes) {
            const where = `desk scenario ${id} @${viewport.width}${tag}`;
            await open(page, `${APP}/preview/frame?scene=desk-scenario-${id}&theme=dark`);
            await page.waitForSelector('[data-slot="page-header"] h1', { timeout: 20000 }).catch(() => {});
            await page.waitForTimeout(400);
            const d = await page.evaluate(measureDesk);
            if (d.leads > 1) fail(where, `${d.leads} lead items, expected at most one`);
            // Two lines where the desk's own column is phone-narrow: on an
            // iPad portrait the sidebar takes 16rem beside it, and the column
            // is close to a phone's width whatever the window is.
            if (d.h1Lines > (viewport.width < 640 || d.columnRem < 32 ? 2 : 1)) fail(where, `the headline runs to ${d.h1Lines} lines`);
            if (d.overflow > PX) fail(where, `page is ${d.overflow}px wider than the window`);
            // A row is one line where it has room. Where its own container
            // is phone-narrow the verb and age take a line above the title and
            // the title gets two: on one line beside them a phone cut it two
            // words in, an ellipsis mid-sentence (DESIGN.md's desk rule 7).
            // Each row says which layout it drew (its grid's column count),
            // so the limit follows the row's breakpoint, not the window's.
            for (const r of d.rows.filter((x) => x.h > (x.stacked ? ROW_MAX_NARROW : ROW_MAX))) {
              fail(where, `a row is ${r.h}px tall: its title is not held to ${r.stacked ? "two lines under its verb" : "one line"}`);
            }
            if (d.leadTitleLines > 2) fail(where, `the lead's title runs to ${d.leadTitleLines} lines`);
          }
          // The content plan board, in every generated plan as the agenda and in
          // the Kanban scenes as the Kanban: nothing wider than the window,
          // nothing crushed, no lane wider than a card should be. (The comment
          // said "and as the Kanban" for a week while only the agenda was
          // visited, which is how a two-thirds-wide lane got through.)
          const planScenes = [
            ...PLAN_SCENARIOS.map((s) => s.id),
            ...KANBAN_SCENARIO_IDS.map((id) => `${id}-kanban`),
          ];
          for (const id of planScenes) {
            const where = `plan scenario ${id} @${viewport.width}${tag}`;
            await open(page, `${APP}/preview/frame?scene=plan-scenario-${id}&theme=dark`);
            await page.waitForSelector('[aria-label="Plan strategy"], [data-slot="segmented"], [aria-pressed]', { timeout: 20000 }).catch(() => {});
            await page.waitForTimeout(300);
            const m = await page.evaluate(measure);
            if (m.overflow > PX) fail(where, `page is ${m.overflow}px wider than the window`);
            for (const text of m.squeezed) fail(where, `"${text.text}" is cut to ${text.width}px`);
            if (m.widestLaneRem > LANE_MAX_REM + 0.1) {
              fail(where, `a Kanban lane is ${m.widestLaneRem.toFixed(1)}rem wide; lanes stop at ${LANE_MAX_REM}rem`);
            }
          }
        }

        // Same left edge and same size for every page title at this width,
        // among pages of one frame. Up to a laptop the two frames share an
        // edge; past the cap (81rem) a capped page centres its column and a
        // tool surface keeps the window's edge, which is the design (give
        // the room to the board, read down the middle), not a drift.
        const plain = titles.filter((t) => t.size !== "hero");
        const sharesEdge = viewport.width <= 1440;
        const lefts = new Set(titles.filter((t) => sharesEdge || !t.wide).map((t) => Math.round(t.left)));
        const wideLefts = new Set(titles.filter((t) => t.wide).map((t) => Math.round(t.left)));
        if (wideLefts.size > 1) {
          fail(`@${viewport.width}${tag}`, `full-width page titles start at ${[...wideLefts].join(", ")}px — one edge expected`);
        }
        if (lefts.size > 1) {
          fail(`@${viewport.width}${tag}`, `page titles start at ${[...lefts].join(", ")}px — one edge expected`);
        }
        const sizes = new Set(plain.map((t) => t.fontSize));
        if (sizes.size > 1) fail(`@${viewport.width}${tag}`, `page titles at ${[...sizes].join(", ")} — one size expected`);
        await context.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  mock.kill();
}

if (failures.length) {
  console.error(`✗ ${failures.length} layout failure(s):`);
  for (const f of failures) console.error(`    ${f}`);
  console.error(
    "\n  Each one is a rule in app/DESIGN.md (\"The page frame\"). Fix the screen, not the check:" +
      "\n  the name, state and buttons come from PageHeader and are drawn in the top bar (ui/app-bar.jsx)," +
      "\n  grids from TileGrid, cards from ui/card with a CardFooter."
  );
  process.exit(1);
}
console.log(`layout OK — ${ROUTES.length} screens at ${ENGINES.map((e) => `${WIDTHS.filter((w) => e !== "webkit" || w.webkit).length} widths in ${e}`).join(", ")}`);

// Runs in the page: the desk's slots, whatever the generated content was.
function measureDesk() {
  const h1 = document.querySelector('[data-slot="page-header"] h1');
  const lines = (el) => (el ? Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) : 0);
  const lead = document.querySelector('[data-desk="lead"]');
  return {
    leads: document.querySelectorAll('[data-desk="lead"]').length,
    h1Lines: lines(h1),
    columnRem: h1 ? h1.closest('[data-slot="page-header"]').getBoundingClientRect().width / parseFloat(getComputedStyle(document.documentElement).fontSize) : 0,
    leadTitleLines: lines(lead?.querySelector("h2")),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    // A stacked row (below its @md) has two grid columns, mark and words;
    // the one-line row has a third, for the number and age.
    rows: [...document.querySelectorAll('[data-desk="row"]')].map((r) => ({
      h: Math.round(r.getBoundingClientRect().height),
      stacked: getComputedStyle(r).gridTemplateColumns.trim().split(/\s+/).length < 3,
    })),
  };
}

// Runs in the page.
function measure() {
  const main = document.querySelector("#main-content") || document.body;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  // A heading inside an aria-hidden subtree is not in the page's outline: a
  // document thumbnail (ArtifactCards' DocumentThumbnail) draws the top of a
  // markdown document, its own "# Title" included, as a picture of it.
  // One on the whole screen, wherever it is drawn: in the top bar, or as the
  // headline of the two pages that keep one. The bar's can be read-out only
  // (Canvas, whose row of conversations is the name), which still counts.
  const h1s = [...document.querySelectorAll("h1")].filter((el) => (visible(el) || el.matches(".sr-only")) && !el.closest('[aria-hidden="true"]') && !el.closest("[inert]"));
  const headerEl = main.querySelector('[data-slot="page-header"]');
  const pageEl = main.querySelector('[data-slot="page"]');
  let header = null;
  let statusLines = 0;
  if (headerEl && pageEl) {
    const h1 = headerEl.querySelector("h1");
    const box = h1.getBoundingClientRect();
    header = {
      left: Math.round(box.left * 10) / 10,
      centre: Math.round((box.left + box.width / 2) * 10) / 10,
      centred: headerEl.dataset.align === "center",
      fontSize: getComputedStyle(h1).fontSize,
      size: headerEl.dataset.size,
      // A tool surface (.app-main-wide, Content Studio's board) fills the
      // window; every other page is a capped column, centred once the window
      // is wider than the cap.
      wide: Boolean(headerEl.closest(".app-main-wide")),
    };
    const status = headerEl.querySelector('[data-slot="page-status"]');
    if (status) {
      const lh = parseFloat(getComputedStyle(status).lineHeight) || 20;
      // line-clamp hides the overflow, so ask for the height it wanted.
      status.style.webkitLineClamp = "unset";
      status.style.display = "block";
      statusLines = Math.round(status.scrollHeight / lh);
      status.style.webkitLineClamp = "";
      status.style.display = "";
    }
  }
  const misalignedRows = [];
  for (const grid of main.querySelectorAll('[data-slot="tile-grid"]')) {
    const rows = new Map();
    for (const cell of grid.children) {
      if (!visible(cell)) continue;
      const top = Math.round(cell.getBoundingClientRect().top);
      if (!rows.has(top)) rows.set(top, []);
      rows.get(top).push(cell);
    }
    for (const cells of rows.values()) {
      const feet = cells
        .map((c) => c.matches('[data-slot="card"]') ? c.querySelector(':scope > [data-slot="card-footer"]') : null)
        .filter(Boolean)
        .map((f) => f.getBoundingClientRect().bottom);
      if (feet.length < 2) continue;
      const spread = Math.round(Math.max(...feet) - Math.min(...feet));
      if (spread > 1) misalignedRows.push(spread);
    }
  }
  // Truncation is for a long name in a column that has room for most of it;
  // a title ellipsised to a few letters means the row needed to wrap.
  const squeezed = [...main.querySelectorAll(".truncate, .line-clamp-1, .line-clamp-2")]
    .filter((el) => visible(el) && el.textContent.trim().length > 6)
    .filter((el) => el.clientWidth < 72 && el.scrollWidth > el.clientWidth + 1)
    .slice(0, 5)
    .map((el) => ({ text: el.textContent.trim().slice(0, 30), width: Math.round(el.clientWidth) }));
  // A wide block centred with auto margins inside a framed page: its left
  // edge leaves the title's, which is the misalignment the Brand tab had at
  // wide windows (a max-w-4xl form under left-aligned tabs).
  const pageBox = pageEl?.getBoundingClientRect();
  const centred = pageEl
    ? [...pageEl.querySelectorAll("*")]
        .filter((el) => visible(el))
        .filter((el) => {
          const cs = getComputedStyle(el);
          const l = parseFloat(cs.marginLeft);
          const r = parseFloat(cs.marginRight);
          const w = el.getBoundingClientRect().width;
          if (!(l > 24 && Math.abs(l - r) < 2 && w > 400 && w < pageBox.width - 48)) return false;
          // A split's panes are regions of their own: a chat centres its measure in its pane, on Canvas and beside an app (#981).
          if (el.closest('[data-slot="split-workspace"]')) return false;
          for (let a = el.parentElement; a && a !== pageEl; a = a.parentElement) {
            if (getComputedStyle(a).textAlign === "center") return false;
          }
          return true;
        })
        .slice(0, 3)
        .map((el) => Math.round(el.getBoundingClientRect().width))
    : [];
  // The top bar: one row of 52px, the name on the left and the buttons on
  // the right, nothing past its end and nothing off its row.
  const barEl = document.querySelector(".app-header");
  const barRow = barEl?.firstElementChild;
  const barBox = barEl?.getBoundingClientRect();
  const lead = barEl?.querySelector('[data-slot="app-bar-lead"]');
  const actions = barEl?.querySelector('[data-slot="app-bar-actions"]');
  const barH1 = barEl?.querySelector("h1");
  const barTitle = barH1?.textContent.trim() || "";
  const inBar = barEl ? [...barEl.querySelectorAll("a, button, h1, [data-slot='page-status']")].filter((el) => visible(el) && !el.closest(".sr-only") && !el.matches(".sr-only")) : [];
  const outside = inBar
    .filter((el) => {
      const r = el.getBoundingClientRect();
      // A finger's target may be taller than the bar's row; its middle is still on it.
      const mid = r.top + r.height / 2;
      return mid < barBox.top || mid > barBox.bottom || r.right > barBox.right + 1 || r.left < barBox.left - 1;
    })
    .slice(0, 3)
    .map((el) => (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30));
  const leadEnd = lead && visible(lead) ? Math.max(0, ...[...lead.querySelectorAll("*")].filter(visible).map((el) => el.getBoundingClientRect().right)) : 0;
  const actionsStart = actions && visible(actions) ? Math.min(...[...actions.querySelectorAll("a, button")].filter(visible).map((el) => el.getBoundingClientRect().left), Infinity) : Infinity;
  // The name said again under the bar: a heading in the page with the same words.
  const repeats = barTitle
    ? [...main.querySelectorAll("h1, h2")]
        .filter((el) => visible(el) && !el.closest('[aria-hidden="true"]') && el.textContent.trim() === barTitle)
        .slice(0, 2)
        .map((el) => el.textContent.trim().slice(0, 30))
    : [];
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const laneWidths = [...main.querySelectorAll("[data-plan-lane]")]
    .filter(visible)
    .map((el) => el.getBoundingClientRect().width / rem);
  return {
    // The root's size in pixels: the bar's rules are in rem (BAR_REM above).
    rem,
    widestLaneRem: laneWidths.length ? Math.max(...laneWidths) : 0,
    bar: {
      height: barBox ? Math.round(barBox.height) : 0,
      overflow: barRow ? barRow.scrollWidth - barRow.clientWidth : 0,
      outside,
      collide: Number.isFinite(actionsStart) && leadEnd ? Math.round(leadEnd - actionsStart) : 0,
      // "(read out)" is READ_OUT above: this function runs in the page and cannot see it.
      title: barH1 && !barH1.matches(".sr-only") ? barTitle : barTitle && "(read out)",
      fontSize: barH1 ? getComputedStyle(barH1).fontSize : "",
    },
    repeats,
    centred,
    squeezed,
    h1Count: h1s.length,
    header,
    page: pageEl
      ? {
          top: Math.round(pageEl.getBoundingClientRect().top + window.scrollY),
          left: Math.round(pageEl.getBoundingClientRect().left * 10) / 10,
          centre: Math.round((pageEl.getBoundingClientRect().left + pageEl.getBoundingClientRect().width / 2) * 10) / 10,
          focus: pageEl.dataset.width === "focus",
        }
      : null,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    statusLines,
    misalignedRows,
  };
}

async function signIn(page) {
  await page.goto(`${APP}/`);
  await page.evaluate(({ user, project }) => {
    const b64 = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/=+$/, "");
    const token = `${b64({ alg: "none" })}.${b64({ sub: user.email, name: user.name, email: user.email, exp: Math.floor(Date.now() / 1000) + 86400 })}.sig`;
    localStorage.setItem("duct_auth_token", token);
    localStorage.setItem("duct_projects", JSON.stringify([{ id: project.id, name: project.name, profile: { company: { name: project.name } } }]));
    localStorage.setItem("duct_active_project_id", project.id);
  }, { user: STORY.user, project: STORY.project });
}

// WebKit reports a navigation the page's own client-side redirect replaced
// as "Frame load interrupted", where Chromium just follows it; the page that
// redirected there is the one to measure either way.
async function open(page, url) {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
  } catch (e) {
    if (!/interrupted/i.test(String(e?.message))) throw e;
    await page.waitForLoadState("domcontentloaded").catch(() => {});
  }
}

async function waitFor(url, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error(`fixture backend did not answer at ${url}`);
}
