"use client";

// Where a recording made in Duct is (#701), for the page that started it.
//
// The shell records and draws the stop bar; this asks it once a second while
// a recording runs, so the page's Stop and clock agree with the bar on the
// Mac, and a recording stopped from the bar (or ⌘⇧2) while this window was
// hidden lands as saved when the person comes back to it.
//
// The events (started, completed, failed, and a take discarded or started
// again from the bar) are counted here, at the moment the shell says so,
// never at a click.

import { useCallback, useEffect, useRef, useState } from "react";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { RecordCode, RecordPhase, endedOnTheBar, requestTracks } from "@/lib/recorder";
import { pollWhileVisible } from "@/lib/visibility";

const POLL_MS = 1000;
const IDLE = Object.freeze({ phase: RecordPhase.IDLE });
const RUNNING = [RecordPhase.RECORDING, RecordPhase.SAVING];

function codeOf(value) {
  return Object.values(RecordCode).includes(value) ? value : RecordCode.FAILED;
}

/**
 * @param recorder  `shellRecorder()` or the stand-in; null where there is none.
 * @returns `{ phase, seconds, file, code, start(request), stop(), reset() }`.
 */
export function useRecorder(recorder) {
  const [state, setState] = useState(IDLE);
  // Between Stop and the shell's "saved", a late answer still saying
  // "recording" must not bring the Stop button back.
  const stopping = useRef(false);
  // The last answer, to tell what the bar's own buttons did since.
  const last = useRef(IDLE);
  const running = RUNNING.includes(state.phase);

  const read = useCallback(
    async ({ adopt = true } = {}) => {
      let status;
      try {
        status = await recorder.status();
      } catch {
        return; // the next tick asks again
      }
      const phase = Object.values(RecordPhase).includes(status?.phase) ? status.phase : RecordPhase.FAILED;
      if (!adopt && !RUNNING.includes(phase)) return;
      const onTheBar = stopping.current ? null : endedOnTheBar(last.current, { ...status, phase });
      last.current = { ...status, phase };
      if (onTheBar) trackEvent(onTheBar === "discarded" ? AnalyticsEvent.EditorRecordDiscarded : AnalyticsEvent.EditorRecordRestarted);
      if (stopping.current && phase === RecordPhase.RECORDING) return;
      if (!RUNNING.includes(phase)) stopping.current = false;
      setState(phase === RecordPhase.FAILED ? { phase, code: codeOf(status?.code), file: status?.file } : { ...status, phase });
    },
    [recorder],
  );

  // A recording already running when the page opened (the person went to
  // another screen and back) is picked up. One that ended before is not
  // offered again: it was offered when it ended, and it is on the shelf.
  useEffect(() => {
    if (recorder) read({ adopt: false });
  }, [recorder, read]);

  useEffect(() => {
    if (!recorder || !running) return undefined;
    return pollWhileVisible(read, POLL_MS);
  }, [recorder, running, read]);

  // Counted once each, when the shell says it happened.
  const tracks = useRef("");
  const counted = useRef(RecordPhase.IDLE);
  useEffect(() => {
    if (state.phase === counted.current) return;
    counted.current = state.phase;
    if (state.phase === RecordPhase.SAVED) {
      trackEvent(AnalyticsEvent.EditorRecordCompleted, {
        [AnalyticsParam.Tracks]: (state.file?.tracks || []).join(",") || tracks.current,
        [AnalyticsParam.Duration]: Math.round(Number(state.file?.seconds) || 0),
        [AnalyticsParam.Marks]: Number(state.file?.marks) || 0,
        [AnalyticsParam.Mutes]: Number(state.file?.mutes) || 0,
        [AnalyticsParam.Pauses]: Number(state.file?.pauses) || 0,
        [AnalyticsParam.SoundSwitches]: Number(state.file?.soundSwitches) || 0,
        [AnalyticsParam.CameraSwitches]: Number(state.file?.cameraSwitches) || 0,
      });
    } else if (state.phase === RecordPhase.FAILED) {
      trackEvent(AnalyticsEvent.EditorRecordFailed, { [AnalyticsParam.Code]: state.code });
    }
  }, [state]);

  const start = useCallback(
    async (request) => {
      stopping.current = false;
      try {
        await recorder.start(request);
      } catch (e) {
        const code = codeOf(e?.code);
        // Called off during the countdown: back to the set-up, as it was.
        setState(code === RecordCode.CANCELLED ? IDLE : { phase: RecordPhase.FAILED, code });
        return false;
      }
      tracks.current = requestTracks(request).join(",");
      trackEvent(AnalyticsEvent.EditorRecordStarted, { [AnalyticsParam.Tracks]: tracks.current, [AnalyticsParam.Kind]: request.kind });
      last.current = { phase: RecordPhase.RECORDING, seconds: 0 };
      setState({ phase: RecordPhase.RECORDING, seconds: 0 });
      return true;
    },
    [recorder],
  );

  const stop = useCallback(async () => {
    stopping.current = true;
    setState((s) => ({ ...s, phase: RecordPhase.SAVING }));
    try {
      await recorder.stop();
    } catch {
      /* the status says how it ended */
    }
    read();
  }, [recorder, read]);

  const reset = useCallback(() => {
    stopping.current = false;
    setState(IDLE);
  }, []);

  return { ...state, start, stop, reset };
}

export default useRecorder;
