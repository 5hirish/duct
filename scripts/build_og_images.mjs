#!/usr/bin/env node
// Per-page Open Graph images for the site: `node scripts/build_og_images.mjs`.
//
// One 670 KB PNG used to serve every page, so a shared link to the paid-ads
// page previewed the same card as the privacy policy. Each page gets its own
// card now: the wordmark, the page's headline in the site's serif, one line
// under it, and, where the page has one, its product shot bleeding off the
// corner. JPEG, 1200×630, each under 150 KB. Drawn with sharp from app/'s
// node_modules, like scripts/shots; the text is SVG in Georgia, which the
// renderer resolves from the system, so run this on a machine that has it
// (a Mac does) and commit the output. Name slugs to redraw those cards
// whatever their state: `node scripts/build_og_images.mjs index`.
//
// A run draws only the cards whose inputs changed, and `--check` (CI) fails if
// any did: scripts/og_cards.lock.json holds a hash of what each card was drawn
// from. For two weeks in December 2026 the table had the new home page and the
// AGPL while the committed pictures had the old headline and "MIT". Comparing
// pixels would not work in CI, whose fonts are not a Mac's.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(fileURLToPath(new URL("..", import.meta.url)));
const req = createRequire(import.meta.url);
const CHECK = process.argv.includes("--check");
// The check draws nothing, so CI runs it without installing app/.
const sharp = CHECK ? null : req(req.resolve("sharp", { paths: [join(REPO, "app")] }));
const MEDIA = join(REPO, "site/assets/media");
const ICONS = join(REPO, "site/assets/icons");
const HOME = join(REPO, "site/assets/home");
const POSTS = join(REPO, "site/blog/posts");
const OUT = join(REPO, "site/assets/og");
const LOCK = join(REPO, "scripts/og_cards.lock.json");
const W = 1200, H = 630, LIMIT = 150 * 1024;
const FOOTER_Y = H - 56, FOOTER_CLEARANCE = 44;
// Title sizes to try, largest first, when a long title would crowd the footer.
const TITLE_STEPS = [46, 40];

