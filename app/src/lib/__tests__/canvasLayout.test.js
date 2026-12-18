import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GAP,
  LAYOUT_VERSION,
  ZOOM_MAX,
  ZOOM_MIN,
  bounds,
  clampZoom,
  familyOrder,
  fitView,
  inView,
  inheritPlaces,
  linkBetween,
  overlaps,
  packFrames,
  panBy,
  parseLayout,
  placeAt,
  placeFrame,
  readLayout,
  repackLayout,
  revealView,
  serializeLayout,
  toWorld,
  writeLayout,
  zoomAt,
  keepInView,
  lostView,
  parseRemoteLayout,
  remoteIsNewer,
} from "../canvasLayout";

describe("zoom maths", () => {
  it("keeps the point under the pointer where it was", () => {
    const view = { x: 100, y: 50, z: 1 };
    const point = { x: 400, y: 300 };
    const before = toWorld(view, point);
    const next = zoomAt(view, 2, point);
    expect(next.z).toBe(2);
    expect(toWorld(next, point)).toEqual(before);
  });

  it("clamps the zoom to its range", () => {
    expect(clampZoom(50)).toBe(ZOOM_MAX);
    expect(clampZoom(0)).toBe(ZOOM_MIN);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(zoomAt({ x: 0, y: 0, z: 1 }, 10, { x: 0, y: 0 }).z).toBe(ZOOM_MAX);
  });

  it("pans by screen pixels whatever the zoom", () => {
    expect(panBy({ x: 10, y: 10, z: 0.5 }, 20, -5)).toEqual({ x: 30, y: 5, z: 0.5 });
  });
});

describe("fitView", () => {
  const rects = [
    { x: 0, y: 0, w: 760, h: 1000 },
    { x: 824, y: 0, w: 440, h: 740 },
  ];

  it("shows every frame, centred, inside the padding", () => {
    const size = { w: 1000, h: 800 };
    const view = fitView(rects, size, { padding: 40 });
    const box = bounds(rects);
    const left = box.x * view.z + view.x;
    const top = box.y * view.z + view.y;
    expect(left).toBeGreaterThanOrEqual(39.9);
    expect(top).toBeGreaterThanOrEqual(39.9);
    expect(left + box.w * view.z).toBeLessThanOrEqual(960.1);
    expect(top + box.h * view.z).toBeLessThanOrEqual(760.1);
  });

  it("never blows a lone small frame up past maxZoom", () => {
    expect(fitView([{ x: 0, y: 0, w: 200, h: 100 }], { w: 1400, h: 900 }).z).toBe(1);
  });

  it("keeps the top left in view when even minZoom cannot fit it all", () => {
    const tall = [{ x: 0, y: 0, w: 760, h: 20000 }];
    const view = fitView(tall, { w: 1000, h: 800 }, { padding: 32, minZoom: 0.3 });
    expect(view.z).toBe(0.3);
    expect(view.y).toBe(32);
  });

  it("answers something drawable for no frames", () => {
    expect(fitView([], { w: 800, h: 600 }).z).toBe(1);
  });
});

describe("revealView", () => {
  const size = { w: 1000, h: 800 };

  it("moves a frame off to the right into view without zooming", () => {
    const view = { x: 0, y: 0, z: 0.5 };
    const rect = { x: 3000, y: 0, w: 400, h: 400 };
    expect(inView(view, rect, size)).toBe(false);
    const next = revealView(view, rect, size);
    expect(next.z).toBe(0.5);
    expect(inView(next, rect, size)).toBe(true);
  });

  it("leaves a frame already in view where it is", () => {
    const view = { x: 0, y: 0, z: 1 };
    expect(revealView(view, { x: 100, y: 100, w: 300, h: 300 }, size)).toEqual(view);
  });
});

describe("placing a new frame", () => {
  it("puts the first frame at the origin", () => {
    expect(placeFrame([], { w: 400, h: 300 })).toEqual({ x: 0, y: 0 });
  });

  it("puts the next to the right of the last, a gap away", () => {
    const last = { x: 0, y: 0, w: 760, h: 1200 };
    expect(placeFrame([last], { w: 440, h: 700 }, last)).toEqual({ x: 760 + GAP, y: 0 });
  });

  it("goes under the last when its right is taken", () => {
    const last = { x: 0, y: 0, w: 400, h: 300 };
    const moved = { x: 400 + GAP, y: -100, w: 600, h: 600 };
    const spot = placeFrame([last, moved], { w: 400, h: 300 }, last);
    expect(spot).toEqual({ x: 0, y: 300 + GAP });
    expect(overlaps({ ...spot, w: 400, h: 300 }, moved)).toBe(false);
  });

  it("never lands on a frame already there", () => {
    const placed = [
      { x: 0, y: 0, w: 400, h: 400 },
      { x: 464, y: 0, w: 400, h: 400 },
      { x: 0, y: 464, w: 400, h: 400 },
    ];
    const spot = placeFrame(placed, { w: 400, h: 400 }, placed[0]);
    for (const r of placed) expect(overlaps({ ...spot, w: 400, h: 400 }, r)).toBe(false);
  });
});

