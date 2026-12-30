"use client";

/**
 * The top bar: the header of every screen (#992).
 *
 * The bar used to hold the sidebar toggle and Search and little else, while
 * each screen spent a second band under it on its name, its state and its
 * buttons: 180 px before a plain page's content, and more on a phone. Now the
 * screen draws its header into the bar and starts with its work:
 *
 *   lead      the way back, the name, one line of state  (PageHeader)
 *   early     buttons that come before the header's own
 *   actions   the header's own buttons, before Search
 *
 * The shell draws `AppBar`, which holds the places; a screen fills them
 * through `PageHeader` (ui/page.jsx), or with `BarLead` and `BarActions` from
 * wherever in its tree the thing lives (an app's Access button is drawn by
 * the app's own view, three components down). Both are portals, so what is
 * drawn keeps its own state and context. `early` is a place of its own and
 * not a reordering in CSS: what mounts later would otherwise come later for a
 * keyboard and earlier for the eye.
 *
 * The bar is a container: what is drawn into it sizes itself by the bar's
 * width, never the window's, because the sidebar takes 16rem of the window.
 * What gives way as it narrows, in order:
 *
 *   1. the line of state, as soon as it does not fit whole beside the whole
 *      name (it is then the first line behind the name's "?", or behind a
 *      small "i" on a page with no help);
 *   2. Search's words (under 64rem);
 *   3. the buttons' words (`BAR_WORDS`, under 48rem; each keeps its name for a
 *      screen reader);
 *   4. on a phone (under 28rem) every control but the main one, which go
 *      under three dots with the "?", and the parents on the way back, which
 *      become one chevron.
 *
 * The name is last, and it truncates.
 *
 * A screen's buttons are `BarButton` (icon and words, one `primary` at most),
 * `BarMenu` (a button that opens a short list) and `BarSwitch` (one of a few);
 * `PageHeader`'s `more` is what is always under the three dots.
 *
 * With no bar around it (a /preview scene of one component, a test) each
 * part says so (`useAppBar()` is null) and its caller draws in place.
 */

import Link from "next/link";
import { Fragment, createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Ellipsis } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

const AppBarContext = createContext(null);

/** A bar button's words: read out always, drawn from 48rem of bar. Under that the button is its icon. */
export const BAR_WORDS = "sr-only @3xl:not-sr-only";

/** `{ lead, early, actions }` once the bar is drawn, or null where there is no bar. */
export const useAppBar = () => useContext(AppBarContext);

/** Holds the bar's places for everything under it: the shell wraps the bar and the page in one. */
export function AppBarProvider({ children }) {
  const [lead, setLead] = useState(null);
  const [early, setEarly] = useState(null);
  const [actions, setActions] = useState(null);
  // A ref, not state: it is a node that is new on every render, read only when a list opens.
  const about = useRef(null);
  // The headers mounted now, oldest first. One bar, so one of them draws:
  // the newest that is `over` the screen (a frame opened over its board),
  // else the newest.
  const [headers, setHeaders] = useState([]);
  const claim = useCallback((id, over) => setHeaders((all) => [...all.filter((h) => h.id !== id), { id, over }]), []);
  const release = useCallback((id) => setHeaders((all) => all.filter((h) => h.id !== id)), []);
  const turn = (headers.findLast((h) => h.over) || headers.at(-1))?.id || "";
  const value = useMemo(
    () => ({ lead, early, actions, setLead, setEarly, setActions, about, claim, release, turn }),
    [lead, early, actions, claim, release, turn],
  );
  return <AppBarContext.Provider value={value}>{children}</AppBarContext.Provider>;
}

/**
 * Whether what is under it is the screen the person is looking at. Canvas
 * keeps a few conversations mounted behind the one on screen; a header in one
 * of those must not fill the bar, and it reads this to know.
 */
const BarScreenContext = createContext(true);
export const BarScreen = BarScreenContext.Provider;
export const useOnScreen = () => useContext(BarScreenContext);

/**
 * A header's turn at the bar: true while it is the one to draw. Two can be
 * mounted at once (a frame in focus over a conversation's board, a route on
 * its way out); `over` puts this one in front of the screen's own.
 */
