/**
 * Plays an edit nobody has rendered (issue #604): the kept pieces of a
 * recording one after another, as the finished video will have them.
 *
 * The sound is the clock. A media element cannot be it: WebKit takes a third
 * of a second to bring up the sound of an element that was muted or moved
 * (measured, 2026-12-10), so at every cut a word would be missing. The helper
 * writes the recording's sound out as plain samples (its `listen` job), this
 * plays exactly the kept ones, and a join falls on the sample it will fall on
 * in the render, with the same 30 ms crossfade.
 *
 * The pictures follow. Each track (the screen, the camera) is a few muted
 * video elements on the same file: one shows the piece being heard, the others
 * already wait at the next ones and are rolling when their join comes. A
 * picture that is late holds the last frame; the sound never waits for it.
 *
 * A wait the helper kept plays as the render plays it: its pictures that many
 * times faster, and silence for exactly as long as it lasts.
 *
 * Nothing here knows React, and nothing is uploaded: the files are played
 * from the person's own folder.
 */

import { cutLength, pieceAt, toCut, toRecording } from "./cutTimeline.js";

// ---------------------------------------------------------------------------
// Sound
// ---------------------------------------------------------------------------

/** The render's crossfade at a join (`crossfadeMs` in `engine/lib/render.mjs`). */
const JOIN_SECONDS = 0.03;
// Inside a piece one stretch runs into the next over this; it is the same sound on both sides.
const SEAM_SECONDS = 0.005;
// A hidden window's timers run once a second, so this much is always queued.
const AHEAD_SECONDS = 2.5;
const STRETCH_SECONDS = 4;
const LOOK_MS = 150;
// The first sound waits this long, so the pictures, which are slower off the mark, start with it.
const START_SECONDS = 0.15;
// An edit or another speed while it plays: the pictures are running already, so the gap is kept too short to hear.
const GO_ON_SECONDS = 0.02;
// The recording is read in stretches this long and the last few kept: about ten megabytes.
const CHUNK_SECONDS = 5;
const CHUNKS_KEPT = 24;

/**
 * Samples played `speed` times as fast at the same pitch, so a voice at 2×
 * is quick and not squeaky. Short windows are laid closer together than they
 * were taken, each slid to where it lines up best with the one before (WSOLA).
 */
export function quicken(samples, speed, rate) {
  if (speed === 1 || !samples.length) return samples;
  const hop = Math.round(rate * 0.015);
  const reach = Math.round(rate * 0.006);
  const out = new Float32Array(Math.max(1, Math.round(samples.length / speed)));
  const weight = new Float32Array(out.length);
  let natural = 0;
  for (let to = 0; to < out.length; to += hop) {
    const ideal = Math.round(to * speed);
    let from = ideal;
    if (to > 0) {
      let best = -Infinity;
      for (let at = Math.max(0, ideal - reach); at <= ideal + reach; at += 2) {
        let match = 0;
        for (let i = 0; i < hop; i += 4) match += (samples[at + i] || 0) * (samples[natural + i] || 0);
        if (match > best) {
          best = match;
          from = at;
        }
      }
    }
    for (let i = 0; i < 2 * hop && to + i < out.length && from + i < samples.length; i += 1) {
      const window = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / hop);
      out[to + i] += samples[from + i] * window;
      weight[to + i] += window;
    }
    natural = from + hop;
  }
  for (let i = 0; i < out.length; i += 1) if (weight[i] > 0.01) out[i] /= weight[i];
  return out;
}

/** The kept sound, queued a little ahead on an `AudioContext`, and the clock that comes with it. */
export class CutSound {
  /**
   * @param context  An `AudioContext`, resumed by the click that plays.
   * @param source   `{ rate, read(offset, length) }`: 16-bit mono samples, read as bytes. Null for a recording with no sound.
   * @param onEnd    The last piece has been heard.
   */
  constructor({ context, source, onEnd }) {
    this.context = context;
    this.source = source;
    this.onEnd = onEnd;
    this.gain = context.createGain();
    this.gain.connect(context.destination);
    this.laid = [];
    this.speed = 1;
    this.playing = false;
    this.moment = 0;
    this.chunks = new Map();
    this.queued = new Set();
    // Every play, seek or edit is a run of its own; what an earlier one was still reading is dropped.
    this.run = 0;
  }

