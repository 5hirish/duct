const { test, expect } = require("@playwright/test");

// Going from page to page must not flash: the header is in the page from its first paint, and nothing in the
// first screen starts hidden.
const PAGES = ["/", "/about", "/open-source", "/integrations/", "/tools/", "/blog/", "/download", "/de/about"];

for (const path of PAGES) {
  test(`${path} arrives whole`, async ({ page, request }) => {
    const html = await (await request.get(path)).text();
    expect(html).toContain('<nav id="nav"');
    expect(html).toContain("<footer");
    expect(html).not.toMatch(/<div data-duct-partial/);
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const hidden = await page.evaluate(() => {
      const h = document.querySelector("main h1, h1");
      for (let e = h; e; e = e.parentElement) if (+getComputedStyle(e).opacity < 1) return e.className || e.tagName;
      return null;
    });
    expect(hidden).toBe(null);
  });
}
