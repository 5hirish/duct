// The Duct theme as the code declares it: every colour token in both themes,
// read from app/src/app/styles (tokens.css, theme.css, onboarding.css), plus
// type, spacing, radii and shadows. One reader for every tool that shows or
// ships the theme: design-system.mjs writes it as the system's tokens.json,
// library.mjs draws it on the canvas's Foundations page and writes
// duct-theme.css, the one stylesheet every board takes its colours from.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const STYLES = join(REPO, "app/src/app/styles");
// What each colour is for, in a line. The values come from the stylesheets; the
// words come from DESIGN.md and the comments beside each declaration.
export const USAGE = {
  orange: "The literal brand orange the site and the wordmark's dot paint. A mark, never text: white on it is 3.1:1.",
  "orange-h": "Hover for a fill painted in the literal orange, on the marketing site.",
  navy: "The site's ink and the sign-in half's ground. Brand, not a theme colour: never paint app UI with it.",
  "navy-2": "Secondary navy on the marketing site.",
  "navy-3": "Muted navy on the marketing site.",
  white: "Pure white, the brand's paper.",
  off: "The site's off-white section ground.",
  background: "The page. Light is white; dark is warm charcoal, never navy or black.",
  foreground: "Body text and headings on background, card and popover.",
  card: "A Card's ground. The same white as background in light, one step lighter in dark (elevation lightens).",
  "card-foreground": "Text on card.",
  popover: "Menus, popovers, dialogs: the highest surface.",
  "popover-foreground": "Text on popover.",
  primary: "The one accent, as a FILL: the primary button, checks, tints, the hero card's border. Same orange in both themes with white on it. Never text: use brand.",
  "primary-foreground": "Label on a primary fill.",
  secondary: "Secondary button and quiet fills.",
  "secondary-foreground": "Text on secondary.",
  muted: "Quiet grounds: skeletons, code, a row's hover, chips.",
  "muted-foreground": "Secondary text: status lines, metadata, captions. 4.5:1 or better on background and card in both themes.",
  accent: "Hover and selected ground for menu items and ghost buttons.",
  "accent-foreground": "Text on accent.",
  destructive: "Failure and destruction: errors, the delete action (as a 10% tint with this as text), the failed state.",
  "destructive-foreground": "Text on a solid destructive fill, only where a tint cannot work.",
  success: "Good movement and done: an up delta that is good, Connected, Applied. Never decoration.",
  "success-foreground": "Text on a solid success fill.",
  warning: "Waiting: needs you, paused, stale. Always with a word or icon beside the colour.",
  "warning-foreground": "Text on a solid warning fill.",
  info: "Moving, or a state that is neither win nor problem (a key that works but isn't yours). Never a second accent.",
  "info-foreground": "Text on a solid info fill.",
  brand: "The brand orange as TEXT: links on hover, the scheduled count, an orange word. Equal to primary in light, lifted in dark.",
  "brand-foreground": "Text on a brand fill in dark.",
  border: "Hairlines between things already told apart: card edges, row dividers. A whisper on purpose.",
  input: "The fill behind a field and the track behind a switch. A surface, not an edge.",
  control: "The edge that says 'this is a field you can type in', about 2:1. The focused field gets ring at 3:1.",
  ring: "The focus ring, 3:1 or better on every surface it lands on.",
  "chart-1": "First chart series: the orange.",
  "chart-2": "Second chart series: warm ink.",
  "chart-3": "Third chart series: blue.",
  "chart-4": "Fourth chart series: sand.",
  "chart-5": "Fifth chart series: green.",
  sidebar: "The app sidebar's ground: a warm step off the page in light, a step above it in dark.",
  "sidebar-foreground": "Sidebar text.",
  "sidebar-primary": "The sidebar's accent fill.",
  "sidebar-primary-foreground": "Text on sidebar-primary.",
  "sidebar-accent": "The current page's row and a row's hover in the sidebar.",
  "sidebar-accent-foreground": "Text on sidebar-accent.",
  "sidebar-border": "The sidebar's edge and its dividers.",
  "sidebar-ring": "Focus ring inside the sidebar.",
  "tessera-cream": "Mosaic stone: the cream field of the threshold panels and the aqueduct's stones.",
  "tessera-grey": "Mosaic stone: grey, for joints and shade.",
  "tessera-ochre": "Mosaic stone: ochre, the warm detail stone; also onboarding's small labels.",
  "tessera-basalt": "Mosaic stone: basalt, the dark border stone.",
  "tessera-glass": "Mosaic stone: glass. Blue is water, and nothing else on a mosaic page is blue.",
  "tessera-terracotta": "Mosaic stone: terracotta, the brand orange. Consequence: the stone that marks what changed.",
  "start-ground": "The ground of /start and the sign-in half, flipping with the theme.",
};

