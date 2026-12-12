// What runs inside the page, shared by every driver of it: WebdriverIO in
// the desktop window (app.mjs), Playwright in a browser
// (scripts/shots/drive.mjs) and the QA camera (scripts/shots/board.mjs).
// Each function is self-contained, because a driver sends its source text
// into the page: it may use nothing from this module's scope.

/** What a designer would measure in the work beside the chat, or in the
 *  whole page when `whole`: text too faint or too small, controls too small
 *  to hit, parts wider than their place, inside srcdoc frames too. Null when
 *  there is no work, only a chat. `host` is what is behind a page in a
 *  frame, `{ base: [r, g, b, 1], dark }`: a see-through page in the host's own
 *  colour scheme shows the host's colour; in the other scheme the browser
 *  paints it plain white or black, as the desktop window's check does below. */
export async function measureInPage(whole = false, host = null) {
  const pens = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (color) => {
    pens.clearRect(0, 0, 1, 1);
    pens.fillStyle = color;
    pens.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pens.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
  const light = (c) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  // Every fill behind an element, nearest last; null over a picture or a
  // gradient, which no number describes.
  const behind = (el, base) => {
    const fills = [];
    for (let at = el; at; at = at.parentElement) {
      const style = at.ownerDocument.defaultView.getComputedStyle(at);
      if (style.backgroundImage !== "none") return null;
      fills.unshift(rgba(style.backgroundColor));
      if (fills[0][3] === 1) break;
    }
    return fills.reduce((under, fill) => over(fill, under), base);
  };
  const audit = (root, base, width) => {
    const view = root.ownerDocument.defaultView;
    const faint = new Map(), small = new Map(), sizes = new Map(), wide = new Set();
    const walk = root.ownerDocument.createTreeWalker(root, 4);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const text = node.textContent.trim().replace(/\s+/g, " ").slice(0, 60);
      const el = node.parentElement;
      if (!text || el.closest("script,style,title,[aria-hidden=true],:disabled")) continue;
      const box = el.getBoundingClientRect();
      const style = view.getComputedStyle(el);
      if (!box.width || !box.height || style.visibility === "hidden") continue;
      const px = Math.round(parseFloat(style.fontSize) * 10) / 10;
      sizes.set(px, (sizes.get(px) || 0) + 1);
      if (px < 10) small.set(text, px);
      const back = behind(el, base);
      if (!back) continue;
      const drawn = el.closest("svg");
      // Words over a bar or a slice: no telling what is behind them.
      if (drawn && [...drawn.querySelectorAll("rect,circle,path,polygon,ellipse")].some((shape) => {
        const at = shape.getBoundingClientRect();
        return view.getComputedStyle(shape).fill !== "none" && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
      })) continue;
      const ink = rgba(drawn ? style.fill : style.color);
      let seen = 1;
      for (let at = el; at; at = at.parentElement) seen *= Number(view.getComputedStyle(at).opacity);
      const ratio = contrast(over([ink[0], ink[1], ink[2], ink[3] * seen], back), back);
      const large = px >= 24 || (px >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) faint.set(text, { text, contrast: Math.round(ratio * 10) / 10, px });
    }
    const targets = [];
    for (const el of root.querySelectorAll("button, a[href], input, select, summary")) {
      const { width: w, height: h } = el.getBoundingClientRect();
      const inLine = el.matches("a") && view.getComputedStyle(el).display === "inline";
      if (w && h && !inLine && (w < 24 || h < 24)) targets.push(`${(el.textContent || el.ariaLabel || el.tagName).trim().slice(0, 40)} (${Math.round(w)}×${Math.round(h)})`);
    }
    for (const el of root.querySelectorAll("*")) {
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth && view.getComputedStyle(el).overflowX === "visible" && el.scrollWidth > width) {
        wide.add(`${el.tagName.toLowerCase()} (${el.scrollWidth} in ${width})`);
      }
    }
    return {
      faint_text: [...faint.values()].sort((a, b) => a.contrast - b.contrast).slice(0, 15),
      tiny_text: Object.fromEntries([...small].slice(0, 10)),
      text_sizes: Object.fromEntries([...sizes].sort((a, b) => b[0] - a[0])),
      small_targets: targets.slice(0, 15), wider_than_the_pane: [...wide].slice(0, 5),
    };
  };
  const area = (el) => { const b = el.getBoundingClientRect(); return b.width * b.height; };
  let under = [255, 255, 255, 1];
  const page = (el) => behind(el, under) || under;
  const dark = (el) => {
    const scheme = el.ownerDocument.defaultView.getComputedStyle(el).colorScheme;
    return scheme.includes("dark") && (!scheme.includes("light") || matchMedia("(prefers-color-scheme: dark)").matches);
  };
  // The pane beside the one you type in. A chat alone has none. Asked for
  // the whole page, the page itself.
  const typing = document.querySelector("[data-composer]")?.getBoundingClientRect();
  if (whole && host) {
    const mine = dark(document.documentElement);
    under = mine === host.dark ? host.base : mine ? [0, 0, 0, 1] : [255, 255, 255, 1];
  }
  const pane = whole ? document.documentElement : [...document.querySelectorAll("*")].filter((el) => {
    const box = el.getBoundingClientRect();
    return typing && box.left >= typing.right - 1 && box.width > 200 && box.height > innerHeight / 2;
  }).sort((a, b) => area(b) - area(a))[0];
  if (!pane) return null;
  const found = [audit(pane, page(pane), pane.clientWidth)];
  for (const frame of pane.querySelectorAll("iframe[srcdoc]")) {
    // A report, or a part of one, is sealed off from this page. A copy that
    // can't run anything may be read, so that one is measured.
    const copy = document.createElement("iframe");
    copy.setAttribute("sandbox", "allow-same-origin");
    copy.style.cssText = `position:fixed;left:-9999px;width:${frame.clientWidth}px;height:${frame.clientHeight}px`;
    copy.srcdoc = frame.srcdoc;
    const ready = new Promise((done) => { copy.onload = done; });
    frame.parentElement.append(copy);
    await ready;
    const root = copy.contentDocument.documentElement;
    // A frame in another colour scheme than its page is painted a plain
    // white or black behind, not the page's own colour.
    const base = dark(root) === dark(frame) ? page(frame) : dark(root) ? [0, 0, 0, 1] : [255, 255, 255, 1];
    found.push(audit(root, base, frame.clientWidth));
    copy.remove();
  }
  const lists = (key, most) => found.flatMap((f) => f[key]).slice(0, most);
  return {
    faint_text: lists("faint_text", 60).sort((a, b) => a.contrast - b.contrast).slice(0, 15),
    tiny_text: Object.assign({}, ...found.map((f) => f.tiny_text)),
    text_sizes: found.map((f) => f.text_sizes).filter((sizes) => Object.keys(sizes).length),
    small_targets: lists("small_targets", 15), wider_than_the_pane: lists("wider_than_the_pane", 5),
  };
}
