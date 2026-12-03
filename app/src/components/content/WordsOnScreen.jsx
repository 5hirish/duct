"use client";

import { useEffect, useMemo, useState } from "react";
import { Trans } from "@lingui/react/macro";
import StageView from "@/components/artifacts/host/StageView";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { FAILURE } from "@/lib/artifactFormat";
import { getPostClip, mediaUrl, savePostTake } from "@/lib/contentApi";
import { SHORT_TEMPLATE, shortRun } from "@/lib/shortRun";

/**
 * A video post's take with the post's own words over it, and the button
 * that saves the two as one video.
 *
 * The preview is the captioned-short template on a stage along time: the
 * take plays under the words, and what is seen is what is saved. Saving
 * records the take with the words in this browser (lib/stageExport.js),
 * which takes as long as the clip, then keeps the result as a new take of
 * the post and makes it the one that publishes. The take without words
 * stays, to go back to.
 *
 * @param postId  The post.
 * @param take    The take shown (`url`, `asset_id`, `duration_seconds`).
 * @param words   `{ hook, close }` (lib/shortRun.js `wordsOf`).
 * @param onSaved `(post)` with the post as the server returned it.
 */
export default function WordsOnScreen({ postId, take, words, onSaved }) {
  const [artifact, setArtifact] = useState(null);
  useEffect(() => {
    let live = true;
    import("@/artifacts/index.gen").then((m) => live && setArtifact(m.ARTIFACTS[SHORT_TEMPLATE]));
    return () => {
      live = false;
    };
  }, []);
  const run = useMemo(() => shortRun(words, take), [words, take]);
  // The preview plays the take from where it is stored; only saving has to
  // read it back, and fetches its own copy.
  const media = useMemo(() => ({ [take.url]: mediaUrl(take.url) }), [take.url]);
  const [state, setState] = useState({ step: "idle" });

  async function save() {
    if (!run || !artifact || state.step !== "idle" && state.step !== "failed") return;
    setState({ step: "getting" });
    let own = "";
    try {
      const { exportClip } = await import("@/lib/stageExport");
      own = URL.createObjectURL(await getPostClip(postId, take.asset_id));
      let shown = -1;
      const out = await exportClip({
        artifact,
        run,
        media: { [take.url]: own },
        onProgress: (done, of) => {
          const percent = Math.min(100, Math.round((done / of) * 100));
          if (percent !== shown) setState({ step: "recording", percent: (shown = percent) });
        },
      });
      setState({ step: "saving" });
      onSaved?.(await savePostTake(postId, out.blob, { fromAssetId: take.asset_id, seconds: out.seconds }));
      setState({ step: "idle" });
    } catch (error) {
      setState({ step: "failed", cannot: error?.code === FAILURE.host });
    } finally {
      if (own) URL.revokeObjectURL(own);
    }
  }

  if (!run) return null;
  const percent = state.percent;
  const busy = state.step === "getting" || state.step === "recording" || state.step === "saving";
  return (
    <div className="mx-auto flex w-full max-w-xs flex-col gap-3">
      {artifact ? <StageView artifact={artifact} run={run} media={media} maxHeight={480} /> : <Skeleton className="aspect-[9/16] w-full rounded-2xl" />}
      <Button onClick={save} disabled={busy || !artifact}>
        {busy && <Spinner className="size-3.5" />}
        {state.step === "getting" && <Trans>Getting the clip…</Trans>}
        {state.step === "recording" && <Trans>Recording… {percent}%</Trans>}
        {state.step === "saving" && <Trans>Saving…</Trans>}
        {!busy && <Trans>Save with the words on it</Trans>}
      </Button>
      {!busy && state.step !== "failed" && (
        <p className="text-center text-xs text-muted-foreground">
          <Trans>Saving records the clip with its words, so it takes as long as the clip. Keep this tab open.</Trans>
        </p>
      )}
      {state.step === "failed" && (
        <p role="alert" className="text-center text-xs text-destructive">
          {state.cannot ? (
            <Trans>This browser can't save video. Open Duct in Chrome or in the desktop app.</Trans>
          ) : (
            <Trans>The video couldn't be saved. Try again.</Trans>
          )}
        </p>
      )}
    </div>
  );
}
