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
 *
 * In the app the row is the top bar's (`bar`, #992): the open conversation is
 * the name of what is on screen, so the tabs are the bar's "where you are"
 * and take no row of their own. There the one on screen is a filled pill
 * (the bar has no session under it to join), and on a phone the row is the
 * open conversation's name, which opens the list of the others.
 */

import { ChevronDown, Plus, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { TabStatus, canOpenMore, isBlank, tabStatus, tabTitle } from "@/lib/canvasTabs";
import { cn } from "@/lib/utils";

// `lives` is what each mounted session says about itself, by tab key; a tab
// with none is read from the stored conversation.
export default function CanvasTabs({ state, conversations = [], lives = {}, onSelect, onClose, onNew, bar = false }) {
  const { t } = useLingui();
  const full = !canOpenMore(state) && !state.tabs.some(isBlank);
  const closable = state.tabs.length > 1;

  if (bar) {
    const named = state.tabs.map((tab) => ({
      tab,
      title: tabTitle(tab, conversations) || t`New session`,
      status: tabStatus(tab, { live: lives[tab.key] || null, conversations }),
    }));
    const open = named.find(({ tab }) => tab.key === state.active) || named[0];
    const newTab = (
      <button
        type="button"
        onClick={onNew}
        disabled={full}
        aria-label={t`New session`}
        title={full ? t`Close a tab to open another session` : t`New session`}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 pointer-coarse:size-11"
      >
        <Plus className="size-4" aria-hidden="true" />
      </button>
    );
    return (
      <>
        {/* Where the bar has room: every open conversation, each giving way
            down to 6rem, then the row scrolls. */}
        <div className="flex min-w-0 flex-1 items-center gap-1 @max-md:hidden">
          <div role="tablist" aria-label={t`Open sessions`} className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {named.map(({ tab, title, status }) => {
              const active = tab.key === state.active;
              return (
                <div
                  key={tab.key}
                  role="presentation"
                  className={cn(
                    "group flex h-8 min-w-[6rem] max-w-[14rem] shrink items-center rounded-md text-sm transition-colors",
                    active ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => onSelect(tab.key)}
                    title={title}
                    className={cn("flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-l-md pl-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring", closable ? "pr-1" : "rounded-r-md pr-2.5")}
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
                      className="mr-1 flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {newTab}
        </div>
        {/* On a phone: the open one's name, and behind it the others. */}
        <div className="flex min-w-0 flex-1 items-center gap-1 @md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t`Open sessions: ${open.title}`}
              className="flex h-11 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted"
            >
              <StatusMark status={open.status} />
              <span className="truncate">{open.title}</span>
              <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1rem)]">
              <DropdownMenuRadioGroup value={state.active} onValueChange={onSelect}>
                {named.map(({ tab, title, status }) => (
                  <DropdownMenuRadioItem key={tab.key} value={tab.key}>
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    <StatusMark status={status} />
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              {closable && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onClose(state.active)}>
                    <X aria-hidden="true" />
                    <Trans>Close this tab</Trans>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {newTab}
        </div>
      </>
    );
  }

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
