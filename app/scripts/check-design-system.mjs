#!/usr/bin/env node
/**
 * The design system, as a test over the source.
 *
 * Every finding in `docs/engineering/2026-09-06-design-system-contrast-review.md`
 * had been fixed once before, somewhere in the tree, and had come back. The
 * spinner's own docblock says twelve hand-rolled rings were consolidated into
 * it; seventeen `Loader2`s had arrived since. `DESIGN.md` said "no invented
 * sizes" beside 228 invented sizes. Prose in a guide cannot hold a convention
 * that a hundred files can each break in isolation — so this is the same move
 * the backend makes with `test_harness_boundaries.py`: state the rule as code,
 * and make breaking it fail.
 *
 * It is a **ratchet**, not a big bang. Each rule carries an `allow` list of the
 * files that still break it, with the reason. Removing a name is permanent:
 * the file can never regress. Adding one is a deliberate act and needs a
 * sentence saying why, exactly like the backend's allowlist.
 *
 * Run: `npm run check:design` (part of `check:parity`).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(jsx?|tsx?)$/.test(full)) out.push(full);
  }
  return out;
}

/** Comments carry reasoning about the old code, so they are not the code. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/[^\n]*/g, (m, p) => p + m.slice(p.length).replace(/./g, " "));
}

const HUES =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";