// slug → the card. `shot` is a file in site/assets/media; its top-left corner
// is what shows, so pick shots whose first 620×480 carry the point.
const PAGES = {
  // The home page shares its own scene, not a product shot: `scene` is a still
  // in site/assets/home, and `accent` is the headline's orange second half.
  "index": { title: "See which ad is wasting money.", accent: "Stop paying for it.", sub: "A free, open-source AI marketing agent. It asks before it acts.", scene: "beat-3-2160.webp" },
  // The GitHub repository's own card, the same picture with the repo's address.
  // GitHub cannot read it from here: upload it by hand at Settings, General,
  // Social preview. 1200x630 rather than GitHub's suggested 1280x640, because
  // X and LinkedIn crop a 2:1 picture at the sides.
  "repo": { title: "See which ad is wasting money.", accent: "Stop paying for it.", sub: "A free, open-source AI marketing agent. It asks before it acts.", scene: "beat-3-2160.webp", footer: "github.com/5hirish/duct", out: ".github/social-preview.jpg" },
  "compare": { title: "Claude Cowork, n8n or Duct?", sub: "Three good tools, three different jobs. Where each one is the right call." },
  "download": { title: "The whole picture, in one window.", sub: "Mac, Windows and Linux. Free, open source, your own keys.", shot: "insights-session.webp" },
  "seo-audit": { title: "Why isn't your website showing up on Google or ChatGPT?", sub: "A free SEO and AIO check: what Google and ChatGPT can read on your site, and what to fix.", shot: "audit-report.webp" },
  "skills": { kicker: "Agent skills", title: "Is your site ready to launch? Ask your agent.", sub: "launch-check reads the page and the code, scores six areas and ranks three fixes." },
  "connect-agent": { title: "Ask Claude or ChatGPT about your marketing.", sub: "Add Duct in three steps. Your AI reads your ads and revenue, with Duct's totals." },
  "open-source": { title: "Open source, AGPL, your own keys.", sub: "What runs where, how to self-host it, and a plain answer on what will cost money." },
  "about": { title: "Built because my tools wouldn't talk.", sub: "Why an agent that reads your whole business is open source." },
  "privacy": { title: "Privacy policy.", sub: "What Duct stores, where, and what never leaves your machine." },
  "terms": { title: "Terms of service.", sub: "The terms for the hosted app and the desktop download." },
  "changelog": { title: "What changed in Duct.", sub: "Release notes, newest first: connectors, agents, desktop builds." },
  "tools": { title: "Free tools for growth teams.", sub: "Calculators and generators that run in your browser. No account." },
  "blog": { title: "What your tools don't tell you on their own.", sub: "Growth without a data team, and an open-source agent built in the open." },
  // The integrations pages are generated (scripts/build_integrations.py), which
  // refuses a connector page whose card is missing; `logo` is a file in
  // site/assets/icons, drawn on a white tile where a shot would go.
  "integrations": { title: "Twelve tools. Read as one.", sub: "What Duct reads in each one, what it can change, and how to connect it." },
  "integrations/google-ads": { kicker: "Integration", title: "Google Ads, read next to your revenue.", sub: "Eight kinds of change, each one waiting for your Apply.", logo: "google-ads.svg" },
  "integrations/chatgpt-ads": { kicker: "Integration", title: "ChatGPT Ads, judged on revenue.", sub: "The Ads API has no conversions. Duct reads it beside Stripe and GA4.", logo: "openai-ads.svg" },
  "integrations/ga4": { kicker: "Integration", title: "GA4, with the rest of the story.", sub: "Read beside Search Console, your ads and Stripe.", logo: "googleanalytics.svg" },
  "integrations/stripe": { kicker: "Integration", title: "Stripe, the number your ads answer to.", sub: "Every platform's conversions, checked against money that settled.", logo: "stripe.svg" },
  "integrations/meta-ads": { kicker: "Integration", title: "Meta Ads, counted once.", sub: "Purchases recounted on the window you choose, then checked against Stripe.", logo: "meta.svg" },
  "integrations/apple-search-ads": { kicker: "Integration", title: "Apple Search Ads, past the install.", sub: "Installs checked against the subscribers RevenueCat sees.", logo: "apple-search-ads.svg" },
  "integrations/google-search-console": { kicker: "Integration", title: "Search Console, down to the query that converts.", sub: "Query by page, joined to GA4.", logo: "googlesearchconsole.svg" },
  "integrations/google-tag-manager": { kicker: "Integration", title: "Tag Manager, with the rollback named first.", sub: "Fixes staged in a workspace. The publish waits for you.", logo: "google-tag-manager.svg" },
  "integrations/mixpanel": { kicker: "Integration", title: "Mixpanel, without the QA team in it.", sub: "Clean counts across web and app, checked against Stripe.", logo: "mixpanel.svg" },
  "integrations/microsoft-clarity": { kicker: "Integration", title: "Clarity, what happened after the click.", sub: "Friction per page, read beside GA4 and your ads.", logo: "clarity.svg" },
  "integrations/growthbook": { kicker: "Integration", title: "GrowthBook, before you call the test.", sub: "Stale tests and small samples flagged, outcomes read in Stripe.", logo: "growthbook.svg" },
  "integrations/revenuecat": { kicker: "Integration", title: "RevenueCat, the app's half of the revenue.", sub: "App and web MRR, read as one number.", logo: "revenuecat.svg" },
  "tools/saas-metrics-calculator": { title: "SaaS metrics benchmark calculator.", sub: "Churn, LTV:CAC, payback and trial-to-paid against industry medians.", shot: "insights-session.webp" },
  "tools/cac-ltv-calculator": { title: "CAC and LTV calculator.", sub: "CAC, LTV, the ratio and payback, with benchmark context.", shot: "insights-session.webp" },
  "tools/mrr-growth-calculator": { title: "MRR growth rate calculator.", sub: "Net MRR growth, CMGR, and the rate you need to hit a target.", shot: "insights-session.webp" },
  "tools/ctr-calculator": { title: "CTR calculator.", sub: "Click-through rate, projected clicks, and the CTR you need.", shot: "paid-session.webp" },
  "tools/cpm-calculator": { title: "CPM calculator.", sub: "Cost per thousand impressions, spend scenarios, efficiency targets.", shot: "paid-session.webp" },
  "tools/cpc-calculator": { title: "CPC calculator.", sub: "Cost per click and what spend looks like at your target.", shot: "paid-session.webp" },
  "tools/cpa-calculator": { title: "CPA calculator.", sub: "Cost per acquisition, conversion scenarios, budget-safe CPAs.", shot: "paid-session.webp" },
  "tools/roas-calculator": { title: "ROAS calculator.", sub: "Return on ad spend, target gaps, margin-aware contribution ROAS.", shot: "paid-session.webp" },
  "tools/break-even-roas-calculator": { title: "Break-even ROAS calculator.", sub: "The ROAS where your ads stop losing money, from one sale and its costs.", shot: "paid-session.webp" },
  "tools/google-ads-budget-calculator": { title: "Google Ads budget calculator.", sub: "From the customers you want to a monthly and a daily budget.", shot: "paid-session.webp" },
  "tools/facebook-ads-cost-calculator": { title: "Facebook ads cost calculator.", sub: "Your budget, CPM and click rate, to what one customer costs.", shot: "paid-session.webp" },
  "tools/marketing-roi-calculator": { title: "Marketing ROI calculator.", sub: "ROI, profit and revenue scenarios for campaign decisions.", shot: "paid-session.webp" },
  "tools/utm-builder": { title: "UTM builder.", sub: "GA4-friendly campaign links with live preview and validation.", shot: "paid-session.webp" },
  "tools/weekly-brief-template": { title: "Weekly marketing brief template.", sub: "A report structure for your role and your stack, one slot per tool.", shot: "insights-session.webp" },
  "tools/engagement-rate-calculator": { title: "Engagement rate calculator.", sub: "Engagement by followers, reach or impressions, comparable across posts.", shot: "content-session.webp" },
};