describe("a report that was being written, stored", () => {
  const draft = { x: 840, y: 40 };

  it("lands in the place it was written in", () => {
    const next = inheritPlaces({ plan: { x: 40, y: 40 }, draft }, [{ key: "plan" }, { key: "g1", succeeds: "draft" }]);
    expect(next.g1).toEqual(draft);
    expect(next.plan).toEqual({ x: 40, y: 40 });
  });

  it("keeps a place of its own, and hands nothing down with no frame to succeed", () => {
    expect(inheritPlaces({ draft, g1: { x: 0, y: 900 } }, [{ key: "g1", succeeds: "draft" }])).toBeNull();
    expect(inheritPlaces({ plan: { x: 40, y: 40 } }, [{ key: "g1", succeeds: "draft" }])).toBeNull();
    expect(inheritPlaces({ draft }, [{ key: "g1" }])).toBeNull();
  });
});

describe("packFrames", () => {
  // The preview's desk: a plan, a brief, a report, a post and a picture.
  const frames = [
    { key: "plan", w: 600, h: 680 },
    { key: "brief", w: 640, h: 560 },
    { key: "report", w: 760, h: 1200, grows: true },
    { key: "post", w: 440, h: 740 },
    { key: "picture", w: 400, h: 460, grows: true },
  ];
  const size = { w: 1400, h: 860 };
  const rects = (out) => frames.map((f) => ({ ...out[f.key], w: f.w, h: f.h, key: f.key, grows: f.grows }));

  it("puts the plan first, top left", () => {
    expect(packFrames(frames, size).plan).toEqual({ x: 0, y: 0 });
  });

  it("draws larger than one long row, so the lower half is used", () => {
    const packed = fitView(rects(packFrames(frames, size)), size, { padding: 40 }).z;
    let x = 0;
    const row = frames.map((f) => {
      const r = { x, y: 0, w: f.w, h: f.h };
      x += f.w + GAP;
      return r;
    });
    expect(packed).toBeGreaterThan(fitView(row, size, { padding: 40 }).z + 0.1);
  });

  it("never overlaps two frames, and puts nothing under one that grows", () => {
    const placed = rects(packFrames(frames, size));
    for (const a of placed) {
      for (const b of placed) {
        if (a === b) continue;
        expect(overlaps(a, b)).toBe(false);
        if (a.grows) expect(b.y >= a.y + a.h && b.x < a.x + a.w && a.x < b.x + b.w).toBe(false);
      }
    }
  });

  it("keeps one row on a wide, short desk", () => {
    const out = packFrames(frames.slice(0, 3), { w: 4000, h: 900 });
    expect(Object.values(out).every((at) => at.y === 0)).toBe(true);
  });

  it("answers nothing for no frames", () => {
    expect(packFrames([], size)).toEqual({});
  });
});

