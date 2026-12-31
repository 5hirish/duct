"use client";

// This computer's models, kept current for a screen that offers to set one
// up: what the shell holds, how long a download has left, and the two presses
// (set up, stop). One hook for every screen that shows a download, so the
// editor's card, the Your AI page and a job's page count and say the same
// thing, and a download started on one is seen running on the others.

import { useCallback, useEffect, useRef, useState } from "react";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import {
  JOB_EDGES,
  JOB_TRANSCRIPTS,
  LOCAL_PREFS_CHANGED,
  LocalState,
  loadLocalPrefs,
  sampled,
  secondsLeft,
  setUpLocalModel,
  speechSetUp,
  stopLocalModel,
  watchLocalModels,
} from "@/lib/localModels";

// The samples of a set-up in two parts are kept apart from either part's own.
const WHOLE = "set-up";

/**
 * @param screen   where this is, for the count: "editor" | "your-ai".
 * @param enabled  false leaves the shell alone (a screen with nothing to offer).
 * @param onReady  `(model)` once, when a download this screen watched finishes. A set-up in
 *                 two parts is finished when its second part is: the first says nothing.
 * @param watch, start, halt  the watcher and the two presses, injectable for `/preview`.
 * @returns `{ local, prefs, leftOf(id), setUp(model), stop(model), refresh() }`.
 *          `leftOf` of the transcript model's id is the whole set-up's time left while its two parts arrive as one.
 *          `local` is the shell's answer, null where this computer runs no
 *          model, undefined until the first answer.
 */
export function useLocalModels({ screen, enabled = true, onReady, watch = watchLocalModels, start = setUpLocalModel, halt = stopLocalModel } = {}) {
  const [local, setLocal] = useState(undefined);
  const [prefs, setPrefs] = useState({ use: {}, fallback: {} });
  const [left, setLeft] = useState({});
  const watcher = useRef(null);
  // What each model was doing at the last answer, and since when: a download
  // seen running and then ready is one that finished while she watched.
  const seen = useRef({});
  const samples = useRef({});
  const ready = useRef(onReady);
  ready.current = onReady;

  useEffect(() => {
    setPrefs(loadLocalPrefs());
    const sync = (event) => setPrefs(event.detail || loadLocalPrefs());
    window.addEventListener(LOCAL_PREFS_CHANGED, sync);
    return () => window.removeEventListener(LOCAL_PREFS_CHANGED, sync);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const hear = (answer) => {
      const now = Date.now();
      const nextLeft = {};
      // The model that finds word edges is arriving behind the transcript model, as one set-up.
      const following = (answer?.models ?? []).some((model) => model.job === JOB_EDGES && model.chained && model.state === LocalState.DOWNLOADING);
      for (const model of answer?.models ?? []) {
        const before = seen.current[model.id];
        if (model.state === LocalState.DOWNLOADING) {
          samples.current[model.id] = sampled(samples.current[model.id], now, model.doneBytes);
          nextLeft[model.id] = secondsLeft(samples.current[model.id], model.bytes);
        } else {
          delete samples.current[model.id];
        }
        if (before?.state === LocalState.DOWNLOADING && model.state !== LocalState.DOWNLOADING) {
          const took = Math.round((now - before.since) / 1000);
          if (model.state === LocalState.READY) {
            trackEvent(AnalyticsEvent.LocalModelSetUpFinished, { [AnalyticsParam.Model]: model.id, [AnalyticsParam.Screen]: screen, [AnalyticsParam.Took]: took });
            // Half of what she pressed for is not "ready": the other half says it.
            if (!(model.job === JOB_TRANSCRIPTS && following)) ready.current?.(model);
          } else if (model.state === LocalState.FAILED) {
            trackEvent(AnalyticsEvent.LocalModelSetUpFailed, { [AnalyticsParam.Model]: model.id, [AnalyticsParam.Screen]: screen, [AnalyticsParam.Code]: model.error || "failed" });
          }
        }
        seen.current[model.id] = { state: model.state, since: before?.state === model.state ? before.since : now };
      }
      // Two parts arriving as one are timed as one: by either part alone the
      // time left would drop to nothing at the first and start again.
      const whole = speechSetUp(answer);
      if (whole?.parts && whole.state === LocalState.DOWNLOADING) {
        samples.current[WHOLE] = sampled(samples.current[WHOLE], now, whole.doneBytes);
        nextLeft[whole.id] = secondsLeft(samples.current[WHOLE], whole.bytes);
      } else {
        delete samples.current[WHOLE];
      }
      setLeft(nextLeft);
      setLocal(answer);
    };
    watcher.current = watch(hear);
    return () => watcher.current?.stop();
  }, [enabled, screen, watch]);

  const refresh = useCallback(() => watcher.current?.refresh(), []);

  /** Start or resume a download as her choice of this computer. Resolves the shell's `{ ok, code }`. */
  const setUp = useCallback(async (model) => {
    trackEvent(AnalyticsEvent.LocalModelSetUpStarted, { [AnalyticsParam.Model]: model.id, [AnalyticsParam.Screen]: screen });
    const answer = await start(model);
    if (!answer.ok) trackEvent(AnalyticsEvent.LocalModelSetUpFailed, { [AnalyticsParam.Model]: model.id, [AnalyticsParam.Screen]: screen, [AnalyticsParam.Code]: answer.code });
    watcher.current?.refresh();
    return answer;
  }, [screen, start]);

  const stop = useCallback(async (model) => {
    const answer = await halt(model);
    if (answer.ok) trackEvent(AnalyticsEvent.LocalModelSetUpStopped, { [AnalyticsParam.Model]: model.id, [AnalyticsParam.Screen]: screen });
    watcher.current?.refresh();
    return answer;
  }, [screen, halt]);

  const leftOf = useCallback((id) => left[id] ?? null, [left]);

  return { local, prefs, leftOf, setUp, stop, refresh };
}

export default useLocalModels;
