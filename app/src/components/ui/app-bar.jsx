"use client";

/**
 * The top bar, as a screen's header (#992).
 *
 * The bar used to hold the sidebar toggle and Search and little else, while
 * each screen spent a second band under it on its name, its state and its
 * buttons: 180 px before a plain page's content, and more on a phone. On a
 * screen that is a window (an app on its own page) that band is height taken
 * from the work, so the screen draws its header into the bar instead:
 *
 *   lead      the way back, the name, one line of state  (PageHeader `bar`)
 *   early     buttons that come before the header's own
 *   actions   the header's own buttons, before Search
 *
 * The shell draws `AppBar`, which holds the places; a screen fills them
 * with `BarLead` and `BarActions` from wherever in its tree the thing lives
 * (an app's Access button is drawn by the app's own view, three components
 * down). Both are portals, so what is drawn keeps its own state and context.
 * `early` is a place of its own and not a reordering in CSS: what mounts
 * later would otherwise come later for a keyboard and earlier for the eye.
 *
 * The bar is a container: what is drawn into it sizes itself by the bar's
 * width (`@3xl`, `@5xl`), never the window's, because the sidebar takes 16rem
 * of the window. What gives way as it narrows, in order: the line of state
 * (under 64rem), the buttons' words (under 48rem, each keeps its name for a
 * screen reader), the word on the way back (under 28rem). The name is last,
 * and it truncates.
 *
 * `about` is the line of state's second home. Where the bar has no room for
 * it, whatever lists what the screen is (an app's Access list) shows it
 * first, so it is never lost: `BarAbout`.
 *
 * With no bar around it (a /preview scene of one component, a test) each
 * part says so (`useAppBar()` is null) and its caller draws in place.
 */

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const AppBarContext = createContext(null);

/** A bar button's words: read out always, drawn from 48rem of bar. Under that the button is its icon. */
export const BAR_WORDS = "sr-only @3xl:not-sr-only";

/** `{ lead, early, actions }` once the bar is drawn, or null where there is no bar. */
export const useAppBar = () => useContext(AppBarContext);

/** Holds the bar's two places for everything under it: the shell wraps the bar and the page in one. */
export function AppBarProvider({ children }) {
  const [lead, setLead] = useState(null);
  const [early, setEarly] = useState(null);
  const [actions, setActions] = useState(null);
  // A ref, not state: it is a node that is new on every render, read only when a list opens.
  const about = useRef(null);
  const value = useMemo(() => ({ lead, early, actions, setLead, setEarly, setActions, about }), [lead, early, actions]);
  return <AppBarContext.Provider value={value}>{children}</AppBarContext.Provider>;
}

/**
 * The bar itself. `start` is the shell's own (the sidebar toggle, the trail),
 * `end` what closes it (Search).
 */
export function AppBar({ start, end, className }) {
  const bar = useAppBar();
  return (
    <header className={cn("shrink-0 app-header border-b border-border/70 bg-background/85 shadow-sm ring-1 ring-border/40 backdrop-blur-xl supports-[backdrop-filter]:bg-background/70", className)}>
      <div className="@container flex h-full w-full items-center gap-3 px-4">
        {start}
        <div ref={bar?.setLead} data-slot="app-bar-lead" className="flex min-w-0 flex-1 items-center gap-3 empty:hidden" />
        <div data-slot="app-bar-actions" className="flex shrink-0 items-center gap-2">
          <div ref={bar?.setEarly} className="flex items-center gap-2 empty:hidden" />
          <div ref={bar?.setActions} className="flex items-center gap-2 empty:hidden" />
        </div>
        {end}
      </div>
    </header>
  );
}

/** Draws `children` at the bar's start, after the shell's own. Nothing until the bar is there. */
export function BarLead({ children }) {
  const bar = useAppBar();
  return bar?.lead ? createPortal(children, bar.lead) : null;
}

/** Draws `children` among the screen's buttons in the bar. `first` puts them before the page header's own. */
export function BarActions({ children, first = false }) {
  const bar = useAppBar();
  const into = first ? bar?.early : bar?.actions;
  return into ? createPortal(children, into) : null;
}

/** Hands the bar's line of state to whatever lists it where the bar has no room (PageHeader `bar`). */
export function useSetBarAbout(node) {
  const about = useAppBar()?.about;
  useEffect(() => {
    if (!about) return undefined;
    about.current = node;
    return () => {
      about.current = null;
    };
  });
}

/**
 * The bar's line of state, for a list to show first; nothing where there is none.
 * Draw it inside what opens (a popover's content), so it is read as that opens and not when the page was drawn.
 */
export function BarAbout({ className }) {
  const about = useAppBar()?.about.current;
  return about ? <div className={className}>{about}</div> : null;
}
