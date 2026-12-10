"use client";

import { useEffect, useState } from "react";
import { openRecording } from "@/lib/recordingPlayer";

/**
 * What to play for one recording.
 *
 * @param open  The shell's side, replaceable so the preview needs no shell.
 * @returns  undefined while it is asked, null where there is no player (a
 *           browser, an older app), else `{ media }` or `{ code }`.
 */
export function useRecordingMedia(grantId, path, open = openRecording) {
  const [answer, setAnswer] = useState(undefined);
  useEffect(() => {
    let alive = true;
    setAnswer(undefined);
    open(grantId, path).then(
      (found) => alive && setAnswer(found),
      () => alive && setAnswer(null),
    );
    return () => {
      alive = false;
    };
  }, [grantId, path, open]);
  return answer;
}
