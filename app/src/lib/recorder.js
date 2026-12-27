/**
 * Recording in Duct (#701): what the page asks a recorder, and what it hears.
 *
 * The recorder is the desktop shell, on macOS 15 or later, on Apple's
 * ScreenCaptureKit. What to record is chosen in Apple's own picker, which the
 * shell opens: there the choice is the permission, so Duct never asks for
 * Screen Recording and never lists a person's windows itself (a test on a
 * real Mac decided it; the findings are on #701). The page never names a file
 * or a program: it holds the id the shell gave the pick, turns tracks on or
 * off, and names the folder grant the recording goes into. The shell draws
 * the stop bar, which a page cannot hide, and records nothing a person did
 * not start with Record.
 *
 * The click track is clicks only: where and when, for zooms. The shell asks
 * macOS for mouse-downs and for nothing from the keyboard, so what a person
 * types never reaches Duct. The set-up screen says so; keep it true.
 *
 * Gated on the shell's `recorder` capability (0.10.0, on macOS 15 or later):
 * without it Record is not shown. /preview drives these screens with the
 * stand-in in `__fixtures__/recorder.mjs`, which keeps this contract.
 *
 * Any other recorder still works without any of this: a file that lands in
 * an attached folder is offered on /editor (`newTake` in `lib/editor.js`).
 */

import { getShellInfo } from "./shell.js";

/** What the recorder needs the computer's permission for. None of them stops a recording. */
export const Access = Object.freeze({
  // Where a person clicks, for zooms (macOS: Input Monitoring). Switched on in
  // System Settings, and macOS may restart Duct, so it is never asked unprompted.
  INPUT: "input",
  CAMERA: "camera",
  MIC: "mic",
});

/** Where a permission stands. Not yet: macOS asks in place. Denied: the switch is in System Settings. `allow` does whichever applies. */
export const AccessState = Object.freeze({
  ALLOWED: "allowed",
  NOT_YET: "not_yet",
  DENIED: "denied",
});

