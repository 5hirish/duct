// Looks: a style fitted to the recording in front of it (lib/look.mjs). The first half holds the fit to
// its numbers; the second drives the helper with what the page sends and looks at the pixels that come out.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { countFrames, FFMPEG, hasFfmpeg, probe, run } from "../lib/ffmpeg.mjs";
import { staticPlacement } from "../lib/layout.mjs";
import { LOOKS, fitInside, listLooks, lookFor } from "../lib/look.mjs";
import { keptPicture, waitMark } from "../lib/render.mjs";
import { BUILT_IN, loadStyle } from "../lib/style.mjs";
import { runJob } from "../helper.mjs";

const ffmpeg = hasFfmpeg();
const SKY = loadStyle("sky-card");
const FRAME = SKY.screen.states.main.rect;
const TALK = SKY.camera.states.talk;
let root;

async function job(name, request) {
  const events = [];
  const code = await runJob([name, "--root", root], JSON.stringify(request), (e) => events.push(e));
  const last = events.at(-1);
  return { code, events, result: last?.result, error: last?.event === "error" ? last : null };
}
const at = (...parts) => path.join(root, ...parts);
const pixel = (file, sec, x, y) => [...execFileSync(FFMPEG, ["-v", "error", "-ss", String(sec), "-i", file, "-vf", `crop=1:1:${x}:${y},format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-"])];
// The still is blue at the top and cloud at the bottom, so the sky is looked for above the card.
const isSky = ([r, g, b]) => b > 140 && b > r + 40 && b > g;
const isGreen = ([r, g, b]) => g > 100 && r < 80 && b < 100;
const isRed = ([r, g, b]) => r > 150 && g < 80 && b < 80;
const isWhite = ([r, g, b]) => Math.min(r, g, b) > 180;

test("only the looks on the list are offered, and each is a style the helper carries", () => {
  expect(LOOKS).toEqual(["sky-card"]);
  for (const id of LOOKS) expect(BUILT_IN[id]).toBeDefined();
  // Plain is the channel's navy style, not a look: in Duct, Plain is no style at all.
  expect(lookFor("plain", { width: 1920, height: 1080 })).toBeNull();
  expect(lookFor("no-such-look", { width: 1920, height: 1080 })).toBeNull();
});

test("the card takes the recording's own shape inside the style's, centred, and nothing is cropped", () => {
  for (const [width, height] of [[1920, 1080], [2560, 1440], [3840, 2160], [1440, 900], [3024, 1964], [1024, 768], [640, 360], [3440, 1440], [1080, 1080]]) {
    const look = lookFor("sky-card", { width, height });
    const k = look.canvas[0] / SKY.canvas[0];
    const [x, y, w, h] = look.screen.states.main.rect;
    const [fx, fy, fw, fh] = FRAME.map((n) => n * k);
    // Inside the style's card (a pixel of rounding aside), as large as it can be one way or the other.
    expect(x).toBeGreaterThanOrEqual(fx - 1);
    expect(y).toBeGreaterThanOrEqual(fy - 1);
    expect(x + w).toBeLessThanOrEqual(fx + fw + 1);
    expect(y + h).toBeLessThanOrEqual(fy + fh + 1);
    expect(Math.min(fw - w, fh - h)).toBeLessThan(6);
    // Centred, on even numbers, and the recording's own shape to within a pixel.
    expect(Math.abs(x + w / 2 - (fx + fw / 2))).toBeLessThanOrEqual(1);
    expect(Math.abs(y + h / 2 - (fy + fh / 2))).toBeLessThanOrEqual(1);
    for (const n of [x, y, w, h]) expect(n % 2).toBe(0);
    expect(Math.abs(w - (h * width) / height)).toBeLessThan(2);
    // What the renderer does with it: the whole recording scaled to exactly the card, no pixel cut off.
    const pic = keptPicture([width, height], look.canvas);
    expect(staticPlacement(...pic, { w, h, zoom: 1, fx: 0.5, fy: 0.5 })).toEqual({ sw: w, sh: h, cropX: 0, cropY: 0 });
  }
  expect(lookFor("sky-card", { width: 2560, height: 1440 }).screen.states.main.rect).toEqual([230, 150, 2034, 1144]);
  expect(lookFor("sky-card", { width: 1440, height: 900 }).screen.states.main.rect).toEqual([174, 66, 1524, 952]);
  expect(lookFor("sky-card", { width: 1024, height: 768 }).screen.states.main.rect).toEqual([276, 46, 1320, 990]);
  expect(fitInside([0, 0, 100, 100], [20000, 2])).toBeNull();
});

test("the picture is 1080p for a recording up to 1080 tall and the style's size above, and every number scales with it", () => {
  const small = lookFor("sky-card", { width: 1920, height: 1080, camera: true });
  expect(small.canvas).toEqual([1920, 1080]);
  expect(small.screen.states.main).toMatchObject({ radius: 23, shadow: 0.75 });
  expect(small.camera.states.talk).toEqual({ rect: [1470, 627, 420, 420], shape: "rounded", radius: 90, shadow: 0.75 });
  const large = lookFor("sky-card", { width: 1920, height: 1082, camera: true });
  expect(large.canvas).toEqual(SKY.canvas);
  expect(large.screen.states.main).toMatchObject({ radius: SKY.screen.states.main.radius, shadow: true });
  expect(large.camera.states.talk).toEqual(TALK);
  // A caller gets its own copy: the style's size is not the look's to change.
  large.canvas[0] = 1;
  expect(loadStyle("sky-card").canvas).toEqual([2560, 1440]);
});

test("the camera stays in the corner as it was recorded, and a recording without one has none", () => {
  const look = lookFor("sky-card", { width: 2560, height: 1440, camera: true });
  expect(look.camera).toEqual({ states: { talk: TALK }, initial: "talk" });
  // The channel's habits stay with the channel: no mirror, no filter, no big camera to open on.
  expect(look.camera.mirror).toBeUndefined();
  expect(look.camera.filter).toBeUndefined();
  expect(lookFor("sky-card", { width: 2560, height: 1440 }).camera).toBeUndefined();
  // And the frame rate is the plan's, never the style's 60.
  expect(look.fps).toBeUndefined();
});

test("a recording that is upright or has no picture gets no look", () => {
  expect(lookFor("sky-card", { width: 1080, height: 1920 })).toBeNull();
  expect(lookFor("sky-card", { width: null, height: null })).toBeNull();
  expect(listLooks({ width: 1080, height: 1920, camera: true })).toEqual([]);
  expect(listLooks({ width: null, height: null, camera: false })).toEqual([]);
});

test("a look is listed with where everything sits and a small picture of its background", () => {
  const [sky, ...rest] = listLooks({ width: 1440, height: 900, camera: true });
  expect(rest).toEqual([]);
  expect(sky).toEqual({
    id: "sky-card",
    canvas: [1920, 1080],
    screen: { rect: [174, 66, 1524, 952], radius: 23, shadow: { y: 10.5, blur: 18 } },
    camera: { rect: [1470, 627, 420, 420], shape: "rounded", radius: 90, shadow: { y: 10.5, blur: 18 } },
    background: { image: expect.stringMatching(/^[A-Za-z0-9_-]+$/) },
  });
  // base64url, like a thumbnail: the shell takes the folder's path out of every string, and finds no slash here.
  const picture = Buffer.from(sky.background.image, "base64url");
  expect([picture[0], picture[1]]).toEqual([0xff, 0xd8]);
  expect(picture.length).toBeLessThan(64 * 1024);
  expect(listLooks({ width: 1440, height: 900, camera: false })[0].camera).toBeUndefined();
});

// ---- through the helper, with real files ---------------------------------------------------------

beforeAll(() => {
  if (!ffmpeg) return;
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "helper-look-")));
  mkdirSync(at("takes"));
  const x264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  // A take from Duct's recorder: a green screen with a white corner (so a zoom can be seen), a red
  // camera, and a voice at 1500 Hz in a file of its own.
  run(["-f", "lavfi", "-i", "color=c=white:s=160x90:r=30:d=12,pad=640:360:0:0:0x118833", "-f", "lavfi", "-i", "sine=f=440:d=12:sample_rate=48000", ...x264, "-c:a", "aac", at("takes", "a.mp4")]);
  run(["-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=12", ...x264, at("takes", "a.camera.mov")]);
  run(["-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*1500*t):d=12:s=48000", "-c:a", "aac", at("takes", "a.voice.mp4")]);
  writeFileSync(at("takes", "a.take.json"), JSON.stringify({ version: 1, video: "a.mp4", voice: { file: "a.voice.mp4", startsAfterMs: 0 }, camera: { file: "a.camera.mov", startsAfterMs: 0 }, clicks: [] }));
  // The same screen from any other recorder, one a phone held upright, and a voiceover.
  run(["-i", at("takes", "a.mp4"), "-c", "copy", at("takes", "screen.mp4")]);
  run(["-f", "lavfi", "-i", "color=c=0x118833:s=360x640:r=30:d=2", ...x264, at("takes", "tall.mp4")]);
  run(["-f", "lavfi", "-i", "sine=f=440:d=2", "-c:a", "aac", at("takes", "voice.m4a")]);
}, 60_000);
afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

test.skipIf(!ffmpeg)("probe lists the looks a landscape recording can have, the camera only for a take that has one", async () => {
  const take = (await job("probe", { path: "takes/a.mp4" })).result;
  expect(take.looks).toEqual(listLooks({ width: 640, height: 360, camera: true }));
  expect(take.looks[0].camera.rect).toEqual([1470, 627, 420, 420]);
  const plain = (await job("probe", { path: "takes/screen.mp4" })).result;
  expect(plain.looks.map((l) => l.id)).toEqual(LOOKS);
  expect(plain.looks[0].camera).toBeUndefined();
  // Upright and sound only stay as they are: the key is not there at all, as from an older helper.
  expect("looks" in (await job("probe", { path: "takes/tall.mp4" })).result).toBe(false);
  expect("looks" in (await job("probe", { path: "takes/voice.m4a" })).result).toBe(false);
});

test.skipIf(!ffmpeg)(
  "a plan that names the look renders the whole screen on its card over the sky, and the next render reuses the background",
  async () => {
    // Exactly what the page sends: the video, the kept ranges at the cut's frame rate, and the look's name.
    const edit = { style: "sky-card", fps: 30, sources: { a: { path: "takes/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }, { source: "a", start: 2, end: 3 }] };
    const first = await job("render", { edit, out: "takes/screen.edited.mp4", encoder: "draft" });
    expect(first.error).toBeNull();
    expect(first.events.some((e) => e.event === "log" && /building the background/.test(e.message))).toBe(true);
    const out = at(first.result.out);
    expect(probe(out)).toMatchObject({ width: 1920, height: 1080 });
    expect(countFrames(out)).toBe(60);

    const [look] = listLooks({ width: 640, height: 360, camera: false });
    const [x, y, w, h] = look.screen.rect;
    // The margin above the card is sky, the card's middle the recording, and its very corner sky again,
    // because the card is rounded.
    expect(isSky(pixel(out, 0.5, 960, y / 2))).toBe(true);
    expect(isGreen(pixel(out, 0.5, x + w / 2, y + h / 2))).toBe(true);
    expect(isSky(pixel(out, 0.5, x + 2, y + 2))).toBe(true);
    // Nothing of the screen is cropped: the white corner of the recording starts at the card's own edge
    // and ends a quarter of the way in, where it ends in the recording.
    expect(isWhite(pixel(out, 0.5, x + 3, y + 40))).toBe(true);
    expect(isWhite(pixel(out, 0.5, x + w / 4 - 6, y + h / 4 - 6))).toBe(true);
    expect(isGreen(pixel(out, 0.5, x + w / 4 + 6, y + h / 4 + 6))).toBe(true);
    // No camera was recorded, so none is drawn where the look would put one.
    expect(isSky(pixel(out, 0.5, 1800, y / 2))).toBe(true);

    // The background is kept in a folder named for what it was made from, with nothing else left in it.
    const kept = readdirSync(at(".duct", "looks"));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/^[0-9a-f]{16}$/);
    expect(readdirSync(at(".duct", "looks", kept[0]))).toEqual(["drift.mp4"]);
    const loop = at(".duct", "looks", kept[0], "drift.mp4");
    expect(probe(loop)).toMatchObject({ width: 1920, height: 1080 });
    const made = statSync(loop).mtimeMs;

    const second = await job("render", { edit, out: "takes/screen.edited-2.mp4", encoder: "draft" });
    expect(second.error).toBeNull();
    expect(second.events.some((e) => e.event === "log" && /building the background/.test(e.message))).toBe(false);
    expect(statSync(loop).mtimeMs).toBe(made);
    // And because the background is the same file, every batch of the first render is reused too.
    expect(second.result.rendered).toBe(0);
  },
  240_000,
);

test.skipIf(!ffmpeg)(
  "a stopped build's leftovers are cleared by name, and never through a folder that is a link",
  async () => {
    const [name] = readdirSync(at(".duct", "looks"));
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    const dated = (file) => {
      writeFileSync(file, "x");
      utimesSync(file, old, old);
    };
    const edit = { style: "sky-card", fps: 30, sources: { a: { path: "takes/screen.mp4" } }, ranges: [{ source: "a", start: 0, end: 1 }] };
    const renderIn = async (folder) => {
      const events = [];
      await runJob(["render", "--root", folder], JSON.stringify({ edit, out: "takes/out.mp4", encoder: "draft" }), (e) => events.push(e));
      return events.at(-1);
    };
    const folder = (prefix) => {
      const made = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
      mkdirSync(path.join(made, "takes"));
      copyFileSync(at("takes", "screen.mp4"), path.join(made, "takes", "screen.mp4"));
      return made;
    };
    const own = folder("helper-look-own-");
    const linked = folder("helper-look-link-");
    try {
      // The helper's own folder: its leftover goes, a file it never made stays.
      const dir = path.join(own, ".duct", "looks", name);
      mkdirSync(dir, { recursive: true });
      dated(path.join(dir, "still-123.jpg"));
      dated(path.join(dir, "notes.txt"));
      expect((await renderIn(own)).event).toBe("done");
      expect(readdirSync(dir).sort()).toEqual(["drift.mp4", "notes.txt"]);
      // The same folder as a link to the person's own files: nothing of theirs is removed, whatever its name.
      mkdirSync(path.join(linked, "mine"));
      mkdirSync(path.join(linked, ".duct", "looks"), { recursive: true });
      symlinkSync(path.join(linked, "mine"), path.join(linked, ".duct", "looks", name));
      dated(path.join(linked, "mine", "still-123.jpg"));
      dated(path.join(linked, "mine", "notes.txt"));
      await renderIn(linked);
      expect(existsSync(path.join(linked, "mine", "still-123.jpg"))).toBe(true);
      expect(existsSync(path.join(linked, "mine", "notes.txt"))).toBe(true);
    } finally {
      rmSync(own, { recursive: true, force: true });
      rmSync(linked, { recursive: true, force: true });
    }
  },
  240_000,
);

test.skipIf(!ffmpeg)(
  "a take keeps its camera at the look's place, its voice, its zooms inside the card and the mark on a wait",
  async () => {
    const edit = {
      style: "sky-card", fps: 30, sources: { a: { path: "takes/a.mp4" } },
      ranges: [{ source: "a", start: 0, end: 2 }, { source: "a", start: 2, end: 10, speed: 8, mute: true }, { source: "a", start: 10, end: 12 }],
      // As the page plans a kept zoom (`zoomPlan`): the recording's own pixels, twice as close, on its top left quarter.
      zooms: [{ at: { source: "a", t: 11 }, lead: 0.6, dur: 1.4, rect: [0, 0, 320, 180], max: 2 }],
    };
    const { error, result } = await job("render", { edit, out: "takes/a.edited.mp4", encoder: "draft" });
    expect(error).toBeNull();
    expect(result.warnings).toEqual([]);
    const out = at(result.out);
    expect(probe(out)).toMatchObject({ width: 1920, height: 1080 });
    // Two seconds, eight at 8x, two more: exactly 150 frames.
    expect(countFrames(out)).toBe(150);

    const [look] = listLooks({ width: 640, height: 360, camera: true });
    const [x, y, w, h] = look.screen.rect;
    const [cx, cy, side] = look.camera.rect;
    // The camera is a rounded square where the look lists it, not the circle in the corner of a plain render.
    expect(isRed(pixel(out, 0.5, cx + side / 2, cy + side / 2))).toBe(true);
    expect(isRed(pixel(out, 0.5, cx + side / 2, cy + 6))).toBe(true);
    expect(isRed(pixel(out, 0.5, cx + 6, cy + 6))).toBe(false);
    expect(isRed(pixel(out, 0.5, cx - 12, cy + side / 2))).toBe(false);

    // A point 40% into the card is green until the zoom brings the white corner over it, and the sky
    // around the card never moves: the zoom happens inside the card.
    const spot = [x + w * 0.4, y + h * 0.4];
    expect(isGreen(pixel(out, 0.5, ...spot))).toBe(true);
    expect(isWhite(pixel(out, 4.2, ...spot))).toBe(true);
    expect(isSky(pixel(out, 4.2, 960, y / 2))).toBe(true);
    expect(isSky(pixel(out, 4.2, x + 2, y + 2))).toBe(true);

    // The wait's mark sits in the top right corner of the whole picture, on the wait's frames only.
    const mark = waitMark(look.canvas);
    const sign = [mark.x + Math.round(mark.w * 0.33), mark.y + mark.h / 2];
    expect(isWhite(pixel(out, 2.5, ...sign))).toBe(true);
    expect(isSky(pixel(out, 0.5, ...sign))).toBe(true);
    expect(isSky(pixel(out, 3.5, ...sign))).toBe(true);

    // The voice from its own file is heard either side of the wait and not during it.
    const loud = (from, to) => {
      const { stderr } = Bun.spawnSync([FFMPEG, "-v", "info", "-ss", String(from), "-t", String(to - from), "-i", out, "-af", "bandpass=f=1500:w=40,volumedetect", "-f", "null", "-"]);
      return Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr.toString())?.[1] ?? -91);
    };
    expect(loud(0.3, 1.7)).toBeGreaterThan(-30);
    expect(loud(2.2, 2.8)).toBeLessThan(-45);
    expect(loud(3.3, 4.7)).toBeGreaterThan(-30);
  },
  240_000,
);

test.skipIf(!ffmpeg)("a look named for a recording it cannot be drawn on is refused before any work", async () => {
  for (const file of ["tall.mp4", "voice.m4a"]) {
    const edit = { style: "sky-card", fps: 30, sources: { a: { path: `takes/${file}` } }, ranges: [{ source: "a", start: 0, end: 1 }] };
    const { error, events } = await job("render", { edit, out: "refused/no.mp4", encoder: "draft" });
    expect(error).toMatchObject({ code: "bad_plan", where: "edit.style" });
    expect(events).toHaveLength(1);
  }
  expect(existsSync(at("refused"))).toBe(false);
});
