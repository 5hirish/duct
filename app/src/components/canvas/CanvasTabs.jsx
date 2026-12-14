"use client";

/**
 * The canvas's row of open sessions (lib/canvasTabs.js holds the rules).
 *
 * A tab says three things: which session, whether it is the one on screen,
 * and whether it is waiting on you. The last is the reason the row exists:
 * with two jobs running, the one that stopped to ask a question must be
 * findable without opening each. Its mark is a dot and words for a screen
 * reader, never colour alone.
 *
 * Closing a tab never stops its run. The session is a stored conversation;
 * the tab was only this browser's bookmark for it. A lone tab has no close:
 * closing it would only open a blank one in its place.
 *
 * The tab on screen is joined to the session under it, the way a browser's
 * is: the row's bottom rule runs under every other tab and stops at this
 * one, whose ground is the page's. A tab that floated as a bordered box
 * read as a button, not as the label of the screen below it.
 */

import { Plus, X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { Spinner } from "@/components/ui/spinner";
import { TabStatus, canOpenMore, isBlank, tabStatus, tabTitle } from "@/lib/canvasTabs";
import { cn } from "@/lib/utils";

// `lives` is what each mounted session says about itself, by tab key; a tab
// with none is read from the stored conversation.
export default function CanvasTabs({ state, conversations = [], lives = {}, onSelect, onClose, onNew }) {
  const { t } = useLingui();
  const full = !canOpenMore(state) && !state.tabs.some(isBlank);
  const closable = state.tabs.length > 1;

  return (
    <div className="relative flex shrink-0 items-end gap-1 bg-muted/30 px-2 pt-1.5">
      {/* The row's bottom rule, drawn under the tabs so the one on screen
          can cover it (z-10) and open onto its session. */}
      <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-border/60" />
      <div role="tablist" aria-label={t`Open sessions`} className="flex min-w-0 flex-1 items-end gap-1 overflow-x-auto">
        {state.tabs.map((tab) => {
          const active = tab.key === state.active;
          const title = tabTitle(tab, conversations) || t`New session`;
          const status = tabStatus(tab, { live: lives[tab.key] || null, conversations });
          return (
            <div
              key={tab.key}
              role="presentation"
              className={cn(
                // Tabs share the row like a browser's: each gives way down to 7rem,
                // and only then does the row scroll.
                "group flex h-8 min-w-[7rem] max-w-[14rem] flex-1 basis-0 items-center rounded-t-md border border-b-0 text-xs transition-colors",
                active
                  ? "relative z-10 border-border/60 bg-background text-foreground"
                  : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelect(tab.key)}
                title={title}
                className={cn(
                  "flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-tl-md pl-2.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  closable ? "pr-1" : "rounded-tr-md pr-2.5",
                )}
              >
                <StatusMark status={status} />
                <span className="truncate">{title}</span>
              </button>
              {closable && (
                <button
                  type="button"
                  onClick={() => onClose(tab.key)}
                  aria-label={t`Close ${title}`}
                  title={t`Close this tab. The session keeps running and stays in Home.`}
                  className="mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={onNew}
        disabled={full}
        aria-label={t`New session`}
        title={full ? t`Close a tab to open another session` : t`New session`}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

function StatusMark({ status }) {
  const { t } = useLingui();
  if (status === TabStatus.NEEDS_YOU) {
    return (
      <span className="flex shrink-0 items-center" title={t`Needs you`}>
        <span className="size-2 rounded-full bg-brand" aria-hidden="true" />
        <span className="sr-only">{t`Needs you`}</span>
      </span>
    );
  }
  if (status === TabStatus.WORKING) {
    return <Spinner className="size-3 text-muted-foreground" label={t`Working`} />;
  }
  return null;
}