export function useBarTurn(over = false, active = true) {
  const bar = useAppBar();
  const id = useId();
  const claim = bar?.claim;
  const release = bar?.release;
  useLayoutEffect(() => {
    if (!claim || !active) return undefined;
    claim(id, over);
    return () => release(id);
  }, [claim, release, id, over, active]);
  return Boolean(bar) && bar.turn === id;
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

/**
 * A control that belongs in the bar but lives with the part of the screen
 * that owns its state (a panel's time window): drawn before the header's own
 * buttons. In place where there is no bar (a scene of one component).
 */
export function BarTool({ children }) {
  const bar = useAppBar();
  return bar ? <BarActions first>{children}</BarActions> : children;
}

/** Hands the bar's line of state to whatever lists it where the bar has no room (PageHeader). */
export function useSetBarAbout(node) {
  const about = useAppBar()?.about;
  useEffect(() => {
    // A header that is not the bar's now (useBarTurn) has nothing to hand over,
    // and must not clear what the one that is has put there.
    if (!about || node == null) return undefined;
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

// Under a finger a bar control answers across 44px (HIG); with a mouse it is 32.
const TOUCH = "pointer-coarse:h-11 pointer-coarse:min-w-11";

// Between the bar's parts (gap-3), and the rule before the name.
const LEAD_GAP_PX = 12;
const LEAD_RULE_PX = 1;

/**
 * Whether the line of state fits in the bar beside the whole name. It shows
 * whole or not at all: half of "8 connected · 1 needs you" is a wrong number,
 * and a line that squeezes the name to make room has its priorities backwards.
 *
 * `name` is the element that holds the way back, the name and the "?";
 * `state` is the line, which must keep its natural width whether or not it is
 * drawn (the caller takes it out of the flow when this says false), so the
 * answer does not depend on itself. `has` is whether there is a line at all.
 */
export function useStateFits(name, state, has = true) {
  const lead = useAppBar()?.lead;
  const [fits, setFits] = useState(false);
  useLayoutEffect(() => {
    const line = state.current;
    const names = name.current;
    // `has`: a line of state often arrives after the screen does, and its element with it.
    if (!lead || !line || !names || !has) {
      setFits(false);
      return undefined;
    }
    const read = () => {
      // The name's own width, uncut: its box plus what its ellipsis hides.
      const h1 = names.querySelector("h1:not(.sr-only)");
      const hidden = h1 ? h1.scrollWidth - h1.clientWidth : 0;
      const needs = LEAD_RULE_PX + names.offsetWidth + hidden + line.offsetWidth + LEAD_GAP_PX * 2 + 1;
      setFits(line.offsetWidth > 0 && needs <= lead.clientWidth);
    };
    read();
    // The room changes with the bar; the words change with the screen.
    const box = new ResizeObserver(read);
    box.observe(lead);
    box.observe(names);
    const words = new MutationObserver(read);
    words.observe(line, { childList: true, subtree: true, characterData: true });
    return () => {
      box.disconnect();
      words.disconnect();
    };
  }, [lead, name, state, has]);
  return fits;
}

/** A bar part that is not on screen right now (folded on a phone, or not drawn at all). */
export const notDrawn = (el) => !el || el.offsetParent === null;

// What a header's buttons tell its three dots (PageHeader provides it).
const BarOverflowContext = createContext(null);

/**
 * The three dots' side of a header: which of its buttons can fold into them.
 * `fold` is true once there are two things to put there. One button alone
 * stays in the bar as its icon: three dots holding one line save nothing.
 */
export function useBarOverflow(always = 0) {
  const entries = useRef(new Map());
  const [count, setCount] = useState(0);
  const add = useCallback((n) => setCount((c) => c + n), []);
  const fold = count + always >= 2;
  const value = useMemo(() => ({ entries, add, fold }), [add, fold]);
  return { value, fold, count };
}

export function BarOverflowProvider({ value, children }) {
  return <BarOverflowContext.Provider value={value}>{children}</BarOverflowContext.Provider>;
}

/**
 * Tells the header's three dots about one control, and answers whether the
 * control is folded into them on a phone. `entry` is read when the dots open,
 * so its words and handlers are the latest. Outside a header (BarTool) nothing
 * folds.
 */
function useFolds(entry, keep = false) {
  const overflow = useContext(BarOverflowContext);
  const id = useId();
  const folds = Boolean(overflow) && !keep;
  useEffect(() => {
    if (folds) overflow.entries.current.set(id, entry);
  });
  useEffect(() => {
    if (!folds) return undefined;
    const { entries, add } = overflow;
    add(1);
    return () => {
      entries.current.delete(id);
      add(-1);
    };
  }, [folds, overflow, id]);
  return folds && overflow.fold;
}

// A folded control is not drawn under 28rem of bar: it is a line under the three dots there.
const FOLDED = "@max-md:hidden";

/**
 * A screen's button in the bar: an icon and its words. The words go under
 * 48rem of bar and stay for a screen reader. On a phone it folds under the
 * header's three dots, unless it is the main one (`primary`, filled, one a
 * screen at most) or the caller keeps it (`keep`).
 *
 * @param icon     A lucide icon. Required: under 48rem it is all there is.
 * @param href     A link instead of a press.
 * @param primary  The screen's one filled button.
 * @param keep     Stay in the bar on a phone.
 */
export function BarButton({ icon: Icon, children, href, onClick, primary = false, keep = primary, variant, disabled = false, className, ...props }) {
  const el = useRef(null);
  const folded = useFolds({ kind: "button", icon: Icon, label: children, href, onSelect: onClick, disabled, el }, keep);
  const inside = (
    <>
      <Icon aria-hidden="true" />
      <span className={BAR_WORDS}>{children}</span>
    </>
  );
  return (
    <Button
      ref={el}
      type={href ? undefined : "button"}
      size="sm"
      variant={variant || (primary ? "default" : "outline")}
      asChild={Boolean(href)}
      onClick={href ? undefined : onClick}
      disabled={disabled}
      title={typeof children === "string" ? children : undefined}
      className={cn(TOUCH, "@max-3xl:px-2", folded && FOLDED, className)}
      {...props}
    >
      {href ? <Link href={href}>{inside}</Link> : inside}
    </Button>
  );
}

/** One line of a menu, in a `BarMenu` or under the three dots. */
function MenuLine({ item }) {
  if (item.separator) return <DropdownMenuSeparator />;
  if (item.heading) return <DropdownMenuLabel>{item.heading}</DropdownMenuLabel>;
  const Icon = item.icon;
  // Something that is on or off (Show history) is ticked where it is on.
  if (item.onCheckedChange) {
    return (
      <DropdownMenuCheckboxItem checked={Boolean(item.checked)} disabled={item.disabled} onCheckedChange={(next) => item.onCheckedChange(Boolean(next))}>
        {Icon && <Icon aria-hidden="true" />}
        {item.label}
      </DropdownMenuCheckboxItem>
    );
  }
  const inside = (
    <>
      {Icon && <Icon aria-hidden="true" />}
      <span className={cn("min-w-0 flex-1 truncate", item.current && "font-medium")}>{item.label}</span>
      {item.hint && <span className="shrink-0 pl-4 text-xs tabular-nums text-muted-foreground">{item.hint}</span>}
    </>
  );
  return (
    <DropdownMenuItem
      disabled={item.disabled}
      variant={item.destructive ? "destructive" : undefined}
      aria-current={item.current || undefined}
      onSelect={item.href ? undefined : item.onSelect}
      asChild={Boolean(item.href)}
    >
      {item.href ? <Link href={item.href}>{inside}</Link> : inside}
    </DropdownMenuItem>
  );
}

const lines = (items) => items.filter(Boolean).map((item, i) => <MenuLine key={item.key ?? i} item={item} />);

/**
 * A bar button that opens a short list (New post: which channel; a document's
 * versions). On a phone the list folds under the header's three dots, under
 * the button's words, unless it is the main one.
 *
 * @param items  `[{ label, hint?, icon?, onSelect | href, current?, disabled?, destructive? }
 *               | { label, icon?, checked, onCheckedChange } | { heading }
 *               | { separator: true }]`; falsy entries are skipped.
 *               With none, nothing is drawn.
 */
export function BarMenu({ icon: Icon, children, items = [], primary = false, keep = primary, variant, disabled = false, className, contentClassName, "aria-label": label }) {
  const el = useRef(null);
  const shown = (items || []).filter(Boolean);
  const folded = useFolds({ kind: "menu", label: children, items: shown, el }, keep || shown.length === 0);
  if (shown.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={el} type="button" size="sm" variant={variant || (primary ? "default" : "outline")} disabled={disabled} aria-label={label} className={cn(TOUCH, "@max-3xl:px-2", folded && FOLDED, className)}>
          {Icon && <Icon aria-hidden="true" />}
          <span className={Icon ? BAR_WORDS : undefined}>{children}</span>
          <ChevronDown aria-hidden="true" className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn("min-w-56 max-w-[calc(100vw-1rem)]", contentClassName)}>
        {lines(shown)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One of a few, in the bar: how the same screen is shown (List, Kanban,
 * Calendar) or over what time (7, 30, 90 days). A row of choices where the
 * bar has room. On a phone it is one menu naming the choice, or a group under
 * the header's three dots when other buttons fold there too. `aria-label`
 * names it.
 *
 * @param options `[{ value, label, icon? }]`, as `Segmented` takes them. A
 *                choice with an icon is its icon under 80rem of bar.
 */
export function BarSwitch({ value, onChange, options, disabled = false, className, "aria-label": label, ...props }) {
  const el = useRef(null);
  const folded = useFolds({ kind: "switch", label, options, value, onChange, disabled, el });
  const on = options.find((o) => String(o.value) === String(value)) || options[0];
  const OnIcon = on?.icon;
  // A choice with an icon is its icon until the bar is wide (80rem): three
  // worded choices beside a screen's buttons leave no room for its line of
  // state on a laptop. Its words are its tooltip, and read out always.
  const inRow = options.map((o) => (o.icon ? { ...o, title: o.title ?? (typeof o.label === "string" ? o.label : undefined), label: <span className="sr-only @7xl:not-sr-only">{o.label}</span> } : o));
  const pick = (next) => onChange(options.find((o) => String(o.value) === next).value);
  return (
    <>
      <span ref={el} className={cn("flex", FOLDED)}>
        <Segmented value={value} onChange={onChange} options={inRow} disabled={disabled} aria-label={label} className={cn("flex-nowrap", className)} {...props} />
      </span>
      {!folded && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label={label} className={cn(TOUCH, "@md:hidden")}>
              {OnIcon && <OnIcon aria-hidden="true" />}
              {on?.label}
              <ChevronDown aria-hidden="true" className="opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <SwitchLines options={options} value={value} onPick={pick} />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );
}

function SwitchLines({ options, value, onPick, disabled }) {
  return (
    <DropdownMenuRadioGroup value={String(value)} onValueChange={onPick}>
      {options.map(({ value: own, label: words, icon: Icon }) => (
        <DropdownMenuRadioItem key={own} value={String(own)} disabled={disabled}>
          {Icon && <Icon aria-hidden="true" />}
          {words}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

/**
 * A header's three dots. Holds `items` always, and on a phone the header's
 * folded controls above them and what the "?" says above those: the bar there
 * has room for a name, the main button and this.
 *
 * @param items  As `BarMenu` takes them.
 * @param about  What the "?" would say, shown first when the "?" is folded in here.
 * @param aboutGone  () => whether the bar's own "?" is not drawn right now.
 */
export function BarMore({ items = [], overflow, about = null, aboutGone }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  // Which controls are folded is the bar's width, known only by looking: read as the list opens.
  const [folded, setFolded] = useState({ controls: [], about: false });
  const onOpenChange = (next) => {
    if (next) {
      const controls = overflow.fold ? [...overflow.entries.current.values()].filter((e) => e.el.current && e.el.current.offsetParent === null) : [];
      setFolded({ controls, about: Boolean(about) && Boolean(aboutGone?.()) });
    }
    setOpen(next);
  };
  const always = (items || []).filter(Boolean);
  if (!always.length && !overflow.fold) return null;
  // Each folded control is a group: a button one line, a menu its lines under its words, a switch its choices.
  const groups = folded.controls.map((e) =>
    e.kind === "switch" ? (
      <>
        <DropdownMenuLabel>{e.label}</DropdownMenuLabel>
        <SwitchLines options={e.options} value={e.value} disabled={e.disabled} onPick={(next) => e.onChange(e.options.find((o) => String(o.value) === next).value)} />
      </>
    ) : e.kind === "menu" ? (
      <>
        <DropdownMenuLabel>{e.label}</DropdownMenuLabel>
        {lines(e.items)}
      </>
    ) : (
      <MenuLine item={e} />
    )
  );
  const plain = (i) => folded.controls[i]?.kind === "button";
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t`More`} data-slot="bar-more" className={cn(TOUCH, "text-muted-foreground", !always.length && "@md:hidden")}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto">
        {folded.about && (
          <>
            <div className="px-3 py-2 text-sm leading-relaxed text-muted-foreground">{about}</div>
            {(groups.length > 0 || always.length > 0) && <DropdownMenuSeparator />}
          </>
        )}
        {groups.map((group, i) => (
          <Fragment key={i}>
            {/* A rule between groups, but not between two plain buttons. */}
            {i > 0 && !(plain(i) && plain(i - 1)) && <DropdownMenuSeparator />}
            {group}
          </Fragment>
        ))}
        {groups.length > 0 && always.length > 0 && <DropdownMenuSeparator />}
        {lines(always)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