/** What a person can pick to record, in Apple's picker. */
export const SourceKind = Object.freeze({
  SCREEN: "screen",
  WINDOW: "window",
  APP: "app",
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

/**
 * The keys that work from any app while a recording runs, as the shell names
 * them (`BAR_KEYS` in desktop/src-tauri/src/recorder/mod.rs; keep the two
 * the same). The bar on the Mac lists them too.
 */
export const RecordKey = Object.freeze({
  STOP: "stop",
  AGAIN: "again",
  SHRINK: "shrink",
  MARK: "mark",
  MUTE: "mute",
  PAUSE: "pause",
});

/** What is pressed for each. */
export const KEY_CAPS = Object.freeze({
  [RecordKey.STOP]: "⌘⇧2",
  [RecordKey.AGAIN]: "⌥⇧R",
  [RecordKey.SHRINK]: "⌥⇧H",
  [RecordKey.MARK]: "⌥⇧F",
  [RecordKey.MUTE]: "⌥⇧M",
  [RecordKey.PAUSE]: "⌥⇧P",
});

/**
 * The keys this shell answers to, from `access()`. A shell from before the
 * bar had a menu (0.11.0 and older) names none, and has Stop's alone.
 */
export function recordKeys(access) {
  const named = Array.isArray(access?.keys) ? access.keys.filter((key) => KEY_CAPS[key]) : [];
  return named.length ? named : [RecordKey.STOP];
}

/**
 * How a recording ended when nobody pressed Stop on the page, read from two
 * answers a second apart: "discarded" when it was recording and is now idle
 * (the bar's Discard), "restarted" when its clock went back (the bar's Start
 * again, which to the page is one recording that goes on). Null otherwise.
 */
export function endedOnTheBar(before, after) {
  if (before?.phase !== RecordPhase.RECORDING) return null;
  if (after?.phase === RecordPhase.IDLE) return "discarded";
  // A second of slack: two answers can come back out of step.
  if (after?.phase === RecordPhase.RECORDING && Number(after.seconds) + 1 < Number(before.seconds)) return "restarted";
  return null;
}

/** Why a recording did not start or stopped early; any other is `failed`. */
export const RecordCode = Object.freeze({
  // Stop pressed while the bar was still counting down: the person's own
  // choice, so it is never shown as a failure. Nothing was kept.
  CANCELLED: "cancelled",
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
 * argument (a pick it holds, a device id it listed, a grant it holds).
 *
 *   access()            → { input, camera, mic }: `AccessState` each, and `keys`: the
 *                         `RecordKey`s this shell answers to (`recordKeys` reads it)
 *   allow(kind)         → asks macOS in place, or opens the right pane of System Settings
 *   pick()              → opens Apple's picker; `{ id, kind, name, detail?, image?, canTrim? }`
 *                         once the person chose (`kind` a `SourceKind`), null if they closed it.
 *                         The shell keeps the pick under that id until the next one
 *   devices()           → { camera: [...], mic: [...] }, each `{ id, name, detail? }`
 *   level(mic)          → 0..1, the mic's level now, for the meter
 *   start(request)      → resolves once recording, or throws `{ code }`
 *   stop()              → resolves once the shell has the files
 *   status()            → { phase, seconds?, paused?, file?, code? }. `seconds` is how much
 *                         is recorded, so it stands still while a take is paused. A saved
 *                         `file` says how many moments were marked in it (`marks`), how
 *                         many times the mic was muted (`mutes`), how many times the
 *                         take was paused (`pauses`) and how many times the computer's
 *                         sound and the camera were switched (`soundSwitches`,
 *                         `cameraSwitches`), on a shell that has those keys
 *   reveal(grantId, path) → shows the file in Finder
 */
export function shellRecorder(invoke = tauri) {
  return {
    access: () => invoke("recorder_access"),
    allow: (kind) => invoke("recorder_allow", { kind }),
    pick: () => invoke("recorder_pick"),
    devices: () => invoke("recorder_devices"),
    level: (mic) => invoke("recorder_level", { mic }),
    start: (request) => invoke("recorder_start", { request }),
    stop: () => invoke("recorder_stop"),
    status: () => invoke("recorder_status"),
    reveal: (grantId, path) => invoke("recorder_reveal", { grantId, path }),
  };
}

/** Whether macOS lets Duct use this now. */
export function allowed(access, kind) {
  return access?.[kind] === AccessState.ALLOWED;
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
    mic: mics.length > 0 && saved.mic !== false,
    micId: pick(mics, saved.micId),
    sound: saved.sound !== false,
    clicks: saved.clicks !== false,
  };
}

/**
 * The tracks that will really record: what the person switched on, less what
 * macOS has not allowed. A pill shows this, so a mic macOS blocks never looks on.
 */
export function liveTracks(tracks, access) {
  return {
    ...tracks,
    camera: Boolean(tracks.camera && allowed(access, Access.CAMERA)),
    mic: Boolean(tracks.mic && allowed(access, Access.MIC)),
    clicks: Boolean(tracks.clicks && allowed(access, Access.INPUT)),
  };
}

/**
 * What to ask macOS for as the set-up opens: the mic, then the camera, where
 * the track is wanted and macOS has never asked. Each is one prompt in place.
 * A denied one waits for a press (its switch is in System Settings), and so
 * do clicks.
 */
export function toAsk(tracks, access) {
  return [
    [Access.MIC, tracks?.mic],
    [Access.CAMERA, tracks?.camera],
  ]
    .filter(([kind, wanted]) => wanted && access?.[kind] === AccessState.NOT_YET)
    .map(([kind]) => kind);
}

/**
 * Whether a pick carries only its own app's sound. A screen carries all the
 * Mac plays; a window or an app carries its own and nothing else, which is
 * how Apple's capture works and not a setting.
 */
export function soundIsNarrow(source) {
  return Boolean(source) && source.kind !== SourceKind.SCREEN;
}

/**
 * What `start` is sent: the pick's id and switches, never a path. `tracks`
 * are the live ones (`liveTracks`), so nothing macOS blocks is asked for.
 */
export function startRequest({ source, tracks, trim, grantId }) {
  return {
    source: source.id,
    kind: source.kind,
    grantId,
    camera: tracks.camera ? tracks.cameraId : null,
    mic: tracks.mic ? tracks.micId : null,
    sound: Boolean(tracks.sound),
    clicks: Boolean(tracks.clicks),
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
    request.clicks && Track.CLICKS,
  ].filter(Boolean);
}
