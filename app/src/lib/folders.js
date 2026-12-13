/**
 * Folders on the person's computer, attached to a chat (issue #603).
 *
 * The desktop shell owns every folder: it shows the system's own picker,
 * keeps a grant per folder in its data directory, and maps a grant id to the
 * real directory only when a file operation runs (`lib/deviceBridge.js`). This
 * page only ever holds `{ grant_id, name }`. It never sees a path, so it can
 * never send one, and the cloud stores the same two fields on the
 * conversation so a reopened chat (or a browser tab) can say which folders it
 * worked in.
 *
 * Gated on the shell's `attachedFolders` capability, never on
 * `isDesktopShell()` alone: a shell from before 0.8.0 has none of these
 * commands, and there the Folder menu simply is not offered.
 *
 * The list helpers at the bottom are pure, so the composer and the settings
 * card agree on what "recent" and "attached" mean, and the tests can hold
 * them without a shell.
 */

import { getShellInfo } from "./shell.js";

/** The backend's cap (`MAX_FOLDERS` in `backend/agents/core/device.py`). */
export const MAX_FOLDERS = 8;

/** How many recent folders the paperclip menu offers before it is a list. */
export const RECENT_SHOWN = 3;

function invoke(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/** Whether this window can attach folders at all: the desktop app, 0.8.0 or later. */
export async function foldersSupported(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.attachedFolders);
  } catch {
    return false;
  }
}

/** The system's folder picker. Resolves `{ grant_id, name }`, or null when cancelled. */
export async function pickFolder() {
  const grant = await invoke("folder_pick");
  return grant ? toFolder(grant) : null;
}

/**
 * The folder a project's recordings go into by themselves
 * (`Movies/duct/<project>`), made and granted if it was not. Null where the
 * shell is from before it, and then the person attaches one.
 */
export async function recordingsHome(project) {
  try {
    return (await invoke("folder_home", { project })) || null;
  } catch {
    return null;
  }
}

/** Every folder this computer has granted, most recently used first. */
export async function listGrants() {
  const grants = await invoke("folder_grants");
  return Array.isArray(grants) ? grants.map(toFolder).filter(Boolean) : [];
}

/** Forget a grant on this computer. Every chat that had it loses it at its next file call. */
export async function revokeGrant(grantId) {
  return Boolean(await invoke("folder_revoke", { grantId }));
}

// The shell's `GrantView` (`desktop/src-tauri/src/folders/grants.rs`), down to
// what the page may hold. `available` is false when the folder has since been
// moved or deleted; a recent folder that is gone is not offered.
function toFolder(raw) {
  const grantId = String(raw?.grant_id || "").trim();
  if (!grantId) return null;
  return {
    grant_id: grantId,
    name: String(raw?.name || "").trim() || grantId.slice(0, 8),
    available: raw?.available !== false,
    last_used: Number(raw?.last_used) || 0,
  };
}

// ---------------------------------------------------------------------------
// Pure list helpers
// ---------------------------------------------------------------------------

/** The folders a stored conversation was given (`conversation.meta.folders`). */
export function foldersFromMeta(meta) {
  const raw = meta?.folders;
  if (!Array.isArray(raw)) return [];
  return normalise(raw);
}

/** `folder` added to the chat's list, once, up to the backend's cap. */
export function withFolder(list, folder) {
  return normalise([...(list || []), folder]);
}

/** The chat's list without `grantId`. */
export function withoutFolder(list, grantId) {
  return (list || []).filter((f) => f.grant_id !== grantId);
}

/** What the folders route takes: a grant id and a name each, nothing more. */
export function folderBody(list) {
  return normalise(list).map(({ grant_id, name }) => ({ grant_id, name }));
}

/** The recent folders worth offering: still there, not already on this chat. */
export function recentFolders(grants, attached, limit = RECENT_SHOWN) {
  const on = new Set((attached || []).map((f) => f.grant_id));
  return (grants || []).filter((g) => g.available && !on.has(g.grant_id)).slice(0, limit);
}

/**
 * Whether a chat's folder can be worked in from here: a grant this computer
 * holds and can still find. `null` when nothing is known yet (a browser, or
 * the shell has not answered), so the chip shows no warning it cannot back.
 */
export function folderReachable(folder, grants) {
  if (!Array.isArray(grants)) return null;
  const grant = grants.find((g) => g.grant_id === folder.grant_id);
  return Boolean(grant?.available);
}

function normalise(list) {
  const seen = new Set();
  const out = [];
  for (const f of list) {
    const grantId = String(f?.grant_id || "").trim();
    if (!grantId || seen.has(grantId)) continue;
    seen.add(grantId);
    out.push({ grant_id: grantId, name: String(f?.name || "").trim() || grantId.slice(0, 8) });
    if (out.length >= MAX_FOLDERS) break;
  }
  return out;
}
