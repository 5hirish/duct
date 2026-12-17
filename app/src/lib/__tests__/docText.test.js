import { describe, expect, it } from "vitest";
import { measureText, spanOf } from "../docText.js";

describe("a comment's words in a document", () => {
  it("finds them across the break between two blocks", () => {
    const text = "Who stayedPMax brings  Android users.";
    const [from, to] = spanOf(text, "stayed\nPMax brings Android");
    expect(text.slice(from, to)).toBe("stayedPMax brings  Android");
  });

  it("finds a quote that was cut, and says when the words are gone", () => {
    expect(spanOf("Return on ads is up.", "Return on ads…")).toEqual([0, 13]);
    expect(spanOf("Return on ads is up.", "Signups")).toBe(null);
    expect(spanOf("anything", "  ")).toBe(null);
  });
});

describe("how long a document is", () => {
  it("counts words, not marks or code", () => {
    expect(measureText("# Who stayed\n\n- **Two** [words](https://a.example)\n\n```\nnot this\n```")).toEqual({ words: 4, minutes: 1 });
    expect(measureText("word ".repeat(690)).minutes).toBe(3);
  });
});
