// A stand-in for the desktop shell's recorder (#701), keeping the contract in
// lib/recorder.js, so /preview can walk every recorder screen before the
// native side exists: Maya records the tax pot again, on a Mac that has
// never let Duct record.
//
// Nothing here records. Used by the /preview scenes and the tests.

import { Access, AccessState, RecordKey, RecordPhase, SourceKind, requestTracks } from "../recorder.js";
import { EDITOR_FOLDER, editorFrame } from "./editorStory.mjs";

const svg = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">${body}</svg>`)}`;

// A deck's window, drawn small: enough to tell it from a browser's.
const SLIDES = svg(`<rect width="320" height="200" fill="#3a3a3a"/><rect x="70" y="30" width="230" height="140" rx="4" fill="#fff"/><rect x="96" y="70" width="120" height="18" rx="3" fill="#b8612a"/>`);

// What Apple's picker hands back, one of each kind. A real pick's picture is
// optional (the shell may have none), so the app's has none here.
export const RECORDER_PICKS = Object.freeze({
  [SourceKind.SCREEN]: { id: "pick-screen", kind: SourceKind.SCREEN, name: "Built-in Retina Display", detail: "3024 × 1964", image: editorFrame("takes/pricing-page-tour.mov") },
  [SourceKind.WINDOW]: { id: "pick-window", kind: SourceKind.WINDOW, name: "Safari", detail: "Envelopes", image: editorFrame("takes/tax-pot-walkthrough.mov"), canTrim: true },
  [SourceKind.APP]: { id: "pick-app", kind: SourceKind.APP, name: "Keynote", detail: "2 windows", image: SLIDES },
  bare: { id: "pick-bare", kind: SourceKind.APP, name: "Figma" },
  // A screen as the shell really hands it back: no name, the size as its detail.
  unnamed: { id: "pick-unnamed", kind: SourceKind.SCREEN, detail: "3024 × 1964" },
  long: { id: "pick-long", kind: SourceKind.WINDOW, name: "Google Chrome", detail: "Quarterly envelope planning for freelancers and small studios, draft 14 (shared with Maya)", canTrim: true },
});

export const RECORDER_DEVICES = Object.freeze({
  camera: [
    { id: "cam-built-in", name: "FaceTime HD Camera", detail: "Built in" },
    { id: "cam-iphone", name: "iPhone camera", detail: "Continuity" },
  ],
  mic: [
    { id: "mic-built-in", name: "MacBook Pro Microphone", detail: "Built in" },
    { id: "mic-usb", name: "USB microphone", detail: "USB" },
  ],
});

export const ALL_ALLOWED = Object.freeze({ [Access.INPUT]: AccessState.ALLOWED, [Access.CAMERA]: AccessState.ALLOWED, [Access.MIC]: AccessState.ALLOWED });
// A Mac where Duct has never recorded: macOS has not been asked for anything.
export const FIRST_TIME = Object.freeze({ [Access.INPUT]: AccessState.NOT_YET, [Access.CAMERA]: AccessState.NOT_YET, [Access.MIC]: AccessState.NOT_YET });
// Someone who pressed Don't Allow on the mic once, and never switched clicks on.
export const MIC_DENIED = Object.freeze({ ...ALL_ALLOWED, [Access.MIC]: AccessState.DENIED, [Access.INPUT]: AccessState.NOT_YET });

// Where the saved recording lands, in the attached folder.
export const RECORDED_PATH = "takes/tax-pot-setup.mov";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A recorder that answers like the shell. `access` is where the permissions
 * start; `allow` grants one at once, as if the person had said yes to macOS
 * (or switched it on in System Settings and come back). `pick` is what
 * Apple's picker hands back a moment after it opens: null for a person who
 * closed it. `failWith` makes the next start fail with that `RecordCode`.
 * `seconds` is how long the saved recording is.
 */
export function standInRecorder({ access = ALL_ALLOWED, devices = RECORDER_DEVICES, pick = RECORDER_PICKS[SourceKind.WINDOW], failWith = null, seconds = 768, path = RECORDED_PATH } = {}) {
  let granted = { ...access };
  let state = { phase: RecordPhase.IDLE };
  let request = null;
  let startedAt = 0;
  return {
    // With every key today's shell has; an older one names none.
    access: async () => ({ ...granted, keys: Object.values(RecordKey) }),
    allow: async (kind) => {
      await wait(300);
      granted = { ...granted, [kind]: AccessState.ALLOWED };
    },
    pick: async () => {
      await wait(500);
      return pick;
    },
    devices: async () => devices,
    // A voice talking: up and down, never flat.
    level: async () => 0.25 + Math.abs(Math.sin(Date.now() / 260)) * 0.6,
    start: async (asked) => {
      await wait(200);
      if (failWith) {
        const code = failWith;
        failWith = null;
        throw Object.assign(new Error(code), { code });
      }
      request = asked;
      startedAt = Date.now();
      state = { phase: RecordPhase.RECORDING };
    },
    stop: async () => {
      state = { phase: RecordPhase.SAVING };
      await wait(700);
      state = {
        phase: RecordPhase.SAVED,
        file: { grantId: request?.grantId || EDITOR_FOLDER.grant_id, path, seconds, tracks: requestTracks(request || {}), modified: Date.now() },
      };
    },
    status: async () => (state.phase === RecordPhase.RECORDING ? { ...state, seconds: (Date.now() - startedAt) / 1000 } : state),
    reveal: async () => {},
  };
}
