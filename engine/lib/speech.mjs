// Where speech starts and stops, measured from the audio rather than read off a transcript.
// ASR word boundaries are not cut points: two words can be reported apart while the waveform shows
// unbroken voicing, and cutting there slices a phoneme. The threshold is set from each clip's MEASURED
// noise floor, so the same numbers work for a quiet room and a noisy one.
// Approach adapted from veedstudio/open-edit `speech-probe` (Apache-2.0).
import { execFileSync } from "node:child_process";
import { FFMPEG, guardInputs } from "./ffmpeg.mjs";

const RATE = 16000;
/** Below this much floor-to-peak range there is no speech to separate from the floor. */
export const MIN_DYNAMIC_RANGE_DB = 6;

/** dBFS of each fixed window of 16-bit mono PCM. */
export function envelopeOf(pcm, windowSamples) {
  const out = [];
  for (let i = 0; i + windowSamples <= pcm.length; i += windowSamples) {
    let sum = 0;
    for (let j = i; j < i + windowSamples; j++) sum += pcm[j] * pcm[j];
    const rms = Math.sqrt(sum / windowSamples);
    out.push(rms > 0 ? 20 * Math.log10(rms / 32768) : -100);
  }
  return out;
}

const maps = new WeakMap();

/**
 * Which 10 ms windows are speech: over the threshold, minus clicks. A voiced run of 30 ms or less with 50 ms
 * of quiet on both sides is a lip smack or a mouse, not a word; counted as speech it splits one pause into
 * two, and neither half is then long enough to shorten (it left a 1.6 s hole at a beat in a published
 * video). Pure (kept per envelope, since every step of a cut asks for the same one).
 */
export function speechMap(env, threshold) {
  const hit = maps.get(env);
  if (hit?.threshold === threshold) return hit.map;
  const raw = (w) => (env[w] ?? -100) >= threshold;
  const map = Uint8Array.from(env, (v) => (v >= threshold ? 1 : 0));
  const quietRun = (from, step) => {
    let n = 0;
    for (let k = from; k >= 0 && k < env.length && !raw(k) && n < 5; k += step) n++;
    return n;
  };
  for (let i = 0; i < env.length; ) {
    if (!raw(i)) {
      i++;
      continue;
    }
    let j = i;
    while (j < env.length && raw(j)) j++;
    if (j - i <= 3 && quietRun(i - 1, -1) === 5 && quietRun(j, 1) === 5) map.fill(0, i, j);
    i = j;
  }
  maps.set(env, { threshold, map });
  return map;
}

export function percentile(values, p) {
  if (!values.length) return -100;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))];
}

/**
 * Floor = 10th percentile of the envelope; threshold = floor + min(12 dB, 35% of the floor-to-peak range).
 * Generous on purpose: a false gap costs a bad cut, a missed gap only a cut opportunity.
 */
export function analyse(envelope, windowMs, gapMs, rangeStart = 0) {
  const floor = percentile(envelope, 0.1);
  const peak = envelope.reduce((hi, v) => (v > hi ? v : hi), -100);
  const threshold = Math.min(floor + 12, floor + (peak - floor) * 0.35);
  const base = { floor, peak, threshold, windowMs, rangeStart };
  if (!envelope.length || peak - floor < MIN_DYNAMIC_RANGE_DB) {
    return { ...base, speechFound: false, onset: null, decay: null, gaps: [] };
  }
  const sec = (i) => rangeStart + (i * windowMs) / 1000;
  const voiced = envelope.map((v) => v >= threshold);
  const first = voiced.indexOf(true);
  const last = voiced.lastIndexOf(true);
  const gaps = [];
  let runStart = null;
  for (let i = first; i <= last + 1; i++) {
    if (i <= last && !voiced[i]) {
      if (runStart == null) runStart = i;
    } else if (runStart != null) {
      if ((i - runStart) * windowMs >= gapMs) {
        gaps.push({ start: sec(runStart), end: sec(i), duration: ((i - runStart) * windowMs) / 1000 });
      }
      runStart = null;
    }
  }
  return { ...base, speechFound: first !== -1, onset: first === -1 ? null : sec(first), decay: last === -1 ? null : sec(last + 1), gaps };
}

/** Decode [from, to) seconds of a file's audio and find its speech gaps. */
export function probeSpeech(path, { from = 0, to = null, windowMs = 10, gapMs = 250, audioStream = 0 } = {}) {
  const args = ["-v", "error", "-ss", String(from)];
  if (to != null) args.push("-t", String(to - from));
  args.push("-i", path, "-map", `0:a:${audioStream}`, "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-");
  const raw = execFileSync(FFMPEG, guardInputs(args), { maxBuffer: 1024 * 1024 * 1024 });
  const pcm = new Int16Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 2));
  return analyse(envelopeOf(pcm, Math.round((RATE * windowMs) / 1000)), windowMs, gapMs, from);
}
