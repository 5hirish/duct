"use client";

/**
 * The folders this computer has granted to Duct (issue #603), for the
 * Toolbox: the tiles, adding one from the system dialog, and Revoke.
 *
 * Grants live in the desktop shell, on this computer only (`lib/folders.js`).
 * `supported` is false in a browser and in a shell from before 0.8.0, and then
 * nothing here asks the shell anything. `grants` is null until the shell has
 * answered: unknown, never "none", so a failed read draws no empty state.
 * `known` turns true once both questions have an answer (or failed), so the
 * Toolbox can wait for them rather than draw folder tiles a beat late.
 */

import { useCallback, useEffect, useState } from "react";
import { foldersSupported, listGrants, pickFolder, revokeGrant } from "../lib/folders";

export function useFolderGrants() {
  const [supported, setSupported] = useState(false);
  const [grants, setGrants] = useState(null);
  const [error, setError] = useState("");
  const [known, setKnown] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setGrants(await listGrants());
    } catch {
      setGrants(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    foldersSupported()
      .then(async (ok) => {
        if (!alive) return;
        setSupported(ok);
        if (ok) await refresh();
      })
      .catch(() => {})
      .finally(() => alive && setKnown(true));
    return () => {
      alive = false;
    };
  }, [refresh]);

  // A folder granted here is one click away under Recent folders in every
  // chat's paperclip; it is attached to no chat until someone does that.
  const add = useCallback(async () => {
    setError("");
    try {
      const folder = await pickFolder();
      if (folder) await refresh();
      return folder;
    } catch {
      setError("pick_failed");
      return null;
    }
  }, [refresh]);

  const revoke = useCallback(
    async (grantId) => {
      setError("");
      try {
        await revokeGrant(grantId);
        await refresh();
        return true;
      } catch {
        setError("revoke_failed");
        return false;
      }
    },
    [refresh],
  );

  return { supported, grants, known, error, add, revoke, refresh };
}

export default useFolderGrants;
