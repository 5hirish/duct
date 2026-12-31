"use client";

/**
 * The page frame. Every routed screen in the app shell is
 *
 *   <Page>
 *     <PageHeader title=… status=… actions=… />
 *     <Section title=…>…</Section>
 *   </Page>
 *
 * and nothing else draws an <h1>. Before this existed each page composed its
 * own header, and the 2026-11-02 UI audit measured the result: page titles in
 * six different horizontal positions, at three sizes and three weights, and
 * eight of sixteen screens opening on a title plus a paragraph explaining the
 * page. `check:design` now refuses an <h1> anywhere else.
 *
 * Three decisions are built in so a caller cannot get them wrong:
 *
 * - **No description paragraph.** PageHeader has `status`, one line of state
 *   ("3 of 15 connected", "Last checked 2 hours ago"): one line on a desktop,
 *   two at most on a phone, clamped there, and held to it by check:layout.
 *   An explanation of how the page works goes in `help`, behind a "?" the
 *   reader opens when they want it (NN/g: help at the moment of need, not
 *   instructions up front). A sentence that would only make sense to someone
 *   who has never seen the page should not be on it every visit.
 * - **One left edge.** The header and every section share the page's edge; a
 *   narrow page (`width="narrow"`, forms and settings) caps its width but stays
 *   left-aligned, so moving between screens never moves the title. The one
 *   exception is `width="focus"` with `align="center"`: a page that opens on a
 *   single action (the SEO Audit's free check) puts that action in the middle
 *   of the screen, title included. check:layout knows the pair by name, so a
 *   centred title anywhere else still fails it.
 * - **One rhythm, on the 8px grid.** Header to content and section to
 *   section are the page's gap (40px); a section's heading to its content is
 *   16px; inside a card 16px; between cards 12px. Space between groups is
 *   always larger than space within them (NN/g, Gestalt proximity), so
 *   whitespace does the grouping and borders are only for what it cannot.
 * - **Three type sizes a screen** (NN/g): the title (24px; 36px display on
 *   the one hero screen), body 14px with section headings in its semibold,
 *   and 12px for metadata.
 *
 * The header is drawn in the top bar, not in the page (#992). Every screen
 * used to spend a band under a nearly empty bar on its name, its state and
 * its buttons: 180 px before a plain page's content, 300 and more where tabs
 * and a toolbar followed. Now PageHeader fills the bar (ui/app-bar.jsx has
 * what gives way as it narrows) and the page starts with its work: tabs,
 * filters and search fields are its first rows. The name is said once.
 *
 * Two screens keep a headline in the page, because it is their content and
 * not their name: Home's greeting and the first site check (`size="hero"`).
 * On those the bar holds no name.
 *
 * A workspace (a conversation, a post, a running audit) has the same header:
 * `trail` is its parents, `title` the real name of what is open (the post's
 * hook, the site, the plan's week; never "New" or an id).
 */

import Link from "next/link";
import { Fragment, useRef } from "react";
import { ChevronLeft, ChevronRight, CircleHelp, Info } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { BarActions, BarLead, BarMore, BarOverflowProvider, notDrawn, useAppBar, useBarOverflow, useBarTurn, useOnScreen, useSetBarAbout, useStateFits } from "@/components/ui/app-bar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const WIDTHS = {
  // Grids, lists and dashboards: the container's width (capped by .app-main).
  default: "",
  // Forms and settings: a field wider than this is a field nobody reads across.
  narrow: "max-w-2xl",
  // A page that is mostly prose.
  reading: "max-w-3xl",
  // A page that leads with one action: its column sits in the middle of the
  // window, so the hero above it can be centred too.
  focus: "mx-auto w-full max-w-4xl",
};

export function Page({ width = "default", className, children, ...props }) {
  return (
    <div data-slot="page" data-width={width} className={cn("flex min-w-0 flex-col gap-10", WIDTHS[width], className)} {...props}>
      {children}
    </div>
  );
}

// Past this many words a "status" has become a description again.
const STATUS_WORDS = 14;

