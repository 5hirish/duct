"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Smartphone } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Card } from "@/components/ui/card";
import { FAILURE, missing, sizeRatio, stageCapability, stageOf, validate } from "@/lib/artifactFormat";
import { readHost } from "@/lib/artifactHost";
import { withFramePolicy } from "@/lib/framePolicy";
import { DRIVES, connectStage } from "@/lib/stageHost";
import TimeStage from "./TimeStage";
import { cn } from "@/lib/utils";

// Why a stage could not be shown, in the person's words. The codes are
// lib/artifactFormat.js FAILURE.
const FAILURE_COPY = {
  [FAILURE.contract]: msg`These slides are not in the shape their template expects, so they are not shown.`,
  [FAILURE.host]: msg`This template needs a newer Duct. Update Duct to see these slides.`,
  [FAILURE.block]: msg`The template stopped while drawing these slides, so they are not shown.`,
  [FAILURE.timeout]: msg`The template did not answer, so these slides are not shown.`,
};

const NO_MEDIA = {};
const NO_VALUES = {};

/**
 * An artifact with a stage, drawn from one run: a carousel, a page at a
 * time, or (a stage along time) a video's words played over its clip, which
 * `TimeStage` draws with the same props.
 *
 * The template is a page the artifact brought, in a sandboxed frame under
 * the frame policy, at the stage's true size and scaled to fit: a word set
 * at 44 px in the template is 44 px of a 1080 px frame here and in the
 * picture that publishes. The host sends it the run and moves it with one
 * request (lib/stageHost.js); the export asks the same page for the same
 * positions (lib/stageCapture.js), so the preview is what publishes.
 *
 * The run is held to the artifact's data schema first, as in ArtifactView:
 * a run that breaks it is not drawn at all.
 *
 * @param artifact      One entry of `ARTIFACTS` with a stage: `{ manifest, schema, page }`.
 * @param run           The data to draw.
 * @param media         Each of the run's media `uri`s to a data: URL. Keep
 *                      its identity stable: a new object sends the run again.
 * @param values        What a brand's version of the template sets
 *                      (lib/carouselBrand.js). Stable identity, like `media`.
 * @param index         The page shown, from 0. Leave out to let the player hold it.
 * @param onIndexChange `(index)` when the person turns the page.
 * @param size          One of the manifest's sizes. Leave out to let the player hold it.
 * @param onSizeChange  `(size)` when the person picks another frame.
 * @param maxHeight     The tallest the frame is drawn, in px.
 * @param note          Shown beside the page count.
 * @param onFailure     `(code, detail)` when the stage could not be shown.
 */
export default function StageView(props) {
  // A stage along time is played, not paged: its own player, the same rules.
  return props.artifact?.manifest?.stage?.along === "time" ? <TimeStage {...props} /> : <PagesStage {...props} />;
}

