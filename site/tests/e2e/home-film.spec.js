const { test, expect } = require("@playwright/test");

// The homepage story on a wide screen: it comes to rest on a beat, never blocks a gesture, and every
// part of it can be reached, skipped or stopped. `__filmSoft` lets the film run without a GPU, and the mosaic itself
// is not painted: these tests are about behaviour, and a CI machine paints it at seconds a frame. `__draws` counts
// the frames it would have painted.
test.skip(({ isMobile }) => isMobile, "phones have their own cut: home-film-phone.spec.js");
test.setTimeout(90_000);

const WIDE = { width: 1280, height: 800 };
const y = (page) => page.evaluate(() => window.scrollY);
// the beat in words on screen, and how strongly its words show
const shown = (page) => page.evaluate(() =>
  [...document.querySelectorAll(".hb")].map((b) => +getComputedStyle(b).opacity));

async function open(page, media = {}) {
  await page.setViewportSize(WIDE);
  await page.emulateMedia(media);
  await page.addInitScript(() => {
    window.__filmSoft = true; window.__draws = 0;
    WebGLRenderingContext.prototype.drawArrays = () => { window.__draws++; };
  });
  await page.goto("/");
}
async function film(page) {
  await open(page);
  await expect(page.locator(".film-rail")).toBeVisible();
}
// put the page at a percentage of the film without any input, as a link or a screen reader would
// (more than 250 ms after the last wheel, which is how the page tells a jump from a swipe; then a few frames for
// the film to get there, since a frame takes a while without a GPU)
const place = async (page, pct) => {
  await page.waitForTimeout(400);
  await page.evaluate(async (p) => {
    window.scrollTo({ top: window.__filmY(p), behavior: "instant" });
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  }, pct);
};

test("a wheel scroll that stops between beats goes on to the next, and back again", async ({ page }) => {
  await film(page);
  await page.mouse.move(600, 400);
  await place(page, 13);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await shown(page))[1], { timeout: 20_000 }).toBe(1);
  await expect(page.locator(".film-dot").nth(1)).toHaveAttribute("aria-current", "step");
  await place(page, 19);
  await page.mouse.wheel(0, -120);
  await expect.poll(async () => (await shown(page))[0], { timeout: 20_000 }).toBe(1);
});

test("nothing moves while a beat is being read, or after a move that was not a scroll gesture", async ({ page }) => {
  await film(page);
  await page.mouse.move(600, 400);
  await place(page, 22);
  const reading = await y(page);
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(1500);
  expect(Math.abs((await y(page)) - reading - 100)).toBeLessThanOrEqual(2);
  await place(page, 15);
  const gap = await y(page);
  await page.waitForTimeout(1500);
  expect(await y(page)).toBe(gap);
});

test("a new scroll takes over from a glide", async ({ page }) => {
  await film(page);
  await page.mouse.move(600, 400);
  await place(page, 13);
  const from = await y(page);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => y(page), { intervals: [20], timeout: 20_000 }).toBeGreaterThan(from + 65);
  await page.mouse.wheel(0, -30);
  await page.waitForTimeout(300);
  const taken = await y(page);
  await page.waitForTimeout(400);
  expect(await y(page)).toBe(taken);
});

test("a hard swipe plays the story on and cannot skip through it", async ({ page }) => {
  await film(page);
  await page.mouse.move(600, 400);
  const from = await y(page);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 500);
  await page.waitForTimeout(250);
  // 6,000px asked for; the page stays within reach of the film, which is still on its first beats
  expect((await y(page)) - from).toBeLessThan(2200);
  await expect.poll(async () => (await shown(page)).filter((o) => o === 1).length, { timeout: 20_000 }).toBe(1);
  // a key or a link is never held
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo({ top: 1e6, behavior: "instant" }));
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY)).toBeLessThan(5);
});

test("the ad is switched off by itself, also for someone who came past the far view", async ({ page }) => {
  await film(page);
  // beat 2 is seen from far off, where parts of the ad's card are not drawn at all
  await page.locator(".film-dot").nth(1).click();
  await page.waitForTimeout(1500);
  await page.locator(".film-dot").nth(3).click();
  await page.waitForTimeout(600);
  const stopped = await y(page);
  const seen = () => page.evaluate(() => {
    const o = (q) => +getComputedStyle(document.querySelector(q)).opacity;
    return { answered: o(".hb-card-done"), enabled: o(".gc-st .a"), paused: o(".gc-st .b"), chip: o(".flip .say"),
      knob: getComputedStyle(document.querySelector(".gc-sw"), "::after").transform, track: getComputedStyle(document.querySelector(".gc-sw")).backgroundColor };
  });
  await expect.poll(seen, { timeout: 40_000 }).toEqual({ answered: 1, enabled: 0, paused: 1, chip: 0, knob: "matrix(1, 0, 0, 1, 0, 0)", track: "rgb(154, 160, 166)" });
  expect(await y(page)).toBe(stopped);
  // back before it, it is undone
  await page.locator(".film-dot").nth(2).click();
  await expect.poll(async () => (await seen()).enabled, { timeout: 20_000 }).toBe(1);
});

test("the subscriptions arrive and the town cheers on their own, without more scrolling", async ({ page }) => {
  await film(page);
  await page.locator(".film-dot").nth(5).click();
  await page.waitForTimeout(600);
  const stopped = await y(page);
  const count = () => page.evaluate(() => +getComputedStyle(document.querySelector(".ncount")).opacity);
  expect(await count()).toBe(0);
  await expect.poll(count, { timeout: 30_000 }).toBe(1);
  expect(await y(page)).toBe(stopped);
});

