// Every screen on the canvas, in canvas order. capture.mjs shoots each at
// every variant and keeps the 1440 light one as an editable board; layout.mjs
// rows them by `group`. Add a screen by adding an entry: `open` drives the app
// to the state worth drawing, against the story in
// app/src/lib/__fixtures__/solo-story.mjs.
//
// `workspace: true` is a full-bleed agent screen: it fills the window and
// scrolls inside, so it is shot at the window's height, never the page's.
// `board: false` keeps a screen on "As built" only; `variants` limits a screen
// to some sizes (the phone's navigation sheet exists only on the phone);
// `shot` picks the mock's <agent>@<shot>.json stream for this screen.
// `open` gets { page, app, story, plan, variant, fixtures }: ids the story
// does not name (a document, a post) come from fixtures.SHOWCASE.

// The sizes every screen is judged at, the same set check:layout measures.
// Phone, the desktop app's window and a laptop came first; the laptop again in
// dark is the theme people actually leave on. Tablets and wide screens were
// added on 2026-11-23, when the canvas had nothing between a phone and a
// laptop and nothing past one: an iPad Air either way up (the band where the
// sidebar and a split pane fight for room), a 4K screen at 150% scaling
// (2560, also every 27" QHD), and a 4K screen at 100% (3840), where text is
// smallest and a capped column leaves the most empty room.
export const VARIANTS = [
  { id: "1440", label: "Laptop · 1440 · light", width: 1440, height: 900, theme: "light", scale: 1, board: true },
  { id: "1440-dark", label: "Laptop · 1440 · dark", width: 1440, height: 900, theme: "dark", scale: 1 },
  { id: "1100", label: "Desktop app · 1100 · light", width: 1100, height: 760, theme: "light", scale: 1 },
  { id: "390", label: "Phone · 390 · light", width: 390, height: 844, theme: "light", scale: 2 },
  { id: "820", label: "Tablet · 820 · portrait", width: 820, height: 1180, theme: "light", scale: 2 },
  { id: "1180", label: "Tablet · 1180 · landscape", width: 1180, height: 820, theme: "light", scale: 2 },
  { id: "2560", label: "Wide · 2560 · 4K at 150%", width: 2560, height: 1440, theme: "light", scale: 1 },
  { id: "3840", label: "4K · 3840 · at 100%", width: 3840, height: 2160, theme: "light", scale: 1 },
];

