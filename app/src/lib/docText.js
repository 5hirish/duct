// Words in a document: finding a comment's again, and counting them.

/** Where `quote` is in `text`, as `[start, end]` offsets into `text`, or null.
 *  White space is left out of the comparison: a selection across a heading
 *  and a paragraph has a line break the text nodes do not. */
export function spanOf(text, quote) {
  const wanted = String(quote || "").replace(/…$/, "").replace(/\s+/g, "");
  if (!wanted) return null;
  const at = [];
  let bare = "";
  for (let i = 0; i < text.length; i += 1) {
    if (/\s/.test(text[i])) continue;
    bare += text[i];
    at.push(i);
  }
  const start = bare.indexOf(wanted);
  return start < 0 ? null : [at[start], at[start + wanted.length - 1] + 1];
}

/** The DOM range of `quote` inside `root`, or null once those words are gone. */
export function rangeOf(root, quote) {
  const nodes = [];
  let text = "";
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  const span = spanOf(text, quote);
  if (!span) return null;
  const point = (offset) => {
    const { node, from } = nodes.findLast((each) => each.from <= offset);
    return [node, offset - from];
  };
  const range = document.createRange();
  range.setStart(...point(span[0]));
  const [last, offset] = point(span[1] - 1);
  range.setEnd(last, offset + 1);
  return range;
}

const READ_WPM = 230;

/** `{ words, minutes }` of a Markdown text, its marks left out. Text written
 *  without spaces (Japanese, Chinese) is counted by the browser's own rules. */
export function measureText(markdown, locale = "en") {
  const plain = String(markdown || "").replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#>*_`|~-]+/g, " ");
  const words = [...new Intl.Segmenter(locale, { granularity: "word" }).segment(plain)].filter((part) => part.isWordLike).length;
  return { words, minutes: Math.max(1, Math.round(words / READ_WPM)) };
}