test("the town stays alive down to the footer, and can be paused there", async ({ page }) => {
  await film(page);
  await page.evaluate(() => {
    window.scrollTo({ top: document.querySelector("#cta").getBoundingClientRect().bottom + scrollY - innerHeight, behavior: "instant" });
  });
  await page.waitForTimeout(3000);
  const drawn = () => page.evaluate(() => window.__draws);
  const before = await drawn();
  await expect.poll(drawn, { timeout: 10_000 }).toBeGreaterThan(before + 3);
  await page.locator(".film-far-pause").click();
  await page.waitForTimeout(1000);
  const stopped = await drawn();
  await page.waitForTimeout(1500);
  expect(await drawn()).toBe(stopped);
});

test("a swipe out of the story lands on the next section", async ({ page }) => {
  await film(page);
  await page.mouse.move(600, 400);
  await place(page, 96.5);
  await page.waitForTimeout(400);
  // one swipe, the way a trackpad sends it: a push that dies away over about half a second
  const sent = [];
  for (let d = 260; d > 8; d *= 0.9) { sent.push(page.mouse.wheel(0, d)); await page.waitForTimeout(16); }
  await Promise.all(sent);
  // about 2,500px asked for, which is past the whole next section
  await page.waitForTimeout(2500);
  await expect(page.locator("#what h2")).toBeInViewport();
});

test("the picture answers every part of the scroll", async ({ page }) => {
  await film(page);
  const world = () => page.evaluate(() => document.querySelector(".wdom").style.transform);
  const seen = new Set();
  for (const pct of [1, 5, 9, 12, 20, 26, 35, 43, 52, 64, 73, 80, 89, 95]) {
    await place(page, pct);
    await page.waitForTimeout(700);
    seen.add(await world());
  }
  expect(seen.size).toBe(14);
});

// Stops inside every stretch where something is half way (HALF in design/home-film/runtime.js), and checks that
// the page comes to rest with one line of words, whole, and no card or label part faded.
test("wherever the scroll stops, nothing is left half shown", async ({ page }) => {
  test.setTimeout(150_000);
  await film(page);
  await page.mouse.move(600, 400);
  const half = () => page.evaluate(() => {
    const els = new Set(document.querySelectorAll(".hb"));
    for (const a of document.querySelector(".film").getAnimations({ subtree: true })) {
      if (a.animationName && !a.effect.pseudoElement) els.add(a.effect.target);
    }
    const on = [...els].map((e) => [e.className, +getComputedStyle(e).opacity]);
    return { part: on.filter(([, o]) => o > 0.02 && o < 0.98), lines: on.filter(([c, o]) => /^hb /.test(c) && o > 0.98).length };
  });
  for (const pct of [14, 16.5, 30, 47, 51, 54, 56.6, 61.1, 68, 84, 90.2, 95.5]) {
    await place(page, pct);
    await page.mouse.wheel(0, 4);
    await page.waitForTimeout(1200);
    await expect.poll(half, { message: `stopped at ${pct}%`, timeout: 25_000 }).toEqual({ part: [], lines: 1 });
  }
});

test("the keyboard reaches Download first, then the free check, every beat, and the way past", async ({ page }) => {
  await film(page);
  await page.locator(".hb-1 .hb-go [data-duct-download]").focus();
  await page.keyboard.press("Tab");
  await expect(page.locator(".hb-1 .hb-go [data-duct-check]")).toBeFocused();
  await page.keyboard.press("Tab");
  // the "send yourself the link" line shows on touch screens only
  await expect(page.locator(".film-pause")).toBeFocused();
  await page.locator(".film-dot").nth(4).focus();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await shown(page))[4], { timeout: 20_000 }).toBe(1);
  await expect(page.locator(".film-dot").nth(4)).toBeFocused();
  await page.locator(".film-skip").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#what h2")).toBeFocused();
  await expect(page.locator("#what h2")).toBeInViewport();
});

test("pause stops the water and the gliding", async ({ page }) => {
  await film(page);
  await page.getByRole("button", { name: "Pause the motion" }).click();
  await expect(page.locator(".film-pause")).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(600, 400);
  await place(page, 13);
  const from = await y(page);
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(3000);
  expect(Math.abs((await y(page)) - from - 120)).toBeLessThanOrEqual(2);
});

test("zooming in or turning on reduced motion brings back the stills at the same beat", async ({ page }) => {
  await film(page);
  await place(page, 38);
  await expect.poll(async () => (await shown(page))[2], { timeout: 20_000 }).toBe(1);
  await page.setViewportSize({ width: 640, height: 400 });
  await expect(page.locator(".film-run")).toHaveCount(0);
  await expect(page.locator(".story > .hb")).toHaveCount(6);
  await expect(page.locator(".hb-3 h2")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // zoomed back out, the film returns at the beat it left
  await page.setViewportSize(WIDE);
  await expect(page.locator(".film-rail")).toBeVisible();
  await expect.poll(async () => (await shown(page))[2], { timeout: 20_000 }).toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".film-run")).toHaveCount(0);
});

test("with reduced motion from the start there is no film", async ({ page }) => {
  await open(page, { reducedMotion: "reduce" });
  await expect(page.locator(".hb-6 h2")).toBeVisible();
  await expect(page.locator(".film-rail")).toHaveCount(0);
});
