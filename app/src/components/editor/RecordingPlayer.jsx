"use client";

// The one player Editor Studio has: a recording on this computer, played from
// its folder. It does what any video player does, and two things more: the
// cuts are marked on its bar in their own colours, and "Skip the cuts" plays
// the recording as it would be without them, before anything is cut.
//
// A take from Duct's recorder is up to three files (the screen with the
// computer's sound, the voice, the camera). They are played side by side and
// heard and seen as one: the screen leads, the other two are held to its
// clock. The camera sits where the render puts it.
//
// Every control is neutral ink. Playing is never the page's next step, so it
// never wears the colour that is.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AudioLines, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { clock, isAudioPath } from "@/lib/editor";
import { JobCode } from "@/lib/editorShell";
import { cutAt, marksOn, pastCuts } from "@/lib/recordingPlayer";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider, sliderAt } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { PROBLEM_SAYS, REASON_LABEL, cutColor } from "./copy";

const NO_CUTS = [];
const STEP_SECONDS = 5;
const SPEEDS = [1, 1.5, 2];
const FULL_VOLUME = 100;
// How far apart the files may be while they play: less is not noticed.
const DRIFT_SECONDS = 0.12;
// Sped up, the voice starts so unevenly that chasing a small gap makes a
// larger one, so it is left alone until it is this far off.
const FAST_DRIFT_SECONDS = 0.5;
// WebKit says a file plays at once and then holds its clock while it really
// starts, sound up to half a second longer than a picture. No reading sooner
// than this after a start or a seek is believed.
const SETTLE_MS = 1200;
// This many corrections after each seek and no more, so a file that will not
// keep step never has the picture stop again and again.
const CORRECTIONS = 2;
const LONGEST_WAIT_SECONDS = 1;
// A track that begins this soon after the screen is where playing starts from.
const LATE_START_SECONDS = 1;
// The clock and the bar are drawn this often while it plays; what must be
// exact (skipping a cut, the word being said) looks at every frame.
const DRAW_MS = 100;
// This close to the end is the end.
const END_SECONDS = 0.05;
// How near the pointer has to be to a mark to name it, as a share of the bar.
const NEAR_SHARE = 0.008;
const WIDESCREEN = 16 / 9;

/**
 * @param answer    From `useRecordingMedia`: undefined while asked, `{ media }` or `{ code }`.
 * @param path      The recording, for whether it is sound alone.
 * @param seconds, width, height  What the helper measured, so the frame has its size before the file loads.
 * @param cuts      `cutSpans(…)`: marked on the bar, and skipped while the switch is on.
 * @param lit       A `CutReason` to pick out: the other cuts' marks fade.
 * @param playhead  `createPlayhead()`: told where it is, and asked to play from a moment.
 */