const framed = (route) => async ({ page, app }) => {
  await page.goto(`${app}${typeof route === "function" ? route() : route}`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('.app-header h1, [data-slot="page-header"] h1', { timeout: 20000 }).catch(() => {});
};

const project = (story, path = "") => `/project/${story.project.id}${path}`;

// /start up to her answer, and on to step II: three screens share the walk.
async function startFound({ page, app, story }) {
  // Typed after hydration: the backend gate holds it, and a value filled
  // into the server's HTML is reset when React takes the field over.
  await page.goto(`${app}/start`, { waitUntil: "networkidle" });
  await page.locator("input").first().fill(story.company.site);
  await page.getByRole("button", { name: /Check my site/i }).click();
  // The twelve stones first, then the answer: wait for the card itself.
  await page.getByRole("heading", { name: /Found it\. Here/ }).waitFor({ timeout: 30000 });
  await page.getByText("Your link on Google").first().waitFor({ timeout: 30000 });
}

async function startAi(page) {
  await page.getByRole("button", { name: /Find the searches I could win/ }).click();
  await page.getByText("Paste an API key").waitFor({ timeout: 20000 });
}

// An overlay is opened on top of its page and shot with the page under it.
const dialog = (page) => page.getByRole("dialog").first().waitFor({ timeout: 20000 });
// A confirmation is an alertdialog, not a dialog (ui/alert-dialog).
const alert = (page) => page.getByRole("alertdialog").first().waitFor({ timeout: 20000 });
// Opened at its top, as a person sees it: focus can scroll a sheet, and a
// scroll kept from 1440 is wrong at any other width.
// The page goes back to its top too: a tile clicked below the fold scrolls
// the window, and a full-page shot of a scrolled page draws the overlay and
// the sidebar where the scroll left them, over the wrong part of the page.
const toTop = (page) => page.evaluate(() => {
  window.scrollTo(0, 0);
  document.querySelectorAll('[role="dialog"], [role="dialog"] *, [role="alertdialog"], [role="alertdialog"] *').forEach((el) => { el.scrollTop = 0; });
});

// A state of the canvas that no story session reaches (a comment being read, a
// report refused, a file dropped in), shot from its /preview scene. One size:
// these are for pointing at and commenting on, not for checking a layout.
const canvasState = (scene, title, then) => ({
  id: `state-${scene}`, group: "Work", title, route: `/preview/frame?scene=${scene}`, variants: ["1440"],
  open: async ({ page, app }) => {
    await page.goto(`${app}/preview/frame?scene=${scene}&surface=inline&theme=light`, { waitUntil: "networkidle" });
    // The frames a page or an app draws in report their height as they settle.
    await page.waitForTimeout(6000);
    await then?.(page);
  },
});

// A public share link's page, as /preview draws it (see "shared-report" below).
const sharedReport = (scene, then) => async ({ page, app }) => {
  await page.goto(`${app}/preview/frame?scene=${scene}&surface=inline&theme=light`, { waitUntil: "networkidle" });
  await page.getByRole("heading").first().waitFor({ timeout: 20000 });
  await then?.(page);
};

// Editor Studio works on recordings that are on the person's computer, so its
// screens exist only in the desktop app. This stands the shell in for them:
// the commands the editor asks (lib/editorShell.js, lib/folders.js) answered
// from the story, every other command answered with nothing, as a shell too
// old to know it would. Set before the page loads; one context per shot, so
// it never reaches another screen. `recorder` adds the recorder (#701),
// which no shipped shell has yet, so only the screen that shows it asks.
const desktopShell = (page, { folder, recordings, looks }, { recorder = false } = {}) => page.addInitScript(({ folder, recordings, looks, recorder }) => {
  // The helper sends a frame as a JPEG in base64url. The story's frames are
  // drawings, so each is painted here and sent the same way.
  const jpeg = async (svg) => {
    const picture = new Image();
    picture.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await picture.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: picture.width, height: picture.height });
    canvas.getContext("2d").drawImage(picture, 0, 0);
    return canvas.toDataURL("image/jpeg", 0.85).split(",")[1].replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  };
  const glance = async (path) => {
    const look = looks[path];
    if (!look) return { path, code: "not_found" };
    return { path, seconds: look.seconds, width: look.width, height: look.height, bytes: look.size, image: look.frame ? await jpeg(look.frame) : null };
  };
  const jobs = new Map();
  // What Apple's picker hands back: the story's own screen, as the shell would picture it.
  const shown = (path) => (looks[path]?.frame ? `data:image/svg+xml,${encodeURIComponent(looks[path].frame)}` : null);
  const recording = {
    recorder_access: () => ({ input: "allowed", camera: "allowed", mic: "allowed" }),
    recorder_pick: () => ({ id: "pick-window", kind: "window", name: "Safari", detail: "Envelopes", image: shown("takes/tax-pot-walkthrough.mov"), canTrim: true }),
    recorder_devices: () => ({
      camera: [{ id: "cam-built-in", name: "FaceTime HD Camera", detail: "Built in" }],
      mic: [{ id: "mic-built-in", name: "MacBook Pro Microphone", detail: "Built in" }],
    }),
    recorder_level: () => 0.6,
    recorder_status: () => ({ phase: "idle" }),
  };
  const answers = {
    get_shell_info: () => ({ version: "0.9.0", capabilities: { editorStudio: true, attachedFolders: true, recorder } }),
    ...(recorder ? recording : {}),
    editor_status: () => ({ ready: true, reason: null, protocol: 1, jobs: ["probe", "thumbnail", "audio", "transcribe", "cut", "render", "upload"] }),
    folder_grants: () => [{ grant_id: folder.grant_id, name: folder.name, available: true, last_used: 1 }],
    get_provider_key: ({ provider }) => (provider === "openrouter" ? "story" : ""),
    device_call: ({ request }) => {
      const pattern = new RegExp(`^${String(request.args?.pattern || "").replace(/[.\\]/g, "\\$&").replaceAll("*", ".*")}$`);
      const dated = (path) => (request.args?.stat && looks[path] ? { size: looks[path].size, modified: Date.now() - looks[path].minutesAgo * 60_000 } : {});
      return { ok: true, matches: recordings.filter((path) => pattern.test(path)).map((path) => ({ path, is_dir: false, ...dated(path) })), truncated: false };
    },
    // Only the look at the recordings runs here; no screen in the set starts another job.
    editor_start: ({ request }) => {
      if (request.job !== "thumbnail") return { ok: false, code: "failed" };
      const id = `job-${jobs.size + 1}`;
      jobs.set(id, Promise.all(request.request.paths.map(glance)));
      return { ok: true, job_id: id };
    },
    editor_job: async ({ jobId }) => (jobs.has(jobId) ? { state: "done", result: { items: await jobs.get(jobId) } } : null),
  };
  window.__TAURI__ = { core: { invoke: async (command, args) => (answers[command] ? answers[command](args || {}) : null) } };
  // The desktop app keeps its session under its own key (lib/authFetch.js),
  // so the story's sign-in is carried across to it.
  const session = localStorage.getItem("duct_auth_token");
  if (session) localStorage.setItem("duct_auth_token__desktop", session);
}, { folder, recordings, looks, recorder });

