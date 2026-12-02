"use client";

// A stage, saved as pictures: one PNG per position.
//
// The template is a page in a sandboxed frame with no origin, so the app
// cannot photograph it, and the page has no way to photograph itself. The
// export therefore asks the page for each frame as a still (markup with no
// script, lib/artifactFormat.js `STILL`), holds that markup to the still
// rules, and draws it with the same library the carousel capture uses.
//
// The still is drawn in this document, where no frame policy applies, so the
// rules are an allowlist and a still that breaks one is refused whole
// (`FAILURE.permission`): nothing is stripped and drawn anyway.

import { FAILURE, STILL_LOADS, stageOf, stagePositions, stillAttribute, stillCss, stillElement, stillMarkup } from "./artifactFormat.js";
import { readHost } from "./artifactHost.js";
import { withFramePolicy } from "./framePolicy.js";
import { forShadowRoot, groundColor, waitForImages } from "./slideCapture.js";
import { StageError, connectStage } from "./stageHost.js";

function offscreen(iframe, width, height) {
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("tabindex", "-1");
  Object.assign(iframe.style, {
    position: "fixed",
    left: "-100000px",
    top: "0",
    width: `${width}px`,
    height: `${height}px`,
    border: "0",
    pointerEvents: "none",
    opacity: "0",
  });
}

/**
 * A still's parsed document, held to the still rules. Returns its one frame
 * element, its stylesheets as the browser serialised them, the typefaces
 * among them, and what was wrong (empty when it may be drawn). The frame's media are swapped in place: a
 * `src` that is one of the run's `uri`s becomes the file the host holds.
 *
 * The stylesheets are read back from the parser, not from the page's text,
 * so what is checked is exactly what is drawn.
 */
export function sealStill(idoc, media = {}) {
  const uris = Object.keys(media);
  const problems = [];
  const rules = [];
  const fonts = [];
  for (const sheet of idoc.styleSheets) {
    try {
      for (const rule of sheet.cssRules) {
        rules.push(rule.cssText);
        // CSSRule.FONT_FACE_RULE: a typeface the still carries, written in.
        if (rule.type === 5) fonts.push(rule.cssText);
      }
    } catch {
      problems.push("a stylesheet that cannot be read");
    }
  }
  const css = rules.join("\n");
  problems.push(...stillCss(css));
  const frames = [...(idoc.body?.children || [])].filter((el) => el.localName !== "style");
  if (frames.length !== 1) problems.push(`a still is one element, not ${frames.length}`);
  const frame = frames[0] || null;
  for (const el of frame ? [frame, ...frame.querySelectorAll("*")] : []) {
    // A stylesheet inside the frame is already in `css`.
    if (el.localName === "style") {
      el.remove();
      continue;
    }
    const tag = stillElement(el.localName);
    if (tag) problems.push(tag);
    // Nothing below an element's own shadow root is walked here, so a still
    // holds none (`stillMarkup` refuses the markup that asks for one).
    if (el.shadowRoot) problems.push("a shadow root: not part of a still");
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const why = stillAttribute(name, attr.value, uris);
      if (why) problems.push(why);
      else if (name === "style") {
        const own = el.style.cssText;
        problems.push(...stillCss(own));
        el.setAttribute("style", own);
      } else if (STILL_LOADS.includes(name) && uris.includes(attr.value)) {
        el.setAttribute(attr.name, media[attr.value]);
      }
    }
  }
  return { frame, css, fonts: fonts.join("\n"), problems };
}

function loaded(iframe, html) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    iframe.addEventListener("load", finish, { once: true });
    iframe.srcdoc = html;
    setTimeout(finish, 2500); // if load never fires
  });
}

/**
 * One still, drawn to a base64 PNG (no `data:` prefix) at `width` by
 * `height`. `clear` keeps a clear ground clear, for words that go over a film. Throws a `StageError`: `permission` when the still breaks the
 * rules, `block` when it could not be drawn.
 */
