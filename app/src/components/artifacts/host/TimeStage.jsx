"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, Pause, Play } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Card } from "@/components/ui/card";
import { FAILURE, missing, stageCapability, stageOf, stageUnder, validate } from "@/lib/artifactFormat";
import { readHost } from "@/lib/artifactHost";
import { withFramePolicy } from "@/lib/framePolicy";
import { DRIVES, connectStage } from "@/lib/stageHost";
import { clock } from "@/lib/stageExport";

// Why a video's words could not be shown. The codes are lib/artifactFormat.js FAILURE.
const FAILURE_COPY = {
  [FAILURE.contract]: msg`This video's words are not in the shape their template expects, so they are not shown.`,
  [FAILURE.host]: msg`This template needs a newer Duct. Update Duct to see this video.`,
  [FAILURE.block]: msg`The template stopped while drawing this video's words, so they are not shown.`,
  [FAILURE.timeout]: msg`The template did not answer, so this video's words are not shown.`,
};

const NO_MEDIA = {};
const NO_VALUES = {};

/**
 * An artifact with a stage along time, played: a clip with its words over it.
 *
 * Two layers in one frame. The clip is the host's: the run lists it
 * (`stage.under`), `media` hands over something to play for its `uri`, and a
 * plain <video> plays it. The words are the template's: its page, in a
 * sandboxed frame with a clear ground, drawn at the stage's true size and
 * scaled to fit. The clip is the clock: on every frame the host sends the
 * page the clip's own time (one seek, lib/stageHost.js), so the words are
 * where the export will put them. A run with no clip plays its words over
 * black, on the host's own clock.
 *
 * Props are StageView's. `media` maps the clip's `uri` to a url this
 * document may play (a blob: url, or one on this origin).
 */
