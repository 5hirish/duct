// A stand-in for the desktop shell's recorder (#701), keeping the contract in
// lib/recorder.js, so /preview can walk every recorder screen before the
// native side exists: Maya records the tax pot again, on a Mac that has
// never let Duct record.
//
// Nothing here records. Used by the /preview scenes and the tests.

import { Access, AccessState, RecordPhase, SourceKind, requestTracks } from "../recorder.js";
import { EDITOR_FOLDER, editorFrame } from "./editorStory.mjs";

const svg = (body) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">${body}</svg>`)}`;
const lines = (color, rows, x = 28) => rows.map((w, n) => `<rect x="${x}" y="${34 + n * 24}" width="${w}" height="10" rx="3" fill="${color}"/>`).join("");

// What each window looks like, drawn small: enough to tell one from another.
const PICTURES = Object.freeze({
  slides: svg(`<rect width="320" height="200" fill="#3a3a3a"/><rect x="70" y="30" width="230" height="140" rx="4" fill="#fff"/><rect x="96" y="70" width="120" height="18" rx="3" fill="#b8612a"/>`),
  notes: svg(`<rect width="320" height="200" fill="#fbf6e3"/>${lines("rgba(26,21,17,.18)", [150, 220, 190, 236, 120, 200])}`),
  terminal: svg(`<rect width="320" height="200" fill="#1a1511"/>${lines("#61c554", [90])}${lines("rgba(255,255,255,.4)", [0, 180, 140], 28)}`),
  pdf: svg(`<rect width="320" height="200" fill="#e9e9ec"/><rect x="100" y="16" width="120" height="168" rx="2" fill="#fff"/>${lines("#d9dde3", [80, 64, 72, 40, 70], 116)}`),
});

const SCREENS = [
  { id: "display-1", name: "Built-in Retina Display", detail: "3024 × 1964", image: editorFrame("takes/tax-pot-walkthrough.mov") },
  { id: "display-2", name: "Studio Display", detail: "5120 × 2880", image: editorFrame("takes/pricing-page-tour.mov") },
];

const WINDOWS = [
  { id: "w-safari", name: "Safari", detail: "Solo · Envelopes", image: editorFrame("takes/tax-pot-walkthrough.mov"), canTrim: true },
  { id: "w-keynote", name: "Keynote", detail: "Q1 review", image: PICTURES.slides },
  { id: "w-notes", name: "Notes", detail: "Demo script", image: PICTURES.notes },
  { id: "w-safari-2", name: "Safari", detail: "Solo · Pricing", image: editorFrame("takes/pricing-page-tour.mov"), canTrim: true },
  { id: "w-preview", name: "Preview", detail: "Invoice 0042.pdf", image: PICTURES.pdf },
  { id: "w-terminal", name: "Terminal", detail: "zsh", image: PICTURES.terminal },
];

const APPS = [
  { id: "a-safari", name: "Safari", detail: "2 windows", image: editorFrame("takes/tax-pot-walkthrough.mov") },
  { id: "a-keynote", name: "Keynote", detail: "1 window", image: PICTURES.slides },
  { id: "a-notes", name: "Notes", detail: "1 window", image: PICTURES.notes },
];

export const RECORDER_SOURCES = Object.freeze({ [SourceKind.SCREEN]: SCREENS, [SourceKind.WINDOW]: WINDOWS, [SourceKind.APP]: APPS });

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

export const ALL_ALLOWED = Object.freeze({ [Access.SCREEN]: AccessState.ALLOWED, [Access.INPUT]: AccessState.ALLOWED, [Access.CAMERA]: AccessState.ALLOWED, [Access.MIC]: AccessState.ALLOWED });
// A Mac that has never let Duct record: camera and mic already allowed, as the board draws it.
export const FIRST_TIME = Object.freeze({ ...ALL_ALLOWED, [Access.SCREEN]: AccessState.NOT_YET, [Access.INPUT]: AccessState.NOT_YET });

// Where the saved recording lands, in the attached folder.
export const RECORDED_PATH = "takes/tax-pot-setup.mov";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A recorder that answers like the shell. `access` is where the permissions
 * start; Turn on allows one at once, as if the person had switched it on in
 * System Settings and come back. `failWith` makes the next start fail with
 * that `RecordCode`. `seconds` is how long the saved recording is.
 */
export function standInRecorder({ access = ALL_ALLOWED, devices = RECORDER_DEVICES, sources = RECORDER_SOURCES, failWith = null, seconds = 768, path = RECORDED_PATH } = {}) {
  let granted = { ...access };
  let state = { phase: RecordPhase.IDLE };
  let request = null;
  let startedAt = 0;
  return {
    access: async () => ({ ...granted }),
    allow: async (kind) => {
      await wait(300);
      granted = { ...granted, [kind]: AccessState.ALLOWED };
    },
    sources: async () => {
      await wait(250);
      return sources;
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
