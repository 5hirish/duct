import { describe, expect, it, vi } from "vitest";
import {
  EditorJob,
  GLANCE_BATCH,
  HelperState,
  JobCode,
  JobError,
  cancelJob,
  editorSupported,
  forgetGlances,
  glanceRecordings,
  helperHas,
  helperState,
  listRecordings,
  listenTo,
  offersFor,
  helperCaptions,
  helperWordKeys,
  helperWritesCaptions,
  readText,
  runJob,
  runQuietly,
  startJob,
  takeStills,
  watchJob,
} from "../editorShell.js";

const yes = async () => true;

describe("whether this window can edit video", () => {
  it("goes by the shell's capability, not by being a shell", async () => {
    expect(await editorSupported(async () => ({ capabilities: { editorStudio: true } }))).toBe(true);
    expect(await editorSupported(async () => ({ capabilities: { attachedFolders: true } }))).toBe(false);
    expect(await editorSupported(async () => null)).toBe(false);
    expect(await editorSupported(async () => { throw new Error("no shell"); })).toBe(false);
  });

  it("says why the helper is not ready, and never guesses a reason", async () => {
    expect(await helperState({ supported: async () => false })).toBe(HelperState.NO_DESKTOP);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: true }) })).toBe(HelperState.READY);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: false, reason: "no_ffmpeg" }) })).toBe(HelperState.NO_FFMPEG);
    expect(await helperState({ supported: yes, invoke: async () => ({ ready: false, reason: "something new" }) })).toBe(HelperState.FAILED);
    expect(await helperState({ supported: yes, invoke: async () => { throw new Error("gone"); } })).toBe(HelperState.FAILED);
  });
});

describe("a job", () => {
  it("starts in the granted folder with the plan as sent", async () => {
    const invoke = vi.fn(async () => ({ ok: true, job_id: "j1" }));
    expect(await startJob({ job: "probe", grantId: "g1", request: { path: "a.mov" } }, { invoke })).toBe("j1");
    expect(invoke).toHaveBeenCalledWith("editor_start", { request: { job: "probe", grant_id: "g1", request: { path: "a.mov" } } });
  });

  it("is refused with a code the page has words for", async () => {
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => ({ ok: false, code: "revoked" }) })).rejects.toMatchObject({ code: JobCode.REVOKED });
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => ({ ok: false, code: "bad_plan" }) })).rejects.toMatchObject({ code: JobCode.FAILED });
    await expect(startJob({ job: "probe", grantId: "g1" }, { invoke: async () => { throw new Error("x"); } })).rejects.toBeInstanceOf(JobError);
  });

  it("is followed to its result, with its progress on the way", async () => {
    const views = [
      { state: "running", progress: { stage: "audio", done: 1, total: 4 } },
      { state: "running", progress: { stage: "transcribe", done: 2, total: 4 } },
      { state: "done", result: { seconds: 12 } },
    ];
    const invoke = vi.fn(async (command) => (command === "editor_start" ? { ok: true, job_id: "j1" } : views.shift()));
    const seen = [];
    const started = [];
    const result = await runJob({ job: "transcribe", grantId: "g1", request: {} }, { invoke, pollMs: 0, onProgress: (p) => seen.push(p.stage), onStart: (id) => started.push(id) });
    expect(result).toEqual({ seconds: 12 });
    expect(seen).toEqual(["audio", "transcribe"]);
    expect(started).toEqual(["j1"]);
  });

  it("ends as its own code when it fails, is cancelled, or the shell forgot it", async () => {
    const ending = (view) => watchJob("j1", { invoke: async () => view, pollMs: 0 });
    await expect(ending({ state: "error", code: "bad_key", where: "key", message: "OpenRouter did not accept this key" })).rejects.toMatchObject({ code: JobCode.BAD_KEY, where: "key" });
    await expect(ending({ state: "error", code: "something new" })).rejects.toMatchObject({ code: JobCode.FAILED });
    await expect(ending({ state: "cancelled" })).rejects.toMatchObject({ code: JobCode.CANCELLED });
    await expect(ending({ state: "unknown" })).rejects.toMatchObject({ code: JobCode.LOST });
  });

  it("stops being followed without being stopped", async () => {
    const leaving = new AbortController();
    const invoke = vi.fn(async () => {
      leaving.abort();
      return { state: "running" };
    });
    await expect(watchJob("j1", { invoke, pollMs: 0, signal: leaving.signal })).rejects.toMatchObject({ code: JobCode.DETACHED });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("can be stopped, and a shell that cannot answer reads as not stopped", async () => {
    expect(await cancelJob("j1", { invoke: async () => true })).toBe(true);
    expect(await cancelJob("j1", { invoke: async () => { throw new Error("x"); } })).toBe(false);
  });
});

