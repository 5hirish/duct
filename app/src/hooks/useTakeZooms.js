"use client";

import { useEffect, useState } from "react";
import { clicksIn } from "@/lib/editorShell";

/**
 * A take's clicks and the zooms suggested from them (`clicksIn`).
 *
 * @param load  The shell's side, replaceable so the preview needs no shell.
 * @returns  undefined while the helper looks, null where there are none (or
 *           no helper to ask), else `{ clicks, zooms }`.
 */
export function useTakeZooms(grantId, path, load = clicksIn) {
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