// A parent on the way back: quiet, and a full target under a finger.
const PARENT = "inline-flex min-h-8 min-w-0 items-center gap-1 rounded-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 pointer-coarse:min-h-11";

/**
 * @param title   The name of what is open: the page's, or on a workspace the
 *                thing's own (a post's hook, a site, a plan's week). For a
 *                hero page, the one sentence that matters ("2 things need you").
 * @param status  One line of live state. Never an explanation of the page.
 *                In the bar it shows whole or not at all; where it does not
 *                fit it is the first line behind the "?".
 * @param actions The screen's buttons, in the bar: `BarButton`, `BarSwitch`
 *                or a menu, the main one last, one `primary` at most.
 * @param more    What is always under the bar's three dots:
 *                `[{ icon?, label, onSelect | href, destructive?, disabled? }]`.
 * @param stateListed  One of this screen's own controls lists the line of
 *                state where the bar has no room for it (an app's Access list,
 *                `BarAbout`), so the bar draws no "i" of its own for it.
 * @param help    What the page is for and how it works, behind a "?".
 * @param back    `{ href, label }`: the one parent of a page nested under
 *                another (a document under Documents).
 * @param trail   `[{ href | onSelect, label, disabled? }]`: a workspace's
 *                parents, nearest last. Under 48rem of bar only the nearest
 *                shows. `onSelect` is for a parent that is a state of the same
 *                screen (a document back to its board); `disabled` makes one a
 *                word while a run must not be left.
 * @param lead    Drawn in place of the name (Canvas's row of conversations,
 *                which is the name and the way to the others). The title is
 *                then read out, not drawn.
 * @param over    This header belongs to something opened over the screen (a
 *                frame in focus over its board): it takes the bar from the
 *                screen's own header until it goes.
 * @param size    "default" | "hero". Hero is a headline in the page, in the
 *                display serif: Home, and the first site check.
 * @param eyebrow A short label above a hero title ("Good morning, Maya").
 * @param align   "start" | "center". Center is for a hero on a `focus` page
 *                only: the first screen of a single-action page.
 */
