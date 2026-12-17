import { describe, expect, it } from "vitest";
import { editableVersion, writingProgress } from "../brief";

describe("writingProgress", () => {
  it("reads the title and the last section to have closed", () => {
    const html = [
      "<!doctype html><html><head><title>Signups brief</title></head><body>",
      '<h1 class="t">Signups are down. <em>ROAS</em> is up.</h1>',
      "<h2>The decision</h2><p>Pause PMax.</p>",
      "<h3>Findings &amp; proof</h3><p>Android users",
    ].join("");
    expect(writingProgress(html)).toEqual({ title: "Signups are down. ROAS is up.", section: "Findings & proof" });
  });

  it("falls back to the page's <title> until a heading closes", () => {
    expect(writingProgress("<html><head><title>Signups brief</title></head><body><h1>Signups are do")).toEqual({ title: "Signups brief", section: "" });
  });

  it("reads nested or stray tags as nothing and escaped ones as the words they are", () => {
    expect(writingProgress("<h1><<b>b>Signups</h1>").title).toBe("b>Signups");
    expect(writingProgress("<h1>Signups <i><b>fell</b></i></h1>").title).toBe("Signups fell");
    expect(writingProgress("<h2>Why &lt;b&gt; tags show</h2>").section).toBe("Why <b> tags show");
  });

  it("never shows half a heading, and never throws on half a document", () => {
    expect(writingProgress("<h1>Signups are do")).toEqual({ title: "", section: "" });
    expect(writingProgress("<h1>Title</h1><h2>Find")).toEqual({ title: "Title", section: "" });
    expect(writingProgress("")).toEqual({ title: "", section: "" });
    expect(writingProgress(undefined)).toEqual({ title: "", section: "" });
  });
});

describe("what a person can edit by hand", () => {
  const v = (version, more) => ({ version, title: "Trials", format: "markdown", content: "# a", ...more });
  it("is the newest stored version of a Markdown document", () => {
    const stored = v(2, { id: "two" });
    expect(editableVersion({ shown: stored, versions: [v(1, { id: "one" }), stored] })).toBe(stored);
    expect(editableVersion({ shown: v(1, { id: "one" }), versions: [v(1), stored] })).toBe(null);
    expect(editableVersion({ shown: v(2, { id: "two", format: "html" }) })).toBe(null);
    expect(editableVersion({ shown: null })).toBe(null);
  });
  it("takes the stored id for one this session just wrote, and waits until there is one", () => {
    const doc = { id: "x", version: 1, title: "Trials", content_type: "text/markdown" };
    expect(editableVersion({ shown: v(1), docs: [doc] }).id).toBe("x");
    expect(editableVersion({ shown: v(2), docs: [doc] })).toBe(null);
  });
});
