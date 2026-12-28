"use client";

// A recording on this computer, played from its folder as the files are. It
// does what any video player does, and two things more: the cuts are marked on
// its bar in their own colours, and "Skip the cuts" jumps over them.
//
// Where the render helper can hand over the recording's sound, `CutPlayer`
// plays the edit itself and this is not used. It stays for a desktop app from
// before that (0.10.0), whose jump over a cut loses half a second of sound.
//
// A take from Duct's recorder is up to three files (the screen with the
// computer's sound, the voice, the camera). They are played side by side and
// heard and seen as one: the screen leads, the other two are held to its
// clock. The camera sits where the render puts it.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Trans } from "@lingui/react/macro";
import { isAudioPath } from "@/lib/editor";
import { JobCode } from "@/lib/editorShell";
import { cameraOffAt, marksOn, momentsOn, pastCuts } from "@/lib/recordingPlayer";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import PlayerFrame, { FULL_VOLUME, usePlayerSettings } from "./PlayerFrame";

const NO_CUTS = [];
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
const WIDESCREEN = 16 / 9;

/**
 * @param answer    From `useRecordingMedia`: undefined while asked, `{ media }` or `{ code }`.
 * @param path      The recording, for whether it is sound alone.
 * @param seconds, width, height  What the helper measured, so the frame has its size before the file loads.
 * @param cuts      `cutSpans(…)`: marked on the bar, and skipped while the switch is on.
 * @param lit       A `CutReason` to pick out: the other cuts' marks fade.
 * @param moments   Seconds of the recording the person marked while they recorded: flags over the bar.
 * @param playhead  `createPlayhead()`: told where it is, and asked to play from a moment.
 */
export default function RecordingPlayer({ answer, path, seconds, width, height, cuts = NO_CUTS, lit, moments, playhead, className }) {
  const skipId = useId();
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
  const settings = usePlayerSettings();
  const { speed, volume, silent } = settings;
  const [skipping, setSkipping] = useState(true);

  const media = answer?.media;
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

  const marks = useMemo(() => marksOn(cuts, length), [cuts, length]);
  const flags = useMemo(() => momentsOn(moments, length), [moments, length]);
  return (
    <PlayerFrame
      className={className}
      ready={Boolean(media)}
      problem={answer?.code || (broken ? JobCode.FAILED : null)}
      listening={listening}
      ratio={ratio}
      at={at}
      length={length}
      playing={playing}
      touched={touched}
      marks={marks}
      lit={lit}
      moments={flags}
      dim={!skipping}
      settings={settings}
      onToggle={toggle}
      onGo={(to) => {
        setTouched(true);
        go(to);
      }}
      control={hasCuts && (
        <>
          <Switch id={skipId} size="sm" checked={skipping} onCheckedChange={setSkipping} />
          <label htmlFor={skipId} className="cursor-pointer text-xs whitespace-nowrap"><Trans>Skip the cuts</Trans></label>
        </>
      )}
    >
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
            // Kept playing while it is hidden, so it is in step the moment the camera was switched on again.
            <video ref={camera} src={media.camera.url} preload="auto" playsInline muted aria-hidden="true" className={cn("recording-camera", cameraOffAt(media.camera, at) && "invisible")} onLoadedMetadata={() => align(true)} />
          )}
        </div>
      )}
      {media?.voice && <audio ref={voice} src={media.voice.url} preload="auto" onLoadedMetadata={() => align(true)} />}
    </PlayerFrame>
  );
}
