"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useActiveProjectId } from "@/hooks/useActiveProjectId";
import { pinRefusalOf, togglePin as pinsAfterToggle } from "@/lib/appPins";
import { APPS_CHANGED, listApps, notifyAppsChanged, setPinnedApps } from "@/lib/appsApi";
import { isSessionExpired } from "@/lib/authFetch";

const NOTHING = { apps: [], pins: [], maxPins: 0, members: 0 };

// Pin writes this tab has sent and not heard back about. Shared by every
// `useApps` on the page (the sidebar's, the page's, the palette's): a read
// that lands while one is out would put the old pins back under the click.
let writesOut = 0;

/**
 * The active project's apps and the caller's pins (#915), kept current.
 *
 * Read on mount, on a project switch, when the window regains focus (a pin
 * made in another tab, an app listed while this one was in the background)
 * and on `APPS_CHANGED`. Never polled.
 *
 * Several of these are mounted at once and each holds its own copy, so a
 * change travels as an event: `togglePin` announces the new list before the
 * server has it, every copy takes it from the announcement, and the sidebar
 * moves with the click on the page. A failed write announces the old list
 * back, then reads again, since "old" is only this tab's idea of it.
 *
 * `load` and `save` are props so /preview can hand in fixtures.
 *
 * @returns `apps`, `pins`, `maxPins`, `members` as `appsFrom` shapes them;
 *   `loading` until the first answer for this project; `error`, the read's
 *   message when there is nothing to show instead; `refusal`, a `PinRefusal`
 *   after a pin that did not stick ("" otherwise); `togglePin(appId)`;
 *   `retry()`.
 */
export function useApps({ load = listApps, save = setPinnedApps } = {}) {
  const projectId = useActiveProjectId();
  const [data, setData] = useState(NOTHING);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refusal, setRefusal] = useState("");
  // What the next click toggles against, and which answers are still wanted.
  const current = useRef(NOTHING);
  const loaded = useRef(false);
  const readSeq = useRef(0);
  const pinSeq = useRef(0);
  const writeSeq = useRef(0);

  const keep = useCallback((next) => {
    current.current = next;
    setData(next);
  }, []);

  const read = useCallback(() => {
    if (!projectId) return;
    const mine = ++readSeq.current;
    const pinsAsOf = pinSeq.current;
    load(projectId)
      .then((fresh) => {
        if (mine !== readSeq.current) return;
        // The pins moved since this was asked: the answer's are the older ones.
        const stale = pinsAsOf !== pinSeq.current || writesOut > 0;
        keep(stale ? { ...fresh, pins: current.current.pins } : fresh);
        loaded.current = true;
        setError("");
        setLoading(false);
      })
      .catch((err) => {
        // A retired session is already on its way to sign-in.
        if (mine !== readSeq.current || isSessionExpired(err)) return;
        // A refresh that fails leaves what is on screen; only a first read
        // with nothing to show says so.
        if (!loaded.current) setError(err?.message || "");
        setLoading(false);
      });
  }, [projectId, load, keep]);

  useEffect(() => {
    // `null` is "not mounted yet": the project is in browser storage.
    if (projectId === null) return undefined;
    readSeq.current += 1;
    loaded.current = false;
    keep(NOTHING);
    setError("");
    setRefusal("");
    if (!projectId) {
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    read();
    const changed = (event) => {
      const detail = event.detail;
      if (!detail) {
        read();
      } else if (detail.projectId === projectId) {
        pinSeq.current += 1;
        keep({ ...current.current, pins: detail.pins });
      }
    };
    window.addEventListener(APPS_CHANGED, changed);
    window.addEventListener("focus", read);
    return () => {
      window.removeEventListener(APPS_CHANGED, changed);
      window.removeEventListener("focus", read);
    };
  }, [projectId, read, keep]);

  const togglePin = useCallback(async (appId) => {
    if (!projectId) return;
    const before = current.current.pins;
    const { pins: next, refused } = pinsAfterToggle(before, appId, current.current.maxPins);
    setRefusal(refused);
    if (refused) return;
    const mine = ++writeSeq.current;
    writesOut += 1;
    notifyAppsChanged({ projectId, pins: next });
    try {
      const kept = await save(projectId, next);
      // A later click has already said more than this answer knows.
      if (mine === writeSeq.current) notifyAppsChanged({ projectId, pins: kept });
    } catch (err) {
      if (isSessionExpired(err) || mine !== writeSeq.current) return;
      notifyAppsChanged({ projectId, pins: before });
      setRefusal(pinRefusalOf(err));
      // "Before" is this tab's idea of it. What the server holds is the only
      // list worth showing after a refusal, so every copy reads again; that
      // answer lands after the count below has come down.
      notifyAppsChanged();
    } finally {
      writesOut -= 1;
    }
  }, [projectId, save]);

  return { ...data, projectId, loading, error, refusal, togglePin, retry: read };
}

/** localStorage: "0" once the person has closed the pinned apps under Apps. */
export const APPS_NAV_OPEN_KEY = "duct_apps_nav_open";
const CLOSED = "0";
const OPEN = "1";

/**
 * Whether the pinned apps under Apps are showing, remembered across reloads.
 * Open until the person closes it. The stored answer is adopted in an effect:
 * a storage read during the first render disagrees with the server's markup.
 *
 * @returns `[open, toggle]`
 */
export function useAppsNavOpen() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(APPS_NAV_OPEN_KEY) === CLOSED) setOpen(false);
    } catch {
      // Storage refused (private mode): open, for this page load.
    }
  }, []);
  const toggle = useCallback(() => {
    setOpen((was) => {
      try {
        window.localStorage.setItem(APPS_NAV_OPEN_KEY, was ? CLOSED : OPEN);
      } catch {
        // Not remembered; it still opens and closes.
      }
      return !was;
    });
  }, []);
  return [open, toggle];
}
