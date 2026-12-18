"use client";

import { memo, useMemo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks"; // honor single newlines as line breaks (LLMs use them)
import { CodeBlock, resolveCode } from "./CodeBlock";
import { healTail, splitSettled } from "../../lib/markdownStream";
import { MarkdownMedia, mediaUrlTransform } from "@/components/media/markdownMedia";
import { frameIdOf } from "@/lib/frameLinks";
import FrameLink from "./FrameLink";
import { MEASURE } from "./Transcript";

// Explicit per-element styling rather than `prose`. Written when the app had
// no @tailwindcss/typography plugin (it does now, for the brief pane); kept
// because a chat reply is not an article — the sizes step down from the
// reply's own text size and links open in a new tab — and a component map is
// the plugin's own escape hatch for exactly that. Two maps: the reply at
// reading size (14px), and the quiet one (12px) for reasoning and for what a
// row opens.
//
// Sentences keep to the transcript's measure (`MEASURE`, 28rem, about 68
// characters); a table or a code block may use the column's full width, so
// the measure is on each text element rather than on the reply.
//
// Space does the grouping, before a word is read. Every block carries only a
// bottom margin, so the gap after a block is that block's to say: 0.75rem
// between paragraphs and lists, 0.375rem under a heading or a label so it
// sits on what it names, and 1.5rem above one so a section starts visibly.
// Until 2026-12-18 every gap was 10 to 12px (a label sat as far from its own
// list as from the section above it), so a long answer read as one block.
// Lines are 1.7 apart: WCAG 1.4.8 asks for at least 1.5 within a paragraph.
//
// Colour is the second step of the hierarchy. The sentences are a step down
// from the foreground, and bold and headings are the foreground itself, so a
// bold phrase reads as the highlight it is meant to be. In dark the
// foreground on the background measured 17.2:1, near white on near black:
// every word equally loud, and the glare (halation) that blurs light text for
// people with astigmatism. Body text is now 11.7:1 in dark (on the chat's
// lifted surface, `.chat-surface` in theme.css) and 11.6:1 in light, still
// past AAA's 7:1, where Material's dark theme puts body text at 87% white
// (14:1) and VS Code's editor sits at 10.3:1.
//
// Key names (a campaign, a page, a setting) are the highlight colour: inline
// code is amber mono on a faint chip, `--code`, 9.2:1 dark and 5.5:1 light, as
// Claude Code draws them. It was an orange chip at 11.2px that measured 4.0:1
// on its own tint, then a grey one that made every name look like body text.
//
// Headings are real steps (18 and 16px over 14px body) with a rule between
// sections, and a table is one rounded box with a header band: the shapes
// that made Claude Code's answers scannable in the 2026-12-18 comparison.

/** The reply's sentences: one step under the foreground (see above). */
export const READING_TONE = "text-foreground/85";

const LEADING = "leading-[1.7]";
const BLOCK = "mb-3 last:mb-0";
const SECTION = "mt-6 mb-1.5 first:mt-0 leading-snug text-foreground";

/** A paragraph that is nothing but bold text ("**What's behind it:**") is
 *  how models write a section label; it gets a heading's space, not a
 *  paragraph's. A sentence that only starts in bold stays a paragraph. */
const blank = (c) => c.type === "text" && !c.value.trim();
function isLabel(kids) {
  const shown = kids.filter((c) => !blank(c));
  return shown.length === 1 && shown[0].type === "element" && shown[0].tagName === "strong";
}

/** Where a label ends and its text begins in "**Why**⏎Both guides…": one
 *  paragraph to markdown, because remark-breaks turns the single newline into
 *  a <br>. -1 when the paragraph does not open that way. */
function labelBreak(kids) {
  const at = kids.findIndex((c) => c.type === "element" && c.tagName === "br");
  return at > 0 && isLabel(kids.slice(0, at)) ? at : -1;
}

function Paragraph({ node, children }) {
  const kids = node?.children || [];
  if (isLabel(kids)) return <p className={`${MEASURE} ${SECTION}`}>{children}</p>;
  const at = labelBreak(kids);
  const parts = Array.isArray(children) ? children : null;
  // One rendered child per hast child; if that ever stops holding, the
  // paragraph is drawn whole rather than cut in the wrong place.
  if (at > 0 && parts?.length === kids.length) {
    return (
      <>
        <p className={`${MEASURE} ${SECTION}`}>{parts.slice(0, at)}</p>
        <p className={`${MEASURE} ${BLOCK} ${LEADING}`}>{parts.slice(at + 1)}</p>
      </>
    );
  }
  return <p className={`${MEASURE} ${BLOCK} ${LEADING}`}>{children}</p>;
}

/** A GFM column aligned right (`---:`) is figures: they line up in the
 *  numeric face, as `.numeric` exists to do, at 12px because its x-height
 *  is DM Sans's at 14. The alignment itself arrives as `style` and is
 *  passed on, or `---:` would do nothing. The header keeps the text face:
 *  it is a word, not a figure. */
const figures = (style) => (style?.textAlign === "right" ? "numeric text-xs" : "");

const ASSISTANT_COMPONENTS = {
  img: MarkdownMedia,
  h1: ({ children }) => <h1 className={`${MEASURE} ${SECTION} mt-8 mb-2.5 text-xl font-semibold`}>{children}</h1>,
  h2: ({ children }) => <h2 className={`${MEASURE} ${SECTION} mt-8 mb-2.5 text-lg font-semibold`}>{children}</h2>,
  h3: ({ children }) => <h3 className={`${MEASURE} ${SECTION} mt-7 mb-2 text-base font-semibold`}>{children}</h3>,
  h4: ({ children }) => <h4 className={`${MEASURE} ${SECTION} text-sm font-semibold text-foreground/90`}>{children}</h4>,
  p: Paragraph,
  ul: ({ children }) => <ul className={`${MEASURE} ${BLOCK} list-disc pl-5 space-y-1.5 marker:text-muted-foreground [&_ol]:mt-1.5 [&_ul]:mt-1.5`}>{children}</ul>,
  ol: ({ children }) => <ol className={`${MEASURE} ${BLOCK} list-decimal pl-5 space-y-1.5 marker:text-muted-foreground [&_ol]:mt-1.5 [&_ul]:mt-1.5`}>{children}</ol>,
  // A loose list wraps each item in paragraphs; inside an item they keep the
  // list's own gap, not a paragraph's.
  li: ({ children }) => <li className={`${LEADING} pl-0.5 [&>p]:mb-1.5`}>{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  // A rule parts two sections; the heading after it needs no space of its own.
  hr: () => <hr className="my-7 border-foreground/10 [&+*]:mt-0" />,
  code: ({ className, children }) => {
    const { language, isBlock } = resolveCode(className, children);
    if (isBlock) return <CodeBlock language={language}>{children}</CodeBlock>;
    return (
      <code className="rounded bg-foreground/7 px-1.5 py-px font-mono text-xs text-code before:content-none after:content-none">
        {children}
      </code>
    );
  },
  a: ({ href, children }) => {
    const frame = frameIdOf(href);
    if (frame) return <FrameLink id={frame}>{children}</FrameLink>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2 hover:no-underline">
        {children}
      </a>
    );
  },
  // One rounded box, a header band, rules between rows and none between
  // columns: a grid of boxes made a four-row table the heaviest thing in the
  // reply, and loose rows made it hard to tell where it ended.
  table: ({ children }) => (
    <div className="mt-4 mb-4 overflow-x-auto rounded-lg border border-foreground/10 first:mt-0 last:mb-0">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ style, children }) => (
    <th style={style} className="bg-foreground/5 px-3 py-2 text-left text-xs font-medium leading-snug text-muted-foreground">{children}</th>
  ),
  td: ({ style, children }) => (
    <td style={style} className={`border-t border-foreground/8 px-3 py-2 leading-snug ${figures(style)}`}>{children}</td>
  ),
  blockquote: ({ children }) => <blockquote className={`${MEASURE} ${BLOCK} border-l-2 border-foreground/15 pl-4 text-muted-foreground`}>{children}</blockquote>,
};