describe("repacking with real heights", () => {
  // Once drawn: a report much taller than the rest, and three short frames.
  const drawn = [
    { key: "plan", w: 600, h: 700, measured: true },
    { key: "report", w: 760, h: 1700, grows: true, measured: true },
    { key: "brief", w: 640, h: 590, measured: true },
    { key: "post", w: 440, h: 780, measured: true },
    { key: "picture", w: 400, h: 480, grows: true, measured: true },
  ];
  const size = { w: 1440, h: 860 };
  const zoomOf = (out, list) => fitView(list.map((f) => ({ ...out[f.key], w: f.w, h: f.h })), size, { padding: 40 }).z;

  const placedOk = (out, list) => {
    for (const a of list) {
      for (const b of list) {
        if (a !== b) expect(overlaps({ ...out[a.key], w: a.w, h: a.h }, { ...out[b.key], w: b.w, h: b.h })).toBe(false);
      }
    }
  };

  it("stacks the short frames beside a tall report once its height is real", () => {
    // Placed first on guesses (lib FRAME_HEIGHT), then everything measured.
    const guesses = { plan: 680, report: 1200, brief: 560, post: 740, picture: 460 };
    const guessed = packFrames(drawn.map((f) => ({ ...f, h: guesses[f.key], measured: false })), size);
    const real = repackLayout({ frames: drawn, current: guessed, size, auto: true });
    expect(real).not.toBeNull();
    placedOk(real, drawn);
    // Nothing hangs below the report: the short frames fill the columns beside it.
    expect(Math.max(...drawn.map((f) => real[f.key].y + f.h))).toBe(real.report.y + 1700);
    expect(zoomOf(real, drawn)).toBeGreaterThanOrEqual(zoomOf(guessed, drawn));
  });

  it("puts a frame under a report that turned out short", () => {
    const frames = [
      { key: "report", w: 760, h: 500, grows: true },
      { key: "plan", w: 600, h: 700 },
      { key: "brief", w: 640, h: 590 },
      { key: "post", w: 440, h: 500 },
      { key: "picture", w: 400, h: 400, grows: true },
    ];
    const under = (out) => frames.some((f) => f.key !== "report" && out[f.key].x < 760 && out[f.key].y >= 500);
    expect(under(packFrames(frames, size))).toBe(false);
    const real = repackLayout({ frames: frames.map((f) => ({ ...f, measured: true })), current: {}, size, auto: true });
    expect(under(real)).toBe(true);
    placedOk(real, frames);
  });

  it("answers null when nothing would move", () => {
    const real = repackLayout({ frames: drawn, current: {}, size, auto: true });
    expect(repackLayout({ frames: drawn, current: real, size, auto: true })).toBeNull();
  });

  it("never repacks after a manual move", () => {
    const real = repackLayout({ frames: drawn, current: {}, size, auto: true });
    const moved = { ...real, post: { x: real.post.x + 300, y: real.post.y + 120 } };
    const taller = drawn.map((f) => (f.key === "brief" ? { ...f, h: 1100 } : f));
    expect(repackLayout({ frames: taller, current: moved, size, auto: false })).toBeNull();
  });
});

describe("saved layout", () => {
  const layout = { frames: { report: { x: 0, y: 0 }, post: { x: 824.4, y: 16 } }, view: { x: 12, y: -40, z: 0.75 } };

  it("round-trips through storage form", () => {
    const back = parseLayout(serializeLayout(layout));
    expect(back.frames).toEqual({ report: { x: 0, y: 0 }, post: { x: 824, y: 16 } });
    expect(back.view).toEqual({ x: 12, y: -40, z: 0.75 });
  });

  it("drops anything that is not the current version", () => {
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout("not json {")).toBeNull();
    expect(parseLayout(JSON.stringify({ v: LAYOUT_VERSION + 1, frames: {} }))).toBeNull();
    expect(parseLayout(JSON.stringify([1, 2]))).toBeNull();
  });

  it("drops one broken frame and keeps the rest", () => {
    const raw = JSON.stringify({
      v: LAYOUT_VERSION,
      frames: { good: { x: 1, y: 2 }, nan: { x: "a", y: 1 }, far: { x: 1e9, y: 0 }, none: null },
      view: { x: 0, y: 0, z: 99 },
    });
    expect(parseLayout(raw)).toEqual({ frames: { good: { x: 1, y: 2 } }, view: null, at: 0 });
  });

  describe("in localStorage", () => {
    beforeEach(() => {
      const data = new Map();
      globalThis.window = {
        localStorage: {
          getItem: (k) => (data.has(k) ? data.get(k) : null),
          setItem: (k, v) => data.set(k, String(v)),
          removeItem: (k) => data.delete(k),
          key: (i) => [...data.keys()][i] ?? null,
          get length() {
            return data.size;
          },
        },
      };
    });
    afterEach(() => {
      delete globalThis.window;
    });

    it("keeps a layout per conversation", () => {
      writeLayout("c1", layout);
      expect(readLayout("c1").frames.report).toEqual({ x: 0, y: 0 });
      expect(readLayout("c2")).toBeNull();
      expect(readLayout("")).toBeNull();
    });

    it("forgets the oldest past the cap", () => {
      for (let i = 0; i < 65; i += 1) writeLayout(`c${i}`, layout);
      let count = 0;
      for (let i = 0; i < window.localStorage.length; i += 1) {
        if (window.localStorage.key(i).startsWith("duct:canvas_layout:")) count += 1;
      }
      expect(count).toBe(60);
      expect(readLayout("c64")).not.toBeNull();
    });
  });
});


