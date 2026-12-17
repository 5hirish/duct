/**
 * The streaming half of the brief contract — mirror of backend
 * `agents/insights/brief.py`.
 *
 * The backend parses the finished payload and sends the session a structured
 * ARTIFACT_VERSION. But the tag *streams*, and that is the point: the reader
 * watches the brief being written. While it streams there is no parsed version
 * yet, only raw characters — including the front-matter fence the agent opens
 * with. This strips that fence so the pane shows the document rather than its
 * envelope, and pulls the title out of it so the pane can be labelled before
 * the brief is finished.
 *
 * Both functions take partial text and must never throw: they run on every
 * chunk, on a fence that may be half-arrived.
 */

import { slugify } from "./slug.js";

// A *leading* fence only. `---` is ordinary markdown for a section break, and
// eating one of those would delete the top of the brief.
const FENCE = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
// The fence is still arriving: an opener with no closer yet.
const PARTIAL_FENCE = /^\s*---[ \t]*\r?\n(?![\s\S]*\r?\n---)/;

export function stripFrontMatter(text) {
  const source = text || "";
  if (FENCE.test(source)) return source.replace(FENCE, "");
  // Hold the whole thing back rather than flash raw `title:` lines that are
  // about to become a parsed header.
  if (PARTIAL_FENCE.test(source)) return "";
  return source;
}

export function frontMatterTitle(text) {
  const match = FENCE.exec(text || "");
  if (!match) return "";
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^\s*title\s*:\s*(.+?)\s*$/i.exec(line);
    if (kv) return kv[1].replace(/^["']|["']$/g, "");
  }
  return "";
}

/** html when the bytes are a document or a tag, markdown otherwise. Mirrors
 *  `sniff_format` — the content decides, never a declaration. */
const HTML_OPENERS = ["<!doctype", "<html", "<head", "<body", "<div", "<section", "<article", "<style"];

export function sniffFormat(body) {
  const head = (body || "").trimStart().slice(0, 200).toLowerCase();
  return HTML_OPENERS.some((opener) => head.startsWith(opener)) ? "html" : "markdown";
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

/**
 * A heading's markup as the words in it. The result is only ever drawn as
 * text (React escapes it), so this is reading, not sanitising: an escaped
 * `&lt;b&gt;` in a heading is meant to show as "<b>", and does.
 *
 * The loop changes nothing for this pattern (the leftmost `<` with a `>`
 * after it always starts the match, so one pass leaves no whole tag), but
 * CodeQL's multi-character sanitisation rule cannot prove that, and its alert
 * blocks a merge. Stripping to a fixed point is the form it accepts.
 */
function headingText(html) {
  let text = html;
  let previous;
  do {
    previous = text;
    text = text.replace(/<[^>]*>/g, "");
  } while (text !== previous);
  return text
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name) => ENTITIES[name])
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * What an HTML brief can say about itself while it is still being written:
 * `{ title, section }`, each "" until its heading has closed.
 *
 * The pane used to show the markup itself as it streamed, a page of `<div
 * class=…>` where the document was about to be. It now shows the title, the
 * section being written and a skeleton, and this is where the first two come
 * from: the first `<h1>` (or `<title>`), and the last `<h2>` or `<h3>` to
 * have closed. Only closed headings count, so a half-arrived one never
 * flashes as "Signups are do".
 */
export function writingProgress(text) {
  const source = text || "";
  const h1 = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(source) || /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  let section = "";
  for (const match of source.matchAll(/<h([23])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) section = headingText(match[2]);
  return { title: h1 ? headingText(h1[1]) : "", section };
}

// What a brief is when it leaves the app as a file. The pane already holds
// the bytes, so saving one is a rename, not a fetch; the extension has to
// follow the format or the OS opens an HTML brief in a text editor.
const BRIEF_FILE = {
  html: { ext: "html", type: "text/html" },
  markdown: { ext: "md", type: "text/markdown" },
};

/** `{ name, type }` for saving `brief` — `<title>-v<version>.<ext>`. */
export function briefFile(brief, fallbackTitle = "brief") {
  const { ext, type } = BRIEF_FILE[brief?.format] || { ext: "txt", type: "text/plain" };
  const stem = slugify(brief?.title || fallbackTitle) || "brief";
  const version = brief?.version;
  return { name: version ? `${stem}-v${version}.${ext}` : `${stem}.${ext}`, type };
}

/**
 * The version a person can edit, with its stored id and group, or null: the
 * newest one of a Markdown document, which is what is on screen. One this
 * session just wrote has no id of its own, and takes the stored document's
 * once the thread's list (`docs`) holds that version of that title.
 */
export function editableVersion({ shown, versions = [], docs = [] }) {
  if (!shown?.content || shown.format !== "markdown") return null;
  if (versions.some((v) => v.version > shown.version)) return null;
  if (shown.id) return shown;
  const stored = docs.find((d) => (d.content_type || "").includes("markdown") && d.version === shown.version && d.title === shown.title);
  return stored ? { ...shown, id: stored.id, groupId: stored.group_id } : null;
}
