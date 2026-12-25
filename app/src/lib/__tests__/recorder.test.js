import { describe, expect, it } from "vitest";
import {
  Access, AccessState, KEY_CAPS, RecordKey, RecordPhase, SourceKind, Track, allowed, endedOnTheBar, liveTracks, recordKeys, recorderSupported, requestTracks,
  shellRecorder, soundIsNarrow, startRequest, startingTracks, toAsk,
} from "../recorder.js";
import { ALL_ALLOWED, FIRST_TIME, MIC_DENIED, RECORDER_DEVICES, RECORDER_PICKS, standInRecorder } from "../__fixtures__/recorder.mjs";

const safari = RECORDER_PICKS[SourceKind.WINDOW];
const screen = RECORDER_PICKS[SourceKind.SCREEN];
const allOn = startingTracks(RECORDER_DEVICES);

describe("allowed", () => {
  it("is true only for a permission macOS has granted", () => {
    expect(allowed(ALL_ALLOWED, Access.MIC)).toBe(true);
    expect(allowed(FIRST_TIME, Access.MIC)).toBe(false);
    expect(allowed(MIC_DENIED, Access.MIC)).toBe(false);
  });

  it("treats an unknown answer as not allowed", () => {
    expect(allowed(null, Access.MIC)).toBe(false);
    expect(allowed({}, Access.INPUT)).toBe(false);
  });
});

describe("startingTracks", () => {
  it("starts with every track on and the first device", () => {
    expect(allOn).toMatchObject({ camera: true, cameraId: "cam-built-in", mic: true, micId: "mic-built-in", sound: true, clicks: true });
  });

  it("keeps what was chosen last time, where that device is still here", () => {
    const saved = { camera: false, cameraId: "cam-iphone", micId: "mic-usb", clicks: false };
    expect(startingTracks(RECORDER_DEVICES, saved)).toMatchObject({ camera: false, cameraId: "cam-iphone", micId: "mic-usb", clicks: false });
  });

  it("falls back to the first device when the remembered one is gone", () => {
    expect(startingTracks(RECORDER_DEVICES, { micId: "mic-unplugged" }).micId).toBe("mic-built-in");
  });

  it("turns a track off when there is no device for it", () => {
    expect(startingTracks({ camera: [], mic: [] })).toMatchObject({ camera: false, cameraId: null, mic: false, micId: null, sound: true });
  });
});

describe("liveTracks", () => {
  it("shows a track on only where macOS allows it, and never touches the sound", () => {
    expect(liveTracks(allOn, FIRST_TIME)).toMatchObject({ camera: false, mic: false, clicks: false, sound: true });
    expect(liveTracks(allOn, MIC_DENIED)).toMatchObject({ camera: true, mic: false, clicks: false });
    expect(liveTracks(allOn, ALL_ALLOWED)).toMatchObject({ camera: true, mic: true, clicks: true });
  });

  it("keeps a track the person switched off off, whatever macOS allows", () => {
    expect(liveTracks({ ...allOn, mic: false, clicks: false }, ALL_ALLOWED)).toMatchObject({ mic: false, clicks: false });
  });

  it("keeps the chosen devices, so allowing later needs no second choice", () => {
    expect(liveTracks(allOn, FIRST_TIME)).toMatchObject({ cameraId: "cam-built-in", micId: "mic-built-in" });
  });
});

describe("toAsk", () => {
  it("asks for the mic, then the camera, the first time", () => {
    expect(toAsk(allOn, FIRST_TIME)).toEqual([Access.MIC, Access.CAMERA]);
  });

  it("never asks for clicks, whose switch is in System Settings", () => {
    expect(toAsk(allOn, FIRST_TIME)).not.toContain(Access.INPUT);
  });

  it("leaves a denied permission, and a track switched off, alone", () => {
    expect(toAsk(allOn, MIC_DENIED)).toEqual([]);
    expect(toAsk({ ...allOn, camera: false }, FIRST_TIME)).toEqual([Access.MIC]);
  });

  it("asks for nothing before the answers are in", () => {
    expect(toAsk(null, FIRST_TIME)).toEqual([]);
    expect(toAsk(allOn, null)).toEqual([]);
  });
});

describe("soundIsNarrow", () => {
  it("is the picked app's own sound for a window or an app, everything for a screen", () => {
    expect(soundIsNarrow(safari)).toBe(true);
    expect(soundIsNarrow(RECORDER_PICKS[SourceKind.APP])).toBe(true);
    expect(soundIsNarrow(screen)).toBe(false);
    expect(soundIsNarrow(null)).toBe(false);
  });
});

