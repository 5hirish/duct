import { describe, expect, it } from "vitest";
import { writingProgress } from "../brief";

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

  it("never shows half a heading, and never throws on half a document", () => {
    expect(writingProgress("<h1>Signups are do")).toEqual({ title: "", section: "" });
    expect(writingProgress("<h1>Title</h1><h2>Find")).toEqual({ title: "Title", section: "" });
    expect(writingProgress("")).toEqual({ title: "", section: "" });
    expect(writingProgress(undefined)).toEqual({ title: "", section: "" });
  });
});