export function PageHeader({
  title,
  status,
  actions,
  more,
  help,
  back,
  trail,
  lead,
  over = false,
  stateListed = false,
  size = "default",
  eyebrow,
  align = "start",
  className,
}) {
  if (process.env.NODE_ENV !== "production" && typeof status === "string") {
    const words = status.trim().split(/\s+/).length;
    if (words > STATUS_WORDS) {
      console.warn(
        `PageHeader: status is ${words} words. It is one line of state, not a description; ` +
          "move the explanation to `help`."
      );
    }
  }
  const hero = size === "hero";
  const centred = align === "center";
  // In the bar wherever there is one to draw into; a hero is the page's own.
  const shell = useAppBar();
  const inBar = !hero && Boolean(shell);
  // Not a conversation kept mounted behind the one on screen (BarScreen), and
  // one header at a time (useBarTurn).
  const onScreen = useOnScreen();
  const mine = useBarTurn(over, inBar && onScreen);
  useSetBarAbout(mine ? status : null);

  if (!onScreen) return null;
  if (inBar) {
    if (!mine) return null;
    return <BarHeader title={title} status={status} actions={actions} more={more} help={help} parents={trail || (back ? [back] : [])} lead={lead} stateListed={stateListed} />;
  }

  return (
    <header
      data-slot="page-header"
      data-size={size}
      data-align={align}
      className={cn(
        "flex flex-wrap items-end justify-between gap-x-6 gap-y-4",
        // The bar is not this screen's header, so the headline keeps its air under it.
        hero && "mt-3",
        centred && "justify-center text-center",
        className
      )}
    >
      {/* basis-72: the title column wraps under the actions before it is
          squeezed, instead of being crushed to a sliver beside them. */}
      <div className="min-w-0 flex-1 basis-72">
        {eyebrow && <p className="mb-2 text-sm font-medium text-muted-foreground">{eyebrow}</p>}
        <div className={cn("flex items-center gap-2", centred && "justify-center")}>
          <h1
            className={cn(
              "min-w-0 text-balance",
              hero ? "font-display text-4xl leading-tight tracking-tight" : "text-2xl font-semibold leading-tight tracking-tight"
            )}
          >
            {title}
          </h1>
          {help && <HelpTip>{help}</HelpTip>}
        </div>
        {status && (
          <p
            data-slot="page-status"
            className={cn("line-clamp-2 text-muted-foreground", hero ? "mt-3 text-base" : "mt-1.5 text-sm")}
          >
            {status}
          </p>
        )}
      </div>
      {/* Never squeezed by the title, and never wider than the page either. */}
      {actions && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** The header as the bar draws it: where you are, the name, its "?", one line of state; then the buttons. */
function BarHeader({ title, status, actions, more, help, parents, lead, stateListed = false }) {
  const { t } = useLingui();
  const nameRef = useRef(null);
  const stateRef = useRef(null);
  const helpRef = useRef(null);
  const fits = useStateFits(nameRef, stateRef, Boolean(status));
  const cut = Boolean(status) && !fits;
  // A caller may hand `more` over as `ready && [...]`.
  const always = Array.isArray(more) ? more.filter(Boolean) : [];
  const overflow = useBarOverflow(always.length);
  // On a phone the "?" goes under the three dots with the buttons, when there are dots.
  const dots = overflow.fold || always.length > 0;
  const nearest = parents.length - 1;
  // The line of state, where the bar cannot show all of it; then what the page is for.
  const about = (
    <>
      {status && <StateWhenCut of={stateRef}>{status}</StateWhenCut>}
      {/* A block, so a sentence with a link in it stays one sentence; several paragraphs get their air. */}
      {help && <div className="space-y-2">{help}</div>}
    </>
  );
  return (
    <>
      <BarLead>
        <div className="h-4 w-px shrink-0 bg-border" aria-hidden />
        <div ref={nameRef} data-slot="bar-name" className="flex min-w-0 shrink items-center gap-1.5 text-sm">
          {parents.map((parent, i) => {
            // One parent is the way back and says so; a trail's parents are a path.
            const inside = (
              <>
                {i === nearest && <ChevronLeft className={cn("size-4 shrink-0", parents.length > 1 && "@3xl:hidden")} aria-hidden />}
                <span className={cn("truncate", i === nearest && "@max-md:sr-only")}>{parent.label}</span>
              </>
            );
            const way = cn(PARENT, i < nearest ? "@max-3xl:hidden" : "shrink-0 pointer-coarse:min-w-11 pointer-coarse:justify-center");
            return (
            <Fragment key={parent.href || i}>
              {parent.disabled ? (
                // While a run must not be left (an audit in flight), a parent is a word, not a way out.
                <span className={cn(PARENT, i < nearest && "@max-3xl:hidden", "@max-md:hidden")}>
                  <span className="truncate">{parent.label}</span>
                </span>
              ) : parent.onSelect ? (
                // A parent that is a state of this screen, not another address (a document back to its board).
                <button type="button" onClick={parent.onSelect} className={way}>{inside}</button>
              ) : (
                <Link href={parent.href} className={way}>{inside}</Link>
              )}
              <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground", i < nearest ? "@max-3xl:hidden" : "@max-md:hidden")} aria-hidden />
            </Fragment>
            );
          })}
          {lead ? (
            <>
              <h1 className="sr-only">{title}</h1>
              {lead}
            </>
          ) : (
            <h1 className="min-w-0 truncate text-sm font-semibold">{title}</h1>
          )}
          {help ? (
            <HelpTip ref={helpRef} className={cn("pointer-coarse:size-11", dots && "@max-md:hidden")}>{about}</HelpTip>
          ) : (
            // No "?" on this page: the line of state still has somewhere to be read when it is cut.
            // Unless one of the screen's own controls lists it (`stateListed`): a second mark for the same line only takes the name's room.
            cut && !stateListed && (
              <HelpTip ref={helpRef} icon={Info} label={t`About this page`} className={cn("pointer-coarse:size-11", dots && "@max-md:hidden")}>{status}</HelpTip>
            )
          )}
        </div>
        {status && (
          // Whole, or out of the row. Out of it the line keeps its own width,
          // to be measured, inside a box of no size that clips it: it takes
          // none of the name's room and cannot widen the page.
          <div className={cn("shrink-0", !fits && "invisible absolute left-0 top-0 size-0 overflow-hidden")}>
            <div ref={stateRef} data-slot="page-status" data-fits={fits} className="w-max whitespace-nowrap text-sm text-muted-foreground">
              {status}
            </div>
          </div>
        )}
      </BarLead>
      <BarActions>
        <BarOverflowProvider value={overflow.value}>
          {actions}
          <BarMore items={always} overflow={overflow.value} about={(status || help) ? about : null} aboutGone={() => Boolean(helpRef.current) && notDrawn(helpRef.current)} />
        </BarOverflowProvider>
      </BarActions>
    </>
  );
}

/** The line of state as the first line of the "?", only while the bar is not showing it. */
function StateWhenCut({ of, children }) {
  // Read as the list opens: this mounts with it.
  const shown = of.current?.dataset.fits === "true";
  return shown ? null : <p className="mb-2 font-medium text-foreground last:mb-0">{children}</p>;
}

/**
 * A titled group of content on a page. The heading is an <h2> at the one
 * section size; `count` sits beside it in muted ink; `actions` on the right.
 */
export function Section({ title, count, actions, help, className, children, ...props }) {
  return (
    <section data-slot="section" className={cn("flex min-w-0 flex-col gap-4", className)} {...props}>
      {(title || actions) && (
        <div className="flex min-h-8 items-center justify-between gap-3">
          {title && (
            <div className="flex min-w-0 items-center gap-2">
              {/* Body size, heavier weight: Apple's Headline is the same size
                  as Body, and NN/g's ceiling is three type sizes a screen
                  (title, body, meta). Space above the section and weight do
                  the separating, not a fourth size. */}
              <h2 className="truncate text-sm font-semibold">{title}</h2>
              {count != null && <span className="text-sm text-muted-foreground">{count}</span>}
              {help && <HelpTip>{help}</HelpTip>}
            </div>
          )}
          {actions && <div className="flex max-w-full shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

const TILE_MIN = {
  sm: "grid-cols-[repeat(auto-fill,minmax(min(13rem,100%),1fr))]",
  md: "grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))]",
  lg: "grid-cols-[repeat(auto-fill,minmax(min(22rem,100%),1fr))]",
};

// A fixed column count for a set whose size is known (four starters), so it
// lands as 2×2 or 4×1 and never as three plus an orphan.
const TILE_COLS = {
  2: "grid-cols-1 @xl:grid-cols-2",
  3: "grid-cols-1 @xl:grid-cols-2 @4xl:grid-cols-3",
  4: "grid-cols-1 @xl:grid-cols-2 @5xl:grid-cols-4",
};

/**
 * The one grid for a collection of cards. Columns come from the container's
 * width (`size` is the narrowest a tile may get) or, for a set of known size,
 * from `cols`. Every tile in a row is the same height, and Card's pinned
 * footer keeps their last lines on one baseline.
 */
export function TileGrid({ size = "md", cols, className, children, ...props }) {
  return (
    <div
      data-slot="tile-grid"
      className={cn("grid items-stretch gap-3", cols ? TILE_COLS[cols] : TILE_MIN[size], className)}
      {...props}
    >
      {children}
    </div>
  );
}

/** The "?" beside a title: the page's explanation, for whoever asks. */
export function HelpTip({ label, children, className, defaultOpen = false, icon: Icon = CircleHelp, ref }) {
  const { t } = useLingui();
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger asChild>
        <button
          ref={ref}
          type="button"
          aria-label={label || t`What is this?`}
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 outline-none",
            className
          )}
        >
          <Icon className="size-4" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 max-w-[calc(100vw-1rem)] p-4 text-sm leading-relaxed text-popover-foreground">
        {children}
      </PopoverContent>
    </Popover>
  );
}
