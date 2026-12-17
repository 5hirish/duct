const { test, expect } = require("@playwright/test");

// The homepage story on a phone: one beat a screen, one swipe a beat, and a real Approve. As in home-film.spec.js,
// the film is let in without a GPU and the mosaic itself is not painted.
test.skip(({ isMobile }) => !isMobile, "the wide film: home-film.spec.js");
test.setTimeout(90_000);

const opacity = (page, q) => page.evaluate((s) => +getComputedStyle(document.querySelector(s)).opacity, q);
const at = (page) => page.evaluate(() => [...document.querySelectorAll(".film-dot")].findIndex((d) => d.hasAttribute("aria-current")));

async function open(page, { path = "/", media = {}, size } = {}) {
  if (size) await page.setViewportSize(size);
  await page.emulateMedia(media);
  await page.addInitScript(() => {
    window.__filmSoft = true;
    WebGLRenderingContext.prototype.drawArrays = () => {};
  });
  await page.goto(path);
}
async function film(page, options) {
  await open(page, options);
  await expect(page.locator(".film-phone .film-rail")).toBeVisible();
}
// A finger, not a script: touch points go in, and the browser's own scrolling and snapping answer them. (Chrome's
// ready-made Input.synthesizeScrollGesture moved nothing on the CI machine.) `speed` is px a second.
async function swipe(page, share = -0.35, speed = 1600) {
  const { width, height } = page.viewportSize();
  const cdp = await page.context().newCDPSession(page);
  const from = height * (share < 0 ? 0.7 : 0.3), steps = Math.max(4, Math.round((Math.abs(share) * height) / speed / 0.016));
  const send = (type, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: y == null ? [] : [{ x: width / 2, y }] });
  await send("touchStart", from);
  for (let i = 1; i <= steps; i++) {
    await send("touchMove", from + (height * share * i) / steps);
    await page.waitForTimeout(16);
  }
  await send("touchEnd");
  await cdp.detach();
}

test("one swipe is one beat, down the story and back", async ({ page }) => {
  await film(page);
  expect(await at(page)).toBe(0);
  for (const stop of [1, 2, 3, 4, 5, 6]) {
    await swipe(page);
    await expect.poll(() => at(page), { timeout: 20_000 }).toBe(stop);
    await page.waitForTimeout(900);
    expect(await at(page)).toBe(stop);
  }
  await swipe(page, 0.35);
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(5);
});

test("a slow, short drag moves on too, and is never pulled back", async ({ page }) => {
  await film(page);
  for (const stop of [1, 2, 3]) {
    await swipe(page, -0.15, 300);
    await expect.poll(() => at(page), { timeout: 20_000 }).toBe(stop);
    await page.waitForTimeout(900);
    expect(await at(page)).toBe(stop);
  }
  await swipe(page, 0.15, 300);
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(2);
});

test("the story waits for Approve, acts on it, and rolls back", async ({ page }) => {
  await film(page);
  await page.locator(".film-dot").nth(3).tap();
  await page.waitForTimeout(3000);
  expect(await opacity(page, ".hb-paid")).toBe(0);
  const approve = page.getByRole("button", { name: "Approve & apply" });
  expect((await approve.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await approve.tap();
  await expect.poll(() => opacity(page, ".hb-paid"), { timeout: 30_000 }).toBe(1);
  expect(await opacity(page, ".hb-card-done")).toBe(1);
  await page.getByRole("button", { name: "Roll back" }).tap();
  await expect.poll(() => opacity(page, ".hb-paid"), { timeout: 30_000 }).toBe(0);
  await expect.poll(() => at(page)).toBe(3);
});

test("a swipe out of the story reaches the next section", async ({ page }) => {
  await film(page);
  await page.locator(".film-dot").nth(6).tap();
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(6);
  await page.waitForTimeout(800);
  await swipe(page, -0.2);
  await expect.poll(() => page.evaluate(() => Math.round(document.querySelector("#what").getBoundingClientRect().top)), { timeout: 20_000 }).toBeLessThan(80);
});

// Every beat's words, picture and controls have their own room, in every language and down to a small phone.
for (const path of ["/", "/es/", "/pt-br/", "/de/", "/ja/", "/zh-cn/"]) {
  for (const size of [{ width: 360, height: 560 }, { width: 390, height: 664 }, { width: 820, height: 1080 }]) {
    test(`nothing overlaps or is cut: ${path} at ${size.width}x${size.height}`, async ({ page }) => {
      await film(page, { path, size });
      const bad = await page.evaluate(() => {
        const out = [], rail = document.querySelector(".film-rail").getBoundingClientRect();
        document.querySelectorAll(".hb").forEach((b, n) => {
          b.style.transform = "none";   // a beat that is not on screen waits a few pixels off its place
          const gap = b.querySelector(".hb-gap").getBoundingClientRect(), cap = b.querySelector(".hb-cap");
          if (gap.height < 90) out.push(`beat ${n + 1}: the picture is ${Math.round(gap.height)}px tall`);
          b.querySelectorAll("h1, h2, .hb-paid").forEach((h) => { if (h.getBoundingClientRect().bottom > gap.top) out.push(`beat ${n + 1}: the heading runs into the picture`); });
          [...cap.children].forEach((e) => {
            const r = e.getBoundingClientRect();
            if (r.height && r.bottom > rail.top + 8) out.push(`beat ${n + 1}: ${e.className} runs into the dashes`);
            if (r.right > innerWidth + 1) out.push(`beat ${n + 1}: ${e.className} is wider than the screen`);
          });
        });
        if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
        return out;
      });
      expect(bad).toEqual([]);
    });
  }
}

test("the pause button stops the film, and reduced motion gets the stills", async ({ page }) => {
  await film(page);
  await page.getByRole("button", { name: "Pause the motion" }).first().tap();
  await expect(page.locator(".film-pause")).toHaveAttribute("aria-pressed", "true");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".film-run")).toHaveCount(0);
  await expect(page.locator(".hb-gap, .hb-paid, .film-stop, .hb button")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.classList.contains("film-snap"))).toBe(false);
});