  /** Where the ear is, in seconds of the cut. */
  now() {
    if (!this.playing) return this.moment;
    const heard = this.context.currentTime - (this.context.outputLatency || 0) - this.startsAt;
    return Math.min(cutLength(this.laid), this.moment + Math.max(0, heard) * this.speed);
  }

  setVolume(volume) {
    this.gain.gain.setTargetAtTime(volume, this.context.currentTime, 0.01);
  }

  setSpeed(speed) {
    if (speed === this.speed) return;
    const at = this.now();
    this.speed = speed;
    if (this.playing) this.play(at, GO_ON_SECONDS);
  }

  /** Another cut of the same recording, gone on with from the same moment of the recording. */
  setCut(laid) {
    const was = toRecording(this.laid, this.now());
    const fresh = !this.laid.length;
    this.laid = laid;
    const at = fresh ? this.moment : toCut(laid, was);
    if (this.playing) this.play(at, GO_ON_SECONDS);
    else this.moment = at;
  }

  seek(moment) {
    const at = Math.max(0, Math.min(cutLength(this.laid), moment));
    if (this.playing) this.play(at);
    else this.moment = at;
  }

  play(moment = this.moment, after = START_SECONDS) {
    this.silence();
    this.playing = true;
    this.moment = moment;
    this.startsAt = Infinity;
    this.fill(this.run, after);
  }

  pause() {
    this.moment = this.now();
    this.playing = false;
    this.silence();
  }

  /** Stop what is queued, faded over a few milliseconds so it does not click. */
  silence() {
    this.run += 1;
    const until = this.context.currentTime + SEAM_SECONDS;
    for (const { node, level } of this.queued) {
      level.gain.setTargetAtTime(0, this.context.currentTime, SEAM_SECONDS / 4);
      node.stop(until + SEAM_SECONDS);
    }
    this.queued.clear();
  }

  async fill(run, after) {
    const { context } = this;
    let moment = this.moment;
    let at = null;
    const still = () => run === this.run;
    while (still()) {
      if (moment >= cutLength(this.laid) - 1e-4) {
        // `at` is when the last sample ends; null when there was nothing left to play.
        await sleep(Math.max(0, ((at ?? 0) - context.currentTime) * 1000));
        if (!still()) return;
        this.pause();
        this.moment = cutLength(this.laid);
        this.onEnd?.();
        return;
      }
      if (at !== null && at > context.currentTime + AHEAD_SECONDS) {
        await sleep(LOOK_MS);
        continue;
      }
      const n = pieceAt(this.laid, moment);
      const piece = this.laid[n];
      const pace = this.speed * piece.speed;
      const from = toRecording(this.laid, moment);
      // A muted piece is nothing to read: it is one stretch of silence, however long.
      const to = piece.mute ? piece.end : Math.min(piece.end, from + STRETCH_SECONDS);
      const last = to >= piece.end - 1e-4;
      const opens = n > 0 && from <= piece.start + 1e-4 ? JOIN_SECONDS : SEAM_SECONDS;
      const closes = last ? JOIN_SECONDS : SEAM_SECONDS;
      const heard = piece.mute ? null : await this.samples(from, to + closes * pace);
      if (!still()) return;
      if (at === null) {
        at = context.currentTime + after;
        this.startsAt = at;
      } else if (at < context.currentTime) {
        // The disk was slower than the ear: the clock waits with the sound.
        const late = context.currentTime + SEAM_SECONDS * 4 - at;
        at += late;
        this.startsAt += late;
      }
      // A piece's last stretch ends where the cut says it does, on the render's frame, not where its speed alone would.
      const ends = last ? piece.at + piece.lasts : moment + (to - from) / piece.speed;
      const lasts = (ends - moment) / this.speed;
      if (heard) this.queue(quicken(heard, pace, this.source.rate), at, lasts, opens, closes);
      at += lasts;
      moment = last && n + 1 < this.laid.length ? this.laid[n + 1].at : last ? cutLength(this.laid) : ends;
    }
  }

