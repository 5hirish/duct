import { withPostHogConfig } from "@posthog/nextjs-config";
import { linguiMacroSwcPlugin } from "@lingui/swc-plugin/options";
import { sandboxFrameOrigin } from "./src/lib/sandboxProxy.js";

const DEV = process.env.NODE_ENV === "development";

/**
 * Where a script may come from. Everything bundled (React, PostHog, Mermaid,
 * DOMPurify, Lingui) is 'self' — PostHog's `no-external` build fetches no
 * script of its own; the app spawns no worker and calls no `eval`.
 * The remote host is the only script the app fetches by URL: the sign-in
 * page's Turnstile check. A new remote script goes here, because nothing else
 * will let it run.
 * 'unsafe-eval' is dev only: Next's own CSP guidance asks for it there, for
 * HMR and the error overlay, and nothing in a production bundle needs it.
 */
const SCRIPT_SOURCES = [
  "'self'",
  "'unsafe-inline'",
  "https://challenges.cloudflare.com",
  ...(DEV ? ["'unsafe-eval'"] : []),
];

/**
 * Frames a page here may load: our own (/preview in dev), Turnstile, and
 * blob:, for one thing: a PDF on the canvas's board, shown in the browser's
 * own viewer from a blob the app made with the type application/pdf
 * (components/canvas/FilePreview.jsx). The app frames no other blob. A blob
 * a model's page makes inherits that page's policy in Chromium and WebKit,
 * so it can send nothing either; `check:frame-policy` tries it.
 */
const SANDBOX_ORIGIN = sandboxFrameOrigin(process.env.NEXT_PUBLIC_SANDBOX_URL);
const FRAME_SOURCES = ["'self'", "blob:", "https://challenges.cloudflare.com", ...(SANDBOX_ORIGIN ? [SANDBOX_ORIGIN] : [])];

/**
 * Security headers on every response the worker renders.
 *
 * The session JWT lives in localStorage and the desktop shell lets this origin
 * read keychain-held provider keys, so script injection here is the expensive
 * failure. `script-src` is what answers it: no script from any origin but ours
 * and the one above, and no `eval`.
 *
 * Why 'unsafe-inline' and not a nonce. Every route already renders dynamically
 * (the root layout reads the locale cookie), so a nonce would cost no static
 * page; what rules it out is inheritance. The brief and artifact frames
 * (`InsightsWorkspace`, `ArtifactRenderer`) are `srcDoc` iframes, and an
 * `about:srcdoc` document inherits its parent's policy. They run model-authored
 * HTML whose charts are inline `<script>` by instruction (the insights prompt
 * forbids external assets), and a nonce cannot be handed to a script the model
 * wrote. So inline stays allowed and the policy's work is the origin list,
 * which that inheritance also enforces inside the frames: a model-authored
 * page cannot pull a script from anywhere. Every `srcDoc` iframe (briefs, the
 * audit report, slides) inherits the policy, which is half of why object-src
 * and base-uri are set. Inheritance stops scripts, not requests: this policy
 * sets no img-src or connect-src, so the frames that hold a model's page add
 * their own, stricter one (`lib/framePolicy.js`).
 *
 * `/_next/static` and `public/` never reach the worker (Workers Static Assets
 * serves them), so `public/_headers` carries their nosniff instead.
 */
