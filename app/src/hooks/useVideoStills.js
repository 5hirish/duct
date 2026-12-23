"use client";

/**
 * Frames of a rendered video, for the publish card to offer as its thumbnail
 * (issue #599). Taken on this computer by the helper (`takeStills`), once per
 * file while `enabled`, and kept for the page: switching tabs does not take
 * them again.
 *
 * Null where none can be had (a browser, an older helper, a file that would
 * not decode). While they are being taken it is one placeholder per moment,
 * `{ sec }` with no `image` yet, so the strip holds its size.
 */

import { useEffect, useMemo, useState } from "react";
import { stillMoments } from "../lib/editor";
import { takeStills } from "../lib/editorShell";

/**
 * @param grantId, path  The rendered file, in its granted folder; null while there is none.
 * @param seconds        Its length, for where the moments fall.
 * @param options        `enabled`: whether they are wanted yet. `take`: stands in for the helper (the preview's).
 */
export function useVideoStills(grantId, path, seconds, { enabled = true, take = takeStills } = {}) {
  const key = grantId && path ? `${grantId}\n${path}` : null;
  const moments = useMemo(() => stillMoments(seconds), [seconds]);
  const [taken, setTaken] = useState(null);
  const have = Boolean(key) && taken?.key === key;

  useEffect(() => {
    if (!enabled || !key || have) return undefined;
    const leaving = new AbortController();
    const keep = (stills) => {
      if (!leaving.signal.aborted) setTaken({ key, stills });
    };
    take(grantId, path, moments, { signal: leaving.signal }).then(keep, () => keep(null));
    return () => leaving.abort();
  }, [enabled, key, have, grantId, path, moments, take]);

  if (have) return taken.stills;
  return enabled && key ? moments.map((sec) => ({ sec })) : null;
}

export default useVideoStills;