export default function RecordingPlayer({ answer, path, seconds, width, height, cuts = NO_CUTS, lit, playhead, className }) {
  const { i18n, t } = useLingui();
  const skipId = useId();
  const root = useRef(null);
  const screen = useRef(null);
  const voice = useRef(null);
  const camera = useRef(null);
  const drawn = useRef(0);
  // When the files' clocks can be believed again, the corrections left, and
  // how much longer the voice takes to start than the picture, as last seen.
  const pace = useRef({ from: 0, left: CORRECTIONS, late: 0 });
  const waits = useRef(new Map());

  const [at, setAt] = useState(0);
  const [length, setLength] = useState(Number(seconds) || 0);
  const [ratio, setRatio] = useState(width && height ? width / height : WIDESCREEN);
  const [playing, setPlaying] = useState(false);
  const [touched, setTouched] = useState(false);
  const [broken, setBroken] = useState(false);
  const [speed, setSpeed] = useState(SPEEDS[0]);
  const [volume, setVolume] = useState(FULL_VOLUME);
  const [muted, setMuted] = useState(false);
  const [skipping, setSkipping] = useState(true);
  const [pointed, setPointed] = useState(null);
  const [full, setFull] = useState(false);
  const [canFill, setCanFill] = useState(false);

  const media = answer?.media;
  const silent = muted || volume === 0;
  const listening = isAudioPath(path);
  const hasCuts = cuts.some((span) => !span.off);

  // What a frame callback needs, without being made again for each render.
  const live = useRef({});
  live.current = { cuts, skipping, media, length, playhead, speed };

  // ---- three files, one clock ---------------------------------------------

  const followers = useCallback(() => {
    const { media: now } = live.current;
    return [[voice.current, now?.voice], [camera.current, now?.camera]].filter(([el, track]) => el && track);
  }, []);

  // Whoever is ahead waits. A seek would be simpler and costs the voice half a
  // second of silence each time; a picture that stands still for a moment after
  // a cut is not noticed, and no word is lost. At a speed of nothing a file
  // waits without being paused, so nothing else here takes it for a pause.
  const resume = useCallback((el) => {
    clearTimeout(waits.current.get(el));
    if (waits.current.delete(el)) el.playbackRate = live.current.speed;
  }, []);
  const wait = useCallback((el, seconds) => {
    if (!el || seconds <= 0) return;
    clearTimeout(waits.current.get(el));
    el.playbackRate = 0;
    waits.current.set(el, setTimeout(() => resume(el), (Math.min(seconds, LONGEST_WAIT_SECONDS) * 1000) / live.current.speed));
  }, [resume]);

  // They have all just started or sought: the pictures give the voice the
  // head start it needed last time, and the clocks are left to settle.
  const begin = useCallback(() => {
    const { late } = pace.current;
    const said = live.current.media?.voice && voice.current;
    const speaks = said && !(screen.current.currentTime - live.current.media.voice.startsAfterMs / 1000 >= said.duration);
    if (speaks) for (const el of [screen.current, camera.current]) wait(el, late);
    pace.current.from = performance.now() + SETTLE_MS + (speaks ? (late * 1000) / live.current.speed : 0);
  }, [wait]);

  // Once the clocks can be believed: who waits, and for how long. The voice is
  // looked at first, because if the screen waits for it the camera must too.
  const keepStep = useCallback((lead) => {
    if (performance.now() < pace.current.from) return;
    const off = (el, track) => (el.paused || el.seeking ? 0 : el.currentTime - lead.currentTime + track.startsAfterMs / 1000);
    let held = 0;
    let longest = 0;
    for (const [el, track] of followers()) {
      const ahead = off(el, track);
      if (el === voice.current) {
        if (Math.abs(ahead) <= (live.current.speed > 1 ? FAST_DRIFT_SECONDS : DRIFT_SECONDS) || !pace.current.left) continue;
        pace.current.left -= 1;
        pace.current.late = Math.max(0, Math.min(LONGEST_WAIT_SECONDS, pace.current.late - ahead));
        held = Math.max(0, -ahead);
        wait(lead, held);
        wait(el, ahead);
        longest = Math.abs(ahead);
      } else if (held || Math.abs(ahead) > DRIFT_SECONDS) {
        // A picture may jump: only the voice must not.
        if (held + ahead < 0) el.currentTime = lead.currentTime - track.startsAfterMs / 1000;
        else wait(el, held + ahead);
        longest = Math.max(longest, held + ahead);
      }
    }
    if (longest > 0) pace.current.from = performance.now() + SETTLE_MS + (longest * 1000) / live.current.speed;
  }, [followers, wait]);

  // The other files put where the screen is, playing while it plays. `exactly`
  // after a seek, when all of them start again from the same moment.
  const align = useCallback((exactly) => {
    const lead = screen.current;
    if (!lead) return;
    // Playing, and not out of data: the others wait for the screen rather than run ahead.
    const running = !lead.paused && lead.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    for (const [el, track] of followers()) {
      const its = lead.currentTime - track.startsAfterMs / 1000;
      // Before it began, or after it ended: it waits at that end.
      const within = its >= 0 && !(its >= el.duration);
      if (within && (exactly || (!running && !el.seeking && Math.abs(el.currentTime - its) > DRIFT_SECONDS))) {
        resume(el);
        el.currentTime = its;
      }
      if (within && running) {
        if (el.paused) {
          pace.current.from = performance.now() + SETTLE_MS;
          el.play().catch(() => {});
        }
      } else if (!el.paused) {
        el.pause();
      }
    }
    if (running) (exactly ? begin : keepStep)(lead);
  }, [begin, followers, keepStep, resume]);

  const end = useCallback(() => {
    const own = screen.current?.duration;
    return Number.isFinite(own) && own > 0 ? own : live.current.length;
  }, []);

  const go = useCallback((to) => {
    const lead = screen.current;
    if (!lead) return;
    const moment = Math.max(0, Math.min(end(), to));
    resume(lead);
    lead.currentTime = moment;
    setAt(moment);
    live.current.playhead?.publish(moment);
    pace.current.left = CORRECTIONS;
    align(true);
  }, [align, end, resume]);

  // One look at the clock: past a cut if it is in one, the others held to it,
  // whoever follows along told. Asked for on every frame, and by the element's
  // own `timeupdate`, which still comes when the window is hidden.
  const look = useCallback((now) => {
    const lead = screen.current;
    if (!lead || lead.seeking) return;
    const { cuts: spans, skipping: skip, playhead: head } = live.current;
    if (skip && !lead.paused) {
      const to = pastCuts(spans, lead.currentTime);
      if (to > lead.currentTime) {
        go(to);
        if (to >= end() - END_SECONDS) lead.pause();
        return;
      }
    }
    align(false);
    head?.publish(lead.currentTime);
    if (now - drawn.current >= DRAW_MS || lead.paused) {
      drawn.current = now;
      setAt(lead.currentTime);
    }
  }, [align, end, go]);

  useEffect(() => {
    if (!playing) return undefined;
    let frame = requestAnimationFrame(function next(now) {
      look(now);
      frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, look]);

  const play = useCallback(() => {
    const lead = screen.current;
    if (!lead) return;
    setTouched(true);
    if (lead.currentTime >= end() - END_SECONDS) go(0);
    // From where every file has begun, so that they all start together.
    const begun = Math.max(0, ...followers().map(([, track]) => track.startsAfterMs / 1000));
    if (lead.currentTime < begun && begun <= LATE_START_SECONDS) go(begun);
    lead.play().catch(() => {});
  }, [end, followers, go]);

  const toggle = useCallback(() => {
    if (screen.current?.paused === false) screen.current.pause();
    else play();
  }, [play]);

  useEffect(() => playhead?.drive((moment) => {
    go(moment);
    play();
  }), [playhead, go, play]);

  // Sound and speed are the elements' own properties, set on all of them.
  useEffect(() => {
    for (const el of [screen.current, voice.current]) {
      if (!el) continue;
      el.muted = silent;
      el.volume = volume / FULL_VOLUME;
    }
    for (const el of [screen.current, voice.current, camera.current]) {
      if (!el) continue;
      el.defaultPlaybackRate = speed;
      if (el.playbackRate !== speed && !waits.current.has(el)) el.playbackRate = speed;
    }
  }, [media, silent, volume, speed]);

  // Leaving the page stops it: an element taken off the page can play on.
  useEffect(() => {
    const all = [screen.current, voice.current, camera.current];
    const waiting = waits.current;
    return () => {
      all.forEach((el) => el?.pause());
      waiting.forEach(clearTimeout);
      waiting.clear();
    };
  }, [media]);

  // ---- full screen ----------------------------------------------------------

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

  // ---- controls -------------------------------------------------------------

  function mute() {
    if (silent && volume === 0) setVolume(FULL_VOLUME);
    setMuted(!silent);
  }

  // Only while the focus is inside the player, so a page with a transcript to
  // type and click in keeps its own keys. Captured, so the bar moves by five
  // seconds and not by the slider's own tenth of one.
  function onKey(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || !media) return;
    const onVolume = Boolean(event.target.closest("[data-volume]"));
    const does = {
      " ": event.target.closest("button") ? null : toggle,
      ArrowLeft: onVolume ? null : () => go(at - STEP_SECONDS),
      ArrowRight: onVolume ? null : () => go(at + STEP_SECONDS),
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

  const marks = useMemo(() => marksOn(cuts, length), [cuts, length]);
  const under = pointed == null ? null : cutAt(marks, pointed * length, length * NEAR_SHARE);
  const problem = answer?.code || (broken ? JobCode.FAILED : null);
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
            className={cn("overflow-hidden rounded-xl bg-black/90", listening ? "relative flex h-40 items-center justify-center" : "recording-stage", media && "cursor-pointer")}
            onClick={media ? toggle : undefined}
          >
            {!media && <Skeleton className="absolute inset-0 rounded-none" />}
            {media && (
              <div className={listening ? "contents" : "recording-picture overflow-hidden"}>
                <video
                  ref={screen}
                  src={media.video.url}
                  preload="auto"
                  playsInline
                  className={listening ? "hidden" : "size-full object-contain"}
                  onLoadedMetadata={(event) => {
                    const el = event.currentTarget;
                    if (Number.isFinite(el.duration) && el.duration > 0) setLength(el.duration);
                    if (el.videoWidth && el.videoHeight) setRatio(el.videoWidth / el.videoHeight);
                  }}
                  onPlay={() => {
                    setPlaying(true);
                    align(false);
                    begin();
                  }}
                  onPause={() => {
                    setPlaying(false);
                    align(false);
                  }}
                  onWaiting={() => align(false)}
                  onPlaying={() => align(false)}
                  onSeeked={() => align(false)}
                  onTimeUpdate={(event) => look(event.timeStamp)}
                  onError={() => setBroken(true)}
                />
                {media.camera && (
                  <video ref={camera} src={media.camera.url} preload="auto" playsInline muted aria-hidden="true" className="recording-camera" onLoadedMetadata={() => align(true)} />
                )}
              </div>
            )}
            {media?.voice && <audio ref={voice} src={media.voice.url} preload="auto" onLoadedMetadata={() => align(true)} />}
            {listening && <AudioLines className="size-10 text-white/60" aria-hidden="true" />}
            {media && !playing && !touched && (
              <button
                type="button"
                aria-label={t`Play the recording`}
                className="absolute inset-0 m-auto flex size-16 items-center justify-center rounded-full bg-black/75 text-white shadow-lg hover:bg-black/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <Play className="ml-0.5 size-6 fill-current" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="relative" onPointerMove={onPoint} onPointerLeave={() => setPointed(null)}>
            {pointed != null && media && (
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
              disabled={!media}
              aria-label={t`Seek`}
              aria-valuetext={t`${now} of ${total}`}
              onValueChange={([to]) => {
                setTouched(true);
                go(to);
              }}
            >
              {marks.map((span) => (
                <span
                  key={`${span.start}-${span.why}`}
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 h-4 min-w-1.5 rounded-xs ring-1 ring-background transition-opacity motion-reduce:transition-none"
                  style={{
                    left: sliderAt(span.start / length),
                    width: `calc((100% - 1rem) * ${(span.end - span.start) / length})`,
                    background: cutColor(span.why),
                    opacity: lit ? (span.why === lit ? 1 : 0.15) : skipping ? 1 : 0.45,
                  }}
                />
              ))}
            </Slider>
          </div>

          <div className="@container flex items-center gap-1">
            <Button type="button" size="icon" disabled={!media} onClick={toggle} aria-label={playing ? t`Pause` : t`Play`} className="rounded-full bg-foreground text-background hover:bg-foreground/85">
              {playing ? <Pause className="fill-current" aria-hidden="true" /> : <Play className="ml-px fill-current" aria-hidden="true" />}
            </Button>
            <p className="ml-2 text-sm whitespace-nowrap tabular-nums">
              {now}{/* The narrowest window keeps the controls and drops the length, which the status line says. */}
              <span className="hidden text-muted-foreground @sm:inline"> / {total}</span>
            </p>
            <span className="flex-1" />
            {hasCuts && (
              <span className="mr-1 flex items-center gap-2">
                <Switch id={skipId} size="sm" checked={skipping} onCheckedChange={setSkipping} />
                <label htmlFor={skipId} className="cursor-pointer text-xs whitespace-nowrap"><Trans>Skip the cuts</Trans></label>
              </span>
            )}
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
