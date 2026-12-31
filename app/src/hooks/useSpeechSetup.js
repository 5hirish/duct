"use client";

// Where a recording's transcript would be made, kept current, with this
// computer's set-up beside it: the editor's card and its "add a video" dialog
// both ask "can the words be found?" and, where the answer is "after a
// download", run that download in place.
//
// The plan is asked again whenever its answer could have changed: a download
// finished, she chose a place, or she came back to the window (from Your AI,
// where she may have added a key). Asked once, a card would go on offering a
// set-up that is already done.

import { useCallback, useEffect, useState } from "react";
import { speechPlan } from "@/lib/editorSpeech";
import { edgesToGet, speechSetUp } from "@/lib/localModels";
import { useLocalModels } from "./useLocalModels";

/**
 * @param enabled     false while there is nothing to ask (a browser, a recording already cut).
 * @param askSpeech   `speechPlan`, injectable for `/preview`.
 * @param localWith   `{ watch, start, halt }` in place of the shell's (`useLocalModels`), for `/preview`.
 * @returns `{ speech, setup, checkAgain }`. `speech` is the plan, null until
 *          it is in. `setup` is null where this computer has no transcript
 *          model to offer, else `{ model, left, justReady, refused, onSetUp, onStop, edges }`.
 *          `model` is the set-up as one row (`speechSetUp`). `edges` is `{ model, left }` when
 *          her transcripts work here and the model that finds word edges is still to get, else null.
 */
export function useSpeechSetup({ enabled = true, askSpeech = speechPlan, localWith = {}, screen = "editor" } = {}) {
  const [speech, setSpeech] = useState(null);
  const [asked, setAsked] = useState(0);
  const [justReady, setJustReady] = useState(false);
  const [refused, setRefused] = useState("");
  const checkAgain = useCallback(() => setAsked((count) => count + 1), []);
  const whenReady = useCallback(() => {
    setJustReady(true);
    checkAgain();
  }, [checkAgain]);
  const { local, prefs, leftOf, setUp, stop } = useLocalModels({ screen, enabled, onReady: whenReady, ...localWith });

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    askSpeech().then((plan) => alive && setSpeech(plan), () => alive && setSpeech(null));
    return () => {
      alive = false;
    };
    // `prefs` is in the list on purpose: a choice made here or on Your AI changes the plan.
  }, [enabled, askSpeech, asked, prefs]);

  useEffect(() => {
    if (!enabled) return undefined;
    const back = () => {
      if (document.visibilityState === "visible") checkAgain();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [enabled, checkAgain]);

  // The set-up as the shell says it now; the plan's copy of it until the watcher's first answer.
  const model = speechSetUp(local) || (local === undefined ? speech?.local : null) || null;
  const more = edgesToGet(local);
  const onSetUp = useCallback(async (target) => {
    setRefused("");
    setJustReady(false);
    const answer = await setUp(target);
    if (!answer.ok) setRefused(answer.code || "failed");
    // The press is a choice of this computer, so the plan has changed.
    checkAgain();
  }, [setUp, checkAgain]);
  const onStop = useCallback(async (target) => {
    await stop(target);
    checkAgain();
  }, [stop, checkAgain]);

  return {
    speech,
    checkAgain,
    setup: model ? { model, left: leftOf(model.id), justReady, refused, onSetUp, onStop, edges: more ? { model: more, left: leftOf(more.id) } : null } : null,
  };
}

export default useSpeechSetup;