export async function captureStill(html, { width, height, media = {}, clear = false }) {
  // Refused before it is parsed: a shadow root is out of the walk's sight.
  const unparsed = stillMarkup(html);
  if (unparsed) throw new StageError(FAILURE.permission, unparsed);
  const iframe = document.createElement("iframe");
  // Parsed, never run: no scripts, and the frame policy stops it loading
  // anything while it is read.
  iframe.setAttribute("sandbox", "allow-same-origin");
  offscreen(iframe, width, height);
  document.body.appendChild(iframe);
  let host = null;
  let lent = null;
  try {
    await loaded(iframe, withFramePolicy(html));
    const idoc = iframe.contentDocument;
    if (!idoc?.body) throw new StageError(FAILURE.block, "the still did not load");
    const { frame, css, fonts, problems } = sealStill(idoc, media);
    if (problems.length > 0) throw new StageError(FAILURE.permission, problems[0]);
    // Drawn from this document, in a shadow root, for the reason
    // lib/slideCapture.js gives: WebKit never finishes a capture taken
    // inside a frame that runs no scripts.
    host = document.createElement("div");
    host.style.all = "initial";
    const base = idoc.defaultView.getComputedStyle(idoc.body);
    for (const prop of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "color"]) host.style[prop] = base[prop];
    Object.assign(host.style, { position: "fixed", left: "-100000px", top: "0", pointerEvents: "none" });
    host.setAttribute("aria-hidden", "true");
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = forShadowRoot(css);
    root.appendChild(style);
    // A typeface declared inside a shadow root is ignored, so the still's
    // own are lent to this document while it is drawn. They passed the same
    // rules: written in, never fetched.
    if (fonts) {
      lent = document.createElement("style");
      lent.textContent = fonts;
      document.head.appendChild(lent);
    }
    const target = root.appendChild(document.importNode(frame, true));
    await waitForImages({ images: target.querySelectorAll("img") }, 5000);
    try {
      await Promise.race([document.fonts.ready, new Promise((res) => setTimeout(res, 4000))]);
    } catch {
      /* fonts optional */
    }
    const { domToPng } = await import("modern-screenshot");
    const dataUrl = await domToPng(target, {
      width,
      height,
      // A still that goes over a film keeps its clear ground.
      backgroundColor: clear ? null : groundColor(getComputedStyle(target).backgroundColor),
      scale: 1,
    });
    const png = (dataUrl || "").split(",")[1] || "";
    if (!png) throw new StageError(FAILURE.block, "the still could not be drawn");
    return png;
  } catch (error) {
    if (error instanceof StageError) throw error;
    throw new StageError(FAILURE.block, String(error?.message || error).slice(0, 200));
  } finally {
    iframe.remove();
    host?.remove();
    lent?.remove();
  }
}

/**
 * Every position of a stage as a PNG, in order, at one of its sizes.
 *
 * @param artifact `{ manifest, page }`: one entry of `ARTIFACTS` with a stage.
 * @param run      The data to draw, already held to the artifact's schema.
 * @param media    Each of the run's media `uri`s to a data: URL.
 * @param size     One of the manifest's sizes; any other value gives the first.
 *
 * Resolves to `{ stage, frames: [{ at, png }] }`. Throws a `StageError` with
 * the `FAILURE` code: the run has no stage, the page never got ready or
 * stopped answering, or a still broke the rules.
 */
export async function captureStage({ artifact, run, media = {}, values = {}, size }) {
  const [one] = await captureSizes({ artifact, run, media, values, sizes: [size] });
  return one;
}

/**
 * Every position of a stage as a PNG at each of several sizes, framing the
 * template once: `[{ stage, frames }]`, in the order of `sizes`. A carousel
 * slide the agent asks to see is drawn this way at 9:16 and at 4:5.
 */
export async function captureSizes({ artifact, run, media = {}, values = {}, sizes }) {
  const stages = sizes.map((size) => stageOf(artifact.manifest, run, size));
  if (stages.length === 0 || stages.some((s) => !s)) throw new StageError(FAILURE.contract, "the run does not say how long its stage is");
  return withStage({ artifact, run, media, values, stages }, async (seek) => {
    const out = [];
    for (const stage of stages) {
      const frames = [];
      for (const at of stagePositions(stage)) {
        const { html } = await seek(stage, at, { still: true });
        frames.push({ at, png: await captureStill(html, { width: stage.width, height: stage.height, media }) });
      }
      out.push({ stage, frames });
    }
    return out;
  });
}

/**
 * Frames a template's page off screen, sends it the run, and hands `work` a
 * `seek(stage, at, options)` that fails the moment the page does. The frame
 * is as large as the largest of `stages`; each seek names its own size.
 */
export async function withStage({ artifact, run, media = {}, values = {}, stages }, work) {
  const { manifest, page } = artifact;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", "allow-scripts");
  offscreen(iframe, Math.max(...stages.map((s) => s.width)), Math.max(...stages.map((s) => s.height)));
  const host = readHost();
  const theme = manifest.theme || {};
  let fail;
  const failed = new Promise((_, reject) => {
    fail = reject;
  });
  failed.catch(() => {});
  let conn;
  const ready = new Promise((resolve) => {
    conn = connectStage({
      getFrame: () => iframe,
      getContext: () => host.context,
      onReady: resolve,
      // A page that asked for something it may not have was refused by
      // name; that alone does not stop an export.
      onFailure: (code, detail) => code !== FAILURE.permission && fail(new StageError(code, detail)),
    });
  });
  // Listening first: the page speaks the moment it loads.
  iframe.srcdoc = withFramePolicy(page);
  document.body.appendChild(iframe);
  try {
    await Promise.race([ready, failed]);
    conn.show({ run, stage: stages[0], media, values, accents: { primary: theme.primary?.light, secondary: theme.secondary?.light } });
    return await work((stage, at, options) => Promise.race([conn.seek(stage, at, options), failed]));
  } finally {
    conn.close();
    iframe.remove();
  }
}