const POLICY = [
  `script-src ${SCRIPT_SOURCES.join(" ")}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  // Which addresses a frame on our pages may load or move to. Every frame
  // the app draws is a `srcDoc` (briefs, reports, slides), which this does
  // not touch; what it stops is one of those pages navigating itself to
  // another site, the one request the frame policy cannot block from
  // inside (lib/framePolicy.js). Turnstile's challenge frame is the only
  // outside frame. `npm run check:frame-policy` holds both in Chromium and
  // WebKit.
  `frame-src ${FRAME_SOURCES.join(" ")}`,
  `frame-ancestors ${DEV ? "'self'" : "'none'"}`,
];

const SECURITY_HEADERS = [
  // HSTS is per host, not per port, and outlives the header. Browsers ignore it
  // over http, but a dev server run over https would pin every localhost port
  // to https for a year, the API and the site included.
  ...(DEV ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]),
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), display-capture=()",
  },
  // `/preview` frames `/preview/frame` on this origin and exists only in dev
  // (it 404s in a build). Nothing frames the app in production; the desktop
  // shell loads it as a top-level window.
  { key: "X-Frame-Options", value: DEV ? "SAMEORIGIN" : "DENY" },
  {
    key: "Content-Security-Policy",
    value: POLICY.join("; "),
  },
];

/**
 * Pages whose address is a secret: an invitation, a shared audit, a public
 * share link. That last one is meant to be passed on, but by its sharer: until
 * they post it the address is all that keeps the report private, and with real
 * numbers behind it they may send it to three people and no further.
 *
 * Cloudflare's Google tag gateway adds Google's tag to every HTML page at the
 * edge, outside this repository, and the tag reports the full address before
 * any script of ours can run. The edge ignores `Cache-Control: no-transform`
 * for it (tried in production, 2026-12-22), so the page forbids the browser
 * from reaching anyone but us: the tag runs and has nobody to tell. Checked
 * on the live page in Chromium and WebKit: eight requests to Google without
 * this, none with it.
 *
 * `'self'` does include the gateway's own path on this host. The tag reports
 * straight to Google today, never through it; the Cloudflare rule that turns
 * the gateway off for these paths is what covers the day it changes.
 *
 * Each of them leaves by a page load (`lib/pageLoadRouter.js`, or a plain
 * `<a>`), so the rest of the app never runs under it. The localhost entries are the desktop app's
 * sidecar, the ipc ones its bridge.
 */
const API_ORIGIN = URL.canParse(process.env.NEXT_PUBLIC_API_BASE || "") ? new URL(process.env.NEXT_PUBLIC_API_BASE).origin : "";
const SECRET_ADDRESS_POLICY = [
  `connect-src 'self' ${[API_ORIGIN, "http://127.0.0.1:*", "http://localhost:*", DEV ? "ws://localhost:*" : "", "ipc:", "http://ipc.localhost"].filter(Boolean).join(" ")}`,
  "img-src 'self' data: blob:",
];
const SECRET_ADDRESS_HEADERS = [
  { key: "Content-Security-Policy", value: [...POLICY, ...SECRET_ADDRESS_POLICY].join("; ") },
  // The page they leave for would otherwise know where they came from, and
  // Google's tag there reports that too.
  { key: "Referrer-Policy", value: "no-referrer" },
];

/** The app kit's files: named by their hash, so cached for good, and readable by a frame with no origin. */
const FRAME_KIT_HEADERS = [
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Source maps are 30-40% of dev memory; skip them locally.
  productionBrowserSourceMaps: false,
  experimental: {
    // Smaller initial dev-server footprint on low-RAM machines.
    preloadEntriesOnStart: false,
    serverSourceMaps: false,
    // Expands the Lingui macros (<Trans>, t``, msg``) at compile time, so a
    // message's id is derived from its English text and no key is ever
    // invented by hand. Reads lingui.config.mjs for the locale list.
    // `@lingui/swc-plugin` is pinned exact and moves with Next as a pair (its
    // `swc_core` must fall in the range Next's runtime accepts; a mismatch is
    // "failed to run Wasm plugin"). 6.7.0 broke against Next 16.3.5, and Next
    // 16.4 broke against 6.6.0, so the pair is Next 16.4 with 6.7.1 (#336).
    // A Next bump re-tests the plugin; the gate is `npm --prefix app run
    // build` completing. .github/dependabot.yml holds the rest of the why.
    swcPlugins: [linguiMacroSwcPlugin()],
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      { source: "/invite/:path*", headers: SECRET_ADDRESS_HEADERS },
      { source: "/open/audit/:path*", headers: SECRET_ADDRESS_HEADERS },
      { source: "/r/:path*", headers: SECRET_ADDRESS_HEADERS },
      // The app kit (scripts/build-frame-kit.mjs) as `next dev` serves it; a
      // deploy serves it from public/_headers. A frame has no origin, so its
      // request for a file pinned by hash is cross-origin and needs CORS.
      { source: "/frame-kit/:file*", headers: FRAME_KIT_HEADERS },
    ];
  },
  /**
   * PostHog through our own origin. Lists that block analytics block
   * PostHog's hosts by name, and a tool for marketers is visited by exactly
   * the people who run them; a first-party path is the documented answer.
   * The marketing site sends here too, so one journey is one set of events.
   * `/static` is the assets host: the site loads PostHog's snippet library
   * from it (the app bundles its own and fetches nothing there).
   */
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
  // PostHog's endpoints end in a slash (`/e/`); the default redirect would
  // bounce every capture through a 308 first.
  skipTrailingSlashRedirect: true,
};

/**
 * Source maps go to PostHog, so a production stack trace names a file and a
 * line instead of a minified chunk. Only where CI holds the personal API key:
 * a build without it — a fork, a contributor, a self-host — is untouched, and
 * a build with a bad key fails rather than shipping unreadable reports.
 */
const SOURCE_MAP_KEY = process.env.POSTHOG_PERSONAL_API_KEY;
export default DEV || !SOURCE_MAP_KEY
  ? nextConfig
  : withPostHogConfig(nextConfig, {
      personalApiKey: SOURCE_MAP_KEY,
      projectId: process.env.POSTHOG_PROJECT_ID,
      sourcemaps: { enabled: true, releaseName: "duct-app", deleteAfterUpload: true },
    });

