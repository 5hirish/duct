import { describe, expect, it } from "vitest";
import { FRAME_POLICY, withFramePolicy } from "../framePolicy";

const META = `<meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">`;

describe("withFramePolicy", () => {
  it("puts the policy straight after the doctype, so the page keeps standards mode", () => {
    const html = "<!doctype html><html><head><title>Brief</title></head><body>x</body></html>";
    expect(withFramePolicy(html)).toBe(`<!doctype html>${META}<html><head><title>Brief</title></head><body>x</body></html>`);
  });

  it("finds the doctype in any case, after whitespace and comments", () => {
    const html = "\n  <!-- generated --> <!DOCTYPE HTML PUBLIC \"-//W3C//DTD HTML 4.01//EN\"><p>x</p>";
    const out = withFramePolicy(html);
    expect(out.indexOf(META)).toBe(html.indexOf("<p>"));
    expect(out.endsWith(`${META}<p>x</p>`)).toBe(true);
  });

  it("goes first when there is no doctype", () => {
    expect(withFramePolicy("<html><body>x</body></html>")).toBe(`${META}<html><body>x</body></html>`);
    expect(withFramePolicy("<p>Partial</p>")).toBe(`${META}<p>Partial</p>`);
  });

  it("comes before anything the model wrote, its own policy included", () => {
    const own = `<meta http-equiv="Content-Security-Policy" content="default-src *">`;
    const out = withFramePolicy(`<!doctype html><head>${own}</head>`);
    expect(out.indexOf(META)).toBeLessThan(out.indexOf(own));
  });

  it("is not fooled by a doctype later in the document", () => {
    const html = "<p>x</p><!doctype html>";
    expect(withFramePolicy(html)).toBe(`${META}${html}`);
  });

  it("allows inline script and style and nothing from anywhere else", () => {
    expect(FRAME_POLICY).toContain("default-src 'none'");
    expect(FRAME_POLICY).toContain("script-src 'unsafe-inline'");
    expect(FRAME_POLICY).toContain("style-src 'unsafe-inline'");
    expect(FRAME_POLICY).not.toMatch(/https?:|\*|'self'/);
    // The attribute is double-quoted, so the policy may hold no double quote.
    expect(FRAME_POLICY).not.toContain('"');
  });

  it("stays fast on a page that opens with many comments and no doctype", () => {
    const html = `<!--${"--><!--".repeat(5000)}`;
    const start = Date.now();
    expect(withFramePolicy(html)).toBe(`${META}${html}`);
    expect(Date.now() - start).toBeLessThan(200);
  });

  it("treats an unclosed comment or doctype as no doctype", () => {
    expect(withFramePolicy("<!-- open <!doctype html>")).toBe(`${META}<!-- open <!doctype html>`);
    expect(withFramePolicy("<!doctype html")).toBe(`${META}<!doctype html`);
  });

  it("returns anything that is not a string as it came", () => {
    expect(withFramePolicy(undefined)).toBe(undefined);
    expect(withFramePolicy(null)).toBe(null);
    expect(withFramePolicy("")).toBe(META);
  });
});
