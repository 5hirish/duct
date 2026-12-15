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
import { Check, X } from "lucide-react";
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
 * `heading` is what the comment is on (a line, or the board's frame chips)
 * and `label` the same in words for a screen reader. `still` keeps the page
 * where it is when the box takes focus: on the desk the board moves itself,
 * and a browser scrolling the desk's clipped box would pull it out of line.
 */
export function PinCard({ label, heading, quote = "", thread = null, text, onText, onSend, onResolve, onClose, disabled = false, placeholder, still = false, style, className, cardRef }) {
  const { t } = useLingui();
  const box = useRef(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: still });
    // Once, as the card opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={cardRef}
      data-pin-ui
      role="dialog"
      aria-label={t`Comment on ${label}`}
      style={style}
      className={cn("absolute z-30 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg", className)}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{heading}</div>
        {thread && (
          <Button size="icon-xs" variant="ghost" aria-label={t`Resolve`} title={t`Resolve`} onClick={onResolve}>
            <Check />
          </Button>
        )}
        <Button size="icon-xs" variant="ghost" aria-label={t`Close`} onClick={onClose}>
          <X />
        </Button>
      </div>

      {/* What the comment points at, so the person sees what Duct will read. */}
      {quote && <p className="mt-1 line-clamp-2 border-l-2 border-primary/60 pl-2 text-xs text-muted-foreground">{quote}</p>}

      {thread && (
        <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto">
          {thread.messages.map((m, i) => (
            <li key={i} className={cn("rounded-lg px-2.5 py-1.5 text-sm leading-relaxed", m.role === "user" ? "bg-muted" : "")}>
              <span className="block text-2xs font-medium text-muted-foreground">
                {m.role === "user" ? <Trans>You</Trans> : <Trans>Duct</Trans>}
              </span>
              {m.role === "user" || !m.text ? (
                <span className="whitespace-pre-wrap">{m.text || (m.streaming ? "…" : "")}</span>
              ) : (
                // Duct replies in Markdown, as it does in the chat; the
                // user's own words stay as typed.
                <div className="min-w-0 break-words [&_p]:my-1.5 [&_ul]:my-1.5 [&_ol]:my-1.5">
                  <AssistantMarkdown source={m.text} streaming={m.streaming} />
                </div>
              )}
            </li>
          ))}
          {thread.waiting && !thread.messages.at(-1)?.streaming && (
            <li className="px-2.5 text-xs text-muted-foreground"><Trans>Duct is reading your comment…</Trans></li>
          )}
        </ol>
      )}

      <Textarea
        ref={box}
        value={text}
        onChange={(e) => onText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
            e.preventDefault();
            onSend();
          }
        }}
        placeholder={thread ? t`Reply` : placeholder}
        className="mt-2 min-h-16 text-sm"
        disabled={disabled}
      />
      <div className="mt-2 flex justify-end gap-2">
        <Button size="sm" onClick={onSend} disabled={disabled || !text.trim()}>
          {thread ? <Trans>Reply</Trans> : <Trans>Send to Duct</Trans>}
        </Button>
      </div>
    </div>
  );
}