describe("startRequest", () => {
  it("sends the pick's id and switches, never a path", () => {
    const request = startRequest({ source: safari, tracks: allOn, trim: true, grantId: "g1" });
    expect(request).toEqual({
      source: safari.id, kind: SourceKind.WINDOW, grantId: "g1", camera: "cam-built-in", mic: "mic-built-in", sound: true, clicks: true, trim: true,
    });
  });

  it("trims a browser's tabs only where the shell offered it", () => {
    expect(startRequest({ source: screen, tracks: allOn, trim: true, grantId: "g1" }).trim).toBe(false);
  });

  it("sends a track that is off as off, the camera too", () => {
    const request = startRequest({ source: screen, tracks: { ...allOn, camera: false, mic: false, sound: false, clicks: false }, grantId: "g1" });
    expect(request).toMatchObject({ camera: null, mic: null, sound: false, clicks: false });
    expect(requestTracks(request)).toEqual([Track.SCREEN]);
  });

  it("asks for nothing macOS has not allowed", () => {
    const request = startRequest({ source: screen, tracks: liveTracks(allOn, FIRST_TIME), grantId: "g1" });
    expect(request).toMatchObject({ camera: null, mic: null, clicks: false, sound: true });
    expect(requestTracks(request)).toEqual([Track.SCREEN, Track.SOUND]);
  });
});

describe("recordKeys", () => {
  it("lists the keys the shell names, in its order", () => {
    expect(recordKeys({ keys: ["stop", "again", "shrink", "mark", "mute", "pause"] })).toEqual([RecordKey.STOP, RecordKey.AGAIN, RecordKey.SHRINK, RecordKey.MARK, RecordKey.MUTE, RecordKey.PAUSE]);
  });

  it("has Stop's alone on a shell that names none, or nothing it knows", () => {
    for (const access of [undefined, null, {}, { keys: [] }, { keys: "stop" }, { keys: ["zoom", 7, null] }]) expect(recordKeys(access)).toEqual([RecordKey.STOP]);
  });

  it("leaves out a key this page has no cap for", () => {
    expect(recordKeys({ keys: ["stop", "zoom", "again"] })).toEqual([RecordKey.STOP, RecordKey.AGAIN]);
  });

  it("has a cap for every key it knows", () => {
    for (const key of Object.values(RecordKey)) expect(KEY_CAPS[key]).toMatch(/^[⌘⌥]⇧.$/u);
  });

  it("is told every key by the stand-in, as by today's shell", async () => {
    expect(recordKeys(await standInRecorder().access())).toEqual(Object.values(RecordKey));
  });
});

describe("endedOnTheBar", () => {
  const recording = (seconds) => ({ phase: RecordPhase.RECORDING, seconds });

  it("reads a recording that is suddenly idle as discarded", () => {
    expect(endedOnTheBar(recording(40), { phase: RecordPhase.IDLE })).toBe("discarded");
  });

  it("reads a clock that went back as started again", () => {
    expect(endedOnTheBar(recording(40), recording(0.4))).toBe("restarted");
    expect(endedOnTheBar(recording(2.4), recording(0.2))).toBe("restarted");
  });

  it("is neither while the clock runs on, or wobbles by less than a second", () => {
    expect(endedOnTheBar(recording(40), recording(41))).toBeNull();
    expect(endedOnTheBar(recording(40), recording(39.6))).toBeNull();
    // Paused, the clock stands still: the same take, not a new one.
    expect(endedOnTheBar(recording(40), { ...recording(40), paused: true })).toBeNull();
  });

  it("is neither for a stop, a failure, or anything that was not recording", () => {
    expect(endedOnTheBar(recording(40), { phase: RecordPhase.SAVING })).toBeNull();
    expect(endedOnTheBar(recording(40), { phase: RecordPhase.SAVED })).toBeNull();
    expect(endedOnTheBar(recording(40), { phase: RecordPhase.FAILED })).toBeNull();
    expect(endedOnTheBar({ phase: RecordPhase.IDLE }, { phase: RecordPhase.IDLE })).toBeNull();
    expect(endedOnTheBar(undefined, recording(1))).toBeNull();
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
    await recorder.pick();
    await recorder.start({ source: "p1" });
    await recorder.allow(Access.MIC);
    expect(calls).toEqual([["recorder_pick", undefined], ["recorder_start", { request: { source: "p1" } }], ["recorder_allow", { kind: Access.MIC }]]);
  });
});

describe("the stand-in keeps the contract", () => {
  it("hands back what Apple's picker would, or nothing for a person who closed it", async () => {
    expect(await standInRecorder().pick()).toMatchObject({ id: safari.id, kind: SourceKind.WINDOW });
    expect(await standInRecorder({ pick: null }).pick()).toBeNull();
  });

  it("records, saves into the folder it was given, and names its tracks", async () => {
    const recorder = standInRecorder();
    const request = startRequest({ source: screen, tracks: { ...allOn, camera: false }, grantId: "g1" });
    await recorder.start(request);
    expect((await recorder.status()).phase).toBe(RecordPhase.RECORDING);
    await recorder.stop();
    const { phase, file } = await recorder.status();
    expect(phase).toBe(RecordPhase.SAVED);
    expect(file).toMatchObject({ grantId: "g1", tracks: [Track.SCREEN, Track.MIC, Track.SOUND, Track.CLICKS] });
  });

  it("fails a start with a code the page has words for", async () => {
    const recorder = standInRecorder({ failWith: "no_space" });
    await expect(recorder.start({})).rejects.toMatchObject({ code: "no_space" });
  });
});
