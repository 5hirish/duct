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
 * the tab was only this browser's bookmark for it.
 */

import { Plus, X } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { Spinner } from "@/components/ui/spinner";
import { TabStatus, canOpenMore, isBlank, tabStatus, tabTitle } from "@/lib/canvasTabs";
import { cn } from "@/lib/utils";

export default function CanvasTabs({ state, conversations = [], live = null, onSelect, onClose, onNew }) {
  const { t } = useLingui();
  const full = !canOpenMore(state) && !state.tabs.some(isBlank);

  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border/60 bg-muted/30 px-2 py-1">
      <div role="tablist" aria-label={t`Open sessions`} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {state.tabs.map((tab) => {
          const active = tab.key === state.active;
          const title = tabTitle(tab, conversations) || t`New session`;
          const status = tabStatus(tab, { live: active ? live : null, conversations });
          return (
            <div
              key={tab.key}
              role="presentation"
              className={cn(
                // Tabs share the row like a browser's: each gives way down to 7rem,
                // and only then does the row scroll.
                "group flex h-8 min-w-[7rem] max-w-[14rem] flex-1 basis-0 items-center rounded-md border text-xs transition-colors",
                active
                  ? "border-border bg-background text-foreground shadow-sm"
                  : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelect(tab.key)}
                title={title}
                className="flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-l-md pl-2.5 pr-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <StatusMark status={status} />
                <span className="truncate">{title}</span>
              </button>
              <button
                type="button"
                onClick={() => onClose(tab.key)}
                aria-label={t`Close ${title}`}
                title={t`Close this tab. The session keeps running and stays in Home.`}
                className="mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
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
