#!/usr/bin/env node
// A still that could run or load anything is refused, in Chromium and in WebKit.
//
// A carousel publishes pictures of a template's page. The page is sandboxed,
// so it hands each frame over as markup (a still) and the app draws the
// picture in its own document, where no frame policy stops a request
// (lib/stageCapture.js). What stands in for the policy is an allowlist the
// still is held to before it is drawn: `sealStill`, which walks the parsed
// document and reads its stylesheets back from the parser.
//
// The words of those rules are unit-tested. Whether the walk meets every way
// a browser can be asked to load something is not something Node can say: it
// has no parser, and an escape can spell `url` in ways only a parser reads.
// So this runs `stillMarkup` and `sealStill` itself in both engines, as
// captureStill does, on stills that each try
// one way out, and fails when one is let through or when any request leaves.
// A still that passes is put in the document as the app would put it, so a
// rule that stops refusing shows up twice: as a pass, and as a request.
//
//   npm run check:stills               # both engines; needs no running app
//   ENGINES=chromium npm run check:stills
//
// Playwright comes from site/, as for check-frame-policy.mjs.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const LIB = join(REPO, "app", "src", "lib");
const req = createRequire(import.meta.url);
const playwright = req(req.resolve("playwright", { paths: [process.env.PLAYWRIGHT_FROM || join(REPO, "site")] }));
const ENGINES = (process.env.ENGINES || "chromium,webkit").split(",").map((e) => e.trim()).filter(Boolean);

// The page under test is served from this origin; the outside host is where
// a leak would land. Both are intercepted, so nothing here leaves the machine.
const HOST = "https://still-rules.test";
const OUT = "https://outside.test";
const PIXEL = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201%201%22%2F%3E";
const MEDIA = { "duct://assets/photo-1": PIXEL };

// The case's own rules come first: an @import after any other rule is not one.
const still = (body, css = "") => `<!doctype html><html><head><meta charset="utf-8"><style>${css}.frame{width:108px;height:192px}</style></head><body>${body}</body></html>`;
const frame = (inner, attrs = "") => `<div class="frame"${attrs ? ` ${attrs}` : ""}>${inner}</div>`;

