"use client";

/**
 * One recording from anywhere on this computer (issue #599): chosen in the
 * system's dialog, or dropped on the window. The desktop shell puts a copy in
 * the project's own folder, so a file in Downloads never means attaching
 * Downloads, and answers where it is (`lib/folders.js`).
 *
 * `canChoose` and `canDrop` are the shell's to say, each on its own: a desktop
 * app from before 0.11.0 has neither, and only a Mac can look up a drop.
 *
 * @param project  The project's name, for the folder the copy goes in.
 * @param onAdded  ({ grant, path }) => void, once it is there.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { addRecording, addingSupported } from "../lib/folders";

export function useAddRecording({ project, onAdded }) {
  const [can, setCan] = useState({ choose: false, drop: false });
  // A clone takes no time; a copy from a camera's card takes as long as it is big.
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef({});
  latest.current = { project, onAdded };
  const running = useRef(false);

  useEffect(() => {
    let alive = true;
    addingSupported().then((answer) => alive && setCan(answer));
    return () => {
      alive = false;
    };
  }, []);

  const add = useCallback(async (file) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const added = await addRecording(latest.current.project, file);
      if (added) latest.current.onAdded?.(added);
    } catch {
      setFailed(true);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  const choose = useCallback(() => add(), [add]);
  return { canChoose: can.choose, canDrop: can.drop, busy, failed, choose, drop: add, forget: useCallback(() => setFailed(false), []) };
}

export default useAddRecording;