describe("a job nobody pressed a button for", () => {
  // A shell with room for two jobs, each running until it is cancelled or `finish`ed.
  const shell = () => {
    const jobs = new Map();
    const invoke = vi.fn(async (command, args) => {
      if (command === "editor_start") {
        if ([...jobs.values()].filter((state) => state === "running").length >= 2) return { ok: false, code: "busy" };
        const id = `j${jobs.size + 1}`;
        jobs.set(id, "running");
        return { ok: true, job_id: id };
      }
      if (command === "editor_cancel") return jobs.set(args.jobId, "cancelled") && true;
      return { state: jobs.get(args.jobId), result: args.jobId };
    });
    return { invoke, jobs, finish: (id) => jobs.set(id, "done") };
  };
  const spec = { job: "cut", grantId: "g1", request: {} };
  const started = (jobs, n) => vi.waitFor(() => expect(jobs.size).toBeGreaterThanOrEqual(n));

  it("makes way for one somebody did, and is done again after", async () => {
    const { invoke, jobs, finish } = shell();
    const quiet = [runQuietly(spec, { invoke, pollMs: 0, againMs: 5 }), runQuietly(spec, { invoke, pollMs: 0, againMs: 5 })];
    await started(jobs, 2);
    const theirs = runJob(spec, { invoke, pollMs: 0 });
    await started(jobs, 3);
    expect([jobs.get("j1"), jobs.get("j2"), jobs.get("j3")]).toEqual(["cancelled", "cancelled", "running"]);
    finish("j3");
    expect(await theirs).toBe("j3");
    await started(jobs, 5);
    finish("j4");
    finish("j5");
    expect((await Promise.all(quiet)).sort()).toEqual(["j4", "j5"]);
  });

  it("does not stop a job somebody else started", async () => {
    const { invoke, jobs, finish } = shell();
    const theirs = [runJob(spec, { invoke, pollMs: 0 }), runJob(spec, { invoke, pollMs: 0 })];
    await started(jobs, 2);
    await expect(runJob(spec, { invoke, pollMs: 0 })).rejects.toMatchObject({ code: JobCode.BUSY });
    finish("j1");
    finish("j2");
    expect(await Promise.all(theirs)).toEqual(["j1", "j2"]);
  });

  it("is stopped when nobody waits for it any more", async () => {
    const { invoke, jobs } = shell();
    const leaving = new AbortController();
    const asked = runQuietly(spec, { invoke, pollMs: 0, signal: leaving.signal });
    await started(jobs, 1);
    leaving.abort();
    await expect(asked).rejects.toMatchObject({ code: JobCode.DETACHED });
    expect(jobs.get("j1")).toBe("cancelled");
  });
});

