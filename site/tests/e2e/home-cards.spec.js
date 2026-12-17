const { test, expect } = require("@playwright/test");

// The line that changes in "Built for ...": every phrase is whole, in every language, at every card width.
for (const lang of ["", "es/", "pt-br/", "de/", "ja/", "zh-cn/"]) {
  test(`/${lang} never cuts the changing words`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [320, 390, 768, 901, 1000, 1180, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${lang}`);
      const cut = await page.evaluate(() => {
        const box = document.querySelector(".hk-rot").getBoundingClientRect();
        return [...document.querySelectorAll(".hk-rot i")].filter((i) => {
          const words = document.createRange(); words.selectNodeContents(i);
          const r = words.getBoundingClientRect();
          return r.right > box.right || r.left < box.left || r.bottom > box.bottom + 1;
        }).map((i) => i.textContent);
      });
      expect(cut, `at ${width}px`).toEqual([]);
    }
  });
}

test("split into letters, the phrases still fit, and pause leaves one whole phrase", async ({ page }) => {
  for (const lang of ["", "de/", "ja/"]) {
    for (const width of [320, 1000, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${lang}`);
      await expect(page.locator(".hk-rot.is-split")).toHaveCount(1);
      // offsets, not rectangles: they leave out the letter's own movement
      const over = await page.evaluate(() => {
        const rot = document.querySelector(".hk-rot"), from = rot.offsetLeft, to = from + rot.offsetWidth;
        return [...rot.querySelectorAll(".w")].filter((w) => w.offsetLeft < from || w.offsetLeft + w.offsetWidth > to).map((w) => w.textContent);
      });
      expect(over, `${lang} at ${width}px`).toEqual([]);
    }
  }
  await page.goto("/");
  await page.locator(".hk-card .hk-pause").click();
  const shown = await page.evaluate(() => [...document.querySelectorAll(".hk-rot i")]
    .map((i) => [...i.querySelectorAll(".l")].filter((l) => +getComputedStyle(l).opacity === 1).map((l) => l.textContent).join("")));
  expect(shown).toEqual(["solopreneurs", "", "", ""]);
});