export default function TimeStage({ artifact, run, media = NO_MEDIA, values = NO_VALUES, maxHeight = 600, note = null, onFailure }) {
  const { t, i18n } = useLingui();
  const { manifest, schema, page } = artifact;
  const json = JSON.stringify(run);
  const problems = useMemo(() => (schema ? validate(schema, JSON.parse(json)) : []), [schema, json]);
  const stage = useMemo(() => (problems.length ? null : stageOf(manifest, JSON.parse(json))), [manifest, json, problems]);
  // One clip under the words for now: the first the run lists.
  const clip = useMemo(() => (stage ? stageUnder(manifest, JSON.parse(json))[0] || null : null), [manifest, json, stage]);
  const src = clip ? media[clip.uri] || null : null;
  const tooNew = useMemo(() => missing(manifest, { experimental: stageCapability(DRIVES) }).length > 0, [manifest]);

  const [broke, setBroke] = useState(null);
  useEffect(() => setBroke(null), [json, page]);
  const failure = tooNew ? FAILURE.host : !stage ? FAILURE.contract : broke;
  const failed = useRef(onFailure);
  failed.current = onFailure;
  useEffect(() => {
    if (tooNew) failed.current?.(FAILURE.host, "");
    else if (!stage) failed.current?.(FAILURE.contract, problems[0] || "");
  }, [tooNew, stage, problems]);
  const fail = useCallback((code, detail) => {
    if (code !== FAILURE.permission) setBroke(code);
    failed.current?.(code, detail);
  }, []);

  // Listening before the frame exists, as StageView and OwnBlock do.
  const frame = useRef(null);
  const conn = useRef(null);
  const [ready, setReady] = useState(0);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const live = !failure;
  useLayoutEffect(() => {
    if (!live) return undefined;
    const made = connectStage({
      getFrame: () => frame.current,
      getContext: () => readHost().context,
      onReady: () => setReady((n) => n + 1),
      onFailure: fail,
    });
    conn.current = made;
    return () => {
      made.close();
      conn.current = null;
      setReady(0);
    };
  }, [live, page, fail]);

  const doc = useMemo(() => withFramePolicy(page), [page]);
  const length = stage?.length ?? 0;
  useEffect(() => {
    if (!ready || !stage) return;
    conn.current?.show({ run: JSON.parse(json), stage, media: NO_MEDIA, values });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, json, values]);

  // The moment shown, in seconds. One seek is in flight at a time: a moment
  // that arrives meanwhile replaces the one waiting, so a slow page drops
  // frames instead of falling behind.
  const [at, setAt] = useState(0);
  const want = useRef(0);
  const busy = useRef(false);
  const push = useCallback(() => {
    if (busy.current || !conn.current || !stage) return;
    const target = want.current;
    busy.current = true;
    conn.current
      .seek(stage, target)
      .catch((error) => {
        if (error.detail !== "closed") fail(error.code, error.detail);
      })
      .finally(() => {
        busy.current = false;
        if (want.current !== target) push();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json, fail]);
  useEffect(() => {
    if (!ready || !stage) return;
    want.current = Math.min(Math.max(at, 0), length);
    push();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, at, json, values, push]);

  // Playing: the clip's own time when there is a clip, the host's otherwise.
  const video = useRef(null);
  const [playing, setPlaying] = useState(false);
  const started = useRef(0);
  useEffect(() => {
    if (!playing || !stage) return undefined;
    let raf = 0;
    const tick = () => {
      const v = src ? video.current : null;
      const now = v ? v.currentTime : (performance.now() - started.current) / 1000;
      if (now >= length || v?.ended) {
        setAt(length);
        setPlaying(false);
        return;
      }
      setAt(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, src, length]);
  useEffect(() => {
    const v = video.current;
    if (!v || !src) return;
    if (playing) v.play().catch(() => setPlaying(false));
    else v.pause();
  }, [playing, src]);
  // A new run or clip starts from the top.
  useEffect(() => {
    setPlaying(false);
    setAt(0);
  }, [json, src]);

  const move = (to) => {
    const next = Math.min(Math.max(to, 0), length);
    setAt(next);
    started.current = performance.now() - next * 1000;
    if (video.current && src) video.current.currentTime = next;
  };
  const toggle = () => {
    if (!playing && at >= length) move(0);
    else started.current = performance.now() - at * 1000;
    setPlaying((on) => !on);
  };

  const box = useRef(null);
  const [boxWidth, setBoxWidth] = useState(340);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width;
      if (width) setBoxWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [live]);

  if (failure) {
    return (
      <Card variant="quiet" role="alert">
        <p className="text-sm">{i18n._(FAILURE_COPY[failure] || FAILURE_COPY[FAILURE.block])}</p>
      </Card>
    );
  }

  const zoom = Math.min(boxWidth / stage.width, maxHeight / stage.height);
  const width = Math.max(1, Math.round(stage.width * zoom));
  const height = Math.max(1, Math.round(stage.height * zoom));
  const shown = clock(at);
  const whole = clock(length);

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-muted/20">
      <div className="flex min-h-10 items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Clapperboard className="size-3.5" /> <Trans>Video preview</Trans>
        </span>
        {note}
      </div>

      <div ref={box} className="relative flex items-center justify-center bg-black/80 p-3">
        <div className="relative overflow-hidden rounded-xl bg-black shadow-lg" style={{ width, height }}>
          {src && (
            // The clip, under the words. Its own controls are off: the
            // transport below moves the clip and the words together.
            <video ref={video} src={src} playsInline preload="auto" aria-label={t`Video clip`} className="absolute inset-0 size-full object-cover" />
          )}
          {mounted && (
            <iframe
              ref={frame}
              key={`${manifest.id}@${manifest.version}`}
              title={t`The words on screen`}
              srcDoc={doc}
              sandbox="allow-scripts"
              scrolling="no"
              // The page's ground is clear so the clip shows through. A frame
              // whose colour scheme differs from its page's is painted
              // opaque, so it is pinned to the page's own (light).
              className="absolute left-0 top-0 block origin-top-left border-0 bg-transparent"
              style={{ width: stage.width, height: stage.height, transform: `scale(${zoom})`, colorScheme: "light" }}
            />
          )}
        </div>
      </div>

      <div className="flex items-center gap-3 px-3 py-2">
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? t`Pause` : t`Play`}
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={length}
          step={1 / (stage.fps || 30)}
          value={Math.min(at, length)}
          onChange={(e) => move(Number(e.target.value))}
          aria-label={t`Position in the video`}
          aria-valuetext={t`${shown} of ${whole}`}
          className="h-6 min-w-0 flex-1 accent-primary"
        />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{`${shown} / ${whole}`}</span>
      </div>
    </div>
  );
}