const THINKING_COMPONENTS = {
  img: MarkdownMedia,
  h1: ({ children }) => <p className="text-xs font-bold text-foreground/80 mt-3 mb-1">{children}</p>,
  h2: ({ children }) => <p className="text-xs font-semibold text-foreground/75 mt-2.5 mb-1">{children}</p>,
  h3: ({ children }) => <p className="text-xs font-semibold text-foreground/70 mt-2 mb-0.5">{children}</p>,
  h4: ({ children }) => <p className="text-xs font-medium text-foreground/65 mt-1.5 mb-0.5">{children}</p>,
  p: ({ children }) => <p className="text-xs text-muted-foreground leading-relaxed my-2">{children}</p>,
  ul: ({ children }) => <ul className="list-disc pl-4 my-1.5 space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-4 my-1.5 space-y-1">{children}</ol>,
  li: ({ children }) => <li className="text-xs text-muted-foreground leading-relaxed">{children}</li>,
  code: ({ className, children }) => {
    const { language, isBlock } = resolveCode(className, children);
    if (isBlock) return <CodeBlock language={language} compact>{children}</CodeBlock>;
    return <code className="text-xs not-italic font-mono bg-background/70 border border-border/60 text-foreground/80 px-1 py-0.5 rounded">{children}</code>;
  },
  strong: ({ children }) => <strong className="font-semibold not-italic text-foreground/75">{children}</strong>,
  em: ({ children }) => <em className="italic text-muted-foreground">{children}</em>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-foreground/70 underline underline-offset-2 not-italic hover:text-foreground/90">{children}</a>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-border/60 pl-3 my-1.5 italic text-muted-foreground">{children}</blockquote>,
  table: ({ children }) => <table className="border-collapse my-1.5 w-full text-xs">{children}</table>,
  th: ({ children }) => <th className="border border-border/60 px-2 py-0.5 font-semibold text-left not-italic bg-muted/20">{children}</th>,
  td: ({ children }) => <td className="border border-border/60 px-2 py-0.5">{children}</td>,
  hr: () => <hr className="border-border/40 my-2" />,
};

