"use client";

import { Pin } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { BAR_WORDS } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { PinRefusal } from "@/lib/appPins";
import { cn } from "@/lib/utils";

/**
 * Keep an app in the sidebar, or take it out (#915). One button, on an app's
 * card and on the app's own page.
 *
 * It says the state it is in ("Pin", "Pinned") and carries it as
 * `aria-pressed`, with the app's name for a screen reader, so a grid of them
 * is not six buttons all called "Pin". Pinned is the brand tint with a filled
 * pin: two channels, neither of them colour alone.
 *
 * `full` is the list at its cap: an app that is not pinned cannot be, and the
 * page's count says why ("unpin one to pin another"). A pinned one can still
 * come out.
 *
 * `compact` is the button in the top bar (ui/app-bar.jsx): under 48rem of bar
 * it is its pin alone, and keeps its words for a screen reader.
 */
export default function PinToggle({ title, pinned, full = false, onToggle, className, compact = false }) {
  const words = compact ? BAR_WORDS : undefined;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-pressed={pinned}
      disabled={!pinned && full}
      onClick={onToggle}
      className={cn(
        "pointer-coarse:h-11 pointer-coarse:min-w-11",
        pinned && "border-transparent bg-primary/10 text-brand hover:bg-primary/15 hover:text-brand dark:bg-primary/15 dark:hover:bg-primary/20",
        className
      )}
    >
      <Pin aria-hidden="true" fill={pinned ? "currentColor" : "none"} />
      <span className={words}>
        {pinned ? (
          <Trans context="button on an app: it is kept in the sidebar">
            Pinned<span className="sr-only"> {title}</span>
          </Trans>
        ) : (
          <Trans context="button on an app: keep it in the sidebar">
            Pin<span className="sr-only"> {title}</span>
          </Trans>
        )}
      </span>
    </Button>
  );
}

/**
 * What the page says after a pin that did not stick: one sentence per
 * `PinRefusal`, each with what to do next. Draws nothing when there is none.
 * The cap is refused before a click is sent, so its sentence is mostly seen
 * when a second tab took the last place first.
 */
export function PinRefusalNote({ refusal, max = 0, className }) {
  const { t } = useLingui();
  const words = {
    [PinRefusal.TOO_MANY]: max > 0
      ? t`You can pin up to ${max}. Unpin one to pin another.`
      : t`Every pin is taken. Unpin one to pin another.`,
    [PinRefusal.UNKNOWN_APP]: t`That app is no longer listed here, so it wasn’t pinned.`,
    [PinRefusal.FAILED]: t`We couldn’t save that pin. Try again in a moment.`,
  }[refusal];
  if (!words) return null;
  return <p role="alert" className={cn("text-sm text-destructive", className)}>{words}</p>;
}