function PagesStage({
  artifact,
  run,
  media = NO_MEDIA,
  values = NO_VALUES,
  index,
  onIndexChange,
  size,
  onSizeChange,
  maxHeight = 600,
  note = null,
  onFailure,
}) {
  const { t, i18n } = useLingui();
  const { manifest, schema, page } = artifact;
  const [ownIndex, setOwnIndex] = useState(0);
  const [ownSize, setOwnSize] = useState(null);
  const chosen = size ?? ownSize;

  const json = JSON.stringify(run);
  const problems = useMemo(() => (schema ? validate(schema, JSON.parse(json)) : []), [schema, json]);
  const stage = useMemo(() => (problems.length ? null : stageOf(manifest, JSON.parse(json), chosen)), [manifest, json, chosen, problems]);
  const tooNew = useMemo(() => missing(manifest, { experimental: stageCapability(DRIVES) }).length > 0, [manifest]);

  // What went wrong inside the frame. Cleared when there is something new to draw.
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
    // A page that asked for something it may not have was refused by name
    // and goes on drawing: recorded, as OwnBlock records it, not shown.
    if (code !== FAILURE.permission) setBroke(code);
    failed.current?.(code, detail);
  }, []);

  const total = stage?.length ?? 0;
  const at = Math.max(0, Math.min(index ?? ownIndex, Math.max(0, total - 1)));
  const turn = useCallback(
    (next) => {
      if (next < 0 || next >= total) return;
      setOwnIndex(next);
      onIndexChange?.(next);
    },
    [total, onIndexChange],
  );

  // The page speaks first, the moment it loads, so the host listens before
  // the frame exists: the frame is created only once mounted, and the
  // listener is attached in a layout effect (as OwnBlock does).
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
  // A slide is the brand's: it takes the artifact's own colours, never the app's.
  const primary = manifest.theme?.primary?.light;
  const secondary = manifest.theme?.secondary?.light;
  const stageSize = stage?.size;
  useEffect(() => {
    if (!ready || !stage) return;
    conn.current?.show({ run: JSON.parse(json), stage, media, values, accents: { primary, secondary } });
    // `stage` is a new object for the same run and size; its size stands for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, json, stageSize, media, values, primary, secondary]);
  useEffect(() => {
    if (!ready || !stage) return undefined;
    let current = true;
    conn.current?.seek(stage, at).catch((error) => {
      if (current && error.detail !== "closed") fail(error.code, error.detail);
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, json, stageSize, media, values, primary, secondary, at, fail]);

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

  const swipe = useRef(null);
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
  const slideNo = at + 1;
  const sizes = manifest.stage.sizes;

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-muted/20">
      <div className="flex min-h-10 items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <Smartphone className="size-3.5" /> <Trans>Slides preview</Trans>
        </span>
        <span className="flex items-center gap-2">
          {note}
          {sizes.length > 1 && (
            <span role="group" aria-label={t`Frame size`} className="inline-flex rounded-md border border-border p-0.5">
              {sizes.map((each) => (
                <button
                  key={each}
                  type="button"
                  aria-pressed={each === stage.size}
                  onClick={() => {
                    setOwnSize(each);
                    onSizeChange?.(each);
                  }}
                  className={cn(
                    "h-6 min-w-10 rounded px-2 text-xs font-medium tabular-nums transition-colors",
                    each === stage.size ? "bg-primary/10 text-brand" : "text-muted-foreground hover:bg-muted/50",
                  )}
                >
                  {sizeRatio(each)}
                </button>
              ))}
            </span>
          )}
          <span className="text-2xs tabular-nums text-muted-foreground">{`${slideNo} / ${total}`}</span>
        </span>
      </div>

      <div
        ref={box}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            turn(at - 1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            turn(at + 1);
          }
        }}
        className="relative flex items-center justify-center bg-black/80 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <div className="relative overflow-hidden rounded-xl bg-black shadow-lg" style={{ width, height }}>
          {mounted && (
            <iframe
              ref={frame}
              key={`${manifest.id}@${manifest.version}`}
              title={t`slide ${slideNo} preview`}
              srcDoc={doc}
              sandbox="allow-scripts"
              scrolling="no"
              className="block origin-top-left border-0"
              style={{ width: stage.width, height: stage.height, transform: `scale(${zoom})` }}
            />
          )}
          {/* A clear layer over the frame, to catch a swipe the frame would swallow. */}
          <div
            className="absolute inset-0 z-10 cursor-grab"
            onPointerDown={(e) => {
              swipe.current = e.clientX;
            }}
            onPointerUp={(e) => {
              if (swipe.current == null) return;
              const moved = e.clientX - swipe.current;
              swipe.current = null;
              if (Math.abs(moved) > 40) turn(at + (moved < 0 ? 1 : -1));
            }}
          />
        </div>
      </div>

      {/* The arrows sit under the slide, not on it: over a 290 px frame they
          covered the first words of a line. No wrap-around: a post has a
          first and a last slide, as on the phone, so an arrow at an end is
          dimmed, not gone. */}
      {total > 1 && (
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <TurnButton side="left" disabled={at === 0} onClick={() => turn(at - 1)} />
          <div className="flex min-w-0 flex-wrap items-center justify-center">
            {Array.from({ length: total }, (_, i) => {
              const n = i + 1;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => turn(i)}
                  title={t`Slide ${n}`}
                  aria-label={t`Slide ${n}`}
                  aria-current={i === at ? "true" : undefined}
                  className="group flex h-6 items-center px-1"
                >
                  <span
                    className={cn(
                      "h-1.5 rounded-full transition-all",
                      i === at ? "w-6 bg-primary" : "w-1.5 bg-muted-foreground/30 group-hover:bg-muted-foreground/60",
                    )}
                  />
                </button>
              );
            })}
          </div>
          <TurnButton side="right" disabled={at >= total - 1} onClick={() => turn(at + 1)} />
        </div>
      )}
    </div>
  );
}

function TurnButton({ side, disabled, onClick }) {
  const { t } = useLingui();
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === "left" ? t`Previous slide` : t`Next slide`}
      className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
    >
      <Icon className="size-5" />
    </button>
  );
}
