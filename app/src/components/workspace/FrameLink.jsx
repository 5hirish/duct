"use client";

import { createContext, useContext } from "react";
import { LocateFixed } from "lucide-react";
import { useLingui } from "@lingui/react/macro";

/**
 * A frame on the canvas, named in the chat (lib/frameLinks.js).
 *
 * Beside a board it is a link: pressed, the board moves to that frame and
 * marks it, so "that came from this report" is one press from the report.
 * With no board (the same thread opened in Insights, a preview) it is the
 * frame's name and nothing to press.
 */

/** `(frameId) => void`, from whoever holds the board; null where there is none. */
const ShowFrameContext = createContext(null);
export const ShowFrameProvider = ShowFrameContext.Provider;

export default function FrameLink({ id, children }) {
  const { t } = useLingui();
  const show = useContext(ShowFrameContext);
  if (!show) return <span className="font-medium text-foreground">{children}</span>;
  // The mark keeps its first word, so it never ends a line alone.
  const [, first, rest] = typeof children === "string" ? children.match(/^(\S*)([^]*)$/) : [null, null, children];
  return (
    // A link and not a button: a button is always a box, and a long title in
    // one broke the sentence round it on a phone. This wraps with the words.
    <a
      href={`#frame-${id}`}
      onClick={(event) => {
        event.preventDefault();
        show(id);
      }}
      title={t`Show on the canvas`}
      className="cursor-pointer rounded-md bg-muted box-decoration-clone px-1.5 py-0.5 font-medium text-foreground no-underline transition-colors hover:bg-primary/10 hover:text-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="whitespace-nowrap">
        <LocateFixed className="mr-1 inline size-3.5 align-[-0.125em] text-brand" aria-hidden="true" />
        {first}
      </span>
      {rest}
    </a>
  );
}