export const light = {
  ...declarations(read("tokens.css"), ":root"),
  ...declarations(read("onboarding.css"), ":root"),
};
export const dark = {
  ...declarations(read("theme.css"), ".dark"),
  ...darkOf(read("onboarding.css")),
};
export const colorNames = Object.keys(USAGE).filter((n) => light[n] && isColor(light[n]));
export const tokens = {
  name: "Duct",
  version: 1,
  meta: {
    source: "github",
    repo: "5hirish/duct",
    ref: `main@${gitHead() || "unknown"}`,
    package: "app",
    paths: {
      tokens: ["app/src/app/styles/tokens.css", "app/src/app/styles/theme.css", "app/src/app/styles/onboarding.css"],
      docs: ["app/DESIGN.md"],
      assets: ["app/src/app/icon.svg", "app/public/art/mosaic", "app/public/icons"],
    },
    synced: new Date().toISOString().slice(0, 10),
  },
  color: {
    themes: [{ id: "light", name: "Light" }, { id: "dark", name: "Dark" }],
    tokens: colorNames.map((name) => {
      const value = { light: colorValue(light[name]) };
      // `var(--orange, …)` is the brand orange by name: kept as an alias.
      if (/^var\(--orange\b/.test(light[name])) value.light = "{orange}";
      if (dark[name] && dark[name] !== light[name]) value.dark = colorValue(dark[name]);
      return { name, value, usage: USAGE[name] };
    }),
  },
  type: {
    fonts: [],
    families: {
      "dm-sans": '"DM Sans", ui-sans-serif, system-ui, sans-serif',
      "jetbrains-mono": '"JetBrains Mono", ui-monospace, monospace',
      serif: 'Georgia, "Times New Roman", Times, serif',
    },
    groups: [
      {
        name: "Display",
        family: "serif",
        styles: [
          { name: "hero", fontSize: "36px", lineHeight: 1.25, fontWeight: 400, letterSpacing: "-0.025em", sample: "Good morning, Maya", usage: "The home screen's greeting (PageHeader size=\"hero\") and the signed-out front door. Nowhere else in the app." },
          { name: "wordmark", fontSize: "20px", lineHeight: 1.2, fontWeight: 700, sample: "duct", usage: "The wordmark, lowercase, with the orange dot." },
        ],
      },
      {
        name: "Text",
        family: "dm-sans",
        styles: [
          { name: "title", fontSize: "24px", lineHeight: 1.25, fontWeight: 600, letterSpacing: "-0.025em", sample: "1 thing needs you.", usage: "The page title, drawn only by PageHeader: one per screen, the same size and left edge on every screen." },
          { name: "body", fontSize: "14px", lineHeight: "20px", fontWeight: 400, sample: "Duct checks a number before it trusts it.", usage: "Everything that is read: rows, cards, forms, chat." },
          { name: "heading", fontSize: "14px", lineHeight: "20px", fontWeight: 600, sample: "Still open", usage: "Section and card headings: body size, heavier. Hierarchy comes from weight and colour, not size." },
          { name: "meta", fontSize: "12px", lineHeight: "16px", fontWeight: 400, sample: "2 days ago · Google Ads", usage: "Metadata, captions, badges, status lines in dense rows." },
          { name: "micro", fontSize: "11px", lineHeight: "16px", fontWeight: 500, sample: "NEW", usage: "Decoration only (a kbd hint, a counter in a chip). Nothing a person must read or act on goes below meta." },
        ],
      },
      {
        name: "Figures and code",
        family: "jetbrains-mono",
        styles: [
          { name: "numeric", fontSize: "14px", lineHeight: "20px", fontWeight: 400, sample: "€18,400  812  +14%", usage: "The .numeric class: table columns and live counters that must line up. DM Sans has no tabular figures. Not for a number inside a sentence." },
          { name: "code", fontSize: "12px", lineHeight: "18px", fontWeight: 400, sample: "npx skills add 5hirish/duct", usage: "Code blocks, setup lines, ids." },
        ],
      },
    ],
  },
  spacing: {
    note: "An 8px grid with one meaning per step. Space between groups always exceeds space within them.",
    tokens: [
      { name: "space-1", value: "4px", usage: "Inside dense meta rows (gap-1, gap-1.5)." },
      { name: "space-2", value: "8px", usage: "Icon to label, label to its field, button to button (gap-2)." },
      { name: "space-3", value: "12px", usage: "Card to card in a grid (gap-3); inside a small card." },
      { name: "space-4", value: "16px", usage: "Inside a card between its groups, section heading to content, the page gutter on a phone (gap-4, p-4)." },
      { name: "space-6", value: "24px", usage: "Card padding (p-6)." },
      { name: "space-8", value: "32px", usage: "The page gutter on a desktop and the page's top padding." },
      { name: "space-10", value: "40px", usage: "Section to section, header to content: Page's rhythm." },
    ],
  },
  radius: {
    note: "Concentric: controls 8, cards 11, dialogs 14. A field is a rectangle; capsules are for badges and chips only.",
    tokens: [
      { name: "radius", value: "8px", usage: "The base every radius is cut from (--radius, 0.5rem)." },
      { name: "radius-sm", value: "4.8px", usage: "Checkboxes and inner marks (rounded-sm)." },
      { name: "radius-md", value: "6.4px", usage: "Small controls inside a control (rounded-md)." },
      { name: "radius-lg", value: "8px", usage: "Buttons, inputs, selects, textareas (rounded-lg)." },
      { name: "radius-xl", value: "11.2px", usage: "Cards and panels (rounded-xl)." },
      { name: "radius-2xl", value: "14.4px", usage: "Dialogs and sheets (rounded-2xl)." },
      { name: "radius-full", value: "9999px", usage: "Badges, chips and round icon buttons only." },
    ],
  },
  shadow: {
    note: "Quiet. Depth comes from borders and a background shift, not glow.",
    tokens: [
      { name: "shadow-xs", value: "0 1px 2px 0 rgba(0, 0, 0, 0.05)", usage: "The primary button and a checkbox. Nothing on cards." },
      { name: "shadow-overlay", value: "0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)", usage: "Menus, popovers and dialogs (shadow-lg): the only surfaces that float." },
    ],
  },
};

/** The theme as one stylesheet: each colour token in light (`:root`) and dark
 * (`.dark`), and the radius every corner is cut from, with the code's own
 * values. Boards link it after duct-app.css, so a value changed here reaches
 * every board on the canvas. */
export function themeCss() {
  const decl = (set, names) => names.filter((n) => set[n]).map((n) => `  --${n}: ${set[n]};`).join("\n");
  // Every token the code's .dark declares, even one equal to light: the app's
  // own .dark block sets it on the board, so only a later one here wins.
  const darkNames = colorNames.filter((n) => dark[n]);
  return `/* Duct theme: the colours every board on this canvas is painted with, and
   the radius every corner is cut from. Written from the app's code
   (app/src/app/styles/tokens.css, theme.css, onboarding.css) by
   design/tools/library.mjs on ${new Date().toISOString().slice(0, 10)}.

   Try a look here: change a value and every board follows. Ship it in the
   code: the next refresh writes this file again from there. */
:root {
${decl(light, [...colorNames, "radius"])}
}

.dark {
${decl(dark, darkNames)}
}
`;
}

function read(file) {
  return readFileSync(join(STYLES, file), "utf8");
}

// `--name: value;` pairs of the first block whose selector is exactly `sel`.
function declarations(css, sel) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = new RegExp(`(^|\\n)\\s*${sel.replace(".", "\\.")}\\s*\\{([^}]*)\\}`);
  const body = re.exec(clean)?.[2] || "";
  const out = {};
  for (const m of body.matchAll(/--([A-Za-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

// onboarding.css carries its dark stones in a `.dark …` block of its own.
function darkOf(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const m = /\n\s*\.dark[^{]*\{([^}]*)\}/.exec(clean);
  const out = {};
  for (const d of (m?.[1] || "").matchAll(/--([A-Za-z0-9-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

function isColor(v) {
  return /^(#|oklch\(|rgb|hsl)/.test(v) || /^var\(--orange/.test(v);
}

// tokens.json takes literal colours only: a var() fallback keeps its fallback.
function colorValue(v) {
  const fallback = /^var\(--[a-z-]+,\s*(.+)\)$/.exec(v);
  return (fallback ? fallback[1] : v).toLowerCase();
}

function gitHead() {
  try {
    const head = readFileSync(join(REPO, ".git/HEAD"), "utf8").trim();
    const ref = head.startsWith("ref: ") ? head.slice(5) : null;
    if (!ref) return head.slice(0, 7);
    const loose = join(REPO, ".git", ref);
    return existsSync(loose) ? readFileSync(loose, "utf8").trim().slice(0, 7) : null;
  } catch {
    return null;
  }
}

