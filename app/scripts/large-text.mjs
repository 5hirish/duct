// Three times the longest transition the design rules allow (300 ms).
const SETTLE_MS = 900;

/**
 * How far a page runs past the side of the window when the reader's text is
 * larger: iOS, Android and every browser offer sizes this big, and a page that
 * slides sideways hides half of every line (WCAG 1.4.4 and 1.4.10). The app is
 * in `rem`, so the root's size is the setting. Shared by `check:layout` (the
 * signed-in screens) and `smoke:start` (the first run).
 */
export async function pastTheSide(page, percent) {
  // The window's own width: `innerWidth` grows with a page that overflows on a
  // phone, and once called a page 67px too wide a fit.
  const { width } = page.viewportSize();
  return page.evaluate(async ({ percent, width, settleMs }) => {
    const root = document.documentElement;
    root.style.fontSize = `${percent}%`;
    // A button eases into its new size, so the width is read when it has. With
    // a ceiling: in WebKit a transition on /settings/models never settles.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const easing = document.getAnimations().filter((a) => a instanceof CSSTransition);
    await Promise.race([
      Promise.allSettled(easing.map((a) => a.finished)),
      new Promise((done) => setTimeout(done, settleMs)),
    ]);
    const past = root.scrollWidth - width;
    // What to look at: the innermost things past the edge that no scroller holds.
    const scrolls = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowX)) return true; return false; };
    const over = [...document.body.querySelectorAll("*")].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > width + 1 && !scrolls(el); });
    const culprits = past > 0 ? over.filter((el) => !over.some((o) => o !== el && el.contains(o))).slice(0, 3)
      .map((el) => `<${el.tagName.toLowerCase()}> "${el.textContent.trim().slice(0, 30)}"`) : [];
    root.style.removeProperty("font-size");
    return { past, culprits };
  }, { percent, width, settleMs: SETTLE_MS });
}
