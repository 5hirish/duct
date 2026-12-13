"use client";

import { useEffect, useState } from "react";
import { listenTo } from "@/lib/editorShell";

/**
 * A recording's sound as the edit player wants it.
 *
 * @param load  The shell's side, replaceable so the preview needs no shell.
 * @returns  undefined while the helper writes it out (a few seconds for an
 *           hour), null where it cannot, else `{ source }`, with `source` null
 *           for a recording that has no sound.
 */
export function useRecordingSound(grantId, path, load = listenTo) {
  const [sound, setSound] = useState(undefined);
  useEffect(() => {
    if (!grantId || !path) {
      setSound(null);
      return undefined;
    }
    const leaving = new AbortController();
    setSound(undefined);
    load(grantId, path, { signal: leaving.signal }).then(
      (found) => !leaving.signal.aborted && setSound(found),
      () => !leaving.signal.aborted && setSound(null),
    );
    return () => leaving.abort();
  }, [grantId, path, load]);
  return sound;
}
