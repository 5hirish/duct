"use client";

// The chat beside an app, as the app's page holds it (#981): the state
// `apps/[appId]/page.jsx` keeps between `AppBeside`, `AppChat` and the app's
// host (`AppPageContext`). It is here, and not in the page, so the `/preview`
// scenes drive the same one.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readOpen, typed, writeOpen } from "@/lib/appChat";

// The chat with nothing running in it.
const RESTING = { conversationId: "", working: false, needsYou: false, post: "", making: false };

/**
 * The chat beside the app, as the page holds it: whether it is open, what an
 * app or an example typed into it, and what it reports back.
 */
export function useChatBeside(appId, projectId) {
  const [open, setOpen] = useState(false);
  // The chat is mounted the first time it is opened and then stays, so
  // closing it never drops a conversation in the middle of a job.
  const [opened, setOpened] = useState(false);
  const [bring, setBring] = useState(0);
  const [asked, setAsked] = useState(null);
  const [fresh, setFresh] = useState(0);
  const [changed, setChanged] = useState(0);
  const [session, setSession] = useState(RESTING);
  // The way to stop the chat's turn, which the chat puts here while it is mounted.
  const stopper = useRef(null);

  // Read after mount: the server's markup has no storage to ask.
  useEffect(() => {
    if (!appId || !readOpen(appId)) return;
    setOpen(true);
    setOpened(true);
  }, [appId]);

  const show = useCallback(() => {
    setOpen(true);
    setOpened(true);
    setBring((n) => n + 1);
    if (appId) writeOpen(appId, true);
  }, [appId]);
  const toggle = useCallback(() => {
    if (open) {
      setOpen(false);
      if (appId) writeOpen(appId, false);
    } else show();
  }, [open, show, appId]);
  // Everything an app's request, or an example she pressed, can do: be typed.
  const type = useCallback((text) => {
    setAsked((previous) => typed(previous, text));
    show();
  }, [show]);
  const startNew = useCallback(() => {
    setAsked(null);
    setFresh((n) => n + 1);
    setSession(RESTING);
  }, []);
  const turnEnded = useCallback(() => setChanged((n) => n + 1), []);
  const stop = useCallback(() => stopper.current?.() ?? false, []);
  // What the app's host reads (AppView): a new object only when one of these moves.
  const { working, post } = session;
  const forApp = useMemo(() => ({ ask: type, changed, working: { on: working, post }, stop }), [type, changed, working, post, stop]);
  const onCanvas = session.conversationId
    ? `/canvas?${new URLSearchParams({ ...(projectId ? { project: projectId } : {}), c: session.conversationId })}`
    : "";
  return { open, opened, bring, asked, fresh, session, toggle, type, startNew, turnEnded, setSession, forApp, onCanvas, stopper };
}
