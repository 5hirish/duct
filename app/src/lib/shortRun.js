// A video post as a run of the captioned-short template
// (src/artifacts/captioned-short): its take, with the post's own words on it.
//
// The words are ones the post already has. The hook the agent wrote for it
// stands over the first seconds, which is where a short video is kept or
// lost, and its save line closes it. Nothing here is timed to speech: a
// caption for each spoken line needs the clip heard, which is not built.
//
// Plain module: `npm test` runs it under Node.

export const SHORT_TEMPLATE = "duct/artifacts/captioned-short";
// What the platforms count as watching: the hook holds the screen that long.
export const HOOK_SECONDS = 3;
export const CLOSE_SECONDS = 2.5;
// The value the platforms' "AI-generated" labels read (lib/artifactFormat.js AI_MADE).
const AI_MADE = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

const said = (text, max) => String(text || "").replace(/(?:\\r)?\\n/g, "\n").trim().slice(0, max);

/** The words a video post has to put on screen: `{ hook, close }`, either may be "". */
export const wordsOf = (post) => ({ hook: said(post?.hook_text, 160), close: said(post?.save_cta, 200) });

/** Whether a take could carry words: the post has some, and the take has not got them already. */
export function canCarryWords(words, take) {
  return Boolean(take && !take.words_on_screen && Number(take.duration_seconds) > 0 && (words?.hook || words?.close));
}

/**
 * The run: the take under the words, the hook over its first seconds, the
 * closing line over its last. Null when there is nothing to draw: no take
 * of a known length, or no words.
 */
export function shortRun(words, take) {
  const duration = Number(take?.duration_seconds);
  if (!take?.url || !(duration > 0) || !(words?.hook || words?.close)) return null;
  const until = words.hook ? Math.min(HOOK_SECONDS, duration) : 0;
  const run = { duration };
  if (words.hook) run.hook = { text: words.hook, until };
  // The closing line only where it has room after the hook.
  const from = Math.max(until, duration - CLOSE_SECONDS);
  if (words.close && duration - from >= 1) run.captions = [{ text: words.close, from, to: duration }];
  run.shots = [
    {
      from: 0,
      to: duration,
      media: {
        type: "resource_link",
        uri: take.url,
        name: String(take.asset_id || "take"),
        mimeType: String(take.mime_type || "").startsWith("video/") ? take.mime_type : "video/mp4",
        // A clip a model made says so, so what is saved from it can too.
        ...(take.model ? { digitalSourceType: AI_MADE } : {}),
      },
    },
  ];
  return run;
}
