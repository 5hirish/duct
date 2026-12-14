"use client";

// The Connections catalogue: a search, the filters, and the sources arranged
// for whatever is typed and chosen. Native connectors and MCP servers are one
// list here, the way they are one list to the person setting Duct up.
//
// Nothing here decides what goes where: `arrangeCatalog` (lib/connectorCatalog.js)
// does, from plain entries, so the page holds at nineteen sources and at two
// hundred, and the scenes in `/preview` render it at both. Each entry brings
// its own `render()`, which keeps every connector's card and dialog with the
// code that owns it.
//
// The page opens on what is yours: every connected source, whatever needs
// the person first, as cards with their state. Below it, quietly, what can
// still be added. That replaced three status tabs, a "Built by" menu and nine
// category chips stacked over twenty-odd tiles: four ways to filter a list
// that short, while the one thing a returning person came for (theirs, and
// what is broken) sat behind a tab.
//
// One row of pills, and what it holds depends on the question. Browsing, it
// is the person's views of their toolbox: Skills, Folders, MCP, Needs attention, each
// offered only when it would show something. Once something is typed (or a
// link opened the page on a category) it is the categories, which narrow a
// search and told nobody anything while browsing.
//
// Controlled: the page holds the filters, so a link can open on a category.

import { useMemo, useRef } from "react";
import { Search } from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Section, TileGrid } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ALL,
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  View,
  arrangeCatalog,
} from "@/lib/connectorCatalog";
import { useShortcut } from "@/lib/shortcuts";
import { TileKind } from "./tileKind";
import { cn } from "@/lib/utils";

export const NO_FILTERS = Object.freeze({ query: "", category: ALL, view: ALL });


function useLabelOf() {
  const { i18n } = useLingui();
  return (category) => (CATEGORY_LABELS[category] ? i18n._(CATEGORY_LABELS[category]) : "");
}

/**
 * @param entries   catalogue entries (lib/connectorCatalog.js), each with
 *                  `render()` for its tile
 * @param filters   `{ query, category }`
 * @param onFiltersChange  (next filters) => void
 * @param featured  ids of the first sources worth connecting, lifted out of
 *                  the list while browsing
 * @param renderFeatured  (id) => the large tile for one of `featured`
 * @param hero      (searchFor) => the ways in (an MCP server, a folder), drawn
 *                  above the search. `searchFor(name)` runs a search for it
 * @param extras    what is the person's but not a catalogue entry (folders on
 *                  this computer): `[{ id, attention, node }]`, drawn after
 *                  their connected sources and counted under the Folders view
 * @param skills    the jobs Duct knows how to do (`SkillTiles.jsx`):
 *                  `[{ id, node }]`, in a section of their own while browsing
 * @param trailing  the way in for anything unlisted where the hero isn't
 *                  drawn: the "Any MCP server" tile, or the tiles standing in
 *                  while MCP servers load
 * @param moreResults  what a search finds outside this catalogue (the MCP
 *                  Registry's section), under the results and never mixed
 *                  into them: those sources are not ours to file or rank
 * @param searchPlaceholder  what the search says it covers, when that is more
 *                  than the sources listed here
 * @param loading   the person's sources are still being read: draw the
 *                  page's shape and nothing else, so it never says "Not
 *                  connected" about a source it has not asked about yet
 */
