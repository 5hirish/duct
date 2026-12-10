// ASR fixes for on-screen caption words: "Asian mode" → "Agent mode", "chat GBD" → "ChatGPT".
//
// Applied where display captions are made (`edit retime`), never to a source
// transcript: edit.json anchors cues to source word indices ({ "source": id, "word": i }), and a fix
// that merges words would shift every index after it.
//
// Keys span up to MAX_KEY_WORDS words and match ignoring case and punctuation; the last word's
// trailing punctuation is kept unless the fix ends in its own. CAPTION_FIXES holds only fixes that
// are safe anywhere on this channel. Context-dependent ones ("cloud" → "Claude", "install" →
// "installed") belong in the per-Short spec.json `fixes` or the edit.json `fixes`, which win over these.
export const CAPTION_FIXES = {
  "Asian mode": "Agent mode",
  "chat GBD": "ChatGPT",
  "chat GPT": "ChatGPT",
  "cloud code": "Claude Code",
  "USB C": "USB-C",
  USBC: "USB-C",
  "M C Ps": "MCPs",
  MCPS: "MCPs",
  github: "GitHub",
};

const MAX_KEY_WORDS = 3;
const normKey = (text) => text.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

/** Fix map from the channel defaults plus per-cut overrides (overrides win). */
export function captionFixes(overrides = {}) {
  return new Map(Object.entries({ ...CAPTION_FIXES, ...overrides }).map(([k, v]) => [normKey(k), v]));
}

/**
 * Words ({ text, startMs, endMs, ... }) with fixes applied. A multi-word match becomes one word
 * spanning the matched words' time; other fields come from the first word.
 * @param {Array<{ text: string; startMs: number; endMs: number; timestampMs?: number | null }>} words
 * @param {Map<string, string>} [fixes]
 */
export function applyCaptionFixes(words, fixes = captionFixes()) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    let merged = null;
    for (let n = MAX_KEY_WORDS; n >= 1 && !merged; n--) {
      if (i + n > words.length) continue;
      const fix = fixes.get(normKey(words.slice(i, i + n).map((w) => w.text).join(" ")));
      if (fix == null) continue;
      const last = words[i + n - 1];
      const trailing = /[.,!?]$/.test(fix) ? "" : (last.text.match(/[.,!?]+$/)?.[0] ?? "");
      merged = { ...words[i], text: fix + trailing, endMs: last.endMs };
      if (n > 1 && words[i].timestampMs != null) merged.timestampMs = last.timestampMs;
      i += n - 1;
    }
    out.push(merged ?? words[i]);
  }
  return out;
}
