"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const PAUSE_MS = 1200;

/** Where a document's saving stands. */
export const SaveState = Object.freeze({ IDLE: "", SAVING: "saving", SAVED: "saved", NEWER: "newer", FAILED: "failed" });

/**
 * A document that saves itself: after a pause in the typing, when the person
 * leaves it, and before `flush()` resolves.
 *
 * Saves in one sitting are one version (backend service/artifact_store.py
 * `SITTING`): each names the one before it, which gives way. A version
 * somebody else wrote meanwhile is never overwritten unseen: the text stays
 * here and the state is `newer` until `keepMine()` puts it on top.
 *
 * `doc` is the stored version on screen, `{ id, version }`; one without an id
 * yet cannot be saved and is not asked to. `newest(id)` is the newest stored
 * one; `onSaved(row, text)` hears of each save.
 */
export function useAutosave({ doc, revise, newest, onSaved }) {
  const [state, show] = useState(SaveState.IDLE);
  const at = useRef(state);
  const setState = useCallback((next) => {
    at.current = next;
    show(next);
  }, []);
  const base = useRef({ id: doc.id, version: doc.version, mine: false });
  const text = useRef(null); // what is typed and not stored, or null
  const busy = useRef(null);
  const timer = useRef(0);
  const calls = useRef({});
  calls.current = { revise, newest, onSaved };

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (busy.current) await busy.current;
    const content = text.current;
    const { id, version, mine } = base.current;
    if (content == null || !content.trim() || !id) return;
    text.current = null;
    setState(SaveState.SAVING);
    busy.current = calls.current
      .revise(id, { content, expectedVersion: version, ...(mine ? { replaces: id } : {}) })
      .then(
        (row) => {
          base.current = { id: row.id, version: row.version, mine: true };
          if (text.current == null) setState(SaveState.SAVED);
          calls.current.onSaved?.(row, content);
        },
        (err) => {
          text.current ??= content;
          setState(err?.status === 409 ? SaveState.NEWER : SaveState.FAILED);
        },
      )
      .finally(() => { busy.current = null; });
    await busy.current;
  }, [setState]);

  const change = useCallback((content) => {
    text.current = content;
    clearTimeout(timer.current);
    // Held for an answer: saving again by itself would only be refused again.
    if (at.current === SaveState.NEWER) return;
    timer.current = setTimeout(flush, PAUSE_MS);
    setState(SaveState.IDLE);
  }, [flush, setState]);

  /** The person's text as the version after the newer one. */
  const keepMine = useCallback(async () => {
    const row = await calls.current.newest(base.current.id).catch(() => null);
    if (row) base.current = { id: row.id, version: row.version, mine: false };
    await flush();
  }, [flush]);

  /** Take `next` as what is on screen, unless something typed is waiting or
   *  it is this editor's own save coming back. True when it was taken. */
  const adopt = useCallback((next) => {
    if (next.id === base.current.id && next.version === base.current.version) return false;
    if (text.current != null || busy.current) return false;
    const same = next.version === base.current.version && !base.current.id;
    base.current = { id: next.id, version: next.version, mine: false };
    if (!same) setState(SaveState.IDLE);
    return !same;
  }, [setState]);

  /** Let go of what is typed, for the newer version. */
  const drop = useCallback(() => {
    clearTimeout(timer.current);
    text.current = null;
    setState(SaveState.IDLE);
  }, [setState]);

  useEffect(() => {
    const settle = () => (at.current === SaveState.NEWER ? undefined : flush());
    const leave = () => { if (document.hidden) settle(); };
    const ask = (e) => { if (text.current != null) e.preventDefault(); };
    document.addEventListener("visibilitychange", leave);
    window.addEventListener("beforeunload", ask);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      window.removeEventListener("beforeunload", ask);
      settle();
    };
  }, [flush]);

  return { state, change, flush, keepMine, adopt, drop };
}
