"use client";

/**
 * What the cut list on screen leaves of the recording, kept up to date with
 * every click (issue #604): the player plays it and the page says its length,
 * with nothing applied and nothing rendered.
 *
 * A click changes the pieces at once, by the words' own times. A moment later
 * the helper works out the exact joins, on the sound, the same way Apply does
 * (its `cut` job writes nothing), and they take over. Asked only for a list
 * that is saved, one at a time, the newest last.
 *
 * Compiling is not applying: nothing here is sent to the backend.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { appliedIsCurrent, compiledBody, cutRequest, sameCuts } from "@/lib/editor";
import { EditorJob, helperWordKeys, runQuietly } from "@/lib/editorShell";
import { afterEdit, cutLength, keptByWords, layOut, specIsCurrent } from "@/lib/cutTimeline";

const compileHere = async (video, signal) =>
  compiledBody(await runQuietly({ job: EditorJob.CUT, grantId: video.folder.grant_id, request: cutRequest(video, { wordKeys: helperWordKeys() }) }, { signal }));

/**
 * @param video    The full video, its `cut` as it is on screen.
 * @param enabled  Whether this window has the helper.
 * @param compile  (video, signal) => what Apply would record; the preview gives its own.
 * @returns  `{ laid, seconds, exact, compiled }`: the pieces (`layOut`), how long they are, whether
 *           the helper placed them, and then its whole answer. Null with no list, or not here.
 */
export function useLiveCut(video, { enabled, compile = compileHere } = {}) {
  const [known, setKnown] = useState(null);
  const applied = appliedIsCurrent(video);
  const { cut, spec } = video;
  const words = video.transcript?.captions;
  // The joins depend on the words that go and on nothing else: a zoom kept or a look chosen compiles nothing again.
  const exact = known?.id === video.id && sameCuts(known.cut, cut || {}) ? known : null;

  const latest = useRef(video);
  latest.current = video;
  useEffect(() => {
    if (!enabled || !cut || !words) return undefined;
    if (applied) {
      setKnown({ id: video.id, cut, compiled: video.applied.compiled });
      return undefined;
    }
    // The list before the last click is still being saved; its answer changes `spec` and this runs again.
    if (exact || !specIsCurrent(cut, spec)) return undefined;
    const leaving = new AbortController();
    const asked = latest.current;
    compile(asked, leaving.signal).then(
      (compiled) => !leaving.signal.aborted && setKnown({ id: asked.id, cut: asked.cut, compiled }),
      // Every word cut, or a helper that could not: the words' own times stand.
      () => {},
    );
    return () => leaving.abort();
  }, [enabled, applied, cut, spec, words, Boolean(exact), compile]);

  const seconds = video.probe?.seconds;
  const fps = known?.compiled.fps || video.probe?.fps;
  return useMemo(() => {
    if (!enabled || !cut || !words) return null;
    const ranges = exact ? exact.compiled.ranges : known?.id === video.id ? afterEdit(known.compiled.ranges, known.cut, cut, words) : keptByWords(cut, words, seconds);
    const laid = layOut(ranges, fps);
    return { laid, seconds: cutLength(laid), exact: Boolean(exact), compiled: exact?.compiled || null };
  }, [enabled, cut, words, exact, known, video.id, seconds, fps]);
}
