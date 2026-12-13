/**
 * OpenRouter speech-to-text: POST /api/v1/audio/transcriptions with base64 audio.
 * @see https://openrouter.ai/docs/guides/overview/multimodal/stt
 *
 * Default model: NVIDIA Parakeet TDT 0.6B v3. It was the only one of 11 models in our 2026-09-30
 * bake-off that kept filler words ("um", "uh") with word timings (59 ms median onset error,
 * $0.09 per audio hour). Every other model, Whisper included, cleaned the fillers out.
 *
 * Limits: 25 MB per request and a 60 s processing timeout, so audio goes in ≤5-minute chunks.
 */
import { readFileSync } from "node:fs";

export const OPENROUTER_STT_DEFAULT_MODEL = "nvidia/parakeet-tdt-0.6b-v3";
export const OPENROUTER_CHUNK_SEC = 300;
/** Each chunk reaches this far into its neighbours so no word is cut in half at a boundary. */
export const OPENROUTER_CHUNK_OVERLAP_SEC = 1.5;

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @returns {Promise<{ text: string; duration?: number; words: Array<{ word: string; start: number; end: number }> }>}
 */
export async function transcribeWithOpenRouter({ apiKey, model, audioPath, format = "mp3", retries = 3 }) {
  const body = JSON.stringify({
    model,
    input_audio: { data: readFileSync(audioPath).toString("base64"), format },
    language: "en",
    response_format: "verbose_json",
    timestamp_granularities: ["word"],
  });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(180_000),
    });
    if (res.ok) {
      const json = await res.json();
      const words = (json.words ?? [])
        .map((w) => ({ word: String(w.word ?? w.text ?? "").trim(), start: w.start, end: w.end }))
        .filter((w) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end));
      if (!words.length) throw new Error(`OpenRouter STT returned no word timings for ${model}.`);
      return { text: String(json.text ?? "").trim(), duration: json.duration, words };
    }
    const detail = (await res.text()).slice(0, 300);
    if (attempt >= retries || !RETRYABLE.has(res.status)) {
      throw Object.assign(new Error(`OpenRouter STT ${res.status}: ${detail}`), { status: res.status });
    }
    await sleep(2000 * attempt);
  }
}

/**
 * Plan overlapping chunks. Each chunk "owns" [ownStart, ownEnd) and is transcribed from
 * [start, start + duration), which reaches OVERLAP seconds into both neighbours.
 */
export function planChunks(durationSec, chunkSec = OPENROUTER_CHUNK_SEC, overlapSec = OPENROUTER_CHUNK_OVERLAP_SEC) {
  const chunks = [];
  for (let ownStart = 0; ownStart < durationSec; ownStart += chunkSec) {
    const ownEnd = Math.min(ownStart + chunkSec, durationSec);
    const start = Math.max(0, ownStart - overlapSec);
    const end = Math.min(durationSec, ownEnd + overlapSec);
    chunks.push({ index: chunks.length, ownStart, ownEnd, start, duration: end - start, last: ownEnd >= durationSec });
  }
  return chunks;
}

/**
 * Words from one chunk (times relative to the chunk's audio) → absolute times, keeping only
 * words whose midpoint falls inside the chunk's owned window. Words cut off at a chunk edge
 * sit in the overlap, so they are dropped here and kept whole by the neighbour.
 */
export function ownedWords(chunk, words) {
  return words
    .map((w) => ({ ...w, start: w.start + chunk.start, end: w.end + chunk.start }))
    .filter((w) => {
      const mid = (w.start + w.end) / 2;
      return mid >= chunk.ownStart && (mid < chunk.ownEnd || chunk.last);
    });
}