  queue(samples, at, lasts, opens, closes) {
    const { context } = this;
    const buffer = context.createBuffer(1, samples.length, this.source.rate);
    buffer.copyToChannel(samples, 0);
    const node = context.createBufferSource();
    const level = context.createGain();
    node.buffer = buffer;
    level.gain.setValueAtTime(0, at);
    level.gain.linearRampToValueAtTime(1, at + Math.min(opens, lasts / 2));
    level.gain.setValueAtTime(1, at + lasts);
    level.gain.linearRampToValueAtTime(0, at + lasts + closes);
    node.connect(level).connect(this.gain);
    node.start(at);
    node.stop(at + lasts + closes);
    const entry = { node, level };
    this.queued.add(entry);
    node.onended = () => {
      this.queued.delete(entry);
      level.disconnect();
    };
  }

  /** The recording's sound from one second to another. Null where it has none. */
  async samples(from, to) {
    if (!this.source) return null;
    const { rate } = this.source;
    const first = Math.round(from * rate);
    const out = new Float32Array(Math.max(1, Math.round(to * rate) - first));
    const size = CHUNK_SECONDS * rate;
    const numbers = [];
    for (let n = Math.floor(first / size); n * size < first + out.length; n += 1) numbers.push(n);
    const chunks = await Promise.all(numbers.map((n) => this.chunk(n)));
    chunks.forEach((chunk, i) => {
      const at = numbers[i] * size - first;
      const skip = Math.max(0, -at);
      const part = chunk.subarray(skip, Math.max(skip, Math.min(chunk.length, out.length - at)));
      if (part.length) out.set(part, Math.max(0, at));
    });
    return out;
  }

