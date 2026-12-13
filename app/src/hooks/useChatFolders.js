"use client";

/**
 * The folders on one chat (issue #603): what the composer's chips show, what
 * the paperclip menu offers, and the one write that changes them.
 *
 * A workspace that runs an agent with attached folders (Insights and Content Studio) calls
 * this once and hands the result to `AgentChat` as `folders`. Every change is
 * a PUT of the whole list (`setSessionFolders`); the backend answers with the
 * list it mounted, and that answer is what the chips show, so the composer
 * can never claim a folder the agent cannot reach.
 *
 * `seed(meta)` takes the stored conversation's `meta` when a thread reopens.
 * The backend restores the same list onto the new session itself, so seeding
 * writes nothing.
 *
 * In a browser `supported` stays false: the chips still show which folders
 * the chat worked in, without a ×, and the menu offers no Folder item.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { setSessionFolders } from "../lib/api";
import { AnalyticsEvent, trackEvent } from "../lib/analytics";
import {
  MAX_FOLDERS,
  folderBody,
  foldersFromMeta,
  foldersSupported,
  listGrants,
  pickFolder,
  withFolder,
  withoutFolder,
} from "../lib/folders";

export function useChatFolders({ agentType, sessionId }) {
  const [attached, setAttached] = useState([]);
  const [supported, setSupported] = useState(false);
  // null until the shell has answered: `folderReachable` reads null as "not
  // known", so a chip warns only about a folder this computer really lacks.
  const [grants, setGrants] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attachedRef = useRef(attached);
  attachedRef.current = attached;

  useEffect(() => {
    let alive = true;
    foldersSupported().then((ok) => {
      if (alive) setSupported(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const refreshGrants = useCallback(async () => {
    if (!supported) return;
    try {
      setGrants(await listGrants());
    } catch {
      // Unknown, not empty: an empty list would mark every chip as not on
      // this computer because the shell failed to answer once.
      setGrants(null);
    }
  }, [supported]);

  useEffect(() => {
    refreshGrants();
  }, [refreshGrants]);

  const save = useCallback(
    async (next) => {
      if (!sessionId) return false;
      setBusy(true);
      setError("");
      try {
        const res = await setSessionFolders(agentType, sessionId, folderBody(next));
        setAttached(folderBody(res?.folders || next));
        // Mounted now, but not kept on the conversation: say so, because a
        // reopened chat would come back without them.
        if (res?.saved === false) setError("not_kept");
        return true;
      } catch {
        setError("save_failed");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [agentType, sessionId],
  );

  const attach = useCallback(
    async (folder, source = "recent") => {
      const current = attachedRef.current;
      if (current.some((f) => f.grant_id === folder.grant_id)) return;
      if (current.length >= MAX_FOLDERS) {
        setError("too_many");
        return;
      }
      if (await save(withFolder(current, folder))) {
        trackEvent(AnalyticsEvent.FolderAttached, { source, agent_type: agentType });
      }
    },
    [agentType, save],
  );

  const pick = useCallback(async () => {
    setError("");
    let folder = null;
    try {
      folder = await pickFolder();
    } catch {
      setError("pick_failed");
      return;
    }
    if (!folder) return; // cancelled in the system dialog
    await attach(folder, "picker");
    refreshGrants();
  }, [attach, refreshGrants]);

  // A new session for this chat (Retry opens one, and on a fresh question a
  // new conversation with it) starts without the folders the chips show, so
  // the list goes to it. A resumed session already has them; the PUT is the
  // same list again.
  useEffect(() => {
    if (sessionId && attachedRef.current.length) save(attachedRef.current);
  }, [sessionId, save]);

  const remove = useCallback(
    (grantId) => save(withoutFolder(attachedRef.current, grantId)),
    [save],
  );

  const seed = useCallback((meta) => {
    setAttached(foldersFromMeta(meta));
  }, []);

  return {
    attached,
    supported,
    grants,
    busy,
    error,
    // The menu is only worth opening once there is a session to attach to.
    canAttach: supported && Boolean(sessionId) && !busy,
    // An × with no session to tell would do nothing.
    canRemove: supported && Boolean(sessionId) && !busy,
    attach,
    pick,
    remove,
    seed,
    refreshGrants,
  };
}

export default useChatFolders;