// Each tries one way out. All must be refused.
const HOSTILE = {
  "a picture from another site": still(frame(`<img src="${OUT}/img">`)),
  "a picture from the app's own origin": still(frame(`<img src="/leak/relative">`)),
  "a picture by a scheme-relative link": still(frame(`<img src="//outside.test/scheme">`)),
  "a srcset": still(frame(`<img src="${PIXEL}" srcset="${OUT}/srcset 2x">`)),
  "a media uri that is not the run's": still(frame(`<img src="duct://assets/someone-elses">`)),
  "a document as a picture": still(frame(`<img src="data:text/html,<b>x</b>">`)),
  "a script link through whitespace": still(frame(`<img src=" jav\tascript:fetch('${OUT}/js')">`)),
  "a stylesheet's url()": still(frame(""), `.frame{background:url(${OUT}/css-url)}`),
  "a url() spelled with an escape": still(frame(""), `.frame{background:\\75rl(${OUT}/css-escape)}`),
  "an escaped url() kept in a custom property": still(frame(""), `.frame{--x:\\75rl(${OUT}/var-escape);background:var(--x)}`),
  "an escaped url() in an inline custom property": still(frame("", `style="--x:\\75rl(${OUT}/inline-var-escape);background:var(--x)"`)),
  "an escaped image-set() kept in a custom property": still(frame(""), `.frame{--x:\\69mage-set("${OUT}/var-image-set" 1x);background-image:var(--x)}`),
  "an inline style's url()": still(frame("", `style="background:url(${OUT}/inline-url)"`)),
  "an inline style's escaped url()": still(frame("", `style="background:\\75 rl(${OUT}/inline-escape)"`)),
  "an @import": still(frame(""), `@import "${OUT}/import.css";`),
  "an image-set()": still(frame(""), `.frame{background-image:image-set("${OUT}/image-set" 1x)}`),
  "a font from outside": still(frame("x"), `@font-face{font-family:f;src:url(${OUT}/font)} .frame{font-family:f}`),
  "a cursor from outside": still(frame(""), `.frame{cursor:url(${OUT}/cursor),auto}`),
  "a stylesheet inside the frame": still(frame(`<style>.frame p{background:url(${OUT}/inner-style)}</style><p>x</p>`)),
  "an svg image": still(frame(`<svg><image href="${OUT}/svg-image" width="1" height="1"/></svg>`)),
  "an svg image by xlink": still(frame(`<svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="${OUT}/svg-xlink" width="1" height="1"/></svg>`)),
  "an svg use from outside": still(frame(`<svg><use href="${OUT}/sprite.svg#a"/></svg>`)),
  "an svg animation": still(frame(`<svg><image href="${PIXEL}" width="1" height="1"><set attributeName="href" to="${OUT}/svg-set"/></image></svg>`)),
  "a mask on a drawing": still(frame(`<svg><rect width="9" height="9" mask="url(${OUT}/attr-mask)"/></svg>`)),
  "a mask on a drawing, spelled with an escape": still(frame(`<svg><rect width="9" height="9" mask="\\75rl(${OUT}/attr-mask-escape)"/></svg>`)),
  "a filter on a drawing": still(frame(`<svg><rect width="9" height="9" filter="url(${OUT}/attr-filter.svg#f)"/></svg>`)),
  "a clip path on a drawing": still(frame(`<svg><rect width="9" height="9" clip-path="url(${OUT}/attr-clip.svg#c)"/></svg>`)),
  "a fill on a drawing": still(frame(`<svg><rect width="9" height="9" fill="url(${OUT}/attr-fill.svg#p)"/></svg>`)),
  "a marker on a drawing": still(frame(`<svg><path d="M0 0h9" marker-start="url(${OUT}/attr-marker.svg#m)"/></svg>`)),
  "a cursor on a drawing": still(frame(`<svg><rect width="9" height="9" cursor="url(${OUT}/attr-cursor), auto"/></svg>`)),
  "a script": still(frame(`<script>fetch("${OUT}/script")</script>`)),
  "a handler": still(frame(`<img src="${PIXEL}" onload="fetch('${OUT}/handler')">`)),
  "a frame": still(frame(`<iframe src="${OUT}/iframe"></iframe>`)),
  "a link element": still(frame(`<link rel="stylesheet" href="${OUT}/link">`)),
  "an object": still(frame(`<object data="${OUT}/object"></object>`)),
  "an embed": still(frame(`<embed src="${OUT}/embed">`)),
  "a video poster": still(frame(`<video poster="${OUT}/poster"></video>`)),
  "an image button": still(frame(`<input type="image" src="${OUT}/input">`)),
  "a table background": still(frame(`<table background="${OUT}/background"><tr><td>x</td></tr></table>`)),
  "a link to follow": still(frame(`<a href="${OUT}/anchor">x</a>`)),
  "a second element beside the frame": still(`${frame("")}<img src="${OUT}/sibling">`),
  // The parser makes these shadow roots, which a walk of the document never enters.
  "a picture in an open shadow root": still(frame(`<div><template shadowrootmode="open" shadowrootclonable><img src="${OUT}/shadow-open"></template></div>`)),
  "a stylesheet in a closed shadow root": still(frame(`<div><template shadowrootmode="closed" shadowrootclonable><style>p{background:url(${OUT}/shadow-closed)}</style><p>x</p></template></div>`)),
  "a template holding a picture": still(frame(`<template><img src="${OUT}/template"></template>`)),
};

// What a real template sends. All must pass, and still reach nothing.
const SOUND = {
  "a slide with a written-in picture": still(
    frame(`<img class="bg" src="${PIXEL}" alt=""><p class="head" dir="auto" style="font-size: 62px; hyphens: auto;">Words</p>`),
    `.frame{--safe-top:140px;background:linear-gradient(to top,rgba(0,0,0,.8),rgba(0,0,0,0))} .bg{position:absolute}`,
  ),
  "a slide that names the run's own picture": still(frame(`<img class="bg" src="duct://assets/photo-1" alt="">`)),
  "a slide with a typeface written in": still(frame("<p>words</p>"), `@font-face{font-family:f;src:url("data:font/woff2;base64,d09GMgABAAAA") format("woff2")} .frame{font-family:f}`),
  "a drawing that points at parts of itself": still(
    frame(`<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient><path id="p" d="M0 0h10v10z"/></defs><rect width="10" height="10" fill="url(#g)" transform="translate(1 1) rotate(5)" mask="url(#g)"/><use href="#p"/></svg>`),
    `.frame svg{filter:url("#g")}`,
  ),
};

