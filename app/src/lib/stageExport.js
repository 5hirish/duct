// A stage along time, saved as a video: the clip with its words over it.
//
// The film is the host's and the words are the template's (TimeStage). To
// save both as one file, the export asks the template's page for every frame
// as a still, keeps each stretch where the words do not change as one
// picture on a clear ground, then plays the clip onto a canvas with the
// right picture over it and records the canvas with the clip's own sound.
//
// It records in real time, with the browser's own encoder, so it needs no
// helper beside the app: a 14 second clip takes 14 seconds. It is the first
// way out, not the last: Editor Studio's render helper (#599) will render
// frame by frame, and this stays for where there is no helper.
//
// The file must be an MP4, which is what every platform takes. Chrome 126+,
// Edge and the desktop app's WebKit record one; a browser that cannot is
// told so (`FAILURE.host`) and nothing is recorded.

import { FAILURE, stageOf, stagePositions, stageUnder } from "./artifactFormat.js";
import { StageError } from "./stageHost.js";

/** The MP4s a recorder may be asked for, best first. */
export const RECORD_TYPES = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4"];

/** The first MP4 this browser records, or null. */
export function recordType(supports = (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
  return RECORD_TYPES.find((type) => supports(type)) || null;
}

/** Seconds as a clock reads them: 75.4 is "1:15". */
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Every frame's still, as the stretches where it does not change:
 * `[{ from, to, html }]`, covering 0 to `length` with no gap. A video's
 * words change a few times, not thirty times a second, so a few pictures
 * stand for hundreds of frames.
 */
export function overlaySpans(frames, length) {
  const spans = [];
  for (const { at, html } of frames) {
    const last = spans[spans.length - 1];
    if (last && last.html === html) continue;
    if (last) last.to = at;
    spans.push({ from: at, to: length, html });
  }
  return spans;
}

/** The stretch that holds a moment, or the last one for a moment past the end. */
export const spanAt = (spans, at) => spans.find((s) => at >= s.from && at < s.to) || spans[spans.length - 1] || null;

/**
 * Where a clip is drawn in a frame so it covers it, as `object-fit: cover`
 * does: `[sx, sy, sw, sh]` of the clip to draw over the whole frame.
 */
export function coverCrop(clipWidth, clipHeight, width, height) {
  const scale = Math.max(width / clipWidth, height / clipHeight);
  const sw = width / scale;
  const sh = height / scale;
  return [(clipWidth - sw) / 2, (clipHeight - sh) / 2, sw, sh];
}

const once = (target, name, within = 15000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new StageError(FAILURE.timeout, name)), within);
    target.addEventListener(name, () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * A stage along time as one MP4.
 *
 * @param artifact   One entry of `ARTIFACTS` whose stage runs along time.
 * @param run        The data, already held to the artifact's schema.
 * @param media      The clip's `uri` to a url this document may play and
 *                   read back: a blob: url, or one on this origin. A clip
 *                   from another origin cannot be recorded.
 * @param onProgress `(done, of)` in seconds, while it records.
 *
 * Resolves to `{ blob, type, width, height, seconds }`. Throws a
 * `StageError`: `host` when this browser records no MP4, `contract` when
 * the run has no stage or no clip, and the stage's own failures.
 */
export async function exportClip({ artifact, run, media = {}, values = {}, onProgress }) {
  const type = recordType();
  if (!type) throw new StageError(FAILURE.host, "this browser records no MP4");
  const stage = stageOf(artifact.manifest, run);
  if (!stage || stage.along !== "time") throw new StageError(FAILURE.contract, "the run has no stage along time");
  const clip = stageUnder(artifact.manifest, run)[0];
  const src = clip && media[clip.uri];
  if (!src) throw new StageError(FAILURE.contract, "the run has no clip to put the words on");

  // Imported here: the capture brings its drawing library, and most sessions
  // never export.
  const { captureStill, withStage } = await import("./stageCapture.js");
  const frames = await withStage({ artifact, run, media: {}, values, stages: [stage] }, async (seek) => {
    const out = [];
    for (const at of stagePositions(stage)) out.push({ at, html: (await seek(stage, at, { still: true })).html });
    return out;
  });
  const spans = overlaySpans(frames, stage.length);
  // One picture for each different still, however often it comes back.
  const pictures = new Map();
  for (const span of spans) {
    if (pictures.has(span.html)) continue;
    const png = await captureStill(span.html, { width: stage.width, height: stage.height, clear: true });
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    pictures.set(span.html, image);
  }

  const video = document.createElement("video");
  video.playsInline = true;
  video.preload = "auto";
  video.src = src;
  const canvas = document.createElement("canvas");
  canvas.width = stage.width;
  canvas.height = stage.height;
  const ctx = canvas.getContext("2d");
  let audio = null;
  let recorder = null;
  try {
    if (video.readyState < 2) await once(video, "loadeddata");
    const length = Math.min(stage.length, Number.isFinite(video.duration) ? video.duration : stage.length);
    const crop = coverCrop(video.videoWidth, video.videoHeight, stage.width, stage.height);
    const paint = () => {
      ctx.drawImage(video, ...crop, 0, 0, stage.width, stage.height);
      const over = spanAt(spans, video.currentTime);
      if (over) ctx.drawImage(pictures.get(over.html), 0, 0, stage.width, stage.height);
    };
    paint(); // the first frame, before anything is recorded

    const stream = canvas.captureStream(stage.fps || 30);
    // The clip's own sound, through an audio graph that plays to nobody.
    try {
      audio = new AudioContext();
      const out = audio.createMediaStreamDestination();
      audio.createMediaElementSource(video).connect(out);
      for (const track of out.stream.getAudioTracks()) stream.addTrack(track);
    } catch {
      // A clip with no sound, or no audio graph here: a silent film. A
      // context made before the graph failed is let go now.
      audio?.close().catch(() => {});
      audio = null;
    }
    recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000 });
    const chunks = [];
    recorder.addEventListener("dataavailable", (e) => e.data.size && chunks.push(e.data));
    const stopped = once(recorder, "stop", (length + 30) * 1000);
    // Awaited below; a clip that fails to play throws before then, and its
    // timeout must not surface later as a second, unrelated error.
    stopped.catch(() => {});

    let done = false;
    const each = () => {
      if (done) return;
      paint();
      onProgress?.(Math.min(video.currentTime, length), length);
      if (video.ended || video.currentTime >= length) {
        done = true;
        video.pause();
        recorder.stop();
        return;
      }
      // The clip's own frames where the browser says when they come.
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(each);
      else requestAnimationFrame(each);
    };
    video.addEventListener("ended", each, { once: true });
    await audio?.resume().catch(() => {});
    // Recording starts once the clip is playing: started before, the file
    // opened on a still head as long as the clip took to begin.
    await video.play();
    recorder.start();
    each();
    await stopped;
    const blob = new Blob(chunks, { type: type.split(";")[0] });
    if (!blob.size) throw new StageError(FAILURE.block, "nothing was recorded");
    return { blob, type: blob.type, width: stage.width, height: stage.height, seconds: length };
  } catch (error) {
    if (error instanceof StageError) throw error;
    throw new StageError(FAILURE.block, String(error?.message || error).slice(0, 200));
  } finally {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    video.pause();
    video.removeAttribute("src");
    video.load();
    audio?.close().catch(() => {});
  }
}