const PLUGINS = [remarkGfm, remarkBreaks];

/** As `mediaUrlTransform`, and the frames of the board (lib/frameLinks.js). */
const chatUrlTransform = (url) => (frameIdOf(url) ? url : mediaUrlTransform(url));

// Memoised on its source: the settled part of a streaming reply is parsed
// once per closed block, not once per token.
const Settled = memo(function Settled({ source }) {
  return (
    <ReactMarkdown remarkPlugins={PLUGINS} components={ASSISTANT_COMPONENTS} urlTransform={chatUrlTransform}>
      {source}
    </ReactMarkdown>
  );
});

/**
 * An assistant turn's markdown, at reading size.
 *
 * While `streaming`, the text is split at its last block boundary: what is
 * settled renders once and stays put, and only the tail re-renders per delta,
 * healed so an unfinished `**` or fence or table row reads as prose rather
 * than as markup mid-flight. That is what stops a table reflowing its columns
 * and a list renumbering as the reply grows. Once the turn ends the whole
 * reply is parsed in one go, so nothing the split got wrong survives it.
 */
export function AssistantMarkdown({ source, streaming = false }) {
  const parts = useMemo(() => (streaming ? splitSettled(source) : null), [source, streaming]);
  if (!parts) {
    return (
      <ReactMarkdown remarkPlugins={PLUGINS} components={ASSISTANT_COMPONENTS} urlTransform={chatUrlTransform}>
        {source}
      </ReactMarkdown>
    );
  }
  return (
    <>
      {parts.settled && <Settled source={parts.settled} />}
      {parts.tail && (
        <ReactMarkdown remarkPlugins={PLUGINS} components={ASSISTANT_COMPONENTS} urlTransform={chatUrlTransform}>
          {healTail(parts.tail)}
        </ReactMarkdown>
      )}
    </>
  );
}

/** The quiet register, at 12px: reasoning, and what a transcript line opens. */
export function ThinkingMarkdown({ source }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={THINKING_COMPONENTS} urlTransform={mediaUrlTransform}>
      {source}
    </ReactMarkdown>
  );
}
