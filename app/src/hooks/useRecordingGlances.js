"use client";

// Pictures and lengths for the recordings a screen is showing, asked of the
// helper once each and kept for the tab (`glanceRecordings`). The screen
// draws its tiles at once, from their names; this fills them in.

import { useEffect, useMemo, useState } from "react";
import { EditorJob, glanceRecordings, helperHas } from "@/lib/editorShell";

/** The key a glance is kept under: one folder can hold another's file name. */
export const glanceId = (grantId, path) => `${grantId}/${path}`;

const canGlance = () => helperHas(EditorJob.THUMBNAIL);

/**
 * @param items    `[{ grantId, path, modified? }]`, the recordings on screen.
 * @param enabled  False until the helper is known to be ready.
 * @param glance, can  The shell's side, replaceable so the preview needs no shell.
 * @returns  `{ [glanceId]: glance }`, a key missing while it is looked at; or
 *           null where the helper cannot look, so a screen leaves the picture
 *           out instead of drawing a box that never fills.
 */
export function useRecordingGlances(items, { enabled = true, glance = glanceRecordings, can = canGlance } = {}) {
  const [seen, setSeen] = useState({});
  const able = Boolean(enabled) && can();
  // As a string, so the same recordings in a new array ask nothing.
  const wanted = useMemo(() => JSON.stringify((items || []).map((item) => [item.grantId, item.path, item.modified ?? null])), [items]);

  useEffect(() => {
    if (!able) return undefined;
    const byFolder = new Map();
    for (const [grantId, path, modified] of JSON.parse(wanted)) {
      if (!grantId || !path) continue;
      if (!byFolder.has(grantId)) byFolder.set(grantId, []);
      byFolder.get(grantId).push({ path, modified: modified ?? undefined });
    }
    let alive = true;
    for (const [grantId, list] of byFolder) {
      glance(grantId, list).then((found) => {
        if (!alive) return;
        setSeen((prev) => ({ ...prev, ...Object.fromEntries(Object.entries(found).map(([path, one]) => [glanceId(grantId, path), one])) }));
      });
    }
    return () => {
      alive = false;
    };
  }, [able, wanted, glance]);

  return able ? seen : null;
}