describe("the desk keeps its frames in reach", () => {
  const content = { x: 0, y: 0, w: 1000, h: 800 };
  const size = { w: 1000, h: 600 };

  it("stops a pan that would leave less than 40% of the box with frames", () => {
    // Panned far right: the frames' left edge is past 60% of the box.
    expect(keepInView({ x: 900, y: 0, z: 1 }, content, size)).toEqual({ x: 600, y: 0, z: 1 });
    // Far up and left: their far corner is pulled back to 40% of the box.
    expect(keepInView({ x: -2000, y: -2000, z: 1 }, content, size)).toEqual({ x: -600, y: -560, z: 1 });
    // Anything in between moves freely.
    const free = { x: -200, y: -100, z: 1 };
    expect(keepInView(free, content, size)).toBe(free);
  });

  it("keeps small frames whole", () => {
    const small = { x: 0, y: 0, w: 100, h: 100 };
    expect(keepInView({ x: 5000, y: 0, z: 1 }, small, size)).toEqual({ x: 900, y: 0, z: 1 });
  });

  it("offers the way back when the frames are left behind, not while reading one", () => {
    expect(lostView({ x: -900, y: 0, z: 1 }, content, size)).toBe(true); // mostly off screen
    expect(lostView({ x: 400, y: 200, z: 0.1 }, content, size)).toBe(true); // zoomed far out
    expect(lostView({ x: -300, y: -300, z: 2 }, content, size)).toBe(false); // zoomed in, screen full
    expect(lostView({ x: 200, y: 0, z: 0.6 }, content, size)).toBe(false); // fitted
  });
});

describe("placing a frame where it was asked for", () => {
  const size = { w: 200, h: 200 };
  it("takes the spot when there is room", () => {
    expect(placeAt([{ x: 0, y: 0, w: 100, h: 100 }], size, { x: 401, y: 90 })).toEqual({ x: 400, y: 88 });
  });
  it("goes beside what is in the way when there is not", () => {
    const wall = { x: 300, y: 0, w: 400, h: 400 };
    const at = placeAt([wall], size, { x: 250, y: 40 });
    expect(overlaps({ ...at, ...size }, wall)).toBe(false);
  });
});

describe("frames that build on one another", () => {
  const keys = (frames) => familyOrder(frames).map((f) => f.key);
  it("puts each one straight after the frame it builds on", () => {
    expect(keys([
      { key: "data" }, { key: "other" },
      { key: "cost", buildsOn: ["data"] },
      { key: "plan", buildsOn: ["cost", "other"] },
      { key: "blog", buildsOn: ["data"] },
    ])).toEqual(["data", "cost", "plan", "blog", "other"]);
  });
  it("loses no frame to a link that goes nowhere, to itself or in a circle", () => {
    expect(keys([{ key: "a", buildsOn: ["gone"] }, { key: "b", buildsOn: ["b"] }])).toEqual(["a", "b"]);
    expect(keys([{ key: "a", buildsOn: ["b"] }, { key: "b", buildsOn: ["a"] }]).sort()).toEqual(["a", "b"]);
  });

  const from = { x: 0, y: 0, w: 100, h: 400 };
  it("leaves by the side that faces the other frame", () => {
    expect(linkBetween(from, { x: 164, y: 0, w: 100, h: 100 }).end).toEqual({ x: 154, y: 60 });
    expect(linkBetween(from, { x: -164, y: 0, w: 100, h: 100 }).end).toEqual({ x: -54, y: 60 });
    expect(linkBetween(from, { x: 0, y: 464, w: 60, h: 100 })).toEqual({ d: "M 30 400 C 30 427 30 427 30 454", end: { x: 30, y: 454 } });
  });
  it("draws nothing between frames that overlap or are not placed", () => {
    expect(linkBetween(from, { x: 50, y: 50, w: 100, h: 100 })).toBe(null);
    expect(linkBetween(from, undefined)).toBe(null);
  });
});

describe("the arrangement kept on the conversation (issue 812)", () => {
  it("reads the frames and when they were arranged, and nothing else", () => {
    const remote = parseRemoteLayout({ frames: { a: { x: 10, y: 20 }, bad: { x: "no" } }, at: 500, view: { x: 1, y: 1, z: 1 } });
    expect(remote).toEqual({ frames: { a: { x: 10, y: 20 } }, view: null, at: 500 });
  });

  it("is nothing when the conversation holds no places", () => {
    expect(parseRemoteLayout(null)).toBeNull();
    expect(parseRemoteLayout({ frames: {}, at: 9 })).toBeNull();
  });

  it("replaces this browser's only when it was arranged later", () => {
    const remote = { frames: { a: { x: 0, y: 0 } }, at: 200 };
    expect(remoteIsNewer(100, remote)).toBe(true);
    expect(remoteIsNewer(300, remote)).toBe(false);
    expect(remoteIsNewer(0, null)).toBe(false);
  });

  it("keeps when a browser's layout was saved", () => {
    const back = parseLayout(serializeLayout({ frames: { a: { x: 1, y: 2 } } }, 1234));
    expect(back.at).toBe(1234);
  });
});