export const SCREENS = [
  // --- Front door ---------------------------------------------------------------
  {
    id: "front-door", group: "Front door", title: "Front door · sign in", route: "/", signedOut: true,
    open: async ({ page, app }) => {
      await page.goto(`${app}/`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Google/i }).first().waitFor({ timeout: 20000 }).catch(() => {});
    },
  },
  {
    id: "start", group: "Front door", title: "Start · audit a site", route: "/start", signedOut: true,
    open: async ({ page, app }) => {
      await page.goto(`${app}/start`, { waitUntil: "domcontentloaded" });
      await page.locator("input").first().waitFor({ timeout: 20000 }).catch(() => {});
    },
  },
  { id: "start-found", group: "Front door", title: "Start · found your site, and the answer", route: "/start", signedOut: true, open: startFound },
  {
    // Step II, as a browser shows it: the desktop app for a ChatGPT plan, or
    // a key here. The desktop app's own first card is not capturable.
    id: "start-ai", group: "Front door", title: "Start · your AI: the desktop app, or a key here", route: "/start", signedOut: true,
    open: async (ctx) => {
      await startFound(ctx);
      await startAi(ctx.page);
    },
  },
  {
    // Step II skipped, as a newcomer meets it: a guest, no AI, nothing
    // connected. The story has both, so the two answers are given here.
    id: "start-score", group: "Front door", title: "Start · skipped: the free score, and Google Ads next", route: "/start", signedOut: true,
    open: async (ctx) => {
      const { page } = ctx;
      const answer = (json) => (route) => {
        const headers = { "access-control-allow-origin": route.request().headers().origin || "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
        return route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers }) : route.fulfill({ headers, json });
      };
      await page.route("**/data-sources", answer([{ connector_id: "google_ads", label: "Google Ads", status: "not_connected" }]));
      await page.route("**/api/providers/status", answer({ chatgpt_auth_enabled: true, providers: [{ id: "openai", source: "none", reachable: false, stored: false }] }));
      await startFound(ctx);
      await startAi(page);
      await page.getByRole("button", { name: /Not now, keep my answer/ }).click();
      await page.getByText("out of 100").waitFor({ timeout: 30000 });
      await page.getByRole("button", { name: "Connect Google Ads" }).waitFor({ timeout: 20000 });
      await page.waitForTimeout(1500);
    },
  },
  {
    // A key the provider turned down: one sentence and where to get another,
    // never the provider's raw reply. The reply is in the answer on purpose,
    // so a capture that shows it is the regression.
    id: "start-ai-rejected", group: "Front door", title: "Start · a key the provider rejected", route: "/start", signedOut: true,
    open: async (ctx) => {
      const { page } = ctx;
      await page.route("**/api/providers/*/verify", (route) => {
        const origin = route.request().headers().origin || "*";
        const cors = { "access-control-allow-origin": origin, "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        return route.fulfill({
          headers: cors,
          json: { ok: false, code: "invalid_key", detail: "Error code: 401 - {'error': {'message': 'Incorrect API key provided', 'type': 'invalid_request_error'" },
        });
      });
      await startFound(ctx);
      await startAi(page);
      await page.locator("#provider-key").fill("a-key-with-a-typo");
      await page.getByRole("button", { name: /Start the full audit/ }).click();
      await page.getByText("That key was rejected").waitFor({ timeout: 20000 });
    },
  },
  {
    id: "invite", group: "Front door", title: "Invitation", route: "/invite/tok1", signedOut: true,
    open: async ({ page, app }) => {
      await page.goto(`${app}/invite/tok1`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button").first().waitFor({ timeout: 20000 });
    },
  },
  // A public share link (#838). The page's own server asks the backend for
  // the link's card before the browser's fixtures can answer, and a fixture
  // token is a 404 wherever a backend is running, so these three are the
  // page's body from /preview, fed the designed-report fixture.
  { id: "shared-report", group: "Front door", title: "Shared report · opened by a stranger", route: "/r/tok1", signedOut: true, open: sharedReport("shared-report") },
  {
    id: "shared-report-report", group: "Front door", title: "Shared report · report this page", route: "/r/tok1", signedOut: true,
    open: sharedReport("shared-report", async (page) => {
      await page.getByRole("button", { name: "Report this page" }).click();
      await page.getByRole("dialog").waitFor();
    }),
  },
  { id: "shared-report-gone", group: "Front door", title: "Shared report · the link is off", route: "/r/tok1", signedOut: true, open: sharedReport("shared-report-gone") },
  {
    id: "authorize", group: "Front door", title: "Agent sign-in · consent", route: "/authorize",
    open: async ({ page, app }) => {
      await page.goto(`${app}/authorize?request=r1`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Allow/i }).first().waitFor({ timeout: 20000 });
    },
  },
  {
    id: "desktop-auth", group: "Front door", title: "Desktop sign-in · hand-off", route: "/desktop-auth", signedOut: true,
    open: async ({ page, app }) => {
      await page.goto(`${app}/desktop-auth?auth_code=story`, { waitUntil: "domcontentloaded" });
      await page.locator("main, h1").first().waitFor({ timeout: 20000 });
    },
  },

  // --- Work -----------------------------------------------------------------------
  { id: "home", group: "Work", title: "Home · the desk", route: "/insights/organic-growth", open: framed("/insights/organic-growth") },
  {
    id: "palette", group: "Work", title: "Command palette", route: "/insights/organic-growth#palette",
    open: async (ctx) => {
      await framed("/insights/organic-growth")(ctx);
      await ctx.page.keyboard.press("ControlOrMeta+k");
      await dialog(ctx.page);
    },
  },
  {
    id: "nav-sheet", group: "Work", title: "Navigation · phone", route: "/insights/organic-growth#nav", board: false, variants: ["390"],
    open: async (ctx) => {
      await framed("/insights/organic-growth")(ctx);
      await ctx.page.locator('[data-sidebar="trigger"]').first().click();
      await dialog(ctx.page);
    },
  },
  {
    id: "insights-session", group: "Work", title: "Insights workspace · a brief", route: "/insights/session", workspace: true,
    open: async ({ page, app, story }) => {
      await page.goto(`${app}/insights/session?q=${encodeURIComponent("Why are signups down when ROAS is up?")}&project=${story.project.id}`);
      await page.getByText("Which matters more this week?", { exact: true }).waitFor({ timeout: 60000 });
      // The options are radio rows (workspace/QuestionsCard), not chips.
      await page.getByRole("radio", { name: /^Retention/ }).click();
      await page.getByRole("button", { name: /Continue/ }).click();
      await page.getByText("Pause Performance Max, keep brand search").first().waitFor({ timeout: 60000 });
      await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 30000 }).catch(() => {});
      await page.frameLocator("iframe[title]").getByText("Signups are down.").waitFor({ timeout: 30000 }).catch(() => {});
      await page.getByText("The Legacy brand campaign stays untouched").first().scrollIntoViewIfNeeded().catch(() => {});
    },
  },
  {
    // A phone or an iPad in portrait shows one pane at a time, so no
    // document pane beside the chat and no full-screen button on it.
    id: "insights-focus", group: "Work", title: "Insights workspace · reading full screen", route: "/insights/session#focus", workspace: true,
    variants: ["1440", "1440-dark", "1100", "1180", "2560", "3840"],
    open: async (ctx) => {
      await SCREEN.get("insights-session").open(ctx);
      await ctx.page.getByRole("button", { name: "Read full screen" }).first().click();
      await dialog(ctx.page);
      await ctx.page.waitForTimeout(800);
    },
  },
  {
    // A blank tab: nothing is created until Start.
    id: "canvas", group: "Work", title: "Canvas · a blank tab", route: "/canvas", workspace: true,
    open: async ({ page, app, story }) => {
      await page.goto(`${app}/canvas?project=${story.project.id}`);
      await page.getByRole("heading", { name: "What are you trying to fix today?" }).waitFor({ timeout: 60000 });
    },
  },
  {
    // The insights session under the tab row, its brief as a frame on the board.
    id: "canvas-session", group: "Work", title: "Canvas · a session and its board", route: "/canvas#session", workspace: true,
    open: async (ctx) => {
      const { page } = ctx;
      await SCREEN.get("canvas").open(ctx);
      await page.getByLabel("What are you trying to fix today?").fill("Why are signups down when ROAS is up?");
      await page.getByRole("button", { name: "Start" }).click();
      await page.getByText("Which matters more this week?", { exact: true }).waitFor({ timeout: 60000 });
      await page.getByRole("radio", { name: /^Retention/ }).click();
      await page.getByRole("button", { name: /Continue/ }).click();
      await page.getByText("Pause Performance Max, keep brand search").first().waitFor({ timeout: 60000 });
      await page.locator('[role="status"]', { hasText: "Ready" }).first().waitFor({ timeout: 30000 }).catch(() => {});
    },
  },
  canvasState("canvas-start", "Start · say what you want done, or pick one up"),
  canvasState("canvas-tabs", "Tabs · working, needs you, started, blank"),
  canvasState("canvas-from-content-studio", "Start · opened from Content Studio"),
  canvasState("canvas-board-empty", "Board · nothing written yet"),
  canvasState("canvas-desk", "Board · pan, zoom and arrange"),
  canvasState("canvas-board-family", "Board · what builds on what"),
  canvasState("canvas-comments", "Board · a comment, opened", (page) => page.getByRole("button", { name: /comment.*(frame|thread|on )|^1$/i }).first().click({ timeout: 5000 }).catch(() => {})),
  canvasState("canvas-frame-links", "Board · a frame named in the chat"),
  canvasState("canvas-board-draft-page", "Board · a report being written"),
  canvasState("canvas-board-draft-app", "Board · an app being built"),
  canvasState("canvas-board-draft-fixing", "Board · a report being fixed"),
  canvasState("canvas-offline-recovery", "Board · a frame that could not load"),
  canvasState("canvas-board-pieces", "Frames · landing page, deck, phone screen"),
  canvasState("canvas-board-plan", "Frames · a content plan to accept"),
  canvasState("canvas-board-posts", "Frames · posts"),
  canvasState("canvas-board-media", "Frames · pictures and clips"),
  canvasState("canvas-board-files", "Frames · files"),
  canvasState("canvas-board-videos", "Frames · your own videos"),
  canvasState("designed-report-story", "Opened · a report"),
  canvasState("designed-report-app", "Opened · an app"),
  canvasState("designed-report-app-consent", "Opened · an app asking to use a tool"),
  canvasState("designed-report-tables", "Opened · the download menu", (page) => page.getByRole("button", { name: /download/i }).first().click()),
  canvasState("share-sheet", "Share · sample numbers or real ones", (page) => page.getByRole("button", { name: "Publish link" }).waitFor()),
  canvasState("share-sheet-blocked", "Share · a real name is still in there", (page) => page.getByRole("button", { name: /Change it to/ }).waitFor()),
  canvasState("share-sheet-live", "Share · the link is on", (page) => page.getByRole("button", { name: "Copy link" }).waitFor()),
  canvasState("brief-markdown", "Opened · a brief"),
  canvasState("doc-editor", "Opened · a document, edited in place"),
  {
    ...canvasState("doc-editor", "Opened · a picture from your library", async (page) => {
      await page.getByRole("button", { name: "Media" }).click();
      await page.getByRole("menuitem", { name: "From your library…" }).click();
      await page.getByRole("dialog").waitFor();
    }),
    id: "state-doc-editor-library",
  },
  // Apps (#915): the story lists six and pins three (scripts/shots/routes/apps.mjs).
  {
    id: "apps", group: "Work", title: "Apps", route: "/apps",
    open: async (ctx) => {
      await framed("/apps")(ctx);
      // Each card builds its app before it can draw the look inside.
      await ctx.page.waitForTimeout(4000);
    },
  },
  {
    id: "app", group: "Work", title: "An app on its own page", route: "/apps/:id",
    link: ({ fixtures }) => `/apps/${fixtures.SHOWCASE.appId}`,
    open: async (ctx) => {
      await framed(`/apps/${ctx.fixtures.SHOWCASE.appId}`)(ctx);
      await ctx.page.waitForTimeout(4000);
    },
  },
  // Daily brief (#910), the app Duct ships, state by state: its answers come
  // from a host no story session reaches, so each is shot from /preview.
  canvasState("daily-brief", "Daily brief · an idea worth posting"),
  canvasState("daily-brief-long", "Daily brief · German, one fact, a long word"),
  canvasState("daily-brief-done", "Daily brief · all three passed on"),
  canvasState("daily-brief-quiet", "Daily brief · a quiet day"),
  canvasState("daily-brief-empty", "Daily brief · nothing connected"),
  canvasState("daily-brief-loading", "Daily brief · reading the week"),
  canvasState("daily-brief-no-key", "Daily brief · no AI key"),
  canvasState("daily-brief-turned-off", "Daily brief · switched off"),
  canvasState("daily-brief-failed", "Daily brief · the idea did not arrive"),
  canvasState("daily-brief-cover", "Daily brief · no host"),
  // SEO audit (#950), the second app Duct ships, state by state, shot from
  // /preview for the same reason.
  canvasState("seo-audit", "SEO audit · the homepage check"),
  canvasState("seo-audit-previous", "SEO audit · what changed since the last visit"),
  canvasState("seo-audit-unchanged", "SEO audit · nothing changed"),
  canvasState("seo-audit-audited", "SEO audit · a full audit is stored"),
  canvasState("seo-audit-audited-long", "SEO audit · an audit's own long sentences"),
  canvasState("seo-audit-competitor", "SEO audit · a competitor's site"),
  canvasState("seo-audit-not-named", "SEO audit · a site the project does not name", async (page) => {
    const app = page.frameLocator("iframe").first();
    await app.getByRole("button", { name: "Check a competitor" }).click();
    await app.getByLabel("A competitor's website").fill("notnamed.example");
    await app.getByRole("button", { name: "Check this site" }).click();
    await page.waitForTimeout(2000);
  }),
  canvasState("seo-audit-long", "SEO audit · long words"),
  canvasState("seo-audit-reading", "SEO audit · reading the site"),
  canvasState("seo-audit-no-site", "SEO audit · no website yet"),
  canvasState("seo-audit-blocked", "SEO audit · the site turned the reader away"),
  canvasState("seo-audit-failed", "SEO audit · the check did not finish"),
  canvasState("seo-audit-unreachable", "SEO audit · the site could not be reached"),
  canvasState("seo-audit-turned-off", "SEO audit · switched off"),
  canvasState("seo-audit-cover", "SEO audit · no host"),
  // Planner (#962), the third app Duct ships, state by state, shot from
  // /preview for the same reason.
  canvasState("planner", "Planner · the week"),
  canvasState("planner-every-day", "Planner · a post for every date"),
  canvasState("planner-upcoming", "Planner · a plan still ahead"),
  canvasState("planner-pick-failed", "Planner · another plan did not load", async (page) => {
    const app = page.frameLocator("iframe").first();
    await app.getByRole("button", { name: "Two weeks of posts" }).click();
    await app.getByRole("menuitemradio", { name: /The December launch/ }).click();
    await app.getByText("That plan didn’t load.").waitFor({ timeout: 10000 });
  }),
  canvasState("planner-done", "Planner · this week is written"),
  canvasState("planner-ended", "Planner · the plan ended"),
  canvasState("planner-no-plan", "Planner · no plan yet"),
  canvasState("planner-no-plan-bare", "Planner · nothing to plan from"),
  canvasState("planner-long", "Planner · long words"),
  canvasState("planner-reading", "Planner · reading the plan"),
  canvasState("planner-failed", "Planner · the plan did not load"),
  canvasState("planner-turned-off", "Planner · switched off"),
  canvasState("planner-cover", "Planner · no host"),
  // Post studio (#963), the fourth app Duct ships, state by state, shot from
  // /preview for the same reason.
  canvasState("post-studio", "Post studio · the drafts waiting"),
  canvasState("post-studio-text", "Post studio · a text post leads"),
  canvasState("post-studio-video", "Post studio · a video leads"),
  canvasState("post-studio-pictures", "Post studio · slides with no finished picture"),
  canvasState("post-studio-clear", "Post studio · nothing waiting"),
  canvasState("post-studio-none", "Post studio · no posts yet"),
  canvasState("post-studio-not-out", "Post studio · a post didn’t go out"),
  canvasState("post-studio-awaiting", "Post studio · no word back yet"),
  canvasState("post-studio-long", "Post studio · long words"),
  canvasState("post-studio-reading", "Post studio · reading the posts"),
  canvasState("post-studio-failed", "Post studio · the posts could not be read"),
  canvasState("post-studio-turned-off", "Post studio · switched off"),
  canvasState("post-studio-press-refused", "Post studio · a press that did nothing", async (page) => {
    const app = page.frameLocator("iframe").first();
    await app.getByRole("button", { name: /^Take it back/ }).first().click();
    await app.getByText("Still scheduled.").waitFor({ timeout: 10000 });
  }),
  canvasState("post-studio-cover", "Post studio · no host"),
  // Duct's chat beside an app, on the app's own page (#981).
  canvasState("app-chat-open", "An app · Duct’s chat, before the first message"),
  canvasState("app-chat-working", "An app · the draft Duct is working on"),
  canvasState("app-chat-changed", "An app · what Duct changed, with Undo"),
  canvasState("app-chat-no-ai", "An app · Duct’s chat with no AI connected"),
  canvasState("app-change-card", "An app · Duct asks before it changes the app"),
  canvasState("app-change-making", "An app · while Duct changes it"),
  canvasState("app-change-done", "An app · changed for one person, with Undo"),
  canvasState("app-change-waiting", "An app · a change that waits for her yes"),
  canvasState("app-change-newer", "An app · Duct’s newer version, and hers"),
  canvasState("app-change-broken", "An app · a change that didn’t work"),
  // The screen the app took the place of. /audit/seo now sends a person on to
  // the app and keeps this screen for onboarding's arrival (`seoCheckPath`:
  // a crawl, a parked audit), so both are opened the way onboarding opens them.
  // A session nobody parked leaves the field as it always opened.
  { id: "seo-audit", group: "Work", title: "SEO Audit · the screen onboarding lands on", route: "/audit/seo", open: framed("/audit/seo?session=none") },
  {
    // The free score, read from the crawl onboarding made: the story's
    // prefetch answer carries it (scripts/shots/routes/onboarding.mjs).
    id: "seo-audit-score", group: "Work", title: "SEO Audit · the free score", route: "/audit/seo",
    open: async ({ page, app, story }) => {
      await framed("/audit/seo?crawl=crawl-solo")({ page, app, story });
      await page.getByText("out of 100").waitFor({ timeout: 20000 });
      await page.waitForTimeout(1500);
    },
  },
  {
    id: "audit-workspace", group: "Work", title: "SEO Audit workspace · a report", route: "/audit/seo/session", workspace: true,
    open: async ({ page, app, story }) => {
      const id = "11111111-2222-4333-8444-555555555555";
      await page.evaluate(({ sid, url, projectId }) => {
        sessionStorage.setItem(`audit_session_${sid}`, JSON.stringify({ url, project_id: projectId, report_mode: "template" }));
      }, { sid: id, url: `https://${story.company.site}`, projectId: story.project.id });
      await page.goto(`${app}/audit/seo/${id}`);
      await page.getByText("Your report is on the right").waitFor({ timeout: 45000 });
      await page.waitForTimeout(1500);
    },
  },
  {
    // Share sits in the report pane's bar, which a phone or an iPad in
    // portrait shows only as a tab.
    id: "audit-share", group: "Work", title: "SEO Audit workspace · share", route: "/audit/seo/session#share", workspace: true,
    variants: ["1440", "1440-dark", "1100", "1180", "2560", "3840"],
    open: async (ctx) => {
      await SCREEN.get("audit-workspace").open(ctx);
      await ctx.page.getByRole("button", { name: "Share", exact: true }).first().click();
      await dialog(ctx.page);
    },
  },
  { id: "changes", group: "Work", title: "Changes", route: "/execute", open: framed("/execute") },
  {
    id: "change-set", group: "Work", title: "Changes · reviewing a change set", route: "/execute#review",
    open: async (ctx) => {
      await framed("/execute")(ctx);
      await ctx.page.getByRole("button", { name: "Review" }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  { id: "scheduled", group: "Work", title: "Scheduled", route: "/scheduled", open: framed("/scheduled") },
  // The editor-built ids keep clear of the boards #599 was designed on
  // (editor, editor-new, ...): a screen's id is its board's name on the canvas,
  // and a refresh would overwrite the design.
  {
    id: "editor-built", group: "Work", title: "Editor Studio", route: "/editor",
    open: async (ctx) => {
      await desktopShell(ctx.page, ctx.fixtures.EDITOR_SHELL);
      await framed("/editor")(ctx);
    },
  },
  {
    id: "editor-built-new", group: "Work", title: "Editor Studio · new video", route: "/editor#new",
    open: async (ctx) => {
      await desktopShell(ctx.page, ctx.fixtures.EDITOR_SHELL);
      await framed("/editor#new")(ctx);
      await dialog(ctx.page);
      await ctx.page.getByRole("radio", { name: /tax-pot-walkthrough/ }).click();
      await toTop(ctx.page);
    },
  },
  {
    id: "editor-built-record", group: "Work", title: "Editor Studio · record a video", route: "/editor#record",
    open: async (ctx) => {
      await desktopShell(ctx.page, ctx.fixtures.EDITOR_SHELL, { recorder: true });
      await framed("/editor#record")(ctx);
      await dialog(ctx.page);
      // Shot with a window picked: the set-up as it is just before Start.
      await ctx.page.getByRole("button", { name: "Choose what to record" }).click({ timeout: 20000 });
      await ctx.page.getByRole("button", { name: "Change" }).waitFor({ timeout: 20000 });
      await toTop(ctx.page);
    },
  },
  {
    id: "editor-built-cut", group: "Work", title: "Editor Studio · reviewing the cuts", route: "/editor/:id",
    link: ({ fixtures }) => `/editor/${fixtures.SHOWCASE.editorVideoId}`,
    open: async (ctx) => {
      await desktopShell(ctx.page, ctx.fixtures.EDITOR_SHELL);
      await framed(`/editor/${ctx.fixtures.SHOWCASE.editorVideoId}`)(ctx);
      await ctx.page.getByRole("button", { name: "Apply cuts" }).waitFor({ timeout: 20000 });
    },
  },
  {
    id: "editor-built-publish", group: "Work", title: "Editor Studio · the render and the publishing kit", route: "/editor/:id#publish",
    link: ({ fixtures }) => `/editor/${fixtures.SHOWCASE.editorRenderedId}`,
    open: async (ctx) => {
      await desktopShell(ctx.page, ctx.fixtures.EDITOR_SHELL);
      await framed(`/editor/${ctx.fixtures.SHOWCASE.editorRenderedId}`)(ctx);
      await ctx.page.getByRole("tab", { name: "Publish" }).click();
      await ctx.page.getByLabel("Title", { exact: true }).waitFor({ timeout: 20000 });
    },
  },
  // A browser has no recordings to edit: the page says what the desktop app
  // does and lists the project's videos to read.
  { id: "editor-built-web", group: "Work", title: "Editor Studio · in a browser", route: "/editor", open: framed("/editor") },
  { id: "toolbox", group: "Work", title: "Toolbox", route: "/connections", open: framed("/connections") },
  {
    id: "toolbox-oauth", group: "Work", title: "Toolbox · a connected tool", route: "/connections#ga4",
    open: async (ctx) => {
      await framed("/connections")(ctx);
      await ctx.page.getByRole("button", { name: /Google Analytics/ }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  {
    id: "toolbox-key", group: "Work", title: "Toolbox · connecting with an API key", route: "/connections#apify",
    open: async (ctx) => {
      await framed("/connections")(ctx);
      await ctx.page.getByRole("button", { name: /Apify/ }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  {
    id: "toolbox-mcp", group: "Work", title: "Toolbox · adding an MCP server", route: "/connections#mcp",
    open: async (ctx) => {
      await framed("/connections")(ctx);
      await ctx.page.getByRole("button", { name: "Add an MCP server" }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },

  // --- Content Studio ---------------------------------------------------------------
  { id: "content", group: "Content Studio", title: "Content Studio · Plans", route: "/content", open: framed("/content") },
  { id: "content-posts", group: "Content Studio", title: "Content Studio · Posts", route: "/content?tab=posts", open: framed("/content?tab=posts") },
  { id: "content-analytics", group: "Content Studio", title: "Content Studio · Analytics", route: "/content?tab=analytics", open: framed("/content?tab=analytics") },
  { id: "content-discover", group: "Content Studio", title: "Content Studio · Discover", route: "/content?tab=discover", open: framed("/content?tab=discover") },
  { id: "content-library", group: "Content Studio", title: "Content Studio · Library", route: "/content?tab=library", open: framed("/content?tab=library") },
  { id: "content-brand", group: "Content Studio", title: "Content Studio · Brand", route: "/content?tab=brand", open: framed("/content?tab=brand") },
  { id: "content-accounts", group: "Content Studio", title: "Content Studio · Accounts", route: "/content?tab=accounts", open: framed("/content?tab=accounts") },
  {
    id: "content-session", group: "Content Studio", title: "Content workspace · a post", route: "/content/posts/new", workspace: true,
    open: async ({ page, app, plan }) => {
      await page.goto(`${app}/content/posts/new?plan_id=${plan.id}&day=2`);
      await page.getByText("Slide 1 is in so you can see the look").waitFor({ timeout: 60000 });
      await page.frameLocator('iframe[title="slide 1 preview"]').locator("img.bg").waitFor({ timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1200);
    },
  },

  {
    id: "content-plan", group: "Content Studio", title: "Plan board · full width", route: "/content/plan", workspace: true,
    open: async ({ page, app, plan }) => {
      await page.goto(`${app}/content/plan`, { waitUntil: "domcontentloaded" });
      await page.getByText(plan.name, { exact: false }).first().waitFor({ timeout: 30000 }).catch(() => {});
    },
  },
  {
    id: "plan-session", group: "Content Studio", title: "Content workspace · a plan", route: "/content/sessions/new", workspace: true, shot: "plan",
    open: async ({ page, app, story, plan }) => {
      // Revise plan: the board's own week, so the session and the board agree.
      await page.goto(`${app}/content/sessions/new?plan=${plan.id}&project=${story.project.id}`);
      await page.locator('[role="status"]', { hasText: /Ready|Done/ }).first().waitFor({ timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
    },
  },
  {
    // The plan session after "rethink the rest of the week": a proposal that
    // changes two days, drawn as those days alone (PlanChanges).
    id: "plan-session-change", group: "Content Studio", title: "Content workspace · changes to some days",
    route: "/content/sessions/new#change", workspace: true, shot: "plan-change",
    open: async ({ page, app, story, plan }) => {
      await page.goto(`${app}/content/sessions/new?plan=${plan.id}&project=${story.project.id}`);
      await page.getByText(/proposes changes? to/).first().waitFor({ timeout: 60000 }).catch(() => {});
      await page.waitForTimeout(1500);
    },
  },
  {
    // The same change after Accept: the whole plan again, opened on the days
    // the revision changed.
    id: "plan-session-change-saved", group: "Content Studio", title: "Content workspace · changes saved",
    route: "/content/sessions/new#change-saved", workspace: true, shot: "plan-change",
    open: async ({ page, app, story, plan, fixtures }) => {
      await page.route("**/api/content/plans/accept", (route) => route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": app, "access-control-allow-credentials": "true" },
        body: JSON.stringify(fixtures.reworkedPlan()),
      }));
      await page.goto(`${app}/content/sessions/new?plan=${plan.id}&project=${story.project.id}`);
      await page.getByRole("button", { name: "Accept" }).first().click({ timeout: 60000 }).catch(() => {});
      await page.getByText(/days? updated/).first().waitFor({ timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(800);
    },
  },
  {
    id: "post-view", group: "Content Studio", title: "A posted post", route: "/content/posts/:id", workspace: true,
    link: ({ fixtures }) => `/content/posts/${fixtures.SHOWCASE.postedPostId}`,
    open: async ({ page, app, fixtures }) => {
      await page.goto(`${app}/content/posts/${fixtures.SHOWCASE.postedPostId}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /Revise with Duct/i }).first().waitFor({ timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(1200);
    },
  },
  {
    id: "feed-sheet", group: "Content Studio", title: "Plan from your work · sheet", route: "/content?tab=plans&from=work",
    open: async (ctx) => {
      await framed("/content?tab=plans&from=work")(ctx);
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  {
    id: "publish-post", group: "Content Studio", title: "Publishing a post", route: "/content?tab=posts#publish",
    open: async (ctx) => {
      await framed("/content?tab=posts")(ctx);
      await ctx.page.getByRole("button", { name: "Approve" }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  {
    id: "clone-tiktok", group: "Content Studio", title: "Cloning a TikTok", route: "/content?tab=posts#clone",
    open: async (ctx) => {
      await framed("/content?tab=posts")(ctx);
      await ctx.page.getByRole("button", { name: "Clone a TikTok" }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },
  {
    id: "format-sheet", group: "Content Studio", title: "Library · a format", route: "/content?tab=library#format",
    open: async (ctx) => {
      await framed("/content?tab=library")(ctx);
      await ctx.page.getByRole("button", { name: "Carousel" }).first().click();
      await dialog(ctx.page);
      await toTop(ctx.page);
    },
  },

  // --- Library ------------------------------------------------------------------------
  { id: "documents", group: "Library", title: "Documents", route: "/artifacts", open: framed("/artifacts") },
  {
    id: "document", group: "Library", title: "A document", route: "/artifacts/:id",
    link: ({ fixtures }) => `/artifacts/${fixtures.SHOWCASE.artifactId}`,
    open: async (ctx) => {
      await framed(`/artifacts/${ctx.fixtures.SHOWCASE.artifactId}`)(ctx);
      await ctx.page.waitForTimeout(1500);
    },
  },
  { id: "activity", group: "Library", title: "Activity", route: "/activity", open: framed("/activity") },
  { id: "memory", group: "Library", title: "Memory · only you", route: "/memory", open: framed("/memory") },
  {
    id: "project-memory", group: "Library", title: "Memory · project", route: "/project/:id/memory",
    open: async (ctx) => framed(project(ctx.story, "/memory"))(ctx),
  },

  // --- Settings ---------------------------------------------------------------------------
  { id: "models", group: "Settings", title: "Your AI · what runs where", route: "/settings/models", open: framed("/settings/models") },
  { id: "models-accounts", group: "Settings", title: "Your AI · accounts", route: "/settings/models?tab=accounts", open: framed("/settings/models?tab=accounts") },
  { id: "models-usage", group: "Settings", title: "Your AI · usage", route: "/settings/models?tab=usage", open: framed("/settings/models?tab=usage") },
  { id: "models-thinking", group: "Settings", title: "Your AI · thinking and writing, opened", route: "/settings/models?job=thinking", open: framed("/settings/models?job=thinking") },
  {
    // Thinking and writing on a ChatGPT Go plan, the one plan state the
    // story's own setup does not show: Go reaches one model through Codex, so
    // a mode set to another OpenAI model says Luna runs it.
    id: "models-chatgpt-go", group: "Settings", title: "Your AI · thinking and writing on a ChatGPT Go plan", route: "/settings/models?job=thinking#chatgpt-go",
    open: async (ctx) => {
      const openai = { heavy: "gpt-6.1-sol", standard: "gpt-6.1-sol", light: "gpt-6-luna" };
      const answer = (body) => (route) => route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": ctx.app, "access-control-allow-credentials": "true" },
        body: JSON.stringify(body),
      });
      await ctx.page.route("**/api/providers/status", answer({
        chatgpt_auth_enabled: true,
        providers: [
          { id: "openai", label: "OpenAI", source: "subscription", reachable: true, stored: false, plan_type: "go", plan_only_model: "gpt-6-luna", engines: ["v1"], can: ["writing", "pictures"] },
          { id: "google_genai", label: "Google Gemini", source: "stored", reachable: true, stored: true, engines: ["v1"], can: ["writing", "pictures", "video", "transcripts"] },
        ],
        speech: { provider: "google_genai", model: "gemini-transcribe-1", source: "stored" },
        scheduled: { provider: "google_genai", model: "gemini-4-hydrogen", source: "stored", while_open: false },
        images: { provider: "google_genai", model: "gemini-3.1-flash-image", source: "stored" },
        videos: { provider: "google_genai", model: "veo-3.1-lite-generate-preview", source: "stored" },
      }));
      await ctx.page.route("**/api/user/model-settings", answer({ tiers: openai, auto_fallback: true, engine: "", image_model: "", video_model: "" }));
      await ctx.page.route("**/api/models/preview", answer({
        engine: "v1",
        tiers: Object.entries(openai).map(([id, model]) => ({ id, model, provider: "openai", runnable: true, serves: null, reason: null })),
      }));
      await framed("/settings/models?job=thinking")(ctx);
      await ctx.page.getByText("runs GPT-6 Luna here").first().waitFor({ timeout: 20000 }).catch(() => {});
    },
  },
  { id: "profile", group: "Settings", title: "Profile", route: "/settings/profile", open: framed("/settings/profile") },
  { id: "agents", group: "Settings", title: "Connect your AI agent", route: "/settings/agents", open: framed("/settings/agents") },
  { id: "projects", group: "Settings", title: "Projects", route: "/projects", open: framed("/projects") },
  {
    // The one destructive confirmation on the canvas, standing for all of
    // them: ui/alert-dialog, the object named in the title, a tinted action.
    id: "delete-project", group: "Settings", title: "Projects · deleting one", route: "/projects#delete",
    open: async (ctx) => {
      await framed("/projects")(ctx);
      await ctx.page.getByRole("button", { name: /^Delete / }).first().click();
      await alert(ctx.page);
    },
  },
  {
    id: "project", group: "Settings", title: "Project context", route: "/project/:id",
    open: async (ctx) => framed(project(ctx.story))(ctx),
  },
  {
    id: "members", group: "Settings", title: "Project members", route: "/project/:id/members",
    open: async (ctx) => framed(project(ctx.story, "/members"))(ctx),
  },
  { id: "usage", group: "Settings", title: "Usage", route: "/usage", open: framed("/usage") },
];


// An overlay opens its page the way that page's own entry does.
const SCREEN = new Map(SCREENS.map((s) => [s.id, s]));
