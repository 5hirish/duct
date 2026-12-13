import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CutPictures, CutSound, PICTURES, quicken } from "../cutPlayer.js";
import { layOut } from "../cutTimeline.js";

const RATE = 8000;

describe("a voice played faster", () => {
  const tone = Float32Array.from({ length: RATE }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / RATE));
  const crossings = (samples) => samples.reduce((n, v, i) => n + (i > 0 && samples[i - 1] < 0 && v >= 0 ? 1 : 0), 0);

  it("is shorter at the same pitch, and as loud", () => {
    for (const speed of [1.25, 1.5, 2]) {
      const quick = quicken(tone, speed, RATE);
      expect(quick.length).toBe(Math.round(tone.length / speed));
      const hertz = (crossings(quick) * RATE) / quick.length;
      expect(Math.abs(hertz - 200)).toBeLessThan(6);
      expect(Math.max(...quick)).toBeLessThan(1.05);
      expect(Math.max(...quick)).toBeGreaterThan(0.9);
    }
  });

  it("is left alone at its own speed", () => {
    expect(quicken(tone, 1, RATE)).toBe(tone);
  });
});

// A context whose clock the test moves; it keeps what was queued and when.
function fakeContext() {
  const queued = [];
  const param = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} });
  return {
    currentTime: 10,
    destination: {},
    queued,
    createGain: () => ({ gain: param(), connect: (to) => to, disconnect() {} }),
    createBuffer: (_channels, length) => ({ length, copyToChannel(samples) { this.samples = samples; } }),
    createBufferSource() {
      const node = { connect: (to) => to, start: (at) => queued.push({ at, samples: node.buffer.samples }), stop: vi.fn() };
      return node;
    },
  };
}

// Every sample says which hundredth of a second of the recording it is.
const recording = {
  rate: RATE,
  read: async (offset, length) => new Uint8Array(Int16Array.from({ length: length / 2 }, (_, i) => Math.floor(((offset / 2 + i) / RATE) * 100)).buffer),
};
const secondOf = (sample) => Math.round(sample * 32768) / 100;

describe("the kept sound", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const laid = layOut([{ start: 1, end: 2 }, { start: 5, end: 5.5 }, { start: 8, end: 9 }]);
  const settle = () => vi.advanceTimersByTimeAsync(1);

  it("is each kept piece from its own place, one right after the other", async () => {
    const context = fakeContext();
    const sound = new CutSound({ context, source: recording });
    sound.setCut(laid);
    sound.play(0);
    await settle();
    const first = context.queued[0].at;
    expect(context.queued.map(({ at, samples }) => [+(at - first).toFixed(3), secondOf(samples[0])])).toEqual([[0, 1], [1, 5], [1.5, 8]]);
    sound.close();
  });

  it("keeps the time of what is heard, and stops at the end", async () => {
    const context = fakeContext();
    const onEnd = vi.fn();
    const sound = new CutSound({ context, source: recording, onEnd });
    sound.setCut(laid);
    sound.play(0);
    expect(sound.now()).toBe(0);
    await settle();
    context.currentTime = context.queued[0].at + 1.2;
    expect(sound.now()).toBeCloseTo(1.2, 5);
    context.currentTime += 5;
    await vi.advanceTimersByTimeAsync(5000);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(sound.playing).toBe(false);
    expect(sound.now()).toBeCloseTo(2.5, 5);
    sound.close();
  });

  it("goes on from the same word when the cut changes under it", async () => {
    const context = fakeContext();
    const sound = new CutSound({ context, source: recording });
    sound.setCut(laid);
    sound.play(0);
    await settle();
    context.currentTime = context.queued[0].at + 1.2; // second 5.2 of the recording
    const before = context.queued.length;
    sound.setCut(layOut([{ start: 1, end: 9 }]));
    expect(sound.now()).toBeCloseTo(4.2, 5);
    await settle();
    expect(secondOf(context.queued[before].samples[0])).toBeCloseTo(5.2, 2);
    sound.close();
  });

  it("plays in silence, and still keeps time, where the recording has no sound", async () => {
    const context = fakeContext();
    const sound = new CutSound({ context, source: null });
    sound.setCut(laid);
    sound.play(1);
    await settle();
    expect(context.queued).toEqual([]);
    context.currentTime += 1;
    expect(sound.now()).toBeGreaterThan(1.5);
    sound.close();
  });
});

describe("the pictures", () => {
  const element = () => ({
    style: {}, currentTime: 0, duration: 60, readyState: 4, seeking: false, paused: true, playbackRate: 1,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  });
  const laid = layOut([{ start: 1, end: 3 }, { start: 10, end: 12 }]);
  const setUp = (offset) => {
    const elements = Array.from({ length: PICTURES }, element);
    return { elements, pictures: new CutPictures(elements, offset), seen: () => elements.filter((el) => el.style.opacity === "1") };
  };

  it("has the next piece waiting before its join, and shows it there", () => {
    const { elements, pictures, seen } = setUp();
    const now = { playing: true, speed: 1 };
    pictures.follow(laid, 0, now);
    expect(seen()).toEqual([elements[0]]);
    expect(elements[0].currentTime).toBe(1);
    expect(elements[1].paused).toBe(true);
    expect(elements[1].currentTime).toBeCloseTo(9.4, 5);
    pictures.follow(laid, 1.5, now);
    expect(elements[1].paused).toBe(false);
    elements[1].currentTime = 10;
    pictures.follow(laid, 2, now);
    expect(seen()).toEqual([elements[1]]);
    expect(elements[0].paused).toBe(true);
  });

  it("is blank, not a wrong frame, before a camera that began later had started", () => {
    const { elements, pictures } = setUp(1.5);
    pictures.follow(laid, 0, { playing: false, speed: 1 });
    expect(elements[0].style.visibility).toBe("hidden");
    pictures.follow(laid, 1, { playing: false, speed: 1 });
    expect(elements[0].style.visibility).toBe("");
    expect(elements[0].currentTime).toBeCloseTo(0.5, 5);
  });
});
