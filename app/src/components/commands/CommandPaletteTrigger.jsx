"use client";

import { Search } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { formatShortcut } from "@/lib/shortcuts";
import { useCommands } from "./CommandRegistry";

/**
 * The visible way in.
 *
 * A ⌘K palette nobody knows about is a feature only its author uses, so the
 * shortcut gets a button that states it. Under 64rem of bar it is its icon:
 * the bar is the screen's header (ui/app-bar.jsx), and the screen's own
 * buttons keep their words longer than this one does.
 */
export default function CommandPaletteTrigger({ className = "" }) {
  const { setOpen } = useCommands();

  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      aria-keyshortcuts="Meta+K Control+K"
      className={`inline-flex items-center gap-2 rounded-full border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    >
      <Search className="size-3.5 shrink-0" aria-hidden />
      <span className="hidden @5xl:inline"><Trans>Search</Trans></span>
      <kbd className="hidden rounded border border-border bg-background px-1 py-0.5 text-2xs @5xl:inline">
        {formatShortcut("mod+k")}
      </kbd>
      <span className="sr-only"><Trans>Open the command palette</Trans></span>
    </button>
  );
}