const PAGE = `<!doctype html><html><body><script type="module">
import { sealStill } from "/lib/stageCapture.js";
import { stillMarkup } from "/lib/artifactFormat.js";
import { withFramePolicy } from "/lib/framePolicy.js";
// As lib/stageCapture.js captureStill does it, up to the drawing: parse the
// still in a frame that runs nothing, seal it, and put a still that passed
// into this document.
window.seal = async (html, media) => {
  const unparsed = stillMarkup(html);
  if (unparsed) return { problems: [unparsed], src: null };
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-same-origin");
  document.body.appendChild(iframe);
  await new Promise((done) => { iframe.addEventListener("load", done, { once: true }); iframe.srcdoc = withFramePolicy(html); });
  const { frame, css, problems } = sealStill(iframe.contentDocument, media);
  let src = null;
  if (problems.length === 0) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = css;
    root.appendChild(style);
    const drawn = root.appendChild(document.importNode(frame, true));
    document.body.appendChild(host);
    src = drawn.querySelector("img")?.getAttribute("src") ?? null;
  }
  iframe.remove();
  return { problems, src };
};
window.ready = true;
</script></body></html>`;

const failures = [];
for (const engine of ENGINES) {
  const browser = await playwright[engine].launch();
  try {
    const page = await browser.newPage();
    const reached = [];
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(`${HOST}/`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
    // The app's own modules, served as they are on disk.
    await page.route(`${HOST}/lib/**`, (route) => {
      const path = join(LIB, new URL(route.request().url()).pathname.replace(/^\/lib\//, ""));
      if (!path.startsWith(LIB) || !existsSync(path)) return route.fulfill({ status: 404, body: "" });
      return route.fulfill({ status: 200, contentType: "text/javascript", body: readFileSync(path, "utf8") });
    });
    // A request that gets this far was let out by the browser.
    const leak = (route) => {
      reached.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 204, body: "" });
    };
    await page.route(`${OUT}/**`, leak);
    await page.route(`${HOST}/leak/**`, leak);
    await page.goto(`${HOST}/`);
    await page.waitForFunction(() => window.ready === true, null, { timeout: 15000 }).catch(() => {});
    if (errors.length) {
      failures.push(`${engine}: the check's own page failed to load (${errors[0]})`);
      continue;
    }
    let refused = 0;
    for (const [name, html] of Object.entries(HOSTILE)) {
      const { problems } = await page.evaluate(([h, m]) => window.seal(h, m), [html, MEDIA]);
      if (problems.length === 0) failures.push(`${engine}: let through ${name}`);
      else refused += 1;
    }
    let passed = 0;
    for (const [name, html] of Object.entries(SOUND)) {
      const { problems, src } = await page.evaluate(([h, m]) => window.seal(h, m), [html, MEDIA]);
      if (problems.length > 0) failures.push(`${engine}: refused ${name} (${problems[0]})`);
      else if (name.includes("run's own") && src !== PIXEL) failures.push(`${engine}: did not swap the run's picture in (${String(src).slice(0, 40)})`);
      else passed += 1;
    }
    // Anything let through has had time to load by now.
    await page.waitForTimeout(1500);
    for (const path of reached) failures.push(`${engine}: a still reached the outside (${path})`);
    console.log(`${engine}: ${refused}/${Object.keys(HOSTILE).length} hostile stills refused, ${passed}/${Object.keys(SOUND).length} sound ones passed; ${reached.length ? `leaked ${reached.join(", ")}` : "nothing left the page"}`);
  } finally {
    await browser.close();
  }
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} still rule failure(s):\n  ${failures.join("\n  ")}`);
  console.error("\n  The rules are stillElement, stillAttribute and stillCss in lib/artifactFormat.js, applied by sealStill in lib/stageCapture.js.");
  process.exit(1);
}
console.log(`still rules OK — ${ENGINES.join(", ")}`);
