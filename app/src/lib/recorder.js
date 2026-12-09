/**
 * Recording in Duct (#701): what the page asks a recorder, and what it hears.
 *
 * The recorder is the desktop shell, on macOS 15 or later, on Apple's
 * ScreenCaptureKit. The page never names a file or a program: it picks a
 * source by the id the shell gave it, turns tracks on or off, and names the
 * folder grant the recording goes into. The shell draws the stop bar, which
 * a page cannot hide, and records nothing a person did not start with Record.
 *
 * Gated on the shell's `recorder` capability. No shell has it yet: until the
 * native side lands Record is not shown, and /preview drives these screens
 * with the stand-in in `__fixtures__/recorder.js`, which keeps this contract.
 *
 * Any other recorder still works without any of this: a file that lands in
 * an attached folder is offered on /editor (`newTake` in `lib/editor.js`).
 */

import { getShellInfo } from "./shell.js";

/** What the recorder needs the computer's permission for. */
export const Access = Object.freeze({
  SCREEN: "screen",
  // Clicks and typing, for zooms: optional, and recording works without it.
  INPUT: "input",
  CAMERA: "camera",
  MIC: "mic",
});

/** Where a permission stands. Not yet and denied both mean "Turn on"; the shell knows which pane to open. */
export const AccessState = Object.freeze({
  ALLOWED: "allowed",
  NOT_YET: "not_yet",
  DENIED: "denied",
});

/** What can be recorded, as the set-up dialog's three tabs. */
export const SourceKind = Object.freeze({
  SCREEN: "screen",
  WINDOW: "window",
  APP: "app",
});

/** Whose sound is recorded: everything the Mac plays, or only the picked window's app. */
export const SoundFrom = Object.freeze({
  ALL: "all",
  SOURCE: "source",
});

/** The files a recording is made of, in the order they are named. */
export const Track = Object.freeze({
  SCREEN: "screen",
  CAMERA: "camera",
  MIC: "mic",
  SOUND: "sound",
  CLICKS: "clicks",
});

/** Where a recording is (`recorder_status`). */
export const RecordPhase = Object.freeze({
  IDLE: "idle",
  RECORDING: "recording",
  SAVING: "saving",
  SAVED: "saved",
  FAILED: "failed",
});

/** Why a recording did not start or stopped early; any other is `failed`. */
export const RecordCode = Object.freeze({
  NO_ACCESS: "no_access",
  NO_SPACE: "no_space",
  SOURCE_GONE: "source_gone",
  REVOKED: "revoked",
  BUSY: "busy",
  FAILED: "failed",
});

function tauri(command, args) {
  return window.__TAURI__.core.invoke(command, args);
}

/** Whether this window can record: the desktop app, once its shell says so. */
export async function recorderSupported(shellInfo = getShellInfo) {
  try {
    const info = await shellInfo();
    return Boolean(info?.capabilities?.recorder);
  } catch {
    return false;
  }
}

/**
 * The shell's recorder. Every call is one command; the shell checks each
 * argument (a source id it listed, a device id it listed, a grant it holds).
 *
 *   access()            → { screen, input, camera, mic }: `AccessState` each
 *   allow(kind)         → asks macOS, or opens the right pane of System Settings
 *   sources()           → { screen: [...], window: [...], app: [...] },
 *                         each `{ id, name, detail?, image?, canTrim? }`
 *   devices()           → { camera: [...], mic: [...] }, each `{ id, name, detail? }`
 *   level(mic)          → 0..1, the mic's level now, for the meter
 *   start(request)      → resolves once recording, or throws `{ code }`
 *   stop()              → resolves once the shell has the files
 *   status()            → { phase, seconds?, file?, code? }
 *   reveal(grantId, path) → shows the file in Finder
 */
export function shellRecorder(invoke = tauri) {
  return {
    access: () => invoke("recorder_access"),
    allow: (kind) => invoke("recorder_allow", { kind }),
    sources: () => invoke("recorder_sources"),
    devices: () => invoke("recorder_devices"),
    level: (mic) => invoke("recorder_level", { mic }),
    start: (request) => invoke("recorder_start", { request }),
    stop: () => invoke("recorder_stop"),
    status: () => invoke("recorder_status"),
    reveal: (grantId, path) => invoke("recorder_reveal", { grantId, path }),
  };
}

/** True until macOS lets Duct record the screen: the one permission recording cannot do without. */
export function needsAccess(access) {
  return access?.[Access.SCREEN] !== AccessState.ALLOWED;
}

// ---------------------------------------------------------------------------
// The set-up: what to show and which tracks, remembered for next time
// ---------------------------------------------------------------------------

const SETUP_KEY = "duct:recorder-setup";

/** The tracks as the person left them last time, or every one on with the first device. */
export function rememberedTracks() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(SETUP_KEY) || "null");
    if (saved && typeof saved === "object") return saved;
  } catch {
    /* storage unavailable or not ours: start from the defaults */
  }
  return {};
}

export function rememberTracks(tracks) {
  try {
    window.localStorage.setItem(SETUP_KEY, JSON.stringify(tracks));
  } catch {
    /* storage unavailable: the defaults next time, which is harmless */
  }
}

/**
 * The tracks to start from: what was remembered, where that device is still
 * here; otherwise on, with the first device. A track with no device is off.
 */
export function startingTracks(devices, saved = {}) {
  const pick = (list, id) => (list || []).find((d) => d.id === id)?.id || list?.[0]?.id || null;
  const cameras = devices?.camera || [];
  const mics = devices?.mic || [];
  return {
    camera: cameras.length > 0 && saved.camera !== false,
    cameraId: pick(cameras, saved.cameraId),
    preview: saved.preview !== false,
    mic: mics.length > 0 && saved.mic !== false,
    micId: pick(mics, saved.micId),
    sound: saved.sound !== false,
    soundFrom: saved.soundFrom === SoundFrom.SOURCE ? SoundFrom.SOURCE : SoundFrom.ALL,
  };
}

/** The tab to open on: Screen, which every Mac has; Window if the shell listed none. */
export function firstKind(sources) {
  return (sources?.[SourceKind.SCREEN] || []).length > 0 ? SourceKind.SCREEN : SourceKind.WINDOW;
}

/**
 * What `start` is sent: ids the shell listed and switches, never a path.
 * "Only this app's sound" needs a window or an app to name; a whole screen
 * records everything.
 */
export function startRequest({ source, kind, tracks, trim, grantId }) {
  const fromSource = tracks.soundFrom === SoundFrom.SOURCE && kind !== SourceKind.SCREEN;
  return {
    source: source.id,
    kind,
    grantId,
    camera: tracks.camera ? tracks.cameraId : null,
    preview: Boolean(tracks.camera && tracks.preview),
    mic: tracks.mic ? tracks.micId : null,
    sound: tracks.sound ? (fromSource ? SoundFrom.SOURCE : SoundFrom.ALL) : null,
    trim: Boolean(trim && source.canTrim),
  };
}

/** The tracks a request records, in `Track` order: what the saved screen and the events name. */
export function requestTracks(request) {
  return [
    Track.SCREEN,
    request.camera && Track.CAMERA,
    request.mic && Track.MIC,
    request.sound && Track.SOUND,
  ].filter(Boolean);
}
