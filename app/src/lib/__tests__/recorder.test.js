import { describe, expect, it } from "vitest";
import {
  Access, AccessState, RecordPhase, SoundFrom, SourceKind, Track, firstKind, needsAccess, recorderSupported, requestTracks, shellRecorder,
  startRequest, startingTracks,
} from "../recorder.js";
import { ALL_ALLOWED, FIRST_TIME, RECORDER_DEVICES, RECORDER_SOURCES, standInRecorder } from "../__fixtures__/recorder.mjs";

const safari = RECORDER_SOURCES[SourceKind.WINDOW][0];
const screen = RECORDER_SOURCES[SourceKind.SCREEN][0];
const allOn = startingTracks(RECORDER_DEVICES);

describe("needsAccess", () => {
  it("waits on the screen alone: clicks, camera and mic are optional", () => {
    expect(needsAccess(FIRST_TIME)).toBe(true);
    expect(needsAccess({ ...ALL_ALLOWED, [Access.INPUT]: AccessState.DENIED, [Access.CAMERA]: AccessState.NOT_YET })).toBe(false);
  });

  it("treats an unknown answer as not allowed", () => {
    expect(needsAccess(null)).toBe(true);
    expect(needsAccess({})).toBe(true);
  });
});

describe("startingTracks", () => {
  it("starts with every track on and the first device", () => {
    expect(allOn).toMatchObject({ camera: true, cameraId: "cam-built-in", mic: true, micId: "mic-built-in", sound: true, soundFrom: SoundFrom.ALL, preview: true });
  });

  it("keeps what was chosen last time, where that device is still here", () => {
    const saved = { camera: false, cameraId: "cam-iphone", micId: "mic-usb", soundFrom: SoundFrom.SOURCE, preview: false };
    expect(startingTracks(RECORDER_DEVICES, saved)).toMatchObject({ camera: false, cameraId: "cam-iphone", micId: "mic-usb", soundFrom: SoundFrom.SOURCE, preview: false });
  });

  it("falls back to the first device when the remembered one is gone", () => {
    expect(startingTracks(RECORDER_DEVICES, { micId: "mic-unplugged" }).micId).toBe("mic-built-in");
  });

  it("turns a track off when there is no device for it", () => {
    expect(startingTracks({ camera: [], mic: [] })).toMatchObject({ camera: false, cameraId: null, mic: false, micId: null, sound: true });
  });
});

describe("startRequest", () => {
  it("sends ids and switches, never a path", () => {
    const request = startRequest({ source: safari, kind: SourceKind.WINDOW, tracks: allOn, trim: true, grantId: "g1" });
    expect(request).toEqual({
      source: safari.id, kind: SourceKind.WINDOW, grantId: "g1", camera: "cam-built-in", preview: true, mic: "mic-built-in", sound: SoundFrom.ALL, trim: true,
    });
  });

  it("records one app's sound only for a window or an app", () => {
    const tracks = { ...allOn, soundFrom: SoundFrom.SOURCE };
    expect(startRequest({ source: safari, kind: SourceKind.WINDOW, tracks, grantId: "g1" }).sound).toBe(SoundFrom.SOURCE);
    expect(startRequest({ source: screen, kind: SourceKind.SCREEN, tracks, grantId: "g1" }).sound).toBe(SoundFrom.ALL);
  });

  it("trims a browser's tabs only where the shell offered it", () => {
    expect(startRequest({ source: screen, kind: SourceKind.SCREEN, tracks: allOn, trim: true, grantId: "g1" }).trim).toBe(false);
  });

  it("sends a track that is off as null, and no camera bubble without a camera", () => {
    const request = startRequest({ source: screen, kind: SourceKind.SCREEN, tracks: { ...allOn, camera: false, mic: false, sound: false }, grantId: "g1" });
    expect(request).toMatchObject({ camera: null, preview: false, mic: null, sound: null });
    expect(requestTracks(request)).toEqual([Track.SCREEN]);
  });
});

describe("firstKind", () => {
  it("opens on Screen, and on Window when no screen was listed", () => {
    expect(firstKind(RECORDER_SOURCES)).toBe(SourceKind.SCREEN);
    expect(firstKind({ [SourceKind.WINDOW]: [safari] })).toBe(SourceKind.WINDOW);
  });
});

describe("recorderSupported", () => {
  it("asks the shell's capability, never just whether it is the desktop app", async () => {
    expect(await recorderSupported(async () => ({ capabilities: { recorder: true } }))).toBe(true);
    expect(await recorderSupported(async () => ({ capabilities: { editorStudio: true } }))).toBe(false);
    expect(await recorderSupported(async () => null)).toBe(false);
    expect(await recorderSupported(async () => { throw new Error("old shell"); })).toBe(false);
  });
});

describe("shellRecorder", () => {
  it("is one command per call, with the request passed whole", async () => {
    const calls = [];
    const recorder = shellRecorder(async (command, args) => calls.push([command, args]));
    await recorder.start({ source: "w1" });
    await recorder.allow(Access.SCREEN);
    expect(calls).toEqual([["recorder_start", { request: { source: "w1" } }], ["recorder_allow", { kind: Access.SCREEN }]]);
  });
});

describe("the stand-in keeps the contract", () => {
  it("records, saves into the folder it was given, and names its tracks", async () => {
    const recorder = standInRecorder();
    const request = startRequest({ source: screen, kind: SourceKind.SCREEN, tracks: { ...allOn, camera: false }, grantId: "g1" });
    await recorder.start(request);
    expect((await recorder.status()).phase).toBe(RecordPhase.RECORDING);
    await recorder.stop();
    const { phase, file } = await recorder.status();
    expect(phase).toBe(RecordPhase.SAVED);
    expect(file).toMatchObject({ grantId: "g1", tracks: [Track.SCREEN, Track.MIC, Track.SOUND] });
  });

  it("fails a start with a code the page has words for", async () => {
    const recorder = standInRecorder({ failWith: "no_space" });
    await expect(recorder.start({})).rejects.toMatchObject({ code: "no_space" });
  });
});
