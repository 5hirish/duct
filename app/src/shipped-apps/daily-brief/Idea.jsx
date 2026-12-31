// One idea, drawn: who it is for, the idea as the heaviest thing on the
// screen, why (the facts, each with where it came from), a line to post with
// Copy, what to check first when there is something, then the two answers.
//
// Every word of the idea is Duct's, written at run time: any of it may be a
// single long word or run to several lines, so each part wraps anywhere and
// nothing here is sized around a sample. A source is words, never a link:
// an app opens nothing by itself.

import { useEffect, useRef, useState } from "react";
import { Button } from "duct/ui";
import { Check, Copy, Info, Pencil } from "lucide-react";
import { MAX_FACTS } from "./brief";

// Three sizes on the screen and no more: the idea, what is read, what is small print.
const LABEL = "text-sm font-medium text-muted-foreground";
const WRAPS = "min-w-0 wrap-anywhere";
// A finger's width, and taller when the reader's text is large enough to wrap the label.
const TARGET = "h-auto min-h-11 px-4 py-2";
// An icon beside a label is the label's size, said here: the frame draws an unsized one at its full 24px.
const ICON = "size-4 shrink-0";

/** How long "Copied" stays before the button reads "Copy line" again. */
const COPIED_FOR_MS = 2000;
const COPY = { idle: "idle", copied: "copied", selected: "selected" };

/**
 * Put `text` on the clipboard, by whichever way this frame allows, and say
 * which worked. The frame has no origin, so the clipboard's own call is
 * often refused; the older command still copies from a selected field after
 * a press. When both are refused the line itself is selected, so the person
 * is one keypress from having it.
 */
async function copyLine(text, node) {
  try {
    await navigator.clipboard.writeText(text);
    return COPY.copied;
  } catch {
    // Refused in this frame: try the older way.
  }
  try {
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.appendChild(field);
    field.select();
    const done = document.execCommand("copy");
    field.remove();
    if (done) return COPY.copied;
  } catch {
    // Refused too: select the line where it stands.
  }
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  return COPY.selected;
}

function PostLine({ line }) {
  const shown = useRef(null);
  const [copy, setCopy] = useState(COPY.idle);
  useEffect(() => {
    if (copy !== COPY.copied) return undefined;
    const timer = setTimeout(() => setCopy(COPY.idle), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [copy]);
  return (
    <section aria-labelledby="line" className="flex flex-col gap-2">
      <h2 id="line" className={LABEL}>A line you could post</h2>
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted p-4">
        <p ref={shown} className={`flex-1 basis-56 text-base ${WRAPS}`}>{line}</p>
        <Button variant="outline" className={`${TARGET} bg-background`} onClick={async () => setCopy(await copyLine(line, shown.current))}>
          {copy === COPY.copied ? <Check className={ICON} aria-hidden="true" /> : <Copy className={ICON} aria-hidden="true" />}
          {copy === COPY.copied ? "Copied" : "Copy line"}
        </Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {copy === COPY.selected ? "The line is selected. Press Ctrl+C, or ⌘C on a Mac, to copy it." : ""}
      </p>
    </section>
  );
}

/**
 * @param idea         One cleaned idea (`ideasOf` in brief.jsx).
 * @param index        Its place among today's, from one.
 * @param total        How many ideas today has.
 * @param onDraft      "Draft this": types the request into Canvas.
 * @param onPass       "Not this one": on to the next idea.
 * @param draftRefused The code the host gave when Canvas did not open, or "".
 */
export default function Idea({ idea, index, total, onDraft, onPass, draftRefused }) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        {idea.audience && (
          <p className="flex gap-2 text-sm">
            <span className="text-muted-foreground">For</span>
            <span className={`font-medium ${WRAPS}`}>{idea.audience}</span>
          </p>
        )}
        <h1 className={`text-2xl leading-tight font-semibold text-balance ${WRAPS}`}>{idea.idea}</h1>
      </header>

      {idea.facts.length > 0 && (
        <section aria-labelledby="why" className="flex flex-col gap-2">
          <h2 id="why" className={LABEL}>Why, from this week</h2>
          <ul className="flex flex-col gap-3">
            {idea.facts.slice(0, MAX_FACTS).map((fact) => (
              <li key={fact.text} className="flex flex-col gap-0.5">
                <span className={`text-base ${WRAPS}`}>{fact.text}</span>
                {fact.source && <span className={`text-sm text-muted-foreground ${WRAPS}`}>{fact.source}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {idea.post_line && <PostLine line={idea.post_line} />}

      {idea.check_first && (
        <p className="flex gap-2 text-sm">
          <Info className={`mt-0.5 ${ICON} text-muted-foreground`} aria-hidden="true" />
          <span className={`max-w-[34rem] ${WRAPS}`}><span className="font-medium">Check first:</span> {idea.check_first}</span>
        </p>
      )}

      <footer className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button className={`${TARGET} flex-1 basis-44`} onClick={onDraft}>
            <Pencil className={ICON} aria-hidden="true" />
            Draft this
          </Button>
          <Button variant="outline" className={`${TARGET} flex-1 basis-44`} onClick={onPass}>Not this one</Button>
        </div>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <p role="status" className="min-w-0">
            {draftRefused
              ? "The chat didn't open. Copy the line above and ask Duct for the draft on Canvas."
              : "Draft this types the request for Duct. You decide whether to send it."}
          </p>
          <p aria-live="polite" className="shrink-0">{total > 1 ? `Idea ${index} of ${total}` : "Today's one idea"}</p>
        </div>
      </footer>
    </article>
  );
}
