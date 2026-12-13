/**
 * Desktop self-update, driven from the web app.
 *
 * The shell owns the mechanism (`tauri-plugin-updater`); this module owns *when*
 * to ask and what the page does with the answer. It goes through `invoke`
 * rather than `@tauri-apps/plugin-updater` because the window loads a remote
 * origin, which cannot import the plugin's JS bindings — the same constraint
 * that shapes `providerKeys.js`.
 *
 * Gated on the `autoUpdate` capability, never on the shell version: builds
 * without the updater (the Mac App Store variant, where self-update is grounds
 * for rejection) report the flag false and never see the prompt.
 */

import { getShellInfo, isDesktopShell, isMac } from "./shell.js";

/** Give the sidecar and the first render the machine to themselves for a moment. */
const INITIAL_DELAY_MS = 20_000;
/** Long-running windows are normal for this app; re-check daily. */
const RECHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** Dismissing an update hides it until the next launch, per version. */
const DISMISSED_KEY = "duct_update_dismissed_version";

/**
 * Look for a newer release.
 *
 * Resolves to `{ version, currentVersion, notes, date }` or `null` — including
 * on failure. A missed update check is not something to interrupt anyone about;
 * the next one is a day away at most.
 */
export async function checkForUpdate() {
  if (!isDesktopShell()) return null;
  const shell = await getShellInfo();
  if (!shell?.capabilities?.autoUpdate) return null;
  try {
    return await window.__TAURI__.core.invoke("check_for_update");
  } catch {
    return null;
  }
}

// The releases that raised the oldest macOS Duct opens on. A shell from 0.10.0
// on reads the minimum from the release itself and never reports an update its
// Mac cannot open (`checked_macos` on what it answers). An older one reports
// every release, and installing 0.10.0 on macOS 12 would leave an app that does
// not start, so for those the page asks.
const MACOS_MINIMUMS = [{ from: [0, 10, 0], macos: 13 }];

const atLeast = (version, floor) => {
  const parts = String(version).split(".").map(Number);
  for (let i = 0; i < floor.length; i++) {
    if ((parts[i] || 0) !== floor[i]) return (parts[i] || 0) > floor[i];
  }
  return true;
};

/**
 * The macOS a person has to have for this update when nothing else has checked,
 * or null when there is nothing to ask.
 *
 * A webview cannot read the macOS version: WebKit reports 10.15.7 on all of
 * them. It can show it is new enough, because `URL.parse` came with Safari 18,
 * which no Mac on macOS 12 has. A Mac that does not have it may still be on 13
 * or later, so the answer there is a question, not a refusal.
 */
export function unverifiedMacos(update, { mac = isMac(), recentWebKit = typeof URL.parse === "function" } = {}) {
  if (!mac || recentWebKit || !update || update.checked_macos) return null;
  const raised = MACOS_MINIMUMS.filter(({ from }) => atLeast(update.version, from));
  return raised.length ? raised.at(-1).macos : null;
}

/**
 * Download, install, and relaunch into the new version.
 *
 * Does not resolve on success: the shell replaces the running process. Callers
 * should show progress until either this throws or the window goes away.
 */
export async function installUpdate() {
  await window.__TAURI__.core.invoke("install_update");
}

/** Whether this exact version was already dismissed in this install. */
export function isDismissed(version) {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === version;
  } catch {
    return false;
  }
}

/** Remember a dismissal so the same version does not nag on every check. */
export function dismiss(version) {
  try {
    window.localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // Private mode or blocked storage: the prompt reappears next check. Fine.
  }
}

export { INITIAL_DELAY_MS, RECHECK_INTERVAL_MS };
