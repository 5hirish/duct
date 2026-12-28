"use client";

// The edit, played before anything is rendered (issue #604): press Play and
// hear and see the finished video, switch a cut off and hear it come back.
// The sound is played from the recording's own samples and the pictures
// follow it (`lib/cutPlayer.js`); a take's camera sits where the render puts it.
//
// "Original" plays the recording as it was made, from the same moment, with
// every cut marked on the bar. A moment in one is the same moment in the
// other, so going between them is how a person judges a cut.
//
// A wait the helper kept plays fast and silent, with the mark the render puts
// on it in the same corner.
//
// With a look (issue #905) the picture is the look's: its background, the
// screen on its card and the camera where the look puts it, all placed from
// the numbers the helper listed (`lookGeometry`), so this is the render's frame.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { FastForward } from "lucide-react";
import { isAudioPath, isWait } from "@/lib/editor";
import { cueAt, cuesOn } from "@/lib/editorCaptions";
import { lookGeometry } from "@/lib/editorLooks";
import { JobCode } from "@/lib/editorShell";
import { cameraOffAt, marksOn, momentsOn } from "@/lib/recordingPlayer";
import { CutPictures, CutSound, PICTURES } from "@/lib/cutPlayer";
import { cutLength, layOut, pieceAt, toCut, toRecording } from "@/lib/cutTimeline";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import PlayerFrame, { FULL_VOLUME, usePlayerSettings } from "./PlayerFrame";

const NO_CUTS = [];
const WIDESCREEN = 16 / 9;
// The clock and the bar are drawn this often while it plays; the pictures look at every frame.
const DRAW_MS = 100;
const END_SECONDS = 0.05;
// A cut this close to the whole recording is the whole recording.
const SAME_SECONDS = 0.1;

const CUT = "cut";
const ORIGINAL = "original";
const VIEWS = [
  { value: CUT, label: msg({ message: "Cut", context: "the edited video, as opposed to the original" }) },
  { value: ORIGINAL, label: msg({ message: "Original", context: "the recording, as opposed to the cut" }) },
];

/** One file's pictures: a few elements on it, stacked, of which one is seen. */
function Track({ url, elements, className, onFirst }) {
  return Array.from({ length: PICTURES }, (_, n) => (
    <video
      key={n}
      ref={(el) => {
        elements.current[n] = el;
      }}
      src={url}
      preload="auto"
      playsInline
      muted
      aria-hidden="true"
      className={className}
      style={{ opacity: n === 0 ? 1 : 0 }}
      onLoadedMetadata={n === 0 ? (event) => onFirst?.(event.currentTarget) : undefined}
      onError={n === 0 ? () => onFirst?.(null) : undefined}
    />
  ));
}

/**
 * @param media     What to play: `{ video, camera? }` from `useRecordingMedia`.
 * @param sound     `useRecordingSound()`: undefined while the helper writes it out, else `{ source }`.
 * @param path      The recording, for whether it is sound alone.
 * @param seconds, width, height, fps  What the helper measured.
 * @param laid      The pieces the cut list leaves (`useLiveCut`), or nothing where there is no list yet.
 * @param cuts      `cutSpans(…)`: marked on the bar.
 * @param lit       A `CutReason` to pick out: the other cuts' marks fade.
 * @param moments   Seconds of the recording the person marked while they recorded: flags over the bar.
 * @param playhead  `createPlayhead()`: told where it is in the recording, and asked to play from a moment of it.
 * @param framing   (moment of the recording) => `{ scale, left, top }` or null: the zooms, played as the
 *                  render will frame them (`framingAt` in `lib/editorZooms.js`). The camera is not zoomed.
 * @param look      The look to draw it in, as the helper listed it (`chosenLook`), or nothing for the
 *                  recording as it is. A zoom stays inside the look's card, as it does in the render.
 * @param captionWords  The recording's words (`{ text, startMs, endMs }`) where captions are on the
 *                  video (issue #965), else nothing. The cut is shown with the captions the render
 *                  will draw; the original is the recording as it was made, and has none.
 * @param initialView  For the preview.
 */