export default function ConnectorBrowser({
  entries,
  filters,
  onFiltersChange,
  featured = [],
  renderFeatured,
  hero = null,
  trailing = null,
  moreResults = null,
  searchPlaceholder = "",
  extras = [],
  skills = [],
  loading = false,
}) {
  const { t, i18n } = useLingui();
  const labelOf = useLabelOf();
  const searchRef = useRef(null);
  const set = (patch) => onFiltersChange({ ...filters, ...patch });
  const clear = () => onFiltersChange(NO_FILTERS);

  // "/" finds the search from anywhere on the page, as on most catalogues.
  useShortcut("/", () => searchRef.current?.focus());

  // Scrolled to, not focused: on a phone focus raises the keyboard over the
  // results this just asked for.
  const searchFor = (query) => {
    set({ query });
    searchRef.current?.scrollIntoView({ block: "nearest" });
  };

  const catalog = useMemo(
    () => arrangeCatalog(entries, filters, { featured, labelOf }),
    // labelOf follows the locale
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entries, filters, featured, i18n.locale],
  );
  const { counts } = catalog;

  const categories = CATEGORY_ORDER.filter((c) => c === filters.category || counts.category[c] > 0);
  // The categories narrow a search; browsing, the pills are the person's views.
  const searching = Boolean(filters.query.trim()) || filters.category !== ALL;
  const view = filters.view || ALL;
  const extrasAttention = extras.filter((x) => x.attention).length;
  const views = [
    { value: View.SKILLS, label: t`Skills`, count: skills.length },
    { value: View.FOLDERS, label: t`Folders`, count: extras.length },
    { value: View.MCP, label: t`MCP`, count: counts.view[View.MCP] },
    { value: View.ATTENTION, label: t`Needs attention`, count: counts.view[View.ATTENTION] + extrasAttention },
  ].filter((v) => v.value === view || v.count > 0);
  // The extras that belong in the view chosen.
  const shownExtras =
    view === ALL || view === View.FOLDERS ? extras : view === View.ATTENTION ? extras.filter((x) => x.attention) : [];

  if (loading) return <CatalogLoading />;

  return (
    <>
      {hero?.(searchFor) ?? null}
      <div role="search" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              ref={searchRef}
              type="search"
              value={filters.query}
              onChange={(e) => set({ query: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filters.query) set({ query: "" });
              }}
              placeholder={searchPlaceholder || plural(catalog.total, { one: "Search # source", other: "Search # sources" })}
              aria-label={t`Search sources`}
              className="pl-9 pr-9"
            />
            {!filters.query && (
              <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-background px-1.5 text-2xs text-muted-foreground @lg:inline">
                /
              </kbd>
            )}
          </div>
        </div>
        {searching
          ? categories.length > 1 && (
              <div role="group" aria-label={t`Category`} className="flex flex-wrap gap-1.5">
                <Chip active={filters.category === ALL} count={counts.category[ALL]} onClick={() => set({ category: ALL })}>
                  <Trans>All</Trans>
                </Chip>
                {categories.map((c) => (
                  <Chip
                    key={c}
                    active={filters.category === c}
                    count={counts.category[c] || 0}
                    onClick={() => set({ category: filters.category === c ? ALL : c })}
                  >
                    {labelOf(c)}
                  </Chip>
                ))}
              </div>
            )
          : views.length > 0 && (
              <div role="group" aria-label={t`Show`} className="flex flex-wrap gap-1.5">
                <Chip active={view === ALL} onClick={() => set({ view: ALL })}>
                  <Trans>All</Trans>
                </Chip>
                {views.map((v) => (
                  <Chip key={v.value} active={view === v.value} count={v.count} onClick={() => set({ view: view === v.value ? ALL : v.value })}>
                    {v.label}
                  </Chip>
                ))}
              </div>
            )}
      </div>

      {catalog.mode === "results" ? (
        <Results view={catalog} query={filters.query.trim()} trailing={trailing} moreResults={moreResults} onClear={clear} labelOf={labelOf} />
      ) : (
        <Browse
          view={catalog}
          renderFeatured={renderFeatured}
          trailing={hero ? null : trailing}
          labelOf={labelOf}
          set={set}
          extras={shownExtras}
          skills={view === ALL || view === View.SKILLS ? skills : []}
          viewing={view !== ALL}
        />
      )}
    </>
  );
}

// Sized like the page it stands in for: the hero, the search, the chips and
// two rows of cards. It used to draw the catalogue at once over empty
// answers, every card "Not connected" and a "Start with these" list, then
// correct itself as each of five reads landed: a toolbox that looked broken
// for the first seconds of every visit.
const LOADING_TILES = 8;

function CatalogLoading() {
  const { t } = useLingui();
  return (
    <div role="status" aria-label={t`Loading your tools`} className="flex flex-col gap-10">
      <Skeleton className="h-84 rounded-2xl" />
      <div className="flex flex-col gap-3">
        <Skeleton className="h-9" />
        <Skeleton className="h-6 w-44 rounded-full" />
      </div>
      <TileGrid size="md">
        {Array.from({ length: LOADING_TILES }, (_, i) => (
          <Skeleton key={i} className="h-31 rounded-xl" />
        ))}
      </TileGrid>
    </div>
  );
}

/** Each tile told what kind of source it is, for the line under its name. */
function tiles(entries, labelOf) {
  return entries.map((e) => (
    <TileKind.Provider key={e.id} value={labelOf(e.category)}>
      {e.render()}
    </TileKind.Provider>
  ));
}

