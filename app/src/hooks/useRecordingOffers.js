"use client";

import { useEffect, useState } from "react";
import { offersFor } from "@/lib/editorShell";

/**
 * What the helper offers for a recording, asked once (`offersFor`): a take's
 * clicks with the zooms suggested from them, the looks it can be given, and
 * the moments marked while it was recorded.
 *
 * @param load  The shell's side, replaceable so the preview needs no shell.
 * @returns  undefined while the helper looks, null where there is no helper
 *           to ask, else `{ clicks, zooms, looks, moments }`.
 */
export function useRecordingOffers(grantId, path, load = offersFor) {
  const [found, setFound] = useState(undefined);
  useEffect(() => {
    if (!grantId || !path) {
      setFound(null);
      return undefined;
    }
    const leaving = new AbortController();
    setFound(undefined);
    load(grantId, path, { signal: leaving.signal }).then(
      (answer) => !leaving.signal.aborted && setFound(answer),
      () => !leaving.signal.aborted && setFound(null),
    );
    return () => leaving.abort();
  }, [grantId, path, load]);
  return found;
}