test("a phone on its side gets the stills", async ({ page }) => {
  await open(page, { size: { width: 844, height: 390 } });
  await expect(page.locator(".hb-6 h2")).toBeVisible();
  await expect(page.locator(".film-rail")).toHaveCount(0);
});

const UPRIGHT = { width: 390, height: 664 }, SIDEWAYS = { width: 844, height: 390 };

test("turned on its side and back, the film returns at the same beat", async ({ page }) => {
  await film(page, { size: UPRIGHT });
  // the fifth stop is the second half of the fourth beat: the approval that was given stays given
  for (const [stop, beat] of [[2, 3], [4, 4], [6, 6]]) {
    await page.locator(".film-dot").nth(stop).tap();
    await expect.poll(() => at(page), { timeout: 20_000 }).toBe(stop);
    await page.waitForTimeout(900);
    await page.setViewportSize(SIDEWAYS);
    await expect(page.locator(".film-run")).toHaveCount(0);
    await expect(page.locator(`.hb-${beat} h2`)).toBeInViewport();
    await page.setViewportSize(UPRIGHT);
    await expect(page.locator(".film-phone .film-rail")).toBeVisible();
    await expect.poll(() => at(page), { timeout: 20_000 }).toBe(stop);
    await expect(page.locator(".film-run, .film-rail")).toHaveCount(2);
    await expect(page.locator(".hb-gap")).toHaveCount(6);
  }
  expect(await page.evaluate(() => document.documentElement.classList.contains("film-snap"))).toBe(true);
  await swipe(page, 0.35);
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(5);
  await page.waitForTimeout(900);
  expect(await at(page)).toBe(5);
});

test("read on while sideways, the film opens where the reader is, and stays paused", async ({ page }) => {
  await film(page, { size: UPRIGHT });
  await page.getByRole("button", { name: "Pause the motion" }).first().tap();
  await page.setViewportSize(SIDEWAYS);
  await expect(page.locator(".film-run")).toHaveCount(0);
  await page.evaluate(() => document.querySelector(".hb-5").scrollIntoView({ behavior: "instant" }));
  await page.waitForTimeout(500);   // the place is noted once the page is still
  await page.setViewportSize(UPRIGHT);
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(5);
  await expect(page.locator(".film-pause")).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize(SIDEWAYS);
  await expect(page.locator(".film-run")).toHaveCount(0);
  await page.evaluate(() => document.querySelector("#what").scrollIntoView({ behavior: "instant" }));
  await page.waitForTimeout(500);   // the place is noted once the page is still
  await page.setViewportSize(UPRIGHT);
  await expect(page.locator(".film-run")).toHaveCount(1);
  expect(Math.abs(await page.evaluate(() => document.querySelector("#what").getBoundingClientRect().top))).toBeLessThan(80);
});

test("opened sideways, the film comes when the phone is turned upright", async ({ page }) => {
  await open(page, { size: SIDEWAYS });
  await page.evaluate(() => document.querySelector(".hb-3").scrollIntoView({ behavior: "instant" }));
  await page.waitForTimeout(200);
  await page.setViewportSize(UPRIGHT);
  await expect(page.locator(".film-phone .film-rail")).toBeVisible();
  await expect.poll(() => at(page), { timeout: 20_000 }).toBe(2);
});

test("a browser bar folding away does not bring the film", async ({ page }) => {
  await open(page, { size: { width: 360, height: 520 } });
  await page.setViewportSize({ width: 360, height: 580 });
  await page.waitForTimeout(600);
  await expect(page.locator(".film-rail")).toHaveCount(0);
});
