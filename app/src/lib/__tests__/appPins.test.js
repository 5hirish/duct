import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  APP_ICON_NAMES, AppAccess, AppSource, AppsInvitation, PinRefusal, ShippedApp, appHref, appIcon, appIdFromPath, appsFrom,
  canPin, hasOwnApp, invitationFor, isPinned, pinCount, pinRefusalOf, pinnedApps, shippedApp, togglePin, whoCanOpen,
} from "../appPins.js";
import { NAV_SECTIONS, navigableItems } from "../navigation.js";

const MAX = 5;
// Where the icon allow-list is decided. The app's map is a copy of it.
const BACKEND_APPS = join(__dirname, "..", "..", "..", "..", "backend", "service", "apps.py");

/** The names in the backend's `APP_ICONS = frozenset({...})`. */
function backendIconNames() {
  const source = readFileSync(BACKEND_APPS, "utf8");
  const set = source.match(/^APP_ICONS\s*=\s*frozenset\(\{([^}]*)\}\)/m);
  if (!set) throw new Error("APP_ICONS = frozenset({...}) not found in backend/service/apps.py");
  return [...set[1].matchAll(/"([^"]+)"/g)].map((name) => name[1]);
}
const app = (id, more = {}) => ({ app_id: id, artifact_id: `${id}-v1`, title: id, source: AppSource.MEMBER, version: 1, ...more });

describe("appsFrom", () => {
  it("reads the documented response", () => {
    const out = appsFrom({
      apps: [app("brief", { source: "duct", icon: "lightbulb", description: "One post idea a day.", version: 3 }), app("budget")],
      pins: ["budget", "brief"],
      max_pins: MAX,
      members: 2,
    });
    expect(out.apps.map((a) => a.app_id)).toEqual(["brief", "budget"]);
    expect(out.apps[0]).toMatchObject({ source: AppSource.DUCT, icon: "lightbulb", description: "One post idea a day.", version: 3 });
    expect(out.pins).toEqual(["budget", "brief"]);
    expect(out).toMatchObject({ maxPins: MAX, members: 2 });
  });

  it("reads anything else as no apps", () => {
    const nothing = { apps: [], pins: [], maxPins: 0, members: 0 };
    // The fixture backend answers an unknown GET with a list.
    for (const body of [[], null, undefined, "", {}, { apps: "no" }]) expect(appsFrom(body)).toEqual(nothing);
  });

  it("fills what a row leaves out, and drops a row with no id", () => {
    const out = appsFrom({ apps: [{ app_id: "a" }, { title: "no id" }, null] });
    expect(out.apps).toEqual([
      { app_id: "a", artifact_id: "", title: "", description: "", source: AppSource.MEMBER, shipped: "", icon: "", version: 0, updated_at: "", changed: null },
    ]);
  });

  it("finds the app Duct ships under a key by the listing's own word for it, never by its title", () => {
    const { apps } = appsFrom({ apps: [app("mine", { title: "SEO audit" }), app("theirs", { title: "Renamed by a member", source: "duct", shipped: ShippedApp.SEO_AUDIT }), app("other", { shipped: 7 })] });
    expect(shippedApp(apps, ShippedApp.SEO_AUDIT)).toMatchObject({ app_id: "theirs" });
    expect(shippedApp(apps, "daily-brief")).toBeNull();
    expect(shippedApp([], ShippedApp.SEO_AUDIT)).toBeNull();
  });

  it("keeps a pin once, in order, and only for an app that is listed", () => {
    const out = appsFrom({ apps: [app("a"), app("b")], pins: ["b", "gone", "a", "b", 7] });
    expect(out.pins).toEqual(["b", "a"]);
  });
});

describe("pins", () => {
  it("adds a new pin last and takes one out in place", () => {
    expect(togglePin(["a", "b"], "c", MAX)).toEqual({ pins: ["a", "b", "c"], refused: "" });
    expect(togglePin(["a", "b", "c"], "b", MAX)).toEqual({ pins: ["a", "c"], refused: "" });
  });

  it("refuses a pin past the cap and leaves the list alone", () => {
    const full = ["a", "b", "c", "d", "e"];
    expect(canPin(full, MAX)).toBe(false);
    expect(togglePin(full, "f", MAX)).toEqual({ pins: full, refused: PinRefusal.TOO_MANY });
    // Unpinning is always allowed, at the cap included.
    expect(togglePin(full, "a", MAX).pins).toEqual(["b", "c", "d", "e"]);
  });

  it("leaves the cap to the server when no response has named one", () => {
    expect(canPin(["a", "b", "c", "d", "e", "f"], 0)).toBe(true);
  });

  it("counts for the page's line, and says when the list is full", () => {
    expect(pinCount(["a", "b", "c"], MAX)).toEqual({ count: 3, max: MAX, full: false });
    expect(pinCount(["a", "b", "c", "d", "e"], MAX)).toEqual({ count: 5, max: MAX, full: true });
    expect(pinCount([], 0).full).toBe(false);
  });

  it("lists the pinned apps in the order they were pinned", () => {
    const apps = [app("a"), app("b"), app("c")];
    expect(pinnedApps(apps, ["c", "gone", "a"]).map((a) => a.app_id)).toEqual(["c", "a"]);
    expect(isPinned(["c", "a"], "a")).toBe(true);
    expect(isPinned(["c", "a"], "b")).toBe(false);
  });

  it("names the backend's refusals and calls anything else a failure", () => {
    expect(pinRefusalOf({ status: 422, reason: "too_many_pins" })).toBe(PinRefusal.TOO_MANY);
    expect(pinRefusalOf({ status: 422, reason: "unknown_app" })).toBe(PinRefusal.UNKNOWN_APP);
    expect(pinRefusalOf({ status: 500 })).toBe(PinRefusal.FAILED);
    expect(pinRefusalOf(new TypeError("Failed to fetch"))).toBe(PinRefusal.FAILED);
  });
});