describe("a recording's sound", () => {
  const has = () => true;
  const made = { file: ".duct/listen/ab.pcm", rate: 24000, seconds: 2 };
  const shell = (view) => vi.fn(async (command) => {
    if (command === "editor_start") return { ok: true, job_id: "j1" };
    if (command === "device_call") return { ok: true, data: btoa("\x01\x00\x02\x00") };
    return view;
  });

  it("is read a part at a time, from the file the helper wrote", async () => {
    const invoke = shell({ state: "done", result: made });
    const { source } = await listenTo("g1", "a.mov", { invoke, has });
    expect(source.rate).toBe(24000);
    expect([...(await source.read(8, 4))]).toEqual([1, 0, 2, 0]);
    expect(invoke).toHaveBeenLastCalledWith("device_call", { request: { op: "bytes", grant_id: "g1", path: made.file, args: { offset: 8, limit: 4 } } });
  });

  it("is nothing to play for a silent recording, and not asked for in an app from before it", async () => {
    expect(await listenTo("g1", "a.mov", { invoke: shell({ state: "error", code: "no_audio" }), has })).toEqual({ source: null });
    const invoke = shell();
    expect(await listenTo("g1", "a.mov", { invoke, has: () => false })).toBe(null);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("a small text file in the folder", () => {
  const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
  // A shell holding one file, handing over at most `piece` bytes a call.
  const holding = (text, piece = 1024) => vi.fn(async (_command, { request }) => {
    const bytes = new TextEncoder().encode(text);
    const part = bytes.slice(request.args.offset, request.args.offset + Math.min(piece, request.args.limit));
    return { ok: true, data: btoa(String.fromCharCode(...part)), size: bytes.length };
  });
  const srt = "1\n00:00:00,020 --> 00:00:02,400\nCafé, naïve, 東京.\n";

  it("is read whole, in the shell's pieces, as the text it is", async () => {
    const invoke = holding(srt, 7);
    expect(await readText("g1", "takes/a.srt", { maxBytes: 4096, invoke })).toBe(srt);
    expect(invoke).toHaveBeenNthCalledWith(1, "device_call", { request: { op: "bytes", grant_id: "g1", path: "takes/a.srt", args: { offset: 0, limit: 512 * 1024 } } });
    expect(invoke.mock.calls[1][1].request.args.offset).toBe(7);
  });

  it("is nothing where it is gone, empty, too large, not text, or changed while it was read", async () => {
    const read = (invoke, maxBytes = 4096) => readText("g1", "a.srt", { maxBytes, invoke });
    expect(await read(async () => ({ ok: false, code: "not_found" }))).toBe(null);
    expect(await read(async () => ({ ok: true, data: "", size: 0 }))).toBe(null);
    const big = holding(srt);
    expect(await read(big, 10)).toBe(null);
    expect(big).toHaveBeenCalledTimes(1);
    expect(await read(async () => ({ ok: true, data: btoa("\xff\xfe\xfd"), size: 3 }))).toBe(null);
    let calls = 0;
    expect(await read(async () => ({ ok: true, data: b64("abc"), size: (calls += 1) === 1 ? 9 : 12 }))).toBe(null);
    expect(await read(async () => { throw new Error("no shell"); })).toBe(null);
  });
});

describe("what the helper offers for a recording", () => {
  const has = () => true;
  const shell = (result) => vi.fn(async (command) => (command === "editor_start" ? { ok: true, job_id: "j1" } : { state: "done", result }));
  const clicks = [{ sec: 5, x: 10, y: 10 }];
  const zooms = [{ start: 4.4, end: 9, click: 5, x: 10, y: 10, clicks: 1 }];
  const look = { id: "sky-card", canvas: [1920, 1080], screen: { rect: [174, 114, 1522, 856], radius: 23 }, background: { image: "AA-_" } };

  it("is a take's clicks with their zooms and the looks it can have, from one probe", async () => {
    const invoke = shell({ seconds: 60, clicks, zooms, looks: [look] });
    expect(await offersFor("g1", "a.mp4", { invoke, has })).toEqual({ clicks, zooms, looks: [look], moments: [], captionStyles: [], captionLetters: [] });
    expect(invoke.mock.calls.filter(([command]) => command === "editor_start")).toEqual([["editor_start", { request: { job: EditorJob.PROBE, grant_id: "g1", request: { path: "a.mp4" } } }]]);
  });

  it("has looks without clicks for another recorder's video, and clicks without looks from an older helper", async () => {
    expect(await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, looks: [look] }), has })).toEqual({ clicks: null, zooms: null, looks: [look], moments: [], captionStyles: [], captionLetters: [] });
    expect(await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, clicks, zooms }), has })).toEqual({ clicks, zooms, looks: [], moments: [], captionStyles: [], captionLetters: [] });
    expect(await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, looks: [{ id: "broken" }] }), has })).toEqual({ clicks: null, zooms: null, looks: [], moments: [], captionStyles: [], captionLetters: [] });
  });

  it("has the moments marked while recording, earliest first, and none from a helper that says nothing of them", async () => {
    expect((await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, marks: [42, 7.5, 42, "9", null, -1] }), has })).moments).toEqual([7.5, 42]);
    for (const marks of [undefined, null, "42", {}]) expect((await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, marks }), has })).moments).toEqual([]);
  });

  it("remembers what the helper takes of a word beyond its text and times, until the helper is asked about again", async () => {
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60 }), has });
    expect(helperWordKeys()).toEqual([]);
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, wordKeys: ["soundEndMs", 7, null] }), has });
    expect(helperWordKeys()).toEqual(["soundEndMs"]);
    for (const wordKeys of ["soundEndMs", {}, null]) {
      await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, wordKeys }), has });
      expect(helperWordKeys()).toEqual([]);
    }
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, wordKeys: ["soundEndMs"] }), has });
    await helperState({ supported: async () => false });
    expect(helperWordKeys()).toEqual([]);
  });

  it("remembers whether the helper writes caption files, until the helper is asked about again", async () => {
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60 }), has });
    expect(helperWritesCaptions()).toBe(false);
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captions: ["srt", "vtt"] }), has });
    expect(helperWritesCaptions()).toBe(true);
    for (const captions of [[], "srt", [7], null]) {
      await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captions }), has });
      expect(helperWritesCaptions()).toBe(false);
    }
    // Another helper may be answering after an update: what the last one said is forgotten with its jobs.
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captions: ["srt"] }), has });
    await helperState({ supported: async () => false });
    expect(helperWritesCaptions()).toBe(false);
  });

  it("says which styles the helper can draw captions in and which letters its font writes, and remembers both", async () => {
    const captionLetters = [[32, 126], [160, 255]];
    const said = await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captions: ["srt", "vtt"], captionStyles: ["band"], captionLetters }), has });
    expect(said).toMatchObject({ captionStyles: ["band"], captionLetters });
    expect(helperCaptions()).toEqual({ captionStyles: ["band"], captionLetters });
    // A helper whose ffmpeg cannot draw text writes the file and lists no style: no switch is offered.
    expect((await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captions: ["srt", "vtt"] }), has })).captionStyles).toEqual([]);
    expect(helperCaptions()).toEqual({ captionStyles: [], captionLetters: [] });
    expect(helperWritesCaptions()).toBe(true);
    for (const captionStyles of ["band", [7], null, {}]) {
      expect((await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captionStyles }), has })).captionStyles).toEqual([]);
    }
    // Letters are pairs of whole numbers, first to last. A list with anything else in it is not read in part.
    for (const letters of ["a-z", [[97]], [[122, 97]], [[32, 126], ["a", "z"]], [[32, 126.5]], [[-1, 5]], null, {}]) {
      expect((await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captionStyles: ["band"], captionLetters: letters }), has })).captionLetters).toEqual([]);
    }
    await offersFor("g1", "a.mp4", { invoke: shell({ seconds: 60, captionStyles: ["band"], captionLetters }), has });
    await helperState({ supported: async () => false });
    expect(helperCaptions()).toEqual({ captionStyles: [], captionLetters: [] });
  });

  it("is not asked for where the helper has no probe", async () => {
    const invoke = shell({});
    expect(await offersFor("g1", "a.mp4", { invoke, has: () => false })).toBe(null);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("frames a thumbnail can be", () => {
  const has = () => true;
  const shell = (view) => vi.fn(async (command) => (command === "editor_start" ? { ok: true, job_id: "j1" } : view));

  it("are the helper's stills at the seconds asked for, as pictures, without the ones that would not decode", async () => {
    const invoke = shell({ state: "done", result: { stills: [{ sec: 10, image: "AA-_" }, { sec: 54, image: null }, { sec: 162, image: "BBBB" }] } });
    expect(await takeStills("g1", "a.edited.mp4", [10, 54, 162], { invoke, has })).toEqual([
      { sec: 10, image: "data:image/jpeg;base64,AA+/" },
      { sec: 162, image: "data:image/jpeg;base64,BBBB" },
    ]);
    expect(invoke).toHaveBeenCalledWith("editor_start", { request: { job: EditorJob.STILLS, grant_id: "g1", request: { path: "a.edited.mp4", at: [10, 54, 162] } } });
  });

  it("are none where every frame failed, and not asked for of a helper without the job", async () => {
    expect(await takeStills("g1", "a.mp4", [1], { invoke: shell({ state: "done", result: { stills: [{ sec: 1, image: null }] } }), has })).toBe(null);
    const invoke = shell();
    expect(await takeStills("g1", "a.mp4", [1], { invoke, has: () => false })).toBe(null);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("the recordings in a folder", () => {
  it("finds video and audio at any depth and in any case, without the helper's working files", async () => {
    const tree = ["takes/Demo.MOV", "b-roll/city.mp4", ".duct/audio/abc/piece-000.mp3", "notes.md", "voice.m4a", "takes"];
    const invoke = vi.fn(async (_command, { request }) => {
      // The shell's glob, near enough: a class per letter, `*` crossing folders.
      const re = new RegExp(`^${request.args.pattern.replace(/[.\\]/g, "\\$&").replaceAll("*", ".*")}$`);
      return { ok: true, matches: tree.filter((p) => re.test(p)).map((path) => ({ path, is_dir: path === "takes" })), truncated: false };
    });
    const { files, truncated } = await listRecordings("g1", { invoke });
    expect(files).toEqual(["b-roll/city.mp4", "takes/Demo.MOV", "voice.m4a"]);
    expect(truncated).toBe(false);
    expect(invoke.mock.calls[0][1].request).toMatchObject({ op: "glob", grant_id: "g1", path: "" });
    expect(invoke.mock.calls.map((c) => c[1].request.args.pattern)).toContain("*.[mM][oO][vV]");
  });

  it("asks for each file's size and date, and does without where the shell has none", async () => {
    const dated = vi.fn(async (_command, { request }) => ({
      ok: true,
      matches: request.args.pattern.includes("[mM][oO][vV]") ? [{ path: "takes/a.mov", is_dir: false, size: 2048, modified: 1_765_000_000_000 }] : [],
      truncated: false,
    }));
    const found = await listRecordings("g1", { invoke: dated });
    expect(dated.mock.calls.every((c) => c[1].request.args.stat === true)).toBe(true);
    expect(found.stats).toEqual({ "takes/a.mov": { size: 2048, modified: 1_765_000_000_000 } });

    // A shell from before dates answers with names only.
    const names = async (_command, { request }) => ({ ok: true, matches: request.args.pattern.includes("[mM][pP]4") ? [{ path: "b.mp4", is_dir: false }] : [], truncated: false });
    expect(await listRecordings("g1", { invoke: names })).toMatchObject({ files: ["b.mp4"], stats: {} });
  });

  it("knows the recordings Duct made by the take file beside each", async () => {
    const matches = { "*.take.json": ["a/one.take.json", "gone.take.json"], "*.[mM][pP]4": ["a/one.mp4", "one.mp4", "two.mp4"] };
    const invoke = async (_command, { request }) => ({ ok: true, matches: (matches[request.args.pattern] || []).map((path) => ({ path, is_dir: false })) });
    expect((await listRecordings("g1", { invoke })).recorded).toEqual(["a/one.mp4"]);
  });

  it("says when the folder is no longer granted", async () => {
    await expect(listRecordings("g1", { invoke: async () => ({ ok: false, code: "revoked" }) })).rejects.toMatchObject({ code: JobCode.REVOKED });
    await expect(listRecordings("g1", { invoke: async () => { throw new Error("x"); } })).rejects.toMatchObject({ code: JobCode.FAILED });
  });
});

describe("which jobs the helper here has", () => {
  it("is what it last said, and nothing before it was asked or when it is not ready", async () => {
    await helperState({ invoke: async () => ({ ready: true, jobs: ["probe", "thumbnail", 7] }), supported: yes });
    expect(helperHas(EditorJob.THUMBNAIL)).toBe(true);
    expect(helperHas(EditorJob.RENDER)).toBe(false);
    await helperState({ invoke: async () => ({ ready: false, reason: "no_ffmpeg", jobs: ["thumbnail"] }), supported: yes });
    expect(helperHas(EditorJob.THUMBNAIL)).toBe(false);
    // A helper from before the list was sent.
    await helperState({ invoke: async () => ({ ready: true }), supported: yes });
    expect(helperHas(EditorJob.THUMBNAIL)).toBe(false);
  });
});

describe("a look at recordings", () => {
  const always = () => true;
  // A shell that finishes a thumbnail job at once; `answer` makes each item.
  function shell(answer) {
    const asked = [];
    const invoke = vi.fn(async (command, args) => {
      if (command === "editor_start") {
        asked.push(args.request);
        return { ok: true, job_id: `j${asked.length}` };
      }
      const request = asked[Number(args.jobId.slice(1)) - 1];
      return { state: "done", result: { items: request.request.paths.map(answer) } };
    });
    return { invoke, asked };
  }

  it("turns each frame into a picture the page can draw, and keeps the tile when there is none", async () => {
    forgetGlances();
    const { invoke, asked } = shell((path) => {
      if (path === "gone.mov") return { path, code: "not_found" };
      if (path === "voice.m4a") return { path, seconds: 31.5, width: null, height: null, image: null };
      if (path === "odd.mov") return { path, seconds: 4, width: 640, height: 360, image: "not/base64url" };
      return { path, seconds: 70.3, width: 2560, height: 1440, image: "_9j-4A" };
    });
    const items = ["a.mov", "gone.mov", "voice.m4a", "odd.mov"].map((path) => ({ path, modified: 1 }));
    const seen = await glanceRecordings("g1", items, { invoke, has: always, pollMs: 0 });
    expect(asked).toEqual([{ job: "thumbnail", grant_id: "g1", request: { paths: ["a.mov", "gone.mov", "voice.m4a", "odd.mov"] } }]);
    // base64url back to base64, padded: what a data: URL takes.
    expect(seen["a.mov"]).toEqual({ seconds: 70.3, width: 2560, height: 1440, image: "data:image/jpeg;base64,/9j+4A==" });
    expect(seen["gone.mov"]).toEqual({ image: null });
    expect(seen["voice.m4a"]).toMatchObject({ seconds: 31.5, image: null });
    expect(seen["odd.mov"]).toMatchObject({ seconds: 4, image: null });
  });

  it("asks in the helper's batches, once per recording, and again when the file was made again", async () => {
    forgetGlances();
    const { invoke, asked } = shell((path) => ({ path, seconds: 1, width: 16, height: 9, image: "AAAA" }));
    const items = Array.from({ length: GLANCE_BATCH + 3 }, (_, n) => ({ path: `take-${n}.mov`, modified: 5 }));
    const first = await glanceRecordings("g1", items, { invoke, has: always, pollMs: 0 });
    expect(asked.map((a) => a.request.paths.length)).toEqual([GLANCE_BATCH, 3]);
    expect(Object.keys(first)).toHaveLength(GLANCE_BATCH + 3);

    // Seen already: no job. The same name in another folder, or with a new date, is another recording.
    await glanceRecordings("g1", items.slice(0, 4), { invoke, has: always, pollMs: 0 });
    expect(asked).toHaveLength(2);
    await glanceRecordings("g2", [items[0]], { invoke, has: always, pollMs: 0 });
    await glanceRecordings("g1", [{ path: "take-0.mov", modified: 6 }], { invoke, has: always, pollMs: 0 });
    expect(asked.slice(2).map((a) => [a.grant_id, a.request.paths])).toEqual([["g2", ["take-0.mov"]], ["g1", ["take-0.mov"]]]);
  });

  it("asks once for a recording two screens want at the same moment", async () => {
    forgetGlances();
    const { invoke, asked } = shell((path) => ({ path, seconds: 1, image: "AAAA" }));
    const [list, shelf] = await Promise.all([
      glanceRecordings("g1", [{ path: "a.mov" }], { invoke, has: always, pollMs: 0 }),
      glanceRecordings("g1", [{ path: "a.mov" }, { path: "b.mov" }], { invoke, has: always, pollMs: 0 }),
    ]);
    expect(asked.map((a) => a.request.paths)).toEqual([["a.mov"], ["b.mov"]]);
    expect(shelf["a.mov"]).toEqual(list["a.mov"]);
  });

  it("never fails a screen: no such job, a busy shell and a broken one all leave the names", async () => {
    forgetGlances();
    const items = [{ path: "a.mov" }, { path: "b.mov" }];
    const blank = { "a.mov": { image: null }, "b.mov": { image: null } };
    const never = vi.fn();
    expect(await glanceRecordings("g1", items, { invoke: never, has: () => false })).toEqual(blank);
    expect(never).not.toHaveBeenCalled();
    expect(await glanceRecordings("g1", items, { invoke: async () => ({ ok: false, code: "busy" }), has: always })).toEqual(blank);
    expect(await glanceRecordings("g1", items, { invoke: async () => { throw new Error("x"); }, has: always })).toEqual(blank);
    // A failure is not remembered: the next look asks again.
    const { invoke, asked } = shell((path) => ({ path, seconds: 2, image: "AAAA" }));
    expect((await glanceRecordings("g1", items, { invoke, has: always, pollMs: 0 }))["a.mov"].image).toBe("data:image/jpeg;base64,AAAA");
    expect(asked).toHaveLength(1);
    expect(await glanceRecordings("g1", [], { invoke, has: always })).toEqual({});
  });
});
