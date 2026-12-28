import { msg } from "@lingui/core/macro";
import { CalendarClock, Clapperboard, FileText, History, House, LayoutGrid, LayoutPanelTop, PenLine, Plug, ShieldCheck } from "lucide-react";

/** The words a place's `tag` can be. */
export const NAV_TAGS = {
  new: msg({ message: "New", context: "tag beside a feature in the sidebar" }),
  beta: msg({ message: "Beta", context: "tag beside a feature in the sidebar" }),
};

/**
 * Where you can go in the app — the single source of truth.
 *
 * The sidebar renders it, and the command palette turns every available item
 * into a "Go to …" command. It lives here rather than inside AppSidebar
 * because two surfaces now answer the same question, and a nav item that
 * exists in one but not the other is the kind of drift nobody notices until a
 * page becomes unreachable from search.
 *
 * `available: false` items are skipped by both. The sidebar used to show them
 * dimmed with a "Soon" pill, which put two dead entries in the primary nav;
 * a feature that does not exist yet is not a place you can go.
 *
 * `tag` is the small word beside a place's name in the sidebar (`NAV_TAGS`):
 * `new` for one that people who already know Duct have not seen yet, `beta`
 * for one still finding its shape. Take `new` off with the next place that
 * earns it; two at once and neither is news.
 *
 * `showWhen` names something the project must have for the place to exist
 * for this person yet ("apps": at least one listed app). Unlike `available`
 * it is known only at run time, so each surface passes what it knows: the
 * sidebar skips the row, and `navigableItems({ apps: true })` is how the
 * palette says the project has some.
 *
 * `label` on a section and on an item is a Lingui descriptor, not a string:
 * render it with `i18n._(item.label)` from `useLingui()`. A `t` here would be
 * evaluated once at module load, in whichever language the first request had.
 */
export const NAV_SECTIONS = [
  {
    // Named for what you do, not for the modules behind it. Until 2026-11-02
    // the sidebar was the org chart: Growth / Product / Execute / Library,
    // two "Soon" items holding a section to themselves, and Connections, the
    // one thing a new user must do, parked in the footer beside "Light mode".
    key: "work",
    label: msg`Work`,
    items: [
      {
        key: "home",
        label: msg`Home`,
        icon: House,
        href: "/insights/organic-growth",
        available: true,
        // Conversations live under /insights too, and a run working there
        // pulses this entry.
        matchPrefix: "/insights",
      },
      {
        // One session's whole job on one page, several sessions in tabs
        // (docs/engineering/2026-12-05-canvas-plan.md, piece E).
        key: "canvas",
        label: msg`Canvas`,
        icon: LayoutPanelTop,
        href: "/canvas",
        available: true,
        matchPrefix: "/canvas",
        tag: "new",
      },
      {
        // Small tools kept to open again (#915), with the ones this person
        // pinned listed under it. No `tag`: Canvas holds `new`. Until the
        // project has an app there is nothing here to go to. The SEO audit
        // is one of them (#950): the app Duct ships took the place of the
        // "SEO Audit" row that used to follow this one, and /audit/seo sends
        // a person on to it.
        key: "apps",
        label: msg`Apps`,
        icon: LayoutGrid,
        href: "/apps",
        available: true,
        matchPrefix: "/apps",
        showWhen: "apps",
      },
      {
        // Cutting a recording by its transcript (#599). Listed in a browser
        // too: the page there says the desktop app does the editing.
        key: "editor",
        label: msg`Editor Studio`,
        icon: Clapperboard,
        href: "/editor",
        available: true,
        matchPrefix: "/editor",
        tag: "beta",
      },
      {
        key: "tiktok_studio",
        label: msg`Content Studio`,
        icon: PenLine,
        href: "/content",
        available: true,
        matchPrefix: "/content",
      },
      {
        key: "changes",
        label: msg`Changes`,
        icon: ShieldCheck,
        href: "/execute",
        available: true,
        matchPrefix: "/execute",
      },
      {
        // Runs nobody starts by hand (#562): what fires when, and what each left.
        key: "scheduled",
        label: msg`Scheduled`,
        icon: CalendarClock,
        href: "/scheduled",
        available: true,
        matchPrefix: "/scheduled",
        // How many proposals wait on the person (#563).
        badge: "scheduled",
      },
      {
        key: "connections",
        label: msg`Toolbox`,
        icon: Plug,
        href: "/connections",
        available: true,
        matchPrefix: "/connections",
        // The sidebar shows how many sources are live beside this one.
        badge: "connections",
      },
    ],
  },
  {
    key: "library",
    label: msg`Library`,
    items: [
      {
        key: "artifacts",
        label: msg`Documents`,
        icon: FileText,
        href: "/artifacts",
        available: true,
        matchPrefix: "/artifacts",
      },
      {
        key: "activity",
        label: msg`Activity`,
        icon: History,
        href: "/activity",
        available: true,
        matchPrefix: "/activity",
      },
    ],
  },
];

/**
 * Flat list of the reachable destinations, for search-style surfaces. `has`
 * says which `showWhen` conditions hold (`{ apps: true }`); a place whose
 * condition is not named there is left out.
 */
export function navigableItems(has = {}) {
  return NAV_SECTIONS.flatMap((section) =>
    section.items
      .filter((item) => item.available && item.href && (!item.showWhen || Boolean(has[item.showWhen])))
      .map((item) => ({ ...item, sectionLabel: section.label }))
  );
}