describe("what a card says", () => {
  it("is only you in a project of one, and the project otherwise", () => {
    expect(whoCanOpen(1)).toBe(AppAccess.ONLY_YOU);
    expect(whoCanOpen(2)).toBe(AppAccess.PROJECT);
    // An unknown head count never promises privacy.
    expect(whoCanOpen(0)).toBe(AppAccess.PROJECT);
  });

  it("draws exactly the icons the backend lets a listing name", () => {
    // backend/service/apps.py refuses any other name, so an extra one here is
    // dead, and a missing one is a listed app with the wrong picture.
    const allowed = backendIconNames();
    expect(allowed.length).toBeGreaterThan(0);
    expect([...APP_ICON_NAMES].sort()).toEqual([...allowed].sort());
  });

  it("draws an allow-listed icon as itself and anything else as the default", () => {
    const fallback = appIcon("");
    expect(appIcon("app-window")).toBe(fallback);
    const drawn = new Set(APP_ICON_NAMES.map(appIcon));
    // One picture per name: no two names share an icon.
    expect(drawn.size).toBe(APP_ICON_NAMES.length);
    for (const name of ["no-such-icon", "constructor", "__proto__", undefined, 3]) expect(appIcon(name)).toBe(fallback);
  });
});

describe("the invitation to ask for an app", () => {
  const ducts = app("brief", { source: AppSource.DUCT });
  const hers = app("budget");

  it("is the whole page when nothing is listed", () => {
    expect(invitationFor([])).toBe(AppsInvitation.FULL);
  });

  it("follows the grid while every app is one Duct made", () => {
    expect(hasOwnApp([ducts])).toBe(false);
    expect(invitationFor([ducts])).toBe(AppsInvitation.COMPACT);
    expect(invitationFor([ducts, app("digest", { source: AppSource.DUCT })])).toBe(AppsInvitation.COMPACT);
  });

  it("goes once one app is her own", () => {
    expect(hasOwnApp([ducts, hers])).toBe(true);
    expect(invitationFor([ducts, hers])).toBe(AppsInvitation.NONE);
    expect(invitationFor([hers])).toBe(AppsInvitation.NONE);
  });

  it("counts a source it does not know as hers, as `appsFrom` reads it", () => {
    const { apps } = appsFrom({ apps: [{ app_id: "a", source: "something-new" }] });
    expect(invitationFor(apps)).toBe(AppsInvitation.NONE);
  });
});

describe("addresses", () => {
  it("opens an app at its group id", () => {
    expect(appHref("6c1f5d1e")).toBe("/apps/6c1f5d1e");
    expect(appIdFromPath("/apps/6c1f5d1e")).toBe("6c1f5d1e");
    expect(appIdFromPath(appHref("a b/c"))).toBe("a b/c");
  });

  it("finds no app on any other page", () => {
    for (const path of ["/apps", "/apps/", "/artifacts/6c1f5d1e", "/apps/6c1f5d1e/more", "", null]) {
      expect(appIdFromPath(path)).toBe("");
    }
  });
});

describe("Apps in the navigation", () => {
  const keys = (has) => navigableItems(has).map((item) => item.key);

  it("sits right after Canvas", () => {
    const work = NAV_SECTIONS[0].items.map((item) => item.key);
    expect(work.indexOf("apps")).toBe(work.indexOf("canvas") + 1);
  });

  it("is a place to go only once the project has an app", () => {
    expect(keys()).not.toContain("apps");
    expect(keys({ apps: false })).not.toContain("apps");
    expect(keys({ apps: true })).toContain("apps");
    // Every other place is there either way.
    expect(keys().length).toBe(keys({ apps: true }).length - 1);
  });

  it("carries at most one `new` tag across the sidebar", () => {
    const news = NAV_SECTIONS.flatMap((section) => section.items).filter((item) => item.tag === "new");
    expect(news.length).toBeLessThanOrEqual(1);
  });
});