// Blog posts draw their own row from front matter, so a new post needs no
// entry here: its category is the kicker, the author and read time the line
// under the title. The same card is the cover on the blog index, which is why
// the excerpt is left off it: it sits right under the cover there already.
// A post with a `hero` gets it on the card in place of a product shot, so two
// covers on the index are not the same beige rectangle with different words.
function blogCards() {
  const cards = {};
  for (const file of readdirSync(POSTS).filter((f) => f.endsWith(".md")).sort()) {
    const front = readFileSync(join(POSTS, file), "utf8").split(/^---\s*$/m)[1] ?? "";
    const field = (key, optional = false) => {
      const m = front.match(new RegExp(`^${key}:\\s*"?(.*?)"?\\s*$`, "m"));
      if (!m && !optional) throw new Error(`${file}: front matter has no ${key}`);
      return m?.[1];
    };
    const hero = field("hero", true);
    cards[`blog/${file.slice(0, -3)}`] = {
      kicker: field("category"), title: field("title"),
      sub: `By ${field("author")} · ${field("readTime")} min read`,
      ...(hero && { art: join(REPO, "site/blog", hero) }),
    };
  }
  return cards;
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/'/g, "&#39;");
function wrap(text, max) {
  const lines = []; let cur = "";
  for (const w of text.split(" ")) {
    if ((cur + " " + w).trim().length > max) { lines.push(cur.trim()); cur = w; } else cur += " " + w;
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}

// The home page's picture: the leaking arch, bleeding off three edges, with the
// ad that pays for it redrawn large enough to read in a feed (the still's own
// card is 9px type at this size) and Duct's suggestion under it. A phone shows
// the whole card about 350px wide, so nothing here is set under 18px. It sits
// under the text, so it is part of the card's SVG, not a layer on top of it.
async function scene(file) {
  const sx = 640, cx = 716, cy = 276, cw = 412, ch = 196, pad = 26, right = cx + cw - pad;
  const sy = cy + ch + 14, sh = 112, sans = 'font-family="Helvetica, Arial, sans-serif"';
  const still = await sharp(join(HOME, file)).resize({ width: 1440 }).extract({ left: 438, top: 190, width: W - sx, height: H }).jpeg({ quality: 90 }).toBuffer();
  const mark = readFileSync(join(ICONS, "google-ads.svg")).toString("base64");
  const panel = (y, h) => `<rect x="${cx}" y="${y + 12}" width="${cw}" height="${h}" rx="16" fill="#1c2026" opacity=".26" filter="url(#lift)"/>
    <rect x="${cx}" y="${y}" width="${cw}" height="${h}" rx="16" fill="#fff" stroke="#e8e6e2"/>`;
  return `<defs>
      <linearGradient id="fade" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fcfbf8"/><stop offset="1" stop-color="#fcfbf8" stop-opacity="0"/></linearGradient>
      <filter id="lift" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="14"/></filter>
    </defs>
    <image x="${sx}" y="0" width="${W - sx}" height="${H}" href="data:image/jpeg;base64,${still.toString("base64")}"/>
    <rect x="${sx}" y="0" width="90" height="${H}" fill="url(#fade)"/>
    ${panel(cy, ch)}
    <image x="${cx + pad}" y="${cy + 21}" width="21" height="21" href="data:image/svg+xml;base64,${mark}"/>
    <text x="${cx + pad + 30}" y="${cy + 38}" ${sans} font-size="19" fill="#5f6368">Google Ads</text>
    <rect x="${right - 116}" y="${cy + 21}" width="36" height="20" rx="10" fill="#188038"/><circle cx="${right - 90}" cy="${cy + 31}" r="7" fill="#fff"/>
    <text x="${right}" y="${cy + 38}" text-anchor="end" ${sans} font-size="19" font-weight="bold" fill="#188038">Enabled</text>
    <text x="${cx + pad}" y="${cy + 78}" ${sans} font-size="28" font-weight="bold" fill="#1a73e8">Booking app</text>
    <rect x="${cx + pad}" y="${cy + 97}" width="${cw - pad * 2}" height="1" fill="#e4e1dc"/>
    <text x="${cx + pad}" y="${cy + 127}" ${sans} font-size="18" fill="#5f6368">Cost</text>
    <text x="${cx + pad}" y="${cy + 172}" ${sans} font-size="44" font-weight="bold" fill="#14171c">$610</text>
    <text x="${cx + pad + 190}" y="${cy + 127}" ${sans} font-size="18" fill="#5f6368">Sign-ups</text>
    <text x="${cx + pad + 190}" y="${cy + 172}" ${sans} font-size="44" font-weight="bold" fill="#d93025">0</text>
    ${panel(sy, sh)}
    <text x="${cx + pad}" y="${sy + 50}" ${sans} font-size="26" font-weight="bold" fill="#0d0f1a">Pause this ad?</text>
    <text x="${cx + pad}" y="${sy + 80}" ${sans} font-size="19" fill="#4b5068">Saves $610 a month</text>
    <rect x="${right - 132}" y="${sy + 31}" width="132" height="50" rx="10" fill="#c24600"/>
    <text x="${right - 66}" y="${sy + 63}" text-anchor="middle" ${sans} font-size="21" font-weight="bold" fill="#fff">Approve</text>`;
}

// The width "duct" takes, so the dot sits where the wordmark ends: a fixed
// offset left a gap in Georgia and touched the "t" in a stand-in font.
let wordmarkWidth;
async function wordmark(x) {
  if (!wordmarkWidth) {
    const probe = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><rect width="300" height="80" fill="#fff"/><text x="20" y="56" font-family="Georgia, serif" font-size="44">duct</text></svg>`;
    const { info } = await sharp(Buffer.from(probe)).trim().toBuffer({ resolveWithObject: true });
    wordmarkWidth = info.width;
  }
  return `<text x="${x}" y="112" font-family="Georgia, serif" font-size="44" fill="#0d0f1a">duct</text><circle cx="${x + wordmarkWidth + 15}" cy="103" r="9" fill="#ff5c00"/>`;
}

async function card(slug, { title, accent, sub, shot, art, kicker, logo, scene: still, footer, out: path }) {
  const withShot = Boolean(shot || art || logo || still);
  const x = 72, y = 236;
  // The scene's picture is quieter than a shot, so its words are larger.
  const subSize = still ? 28 : 24, subLead = still ? 38 : 34;
  const subLines = wrap(sub, still ? 38 : withShot ? 36 : 62);
  // Three lines fit under a three-line title with the footer still clear;
  // a fourth runs into it, and a fourth line is a paragraph, not a subtitle.
  if (subLines.length > 3) throw new Error(`${slug}: the line under the title runs to ${subLines.length} lines; shorten it`);
  // The title steps down a size until the line under it clears the footer.
  // Only the size was chosen before, from the line count, so a five-line
  // post title put its byline on top of the footer, on the share card and on
  // the post's cover in the blog index. A smaller size fits more characters
  // per line, so each step re-wraps.
  const chars = withShot ? 18 : 30;
  // An accent is a line of its own under the title, so it counts as one.
  const extra = accent ? 1 : 0;
  const fits = (lines, size) =>
    y + (lines.length + extra) * size * 1.12 + 22 + (subLines.length - 1) * subLead <= FOOTER_Y - FOOTER_CLEARANCE;
  let titleLines = wrap(title, chars);
  let size = still ? 60 : titleLines.length + extra > 2 ? 54 : 64;
  for (const step of TITLE_STEPS) {
    if (fits(titleLines, size)) break;
    size = step;
    // Georgia bold's capitals run wide, so a step holds slightly fewer
    // characters than the size ratio alone suggests.
    titleLines = wrap(title, Math.round(chars * 54 / step * 0.95));
  }
  if (!fits(titleLines, size)) throw new Error(`${slug}: the title does not fit the card at ${size}px; shorten it`);
  const subY = y + (titleLines.length + extra) * size * 1.12 + 22;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff1e8"/><stop offset=".55" stop-color="#f7f4f0"/><stop offset="1" stop-color="#e9ecf5"/></linearGradient></defs>
    <rect width="${W}" height="${H}" fill="${still ? "#fcfbf8" : "url(#bg)"}"/>
    ${still ? await scene(still) : ""}
    ${await wordmark(x)}
    ${kicker ? `<rect x="${x}" y="${y - size - 22}" width="22" height="3" rx="1.5" fill="#ff5c00"/><text x="${x + 32}" y="${y - size - 12}" font-family="Helvetica, Arial, sans-serif" font-size="19" font-weight="bold" letter-spacing="2.5" fill="#ff5c00">${esc(kicker.toUpperCase())}</text>` : ""}
    ${titleLines.map((l, i) => `<text x="${x}" y="${y + i * size * 1.12}" font-family="Georgia, serif" font-size="${size}" font-weight="bold" fill="#0d0f1a" letter-spacing="-1">${esc(l)}</text>`).join("")}
    ${accent ? `<text x="${x}" y="${y + titleLines.length * size * 1.12}" font-family="Georgia, serif" font-size="${size}" font-weight="bold" font-style="italic" fill="#ff5c00" letter-spacing="-1">${esc(accent)}</text>` : ""}
    ${subLines.map((l, i) => `<text x="${x}" y="${subY + i * subLead}" font-family="Helvetica, Arial, sans-serif" font-size="${subSize}" fill="#4b5068">${esc(l)}</text>`).join("")}
    <text x="${x}" y="${FOOTER_Y}" font-family="Helvetica, Arial, sans-serif" font-size="20" fill="#686d82">${footer ?? "getduct.ai · open source · AGPL"}</text>
  </svg>`;
  const layers = [];
  if (shot) {
    const sw = 600, sh = 470, left = W - sw + 70, top = H - sh + 70;
    const crop = await sharp(join(MEDIA, shot)).resize({ width: 1180 }).extract({ left: 0, top: 0, width: sw, height: sh }).toBuffer();
    const mask = Buffer.from(`<svg width="${sw}" height="${sh}"><rect width="${sw}" height="${sh}" rx="18" fill="#fff"/></svg>`);
    const rounded = await sharp(crop).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
    const shadow = Buffer.from(`<svg width="${W}" height="${H}"><defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="18"/></filter></defs><rect x="${left}" y="${top + 20}" width="${sw}" height="${sh}" rx="18" fill="#0d0f1a" opacity=".22" filter="url(#s)"/></svg>`);
    layers.push({ input: shadow, left: 0, top: 0 }, { input: rounded, left, top });
  } else if (art) {
    // An illustration is a composed picture, so it is shown whole in the
    // bottom-right corner rather than cropped off the edge like a shot.
    const aw = 520, left = W - aw - 48;
    const img = await sharp(art).resize({ width: aw }).toBuffer();
    const { height: ah } = await sharp(img).metadata();
    const top = Math.round((H - ah) / 2);
    const mask = Buffer.from(`<svg width="${aw}" height="${ah}"><rect width="${aw}" height="${ah}" rx="14" fill="#fff"/></svg>`);
    const rounded = await sharp(img).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
    const shadow = Buffer.from(`<svg width="${W}" height="${H}"><defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter></defs><rect x="${left}" y="${top + 14}" width="${aw}" height="${ah}" rx="14" fill="#0d0f1a" opacity=".18" filter="url(#s)"/></svg>`);
    layers.push({ input: shadow, left: 0, top: 0 }, { input: rounded, left, top });
  } else if (logo) {
    // A brand mark is not a picture to crop: it sits whole, centred on a tile.
    const tile = 300, mark = 168, left = W - tile - 110, top = Math.round((H - tile) / 2);
    const icon = await sharp(join(ICONS, logo), { density: 600 })
      .resize({ width: mark, height: mark, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const plate = Buffer.from(`<svg width="${W}" height="${H}"><defs><filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="18"/></filter></defs><rect x="${left}" y="${top + 18}" width="${tile}" height="${tile}" rx="40" fill="#0d0f1a" opacity=".16" filter="url(#s)"/><rect x="${left}" y="${top}" width="${tile}" height="${tile}" rx="40" fill="#fff"/></svg>`);
    layers.push({ input: plate, left: 0, top: 0 }, { input: icon, left: left + (tile - mark) / 2, top: top + (tile - mark) / 2 });
  }
  const out = path ? join(REPO, path) : join(OUT, slug.replace("/", "-") + ".jpg");
  await sharp(Buffer.from(svg)).composite(layers).jpeg({ quality: 84, mozjpeg: true }).toFile(out);
  const size_ = statSync(out).size;
  if (size_ > LIMIT) throw new Error(`${out} is ${Math.round(size_ / 1024)} KB, over the 150 KB budget`);
  return size_;
}

const ALL = { ...PAGES, ...blogCards() };

// What a card is drawn from: its row, the pictures the row names, and the code
// that draws it. Not this whole file, or adding a page would redraw them all.
const DRAWING = [wrap, scene, wordmark, card].join("\n");
function fingerprint(spec) {
  const hash = createHash("sha256").update(DRAWING).update(JSON.stringify({ ...spec, art: undefined }));
  const files = [
    spec.shot && join(MEDIA, spec.shot), spec.logo && join(ICONS, spec.logo), spec.art,
    ...(spec.scene ? [join(HOME, spec.scene), join(ICONS, "google-ads.svg")] : []),
  ];
  for (const file of files.filter(Boolean)) hash.update(readFileSync(file));
  return hash.digest("hex").slice(0, 16);
}

const lock = JSON.parse(readFileSync(LOCK, "utf8"));
const current = Object.fromEntries(Object.keys(ALL).sort().map((slug) => [slug, fingerprint(ALL[slug])]));
const stale = Object.keys(current).filter((slug) => lock[slug] !== current[slug]);

if (CHECK) {
  if (stale.length) {
    console.error(`share cards out of date: ${stale.join(", ")}\nRun on a Mac: node scripts/build_og_images.mjs`);
    process.exit(1);
  }
  console.log(`${Object.keys(current).length} share cards are current`);
} else {
  const only = process.argv.slice(2);
  for (const slug of only) if (!ALL[slug]) throw new Error(`${slug}: no such card`);
  const drawn = only.length ? only : stale;
  let total = 0;
  for (const slug of drawn) {
    total += await card(slug, ALL[slug]);
    lock[slug] = current[slug];
  }
  const kept = Object.keys(current).filter((slug) => lock[slug]).map((slug) => [slug, lock[slug]]);
  writeFileSync(LOCK, JSON.stringify(Object.fromEntries(kept), null, 2) + "\n");
  console.log(`${drawn.length} cards drawn, ${Math.round(total / 1024)} KB together`);
  if (drawn.includes("repo")) console.log("Upload .github/social-preview.jpg at Settings, General, Social preview: GitHub does not read it from the repo.");
}
