"use client";

// What a player in Editor Studio looks like, whatever plays inside it: the
// picture, the bar with the cuts marked in their own colours, and one row of
// controls. `RecordingPlayer` plays the files as they are and `CutPlayer` the
// edit; both are this with something else in the middle.
//
// Every control is neutral ink. Playing is never the page's next step, so it
// never wears the colour that is.

import { useEffect, useRef, useState } from "react";
import { AudioLines, Flag, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { clock } from "@/lib/editor";
import { JobCode } from "@/lib/editorShell";
import { cutAt } from "@/lib/recordingPlayer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider, sliderAt } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { PROBLEM_SAYS, REASON_LABEL, cutColor } from "./copy";

const STEP_SECONDS = 5;
export const SPEEDS = [1, 1.5, 2];
export const FULL_VOLUME = 100;
// How near the pointer has to be to a mark to name it, as a share of the bar.
const NEAR_SHARE = 0.008;
const NO_MOMENTS = [];

/** The player's own settings, which are the same whatever it plays. */
export function usePlayerSettings() {
  const [speed, setSpeed] = useState(SPEEDS[0]);
  const [volume, setVolume] = useState(FULL_VOLUME);
  const [muted, setMuted] = useState(false);
  return { speed, setSpeed, volume, setVolume, muted, setMuted, silent: muted || volume === 0 };
}

/**
 * @param ready      Whether there is something to play; the picture shimmers until then.
 * @param problem    A `JobCode`: said where the picture would be, with no controls.
 * @param listening  The recording is sound alone.
 * @param ratio      The picture's width over its height.
 * @param at, length  Where it is and how long it is, in seconds.
 * @param playing, touched  Whether it plays, and whether it ever has.
 * @param marks      `[{ start, end, why }]` on this bar's own clock. One with no length is a join: the cut was there.
 * @param lit        A `CutReason` to pick out: the others fade.
 * @param dim        Marks at less than full strength, for cuts that are being played.
 * @param moments    Seconds on this bar's own clock that the person marked while they recorded: a flag over
 *                   the bar at each, which goes there when pressed.
 * @param settings   `usePlayerSettings()`.
 * @param onToggle, onGo  Play or pause; go to a moment.
 * @param control    The control of this player's own, between the clock and the speed.
 * @param children   What fills the picture's box.
 */
export default function PlayerFrame({ ready, problem, listening, ratio, at, length, playing, touched, marks, lit, dim, moments = NO_MOMENTS, settings, onToggle, onGo, control, children, className }) {
  const { i18n, t } = useLingui();
  const root = useRef(null);
  const [pointed, setPointed] = useState(null);
  const [full, setFull] = useState(false);
  const [canFill, setCanFill] = useState(false);
  const { speed, setSpeed, volume, setVolume, setMuted, silent } = settings;

  useEffect(() => {
    setCanFill(Boolean(document.fullscreenEnabled));
    const onChange = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function fill() {
    if (document.fullscreenElement) document.exitFullscreen();
    else root.current?.requestFullscreen?.().catch(() => {});
  }

  function mute() {
    if (silent && volume === 0) setVolume(FULL_VOLUME);
    setMuted(!silent);
  }

  // Only while the focus is inside the player, so a page with a transcript to
  // type and click in keeps its own keys. Captured, so the bar moves by five
  // seconds and not by the slider's own tenth of one.
  function onKey(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || !ready) return;
    const onVolume = Boolean(event.target.closest("[data-volume]"));
    // The player's own switch is a row of choices: arrows and Space are its.
    const own = Boolean(event.target.closest("[data-control]"));
    const does = {
      " ": event.target.closest("button") ? null : onToggle,
      ArrowLeft: onVolume || own ? null : () => onGo(at - STEP_SECONDS),
      ArrowRight: onVolume || own ? null : () => onGo(at + STEP_SECONDS),
      m: mute,
      f: canFill ? fill : null,
    }[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!does) return;
    event.preventDefault();
    does();
  }

  function onPoint(event) {
    const box = event.currentTarget.getBoundingClientRect();
    setPointed(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)));
  }

  const under = pointed == null ? null : cutAt(marks, pointed * length, length * NEAR_SHARE);
  const now = clock(at);
  const total = clock(length);

  return (
    <div
      ref={root}
      role="group"
      aria-label={t`Recording`}
      tabIndex={-1}
      onKeyDownCapture={onKey}
      className={cn("recording-player flex min-w-0 flex-col gap-2 outline-none", className)}
      style={{ "--ratio": ratio }}
    >
      {problem ? (
        <div role="alert" className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center text-sm text-muted-foreground">
          {problem === JobCode.FAILED ? (
            <p className="max-w-sm text-balance"><Trans>This recording does not play here. Editing it still works.</Trans></p>
          ) : (
            <p className="max-w-sm text-balance">{i18n._(PROBLEM_SAYS[problem])}</p>
          )}
        </div>
      ) : (
        <>
          <div
            className={cn("overflow-hidden rounded-xl bg-black/90", listening ? "relative flex h-40 items-center justify-center" : "recording-stage", ready && "cursor-pointer")}
            onClick={ready ? onToggle : undefined}
          >
            {!ready && <Skeleton className="absolute inset-0 rounded-none" />}
            {children}
            {listening && <AudioLines className="size-10 text-white/60" aria-hidden="true" />}
            {ready && !playing && !touched && (
              <button
                type="button"
                aria-label={t`Play the recording`}
                className="absolute inset-0 z-10 m-auto flex size-16 items-center justify-center rounded-full bg-black/75 text-white shadow-lg hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Play className="ml-0.5 size-6 fill-current" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Room over the bar for the flags, only where there are any. */}
          <div className={cn("relative", ready && moments.length > 0 && "pt-3")} onPointerMove={onPoint} onPointerLeave={() => setPointed(null)}>
            {ready && moments.map((moment) => {
              const time = clock(moment);
              return (
                <button
                  key={moment}
                  type="button"
                  aria-label={t`Go to ${time}, a moment you marked`}
                  title={t`You marked this moment`}
                  onClick={() => onGo(moment)}
                  // Wider and taller than the flag it shows, down over the top of the bar: a flag is a small thing to hit.
                  className="absolute top-0 z-1 flex h-5 w-6 -translate-x-1/2 cursor-pointer items-start justify-center rounded-sm pt-0.5 text-foreground hover:text-foreground/70 focus-visible:outline-2 focus-visible:outline-ring"
                  style={{ left: sliderAt(moment / length) }}
                >
                  {/* Moved so the flag's pole stands on its foot, which is the moment itself. */}
                  <Flag className="size-3 translate-x-1 fill-current" aria-hidden="true" />
                </button>
              );
            })}
            {pointed != null && ready && (
              <p
                className="pointer-events-none absolute bottom-full z-10 flex -translate-x-1/2 items-center gap-1.5 rounded-md bg-foreground px-2 py-0.5 text-xs whitespace-nowrap tabular-nums text-background"
                style={{ left: `clamp(3.5rem, ${pointed * 100}%, 100% - 3.5rem)` }}
              >
                {under && <span className="size-2 rounded-xs ring-1 ring-background" style={{ background: cutColor(under.why) }} />}
                {clock(pointed * length)}
                {under && ` · ${i18n._(REASON_LABEL[under.why])}`}
              </p>
            )}
            <Slider
              tone="neutral"
              className="h-6 cursor-pointer"
              min={0}
              max={Math.max(length, 0.1)}
              step={0.1}
              value={[Math.min(at, length)]}
              disabled={!ready}
              aria-label={t`Seek`}
              aria-valuetext={t`${now} of ${total}`}
              onValueChange={([to]) => onGo(to)}
            >
              {/* Each flag's foot, down through the bar, so the eye ties it to its place. */}
              {moments.map((moment) => (
                <span key={`moment-${moment}`} aria-hidden="true" className="pointer-events-none absolute top-0 h-6 w-px -translate-x-1/2 bg-foreground/70" style={{ left: sliderAt(moment / length) }} />
              ))}
              {marks.map((span, n) => (
                <span
                  key={`${n}-${span.why}`}
                  aria-hidden="true"
                  className={cn("pointer-events-none absolute top-1 h-4 rounded-xs ring-1 ring-background transition-opacity motion-reduce:transition-none", span.end > span.start ? "min-w-1.5" : "w-1 -translate-x-1/2")}
                  style={{
                    left: sliderAt(span.start / length),
                    width: span.end > span.start ? `calc((100% - 1rem) * ${(span.end - span.start) / length})` : undefined,
                    background: cutColor(span.why),
                    opacity: lit ? (span.why === lit ? 1 : 0.15) : dim ? 0.45 : 1,
                  }}
                />
              ))}
            </Slider>
          </div>

          <div className="@container flex flex-wrap items-center gap-1">
            <Button type="button" size="icon" disabled={!ready} onClick={onToggle} aria-label={playing ? t`Pause` : t`Play`} className="rounded-full bg-foreground text-background hover:bg-foreground/85">
              {playing ? <Pause className="fill-current" aria-hidden="true" /> : <Play className="ml-px fill-current" aria-hidden="true" />}
            </Button>
            <p className="ml-2 text-sm whitespace-nowrap tabular-nums">
              {now}{/* The narrowest window keeps the controls and drops the length, which the status line says. */}
              <span className="hidden text-muted-foreground @sm:inline"> / {total}</span>
            </p>
            <span className="flex-1" />
            {control && <span data-control className="mr-1 flex items-center gap-2">{control}</span>}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="min-w-10 px-1 text-xs tabular-nums"
              aria-label={t`Speed, now ${speed} times`}
              onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
            >
              {speed}×
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" aria-label={silent ? t`Unmute` : t`Mute`} onClick={mute}>
              {silent ? <VolumeX aria-hidden="true" /> : <Volume2 aria-hidden="true" />}
            </Button>
            <span data-volume className="hidden w-18 @md:block">
              <Slider
                tone="neutral"
                className="h-6 cursor-pointer"
                value={[silent ? 0 : volume]}
                aria-label={t`Volume`}
                onValueChange={([to]) => {
                  setVolume(to);
                  setMuted(false);
                }}
              />
            </span>
            {canFill && !listening && (
              <Button type="button" size="icon-sm" variant="ghost" aria-label={full ? t`Leave full screen` : t`Full screen`} onClick={fill}>
                {full ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