function Browse({ view, renderFeatured, trailing, labelOf, set, extras, skills, viewing }) {
  const { yours, featured, groups, counts } = view;
  const extra = extras.map((x) => x.node);
  const sections = groups.length ? groups : trailing ? [{ category: ALL, items: [], more: 0 }] : [];
  const open = groups.reduce((n, g) => n + g.items.length + g.more, 0);
  return (
    <>
      {(yours.length > 0 || extra.length > 0) && (
        // Three across in the desktop app's window: a card carries its state
        // and a problem in words, and four across cut the words short.
        <Section>
          <TileGrid size="md">
            {tiles(yours, labelOf)}
            {extra}
          </TileGrid>
        </Section>
      )}

      {featured.length > 0 && (
        <Section title={<Trans>Start with these</Trans>}>
          {/* The connected card's shape, Connect beside the name. Two
              across: four across cut every name short beside its button.
              The card is compact, so two by two no longer outweighs the
              hero the way four tall boxes with a footer did. */}
          <TileGrid cols={2}>{featured.map((e) => renderFeatured?.(e.id) ?? e.render())}</TileGrid>
        </Section>
      )}

      {skills.length > 0 && (
        <Section title={<Trans>Skills</Trans>}>
          <TileGrid size="sm">{skills.map((x) => x.node)}</TileGrid>
        </Section>
      )}

      {sections.map((group, i) => {
        const last = i === sections.length - 1;
        const whole = group.category === ALL;
        return (
          <Section
            key={group.category}
            // One grid is "More tools" (or "Everything else" under the
            // starters); many grids are named for their category.
            title={whole ? (featured.length > 0 ? <Trans>Everything else</Trans> : <Trans>More tools</Trans>) : labelOf(group.category)}
            count={whole ? open : undefined}
            actions={
              group.more > 0 && (
                <ShowAll count={counts.category[group.category]} onClick={() => set({ category: group.category })} />
              )
            }
          >
            {/* Quiet tiles, four across: what can be added is a list to scan,
                not a set of cards to weigh. */}
            <TileGrid size="sm">
              {tiles(group.items, labelOf)}
              {last && trailing}
            </TileGrid>
          </Section>
        );
      })}

      {!sections.length && !yours.length && !extra.length && !skills.length && (
        <p className="text-sm text-muted-foreground">
          {viewing ? <Trans>Nothing here.</Trans> : <Trans>Nothing connected yet.</Trans>}
        </p>
      )}
    </>
  );
}

/**
 * A search runs out in order: the list, the MCP Registry, then the address.
 * The address comes last because it is what's left once a name has found
 * nothing. It sat above the registry's section once, so a search for Figma
 * answered "paste an address" with Figma's own server below the fold.
 */
function Results({ view, query, trailing, moreResults, onClear, labelOf }) {
  const { results } = view;
  // The way in for anything the list does not have.
  const offerAdd = trailing;
  const clearButton = (
    <Button variant="ghost" size="sm" onClick={onClear}>
      <Trans>Clear filters</Trans>
    </Button>
  );

  return (
    <>
      {results.length ? (
        <Section title={plural(results.length, { one: "# source", other: "# sources" })} actions={clearButton}>
          <TileGrid>{tiles(results, labelOf)}</TileGrid>
        </Section>
      ) : (
        <Section>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-sm text-muted-foreground">
              {query ? <Trans>Nothing in this list matches “{query}”.</Trans> : <Trans>Nothing here with these filters.</Trans>}
            </p>
            {clearButton}
          </div>
        </Section>
      )}
      {moreResults}
      {offerAdd && (
        <Section>
          <p className="text-sm text-muted-foreground">
            <Trans>Not listed? Any remote MCP server connects by its address.</Trans>
          </p>
          <TileGrid>{trailing}</TileGrid>
        </Section>
      )}
    </>
  );
}

function ShowAll({ count, onClick }) {
  return (
    <Button variant="ghost" size="sm" onClick={onClick}>
      <Trans>Show all {count}</Trans>
    </Button>
  );
}

/** A category to filter by. Neutral when chosen: orange is the page's one
 *  primary action, and a filter is not that. */
function Chip({ active, count, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-3 py-1 text-xs font-medium transition-colors",
        active ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"
      )}
    >
      {children}
      {count != null && <span className="tabular-nums opacity-70"> {count}</span>}
    </button>
  );
}