  chunk(n) {
    let chunk = this.chunks.get(n);
    if (chunk) {
      this.chunks.delete(n);
    } else {
      const bytes = CHUNK_SECONDS * this.source.rate * 2;
      chunk = this.source.read(n * bytes, bytes).then(
        (data) => {
          const pcm = new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1);
          return Float32Array.from(pcm, (v) => v / 32768);
        },
        () => {
          // A stretch that could not be read is silent, and asked for again the next time.
          this.chunks.delete(n);
          return new Float32Array(0);
        },
      );
    }
    this.chunks.set(n, chunk);
    if (this.chunks.size > CHUNKS_KEPT) this.chunks.delete(this.chunks.keys().next().value);
    return chunk;
  }

  close() {
    this.playing = false;
    this.silence();
    this.gain.disconnect();
    this.chunks.clear();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** How many video elements one track needs: the piece on screen and the two after it. */
export const PICTURES = 3;
// A waiting picture starts this long before its join, which is how long it takes to be running and in step.
const ROLL_SECONDS = 0.6;
// Pieces starting within this are given an element to wait in.
const CUE_SECONDS = 12;
// A picture this close to the sound is in step: about three frames, which nobody sees on lips or a cursor.
const IN_STEP = 0.1;
// Further off than this it is put right by a jump; closer, by playing a little faster or slower.
const JUMP = 0.35;
const JUMP_AGAIN_MS = 400;
const BEND = 0.4;
// The fastest a browser plays a video (Chromium refuses more). A wait faster still keeps up by jumps.
const FASTEST = 16;

/** One file's pictures, kept in step with a moment of the cut. */
export class CutPictures {
  /**
   * @param elements  `PICTURES` muted `<video>`s on one file.
   * @param offset    Seconds this file began after the screen did.
   */
  constructor(elements, offset = 0) {
    this.offset = offset;
    this.slots = elements.map((el) => ({ el, piece: -1, jumped: -Infinity }));
    this.shown = null;
    this.laid = null;
  }

  follow(laid, moment, { playing, speed }) {
    if (laid !== this.laid) {
      // Another cut: what waited, waited for something else. The frame on screen stays until its place is found.
      for (const slot of this.slots) slot.piece = -1;
      this.laid = laid;
    }
    const n = pieceAt(laid, moment);
    if (n < 0) return;
    // An element whose piece has gone by is free again; the one on screen is until the next takes over.
    const free = () => this.slots.find((slot) => slot !== this.shown && slot.piece < n) || (this.shown?.piece < n ? this.shown : null);
    const give = (piece) => {
      const slot = this.slots.find((one) => one.piece === piece) || (this.shown?.piece === -1 && piece === n ? this.shown : free());
      if (slot) slot.piece = piece;
      return slot;
    };

    const current = give(n);
    if (current) {
      this.hold(current, moment, { playing, speed });
      if (current !== this.shown && (!this.shown || this.ready(current, moment, speed))) this.show(current);
    }
    for (let k = n + 1; k < laid.length && laid[k].at - moment < CUE_SECONDS * speed; k += 1) {
      const slot = give(k);
      if (!slot || slot === this.shown) break;
      const wait = laid[k].at - moment;
      if (playing && wait <= ROLL_SECONDS * speed) this.hold(slot, moment, { playing, speed });
      else this.rest(slot, laid[k].start - this.offset - ROLL_SECONDS * speed * laid[k].speed);
    }
    for (const slot of this.slots) {
      // Nobody's piece, or one that has gone by: it must not play on into what was cut.
      if (slot.piece < n && !slot.el.paused) slot.el.pause();
    }
  }

  /** Where this slot's file should be when the sound is at `moment`: before its join, that much before its piece. */
  wanted(slot, moment) {
    const piece = this.laid[slot.piece];
    return piece.start + (moment - piece.at) * piece.speed - this.offset;
  }

  ready(slot, moment, speed) {
    const { el } = slot;
    const want = this.wanted(slot, moment);
    // Before the file began or after it ended there is no right frame to wait for.
    if (want < 0 || want > el.duration) return true;
    return el.readyState >= 2 && !el.seeking && Math.abs(el.currentTime - want) < IN_STEP * speed * this.laid[slot.piece].speed;
  }

  hold(slot, moment, { playing, speed: chosen }) {
    const { el } = slot;
    // In a wait the file runs that many times faster, and may stray as many times further before a jump.
    const fast = this.laid[slot.piece].speed;
    const speed = chosen * fast;
    const want = this.wanted(slot, moment);
    const outside = want < 0 || want > el.duration;
    el.style.visibility = outside ? "hidden" : "";
    if (outside) {
      if (!el.paused) el.pause();
      return;
    }
    const off = el.currentTime - want;
    if (!playing) {
      if (!el.paused) el.pause();
      if (Math.abs(off) > 0.01) this.jump(slot, want, 0);
      return;
    }
    if (el.paused) {
      slot.to = undefined;
      el.play().catch(() => {});
    }
    if (Math.abs(off) > JUMP * fast) {
      this.jump(slot, want, JUMP_AGAIN_MS);
      return;
    }
    const bent = Math.abs(off) < 0.015 * fast ? speed : speed * (1 - Math.max(-BEND, Math.min(BEND, (off / speed) * 2)));
    const rate = Math.min(FASTEST, bent);
    if (Math.abs(el.playbackRate - rate) > 0.02 * speed) el.playbackRate = rate;
  }

  /** Waiting at the start of a piece that is still to come. */
  rest(slot, at) {
    const { el } = slot;
    if (!el.paused) el.pause();
    const to = Math.max(0, at);
    if (Math.abs(el.currentTime - to) > 0.01) this.jump(slot, to, 0);
  }

  jump(slot, to, notBefore) {
    const { el } = slot;
    const now = performance.now();
    if (el.seeking || el.readyState < 1 || now - slot.jumped < notBefore) return;
    // A paused file can stand a little off where it was put; asking again would move it there for ever.
    if (el.paused && slot.to !== undefined && Math.abs(slot.to - to) < 0.005) return;
    slot.jumped = now;
    slot.to = to;
    el.currentTime = to;
  }

  show(slot) {
    const was = this.shown;
    this.shown = slot;
    slot.el.style.opacity = "1";
    slot.el.style.zIndex = "1";
    if (was && was !== slot) {
      was.el.style.opacity = "0";
      was.el.style.zIndex = "0";
      was.piece = -1;
      if (!was.el.paused) was.el.pause();
    }
  }

  close() {
    for (const { el } of this.slots) el.pause();
  }
}
