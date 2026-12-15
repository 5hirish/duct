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
// Inline code is a quiet grey chip at 12px. It was an orange one at 11.2px,
// which measured 4.0:1 on its own tint (under AA) and made a campaign name
// in a sentence the loudest thing in the reply.

const ASSISTANT_COMPONENTS = {
  img: MarkdownMedia,
  h1: ({ children }) => <h1 className={`${MEASURE} text-lg font-bold text-foreground mt-4 mb-2 first:mt-0`}>{children}</h1>,
  h2: ({ children }) => <h2 className={`${MEASURE} text-base font-bold text-foreground mt-4 mb-1.5 first:mt-0`}>{children}</h2>,
  h3: ({ children }) => <h3 className={`${MEASURE} text-sm font-semibold text-foreground mt-3 mb-1 first:mt-0`}>{children}</h3>,
  h4: ({ children }) => <h4 className={`${MEASURE} text-sm font-semibold text-foreground/90 mt-2.5 mb-1 first:mt-0`}>{children}</h4>,
  p: ({ children }) => <p className={`${MEASURE} my-2.5 leading-relaxed first:mt-0 last:mb-0`}>{children}</p>,
  ul: ({ children }) => <ul className={`${MEASURE} list-disc pl-5 my-2.5 space-y-1 marker:text-muted-foreground [&_ul]:my-1 [&_ol]:my-1`}>{children}</ul>,
  ol: ({ children }) => <ol className={`${MEASURE} list-decimal pl-5 my-2.5 space-y-1 marker:text-muted-foreground [&_ul]:my-1 [&_ol]:my-1`}>{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed pl-0.5">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  hr: () => <hr className="border-border my-4" />,
  code: ({ className, children }) => {
    const { language, isBlock } = resolveCode(className, children);
    if (isBlock) return <CodeBlock language={language}>{children}</CodeBlock>;
    return (
      <code className="rounded bg-muted py-0.5 font-mono text-xs text-foreground before:content-none after:content-none">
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
  table: ({ children }) => <div className="overflow-x-auto my-3"><table className="border-collapse w-full text-sm">{children}</table></div>,
  th: ({ children }) => <th className="border border-border px-3 py-1.5 font-semibold text-left bg-muted/50">{children}</th>,
  td: ({ children }) => <td className="border border-border px-3 py-1.5">{children}</td>,
  blockquote: ({ children }) => <blockquote className={`${MEASURE} border-l-4 border-border pl-4 my-3 text-muted-foreground italic`}>{children}</blockquote>,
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