export default function CutPlayer({ media, sound, path, seconds, width, height, fps, laid, cuts = NO_CUTS, lit, moments, playhead, framing, look: listed, captionWords, className, initialView = CUT }) {
  const { i18n, t } = useLingui();
  const screens = useRef([]);
  const picture = useRef(null);
  const cameras = useRef([]);
  const engine = useRef(null);
  const drawn = useRef(0);
  const settings = usePlayerSettings();
  const { speed, volume, silent } = settings;
  const [view, setView] = useState(initialView);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [touched, setTouched] = useState(false);
  const [broken, setBroken] = useState(false);
  const [ratio, setRatio] = useState(width && height ? width / height : WIDESCREEN);

  const listening = isAudioPath(path);
  // Where the look puts everything, as CSS; null for the recording as it is.
  const layout = useMemo(() => (listed ? lookGeometry(listed) : null), [listed]);
  const whole = useMemo(() => layOut([{ start: 0, end: Number(seconds) || 0 }], fps), [seconds, fps]);
  // Not "has cuts": with none, the long pauses still get shorter.
  const edited = Boolean(laid) && cutLength(whole) - cutLength(laid) > SAME_SECONDS;
  const shown = edited && view === CUT ? laid : whole;
  const length = cutLength(shown);
  const ready = Boolean(media) && sound !== undefined;
  const waiting = isWait(shown[pieceAt(shown, at)]);
  // The captions of what is playing. With cuts on, the original is not the video, so it shows none.
  const cues = useMemo(() => (captionWords && !(edited && view === ORIGINAL) ? cuesOn(captionWords, shown) : null), [captionWords, edited, view, shown]);
  const caption = cueAt(cues, at);

  const live = useRef({});
  live.current = { shown, playhead, speed, framing };

  // One look at the clock: the pictures put where the sound is, whoever follows along told.
  const look = useCallback((now, always) => {
    const { sound: ear, tracks } = engine.current || {};
    if (!ear) return;
    const { shown: pieces, playhead: head, speed: pace, framing: frame } = live.current;
    const moment = ear.now();
    for (const track of tracks) track.follow(pieces, moment, { playing: ear.playing, speed: pace });
    // On every frame, by hand: a zoom eases in over half a second, and a React render per frame would be the slow part.
    if (picture.current) {
      const f = frame?.(toRecording(pieces, moment));
      picture.current.style.transform = f ? `translate(${-f.left * f.scale * 100}%, ${-f.top * f.scale * 100}%) scale(${f.scale})` : "";
    }
    if (always || ear.playing) head?.publish(toRecording(pieces, moment));
    if (always || now - drawn.current >= DRAW_MS) {
      drawn.current = now;
      setAt(moment);
    }
  }, []);

  // ---- the player's life: one for a recording and its sound -----------------

  useEffect(() => {
    if (!ready) return undefined;
    const context = new AudioContext();
    const ear = new CutSound({
      context,
      source: sound.source,
      onEnd: () => {
        setPlaying(false);
        look(performance.now(), true);
      },
    });
    const tracks = [];
    if (!listening) tracks.push(new CutPictures(screens.current.filter(Boolean)));
    if (media.camera) tracks.push(new CutPictures(cameras.current.filter(Boolean), media.camera.startsAfterMs / 1000));
    engine.current = { sound: ear, tracks, context };
    ear.setCut(live.current.shown);
    // Every frame while it plays. Paused, now and then: a picture still being found is put right, and the next ones wait ready.
    let stop;
    const next = () => {
      look(performance.now());
      if (ear.playing) {
        const frame = requestAnimationFrame(next);
        stop = () => cancelAnimationFrame(frame);
      } else {
        const timer = setTimeout(next, DRAW_MS);
        stop = () => clearTimeout(timer);
      }
    };
    next();
    return () => {
      stop();
      engine.current = null;
      ear.close();
      tracks.forEach((track) => track.close());
      context.close().catch(() => {});
      setPlaying(false);
    };
  }, [ready, sound, media, listening, look]);

  useEffect(() => {
    engine.current?.sound.setCut(shown);
    look(performance.now(), true);
  }, [shown, look]);
  useEffect(() => look(performance.now(), true), [framing, look]);
  useEffect(() => engine.current?.sound.setVolume(silent ? 0 : volume / FULL_VOLUME), [ready, silent, volume]);
  useEffect(() => engine.current?.sound.setSpeed(speed), [ready, speed]);

  // ---- what a person does ---------------------------------------------------

  const go = useCallback((to) => {
    const ear = engine.current?.sound;
    if (!ear) return;
    setTouched(true);
    ear.seek(to);
    look(performance.now(), true);
  }, [look]);

  const play = useCallback(() => {
    const { sound: ear, context } = engine.current || {};
    if (!ear) return;
    setTouched(true);
    // A browser starts sound only from a click, and this is one.
    context.resume().catch(() => {});
    if (ear.now() >= cutLength(live.current.shown) - END_SECONDS) ear.seek(0);
    ear.play(ear.now());
    setPlaying(true);
  }, []);

  const toggle = useCallback(() => {
    const ear = engine.current?.sound;
    if (!ear?.playing) return play();
    ear.pause();
    setPlaying(false);
    return look(performance.now(), true);
  }, [look, play]);

  useEffect(() => playhead?.drive((moment) => {
    go(toCut(live.current.shown, moment));
    play();
  }), [playhead, go, play]);

  // On the cut's own bar a cut is where it was joined; on the original's, what would go.
  const marks = useMemo(() => {
    const on = marksOn(cuts, Number(seconds) || 0);
    return shown === whole ? on : on.map((span) => ({ start: toCut(shown, span.start), end: 0, why: span.why }));
  }, [cuts, seconds, shown, whole]);
  // A marked moment that was cut out is where the cut joins: still the place to look.
  const flags = useMemo(() => {
    const on = momentsOn(moments, Number(seconds) || 0);
    return shown === whole ? on : [...new Set(on.map((moment) => toCut(shown, moment)))].filter((moment) => moment < cutLength(shown));
  }, [moments, seconds, shown, whole]);

  return (
    <PlayerFrame
      className={className}
      ready={ready}
      problem={broken ? JobCode.FAILED : null}
      listening={listening}
      ratio={layout ? layout.ratio : ratio}
      at={at}
      length={length}
      playing={playing}
      touched={touched}
      marks={marks}
      lit={lit}
      moments={flags}
      settings={settings}
      onToggle={toggle}
      onGo={go}
      control={edited && (
        <Segmented
          size="sm"
          aria-label={t`What to play`}
          value={view}
          onChange={setView}
          options={VIEWS.map((v) => ({ value: v.value, label: i18n._(v.label) }))}
        />
      )}
    >
      {media && !listening && (
        <div className="recording-picture overflow-hidden">
          {layout?.image && <span aria-hidden="true" className="recording-sky" style={{ backgroundImage: `url(${layout.image})` }} />}
          {/* The screen's own box: the whole picture, or the look's card. A zoom moves the picture inside it. */}
          <div className={cn("absolute overflow-hidden", layout ? "isolate" : "inset-0")} style={layout?.screen}>
            <div ref={picture} className="absolute inset-0 origin-top-left">
              <Track
                url={media.video.url}
                elements={screens}
                className="absolute inset-0 size-full object-contain"
                onFirst={(el) => (el ? el.videoWidth && setRatio(el.videoWidth / el.videoHeight) : setBroken(true))}
              />
            </div>
          </div>
          {media.camera && (
            // The look's own place and shape for the camera win over the corner circle of a plain video.
            // Where the camera was switched off while recording there is none, as in the render.
            <div className={cn("z-2 overflow-hidden", layout?.camera ? "absolute" : "recording-camera", cameraOffAt(media.camera, toRecording(shown, at)) && "invisible")} style={layout?.camera || undefined}>
              <Track url={media.camera.url} elements={cameras} className="absolute inset-0 size-full object-cover" />
            </div>
          )}
          {waiting && (
            <span role="img" aria-label={t`Sped-up wait`} className="recording-wait z-3">
              <FastForward aria-hidden="true" fill="currentColor" />
            </span>
          )}
          {/* Not announced: the same words are in the transcript beside it, and a caption changes every few seconds. */}
          {caption && (
            <div aria-hidden="true" className="recording-caption z-3">
              <span>{caption.lines.join("\n")}</span>
            </div>
          )}
        </div>
      )}
    </PlayerFrame>
  );
}