const RULES = [
  {
    id: "no-arbitrary-type",
    why: "Type is a two-size system plus `text-2xs` (11px). An invented size is a fourth scale nobody agreed to, and 179 of the 228 that existed were at or below 11px on muted grey.",
    fix: "Use text-xs, text-sm, or text-2xs for genuinely decorative labels.",
    re: /\btext-\[\d+(?:\.\d+)?(px|rem)\]/g,
    allow: new Map(),
  },
  {
    id: "no-palette-colour",
    why: "A raw Tailwind hue has no dark partner and no contrast guarantee. Eight hues were standing in for four meanings, and the ones used as text measured 2.1–2.7:1.",
    fix: "Use a semantic token: success, warning, destructive, info, primary, muted-foreground, brand.",
    re: new RegExp(String.raw`\b(?:dark:)?(?:text|bg|border|ring|fill|stroke|divide|from|to|via|shadow|outline|decoration)-(?:${HUES})-\d{2,3}\b`, "g"),
    allow: new Map([
      // Google's brand spec for the sign-in button. The review calls this out
      // as the one legitimate colour island in the tree.
      ["components/GoogleSignInButton.jsx", "Google's published button spec"],
      // The preview route's job is to show what the tokens resolve to, which
      // means naming colours that are not tokens.
      ["app/preview/system.jsx", "renders the palette itself"],
      ["app/preview/TokenSheet.jsx", "renders the palette itself"],
    ]),
  },
  {
    id: "no-hex-in-jsx",
    why: "A hex is a light-mode decision written where nothing can revisit it. Sixty of them inside a component whose shell used tokens is what produced a white table on a dark page.",
    fix: "Use a token, or declare the subtree a document by redefining the tokens on it.",
    re: /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-fA-F])/g,
    allow: new Map([
      ["components/GoogleSignInButton.jsx", "Google's published button spec"],
      ["components/workspace/CodeBlock.jsx", "the editor chrome is dark in both themes, deliberately"],
      ["app/preview/system.jsx", "renders the palette itself"],
      ["app/preview/TokenSheet.jsx", "renders the palette itself"],
      ["app/preview/inspect.js", "measures colours, so it parses and prints them"],
      ["components/audit/AuditReport.jsx", "one dashed rule drawn to match the report it frames"],
      ["components/content/platformGlyphs.jsx", "third-party platform brand marks"],
      ["shipped-apps/planner/parts.jsx", "the same platform marks: an app in a frame can import nothing of the page's (planner.test.js holds the two equal)"],
      ["components/GoogleAdsReport.js", "light-only report: a printed document that declares color-scheme"],
      // Browser and OS chrome. `themeColor` and the PWA manifest are read
      // before any stylesheet exists, so they cannot be a custom property.
      ["app/layout.js", "themeColor meta — read before CSS loads"],
      ["app/manifest.js", "PWA manifest — read by the OS, not the page"],
      ["app/(start)/layout.jsx", "themeColor meta — read before CSS loads"],
      // Colours that are content rather than chrome: the user's own brand
      // palette, and the previews of what a slide style looks like.
      ["components/content/BrandContextForm.jsx", "placeholders showing the user's own brand hexes"],
      ["components/content/StyleGallery.jsx", "previews of what each slide style paints"],
      ["components/canvas/CanvasArt.jsx", "small pictures of pages, slides and clips, on their own paper in both themes"],
      // Off-screen render surfaces and exported artwork: a slide is a picture
      // with its own ground, and it is captured, not displayed.
      ["lib/slideCapture.js", "the off-screen capture frame, never on screen"],
      ["lib/clipCapture.js", "the ground behind a video still sent to the model, never on screen"],
      ["artifacts/index.gen.js", "generated: a carousel template's page, whose slide is the brand's picture and follows no theme"],
      ["lib/carouselBrand.js", "the white and black ink worked out for a brand's own colour on a slide"],
      ["lib/__tests__/carouselBrand.test.js", "brand colours as a person types them, and the ink for each"],
      ["lib/slideDoc.js", "the exported slide document's own ground"],
      ["lib/themes.js", "per-insight accent marks, part of the report's identity"],
    ]),
  },
  {
    id: "no-native-confirm",
    why: "An OS modal cannot say what will happen, cannot be destructive, cannot be seen in /preview, and on the desktop webview reads as the browser accusing the user.",
    fix: "useConfirm() or <ConfirmDialog> from components/ui/confirm-dialog.",
    re: /\bwindow\.(confirm|alert|prompt)\s*\(/g,
    allow: new Map(),
  },
  {
    id: "no-hand-rolled-scrollbar",
    why: "Scrollbars are defined once in styles/base.css. The two sites this replaced disagreed with each other and with the app: the agent transcript had a webkit-only 3px thumb, and the project page carried `scrollbar-thin`, a plugin class nothing here installs, so it styled nothing while looking like a decision.",
    fix: "Nothing. The global rule in styles/base.css already covers a new scroll area; change it there if the treatment itself is wrong.",
    re: /::-webkit-scrollbar|\bscrollbar-(?:thin|thumb|track|none)\b/g,
    allow: new Map(),
  },
  {
    id: "no-loader2",
    why: "ui/spinner exists because twelve hand-rolled rings were consolidated into it. Seventeen Loader2s arrived afterwards, because nothing checked.",
    fix: "<Spinner /> from components/ui/spinner — it takes its colour from currentColor.",
    re: /\bLoader2\b/g,
    allow: new Map(),
  },
  {
    id: "no-sparkle-icon",
    why: "DESIGN.md has listed the sparkle as a tell since the anti-slop table was written, and nineteen of them were still in the app on 2026-12-09, because nothing checked. A sparkle says \"AI\" and nothing about what the control does (NN/g, \"The AI sparkles icon problem\").",
    fix: "An icon for what the control does (PenLine to write or revise, ImagePlus to make an image, Lightbulb for an idea or a guess, RotateCw to do it again), or no icon. That Duct does the work is said by the label and by what happens next.",
    re: /\b(?:Sparkles?|WandSparkles|Wand2?)\b/g,
    allow: new Map(),
  },
  {
    id: "no-hand-rolled-skeleton",
    why: "ui/skeleton is the one loading placeholder, and its look (a sheen over the muted ground, styles/skeleton.css) is defined once. Four content grids had rolled their own pulsing bg-muted boxes beside it, so the same wait looked like two different apps.",
    fix: "<Skeleton className=\"aspect-[4/5]\" /> from components/ui/skeleton, or SkeletonText / SkeletonList / SkeletonDocument for the three shapes that kept being retyped.",
    re: /\banimate-pulse\b(?=[^"'`]*\bbg-muted(?![\w-]))|\bbg-muted(?:\/\d+)?(?![\w-])(?=[^"'`]*\banimate-pulse\b)/g,
    allow: new Map(),
  },
  {
    id: "no-opacity-on-muted",
    why: "--muted-foreground is 7.8:1 because secondary text still has to be read. Halving it is not a lighter shade, it is 3.9:1, and the sites doing it were the 10px ones.",
    fix: "Use text-muted-foreground as it is; if it needs to be quieter, it needs to be less text.",
    re: /\btext-muted-foreground\/\d+\b/g,
    allow: new Map(),
  },
  // ── The page frame and the form primitives (2026-11-02 UI audit) ──────────
  // Each of these was measured before it was written down: page titles in six
  // places at three sizes, eight of sixteen screens opening on an explanatory
  // paragraph, twelve hand-made textareas at four radii (one of them commented
  // "kept for the one control the primitive does not cover" — the primitive
  // had simply never been generated), and 139 bordered boxes beside a Card
  // component nothing imported.
  {
    id: "no-raw-h1",
    why: "A page's title is PageHeader's. Hand-made titles drifted to six left edges, three sizes and three weights, and each arrived with a paragraph explaining the page under it.",
    fix: "<Page><PageHeader title=… status=… actions=… help=… /> from components/ui/page. Explanation goes in `help`.",
    re: /<h1\b/g,
    allow: new Map([
      ["components/ui/page.jsx", "the one place a page title is drawn"],
      ["app/not-found.js", "outside the app shell"],
      ["app/(auth)", "the front door has its own composition"],
      ["app/(start)", "onboarding has its own composition"],
      ["app/invite", "signed-out landing page"],
      ["components/settings/AgentConsent.jsx", "the agent sign-in page, signed out and outside the app shell like app/invite"],
      ["app/preview", "the preview harness"],
      ["shipped-apps", "an app that ships with Duct is drawn in a frame as a document of its own, from the frame kit and never from the page frame: its headline is that document's h1, as in every app the agent builds"],
      ["components/share/SharedReport.jsx", "the page behind a public share link: signed out and outside the app shell like app/invite; its headings are the failed and gone states, where the report's own title is absent"],
      ["components/onboarding", "the front door and onboarding"],
      ["components/AppErrorPanel.jsx", "the error boundary renders outside any page"],
      ["components/LocalBackendGate.jsx", "renders before the app shell exists"],
      ["components/content/PostViewport.jsx", "a workspace pane's own title strip, not a page"],
      ["components/workspace/ChatMarkdown.jsx", "markdown the agent wrote"],
      ["components/content/MarkdownSpec.jsx", "markdown the agent wrote"],
      ["lib/brief.js", "reads the heading out of an HTML brief as it streams (a regex over markup); draws nothing"],
      ["lib/__tests__/brief.test.js", "the HTML that reader is tested on"],
    ]),
  },
  {
    id: "no-page-toolbar",
    why: "The hand-composed `.page-toolbar` title row is gone; PageHeader replaced it.",
    fix: "PageHeader from components/ui/page.",
    re: /\bpage-toolbar(?:-[a-z]+)?\b/g,
    allow: new Map(),
  },
  {
    id: "no-raw-textarea",
    why: "ui/textarea is the multi-line field: the field radius, auto-growing, one focus ring. Twelve hand-made ones had four radii between them, including a capsule that clipped its own text.",
    fix: "<Textarea /> from components/ui/textarea.",
    re: /<textarea\b/g,
    allow: new Map([
      ["components/ui/textarea.tsx", "the primitive"],
      ["components/workspace/ChatInput.jsx", "the chat composer: a borderless box inside its own card"],
      ["components/insights/desk/DeskComposer.jsx", "the desk composer, same shape as ChatInput"],
      ["components/content/TextPostEditor.jsx", "an inline editor surface with no field chrome"],
    ]),
  },
  {
    id: "no-capsule-field",
    why: "A field is a rectangle with the field radius. Capsule inputs (shadcn's Luma style) are for one-line pills; on anything that can wrap they clip the text.",
    fix: "Leave the radius to the primitive. Badges and chips are the capsules.",
    re: /<(?:Input|Textarea|SelectTrigger)\b[^>]*\brounded-(?:full|2xl|3xl|4xl)\b/g,
    allow: new Map(),
  },
  {
    id: "no-primary-text",
    why: "--primary is the fill: dark enough for a white button label, and in dark mode too dark to read as text on the page (4.2:1). Orange words use --brand, which is the same orange in light and lifted in dark.",
    fix: "text-brand (and hover:text-brand). Keep bg-primary, border-primary and the bg-primary/NN tints.",
    re: /(?<![\w-])text-primary(?![\w-])/g,
    allow: new Map(),
  },
  {
    id: "no-hand-rolled-card",
    why: "ui/card is the one card: radius, padding, border, a footer pinned to the bottom so a row of cards lines up. Hand-made `rounded-xl border bg-card` boxes each picked their own.",
    fix: "<Card variant=… size=…> from components/ui/card; lists of one kind of thing are rows in one Card.",
    re: /\brounded-(?:lg|xl|2xl|3xl|4xl)\b(?=[^"'`]*\bbg-card\b)(?=[^"'`]*\bborder\b)/g,
    // A burn-down, not an allowlist: the boxes that existed when the rule
    // arrived. Lower it when you replace one; it can never go up.
    budget: 33,
    allow: new Map(),
  },
  {
    id: "no-hand-rolled-segmented",
    why: "ui/segmented is the one row of a few choices. Twelve had been made by hand, in five looks: seven had no radio role, none answered the arrow keys, and the plan board's could not wrap, so it ran off a phone at large text.",
    fix: "<Segmented aria-label=… value=… onChange=… options=… /> from components/ui/segmented.",
    // The track: a rounded row with 2px round its buttons.
    re: /(?<=["'`])(?=[^"'`]*\bflex\b)(?=[^"'`]*\brounded-(?:md|lg)\b)(?=[^"'`]*\sp-0\.5(?![\w.]))[^"'`]+/g,
    allow: new Map([["components/ui/segmented.jsx", "the one place the track is drawn"]]),
  },
  {
    id: "no-viewport-prefix-in-content",
    why: "The sidebar takes 16rem out of the window, and both agent panes are user-resizable, so `sm:` can fire while the box you are in is 300px. Each layout region declares a container for exactly this reason (app/AGENTS.md).",
    fix: "Use Tailwind's @-variants (@md, @xl, @3xl…), which ask the container.",
    re: /(?<=["' ])(?:sm|md|lg|xl|2xl):(?=[a-z[])/g,
    allow: new Map([
      // The genuine device concerns app/AGENTS.md lists: overlays positioned
      // against the window and the iOS zoom guard. (The pane toggle left this
      // list on 2026-10-28: it asks the split's own width now.)
      ["components/ConnectionBanner.jsx", "fixed to the viewport, not to a container"],
      ["components/CookieConsent.jsx", "fixed to the viewport, not to a container"],
      ["components/ui/sidebar.tsx", "the sidebar's mobile sheet is a device concern"],
      ["components/ui/dialog.tsx", "overlay sized against the window"],
      ["components/ui/sheet.tsx", "overlay sized against the window"],
      ["components/ui/alert-dialog.tsx", "overlay sized against the window"],
      ["components/audit/ShareReport.jsx", "dialog sized against the window"],
      ["components/commands/CommandPaletteTrigger.jsx", "hides the trigger's label on phones"],
      ["app/(app)/execute/page.jsx", "dialog sized against the window"],
      ["app/(auth)", "the sign-in split is a device concern"],
      ["app/(start)", "the onboarding split is a device concern"],
      ["app/preview", "the preview harness sizes frames to devices on purpose"],
      ["components/onboarding", "the onboarding split is a device concern"],
      ["components/ui/breadcrumb.tsx", "primitive, rendered in chrome as well as content"],
      ["app/not-found.js", "a bare page with no app shell around it"],
    ]),
  },
  // ── Rules that lived as sentences in app/AGENTS.md (moved here 2026-11-29) ──
  {
    id: "no-static-heavy-import",
    why: "Charts, Mermaid and the syntax highlighter are for one kind of surface. A static import in a module common screens reach ships them everywhere: one in ArtifactRenderer put ~110 KB of charts on every screen that drew a markdown card, and one Prism theme imported from the styles index shipped all ~45 (docs/engineering/2026-10-28-performance-review.md).",
    fix: "lazy(() => import(\"./TheChartPart\")) behind a placeholder of the same size, and import a package's single file by path. A new file that is itself only reached lazily goes on this allow list with the lazy() that reaches it.",
    re: /\bfrom\s*["'](?:recharts|@nivo\/[\w-]+|mermaid|react-syntax-highlighter(?!\/dist\/esm\/styles\/prism\/)[^"']*)["']/g,
    allow: new Map([
      ["components/artifacts/ChartSpecView.jsx", "reached only through lazy() in ArtifactRenderer"],
      ["components/content/AnalyticsView.jsx", "lazy() in app/(app)/content/page.jsx"],
      ["components/workspace/HighlightedCode.jsx", "lazy() in workspace/CodeBlock"],
      ["components/insight-blocks", "InsightBlock → InsightDashboard → the stored insight page, a chart surface"],
      ["app/preview", "the preview harness, dev only"],
      ["frame-kit/charts.tsx", "bundled only into the app kit's charts file (scripts/build-frame-kit.mjs), which a frame loads when its app imports it; the app never imports it"],
    ]),
  },
  {
    id: "no-hardcoded-token-key",
    why: "The session token's key differs per shell (the desktop app stores it under its own name), and lib/authFetch.js owns that choice. A hardcoded key reads or clears the wrong session.",
    fix: "authToken(), setAuthToken(), clearAuthToken() or AUTH_TOKEN_KEY from lib/authFetch.js.",
    re: /["'`]duct_auth_token(?:__desktop)?["'`]/g,
    allow: new Map([
      ["lib/authFetch.js", "the one home of the key"],
      ["lib/sessionHint.js", "inlined before paint with no imports; sessionHint.test.js holds it equal to authFetch"],
    ]),
  },
  {
    id: "no-raw-post-metric",
    why: "A post's numbers arrive under three sets of names (PostBridge's sync, migrated plans, manual entry). Reading one key directly shows nothing for the other two.",
    fix: "metricValue(perf, name) or metricsOf(perf) from lib/contentMetrics.js.",
    re: /\bperf\??\.[A-Za-z_]\w*/g,
    allow: new Map([["lib/contentMetrics.js", "walks METRIC_ALIASES, the one reader"]]),
  },
  {
    id: "no-local-formatter",
    why: "Every list, card and badge had grown its own fmtDate, fmtNum and prettify, and the copies drifted apart before they were consolidated into lib/format.js.",
    fix: "formatDate, formatTime, relativeTime, formatNumber, compactNumber, titleCase and the rest from lib/format.js.",
    re: /\b(?:function\s+|(?:const|let|var)\s+)(?:fmtDate|fmtNum|fmtNumber|prettify)\b/g,
    allow: new Map([
      ["lib/contentSchedule.js", "a local alias that binds lib/format's formatDate to the locale, not a copy"],
    ]),
  },
  {
    id: "no-hand-rolled-backdrop",
    why: "ui/dialog and ui/lightbox (Radix) bring the portal, focus trap, Escape and scroll lock. A hand-made `fixed inset-0` backdrop has none of them, and a `container-type` ancestor shrinks it to the container.",
    fix: "Dialog from components/ui/dialog, or Lightbox from components/ui/lightbox.",
    re: /\bfixed\b(?=[^"'`]*\binset-0\b)|\binset-0\b(?=[^"'`]*\bfixed\b)/g,
    allow: new Map([
      ["components/ui/dialog.tsx", "the primitive's own overlay"],
      ["components/ui/sheet.tsx", "the primitive's own overlay"],
      ["components/ui/alert-dialog.tsx", "the primitive's own overlay"],
      ["app/preview/system.jsx", "a scene note naming the anti-pattern"],
      ["components/editor/RecordingDrop.jsx", "not a dialog: a hint shown while a file is dragged over the window, portalled to the body, that takes no click and no focus"],
    ]),
  },
  {
    id: "no-direct-notification",
    why: "lib/notify.js picks the transport: the shell's notify command where getShellInfo() reports it (no desktop webview has the Notification constructor), the browser's otherwise, and only while the window is not focused.",
    fix: "Name the workspace with notifyAs and let hooks/useAgentNotifications.js call lib/notify.js.",
    re: /\bnew\s+(?:window\.)?Notification\s*\(/g,
    allow: new Map([["lib/notify.js", "the one transport"]]),
  },
];

/** `md:text-sm` is the iOS zoom guard, which every chat input needs. */
const EXEMPT_MATCH = new Set(["md:"]);
const EXEMPT_LINE = /md:text-sm/;

let failures = 0;
const summary = [];

for (const rule of RULES) {
  const hits = [];
  for (const file of walk(SRC)) {
    const rel = relative(SRC, file);
    const allowed = [...rule.allow.keys()].some((k) => rel === k || rel.startsWith(k + "/"));
    if (allowed) continue;

    const text = stripComments(readFileSync(file, "utf8"));
    const lines = text.split("\n");
    rule.re.lastIndex = 0;
    for (const m of text.matchAll(rule.re)) {
      const line = text.slice(0, m.index).split("\n").length;
      if (EXEMPT_MATCH.has(m[0]) && EXEMPT_LINE.test(lines[line - 1] || "")) continue;
      hits.push(`${rel}:${line}  ${m[0].trim()}`);
    }
  }

  if (rule.budget !== undefined && hits.length <= rule.budget) {
    summary.push(
      `✓ ${rule.id} (${hits.length} left of a budget of ${rule.budget}${
        hits.length < rule.budget ? ` — lower the budget to ${hits.length}` : ""
      })`
    );
    continue;
  }

  if (hits.length) {
    failures += hits.length;
    console.error(`\n✗ ${rule.id} — ${hits.length} violation(s)`);
    console.error(`  ${rule.why}`);
    console.error(`  → ${rule.fix}`);
    for (const h of hits.slice(0, 25)) console.error(`    ${h}`);
    if (hits.length > 25) console.error(`    … and ${hits.length - 25} more`);
  } else {
    summary.push(`✓ ${rule.id}${rule.allow.size ? ` (${rule.allow.size} allowed)` : ""}`);
  }
}

console.log(summary.join("\n"));

if (failures) {
  console.error(
    `\n${failures} violation(s). These are the conventions in app/DESIGN.md, held here so they` +
      `\nstay held — see docs/engineering/2026-09-06-design-system-contrast-review.md for what` +
      `\neach one cost the last time it drifted. If a file genuinely has to break a rule, add it` +
      `\nto that rule's \`allow\` map with the reason; that is a decision, not a way to quiet the check.\n`
  );
  process.exit(1);
}

console.log("\ndesign system OK");
