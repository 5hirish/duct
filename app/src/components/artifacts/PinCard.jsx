"use client";

/**
 * A comment as it is drawn: the numbered mark, and the card that opens from
 * it with the thread and the box to write in. One pair for both places a
 * comment can be, a part of a report (PinLayer) and the canvas's board
 * (components/canvas/DeskComments.jsx), so a thread reads the same on each.
 *
 * Neither knows where it sits: the layer that draws one places it.
 */

import { useEffect, useRef } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowUp, Check, User, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AssistantMarkdown } from "@/components/workspace/ChatMarkdown";
import { isComposing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";

export const CARD_PX = 320;

export function PinMark({ n, label, open, waiting, onClick, style, className }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      data-pin-ui
      aria-label={t`Comment ${n} on ${label}`}
      aria-expanded={open}
      onClick={onClick}
      style={style}
      className={cn(
        "absolute z-10 grid size-7 -translate-x-1/2 -translate-y-full place-items-center rounded-full rounded-bl-none border-2 border-background text-xs font-semibold shadow-md transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring",
        // Ink, not the brand orange: the reports these sit on number
        // their own ranked items in orange circles.
        "bg-foreground text-background",
        open && "ring-2 ring-primary ring-offset-1 ring-offset-background",
        waiting && "animate-pulse",
        className,
      )}
    >
      {n}
    </button>
  );
}

/**
 * Writing a comment is one line and a send button; the box grows with what is
 * typed. Opened again it is the thread, with the same box to reply in.
 *
 * `heading` is said only where it changes what is sent (several frames, each
 * removable); `label` is what the comment is on, in words, for a screen
 * reader. `still` keeps the page where it is when the box takes focus: on the
 * desk the board moves itself, and a browser scrolling the desk's clipped box
 * would pull it out of line.
 */
export function PinCard({ label, heading = null, quote = "", thread = null, text, onText, onSend, onResolve, onClose, disabled = false, placeholder = "", still = false, style, className, cardRef }) {
  const { t } = useLingui();
  const box = useRef(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: still });
    // Once, as the card opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hint = thread ? t`Reply…` : placeholder || t`Add a comment…`;
  return (
    <div
      ref={cardRef}
      data-pin-ui
      role="dialog"
      aria-label={t`Comment on ${label}`}
      style={style}
      className={cn("absolute z-30 rounded-2xl border bg-popover p-2 text-popover-foreground shadow-lg", className)}
    >
      {thread && (
        <header className="flex items-center gap-1 pl-1">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold"><Trans>Comment</Trans></p>
          <Button size="icon-sm" variant="ghost" aria-label={t`Resolve`} title={t`Resolve`} onClick={onResolve}>
            <Check />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t`Close`} title={t`Close`} onClick={onClose}>
            <X />
          </Button>
        </header>
      )}
      {!thread && heading && <div className="px-1 pb-2">{heading}</div>}

      {/* What the comment points at, so the person sees what Duct will read. */}
      {quote && <p className="mx-1 mb-2 line-clamp-2 border-l-2 border-primary/60 pl-2 text-xs text-muted-foreground">{quote}</p>}

      {thread && (
        <ol className="max-h-64 space-y-3 overflow-y-auto px-1 pb-3 pt-1">
          {thread.messages.map((m, i) => (
            <Said key={i} mine={m.role === "user"}>
              {m.role === "user" || !m.text ? (
                <span className="whitespace-pre-wrap">{m.text || (m.streaming ? "…" : "")}</span>
              ) : (
                // Duct replies in Markdown, as it does in the chat; the
                // user's own words stay as typed.
                <div className="min-w-0 break-words [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_ul]:my-1.5 [&_ol]:my-1.5">
                  <AssistantMarkdown source={m.text} streaming={m.streaming} />
                </div>
              )}
            </Said>
          ))}
          {thread.waiting && !thread.messages.at(-1)?.streaming && (
            <Said><span className="text-muted-foreground"><Trans>Reading your comment…</Trans></span></Said>
          )}
        </ol>
      )}

      <div className="flex items-end gap-2 rounded-xl bg-muted p-1 pl-3 focus-within:ring-2 focus-within:ring-ring">
        <Textarea
          ref={box}
          rows={1}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
              e.preventDefault();
              onSend();
            }
          }}
          aria-label={hint}
          placeholder={hint}
          className="max-h-36 min-h-8 flex-1 resize-none border-0 bg-transparent px-0 py-1.5 leading-5 focus-visible:ring-0 disabled:bg-transparent md:text-sm"
          disabled={disabled}
        />
        <Button size="icon-sm" className="rounded-full pointer-coarse:size-11" aria-label={t`Send`} title={t`Send`} onClick={onSend} disabled={disabled || !text.trim()}>
          <ArrowUp />
        </Button>
      </div>
    </div>
  );
}

/** One message of a thread: whose it is, then what they said. */
function Said({ mine = false, children }) {
  return (
    <li className="flex gap-2.5 text-sm leading-normal">
      <span
        aria-hidden="true"
        className={cn("grid size-6 shrink-0 place-items-center rounded-full", mine ? "bg-secondary text-secondary-foreground" : "bg-primary text-primary-foreground")}
      >
        {mine ? <User className="size-3.5" /> : <span className="size-2.5 rounded-full bg-current" />}
      </span>
      <div className="min-w-0 flex-1">
        <span className="block font-semibold leading-6">{mine ? <Trans>You</Trans> : <Trans>Duct</Trans>}</span>
        {children}
      </div>
    </li>
  );
}
