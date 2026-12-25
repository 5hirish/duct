"use client";

// Record a video (#701): what to show, and which tracks. What to show is
// chosen in Apple's own picker, which the shell opens from one button: there
// the choice is the permission, so nobody is sent to System Settings to let
// Duct see the screen. Then camera, mic, the computer's sound and clicks,
// each a pill that turns its track on or off, with a caret where there is a
// device to choose.
//
// Permissions are asked where they are used. macOS asks for the mic and the
// camera in place as the set-up opens, since the person just pressed Record;
// one that was refused waits for a press on its pill. Clicks need a switch in
// System Settings, so they are never asked unprompted: the pill leads to a
// screen that shows the way. A pill shows what will really record.
//
// The pill is the switch and the menu is the detail, so the common case (all
// on, the usual devices) is two presses: choose, then Start recording. The
// tracks are kept for next time; the pick is not, since the windows open change.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AppWindow, Check, ChevronDown, CircleDot, FolderPlus, LayoutGrid, Mic, MicOff, Monitor, MousePointer2Off, MousePointerClick, Video, VideoOff,
  Volume2, VolumeX,
} from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { isMac } from "@/lib/shell";
import {
  Access, AccessState, KEY_CAPS, RecordKey, SourceKind, allowed, liveTracks, recordKeys, rememberTracks, rememberedTracks, soundIsNarrow, startRequest,
  startingTracks, toAsk,
} from "@/lib/recorder";
import { pollWhileVisible } from "@/lib/visibility";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const KIND_ICON = {
  [SourceKind.SCREEN]: Monitor,
  [SourceKind.WINDOW]: AppWindow,
  [SourceKind.APP]: LayoutGrid,
};

/**
 * @param recorder  `pick()`, `devices()` and `level(mic)` are asked here.
 * @param access    `recorder.access()`, or null while it is asked.
 * @param onAllow   (kind) => Promise: asks macOS, or opens its pane, then reads the answer again.
 * @param onClicks  Show the way to switch clicks on, in System Settings.
 * @param source    What was picked, or null; kept by the dialog, so the clicks screen does not lose it.
 * @param onSource  (pick) => void.
 * @param folder    The grant recordings go into, or null: then Start waits for one.
 * @param starting  True while the shell starts recording.
 * @param onStart   (request) => void, with `startRequest`'s shape.
 * @param onAttach  Attach a folder, where none is.
 * @param onCancel  Close without recording.
 */
export default function RecordSetup({ recorder, access, onAllow, onClicks, source, onSource, folder, starting, onStart, onAttach, onCancel }) {
  const [devices, setDevices] = useState(null);
  const [picking, setPicking] = useState(false);
  const [missed, setMissed] = useState(false);
  const [trim, setTrim] = useState(true);
  const [tracks, setTracks] = useState(null);
  const startButton = useRef(null);
  const attachButton = useRef(null);

  useEffect(() => {
    let alive = true;
    recorder.devices().then(
      (found) => {
        if (!alive) return;
        setDevices(found || {});
        setTracks(startingTracks(found, rememberedTracks()));
      },
      () => {
        if (!alive) return;
        setDevices({});
        setTracks(startingTracks({}, rememberedTracks()));
      },
    );
    return () => {
      alive = false;
    };
  }, [recorder]);

  // The first time, macOS asks for the mic and then the camera, one prompt
  // each, in place. Once per opening: a refusal is an answer, not a retry.
  const asked = useRef(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (asked.current || !tracks || !access) return;
    asked.current = true;
    const kinds = toAsk(tracks, access);
    if (kinds.length === 0) return;
    setAsking(true);
    (async () => {
      for (const kind of kinds) await onAllow(kind);
      setAsking(false);
    })();
  }, [tracks, access, onAllow]);

  function set(change) {
    setTracks((prev) => {
      const next = { ...prev, ...change };
      rememberTracks(next);
      return next;
    });
  }

  // Turning a track on asks macOS where it has not said yes: a prompt in
  // place, or the pane in System Settings for one refused before.
  function turn(kind, change) {
    set(change);
    if (!allowed(access, kind)) onAllow(kind);
  }

  async function choose() {
    setPicking(true);
    setMissed(false);
    try {
      const picked = await recorder.pick();
      // Closed without choosing: whatever was picked before stands.
      if (picked) onSource(picked);
    } catch {
      setMissed(true);
    } finally {
      setPicking(false);
    }
  }

  const ready = Boolean(tracks && access);
  const live = ready ? liveTracks(tracks, access) : null;
  const request = source && live && folder ? startRequest({ source, tracks: live, trim, grantId: folder.grant_id }) : null;

  // Something picked: Enter does the next thing, which is Start, or Attach a
  // folder where there is none. Not on every render, or a press on a pill
  // would lose its focus.
  const sourceId = source?.id;
  const startable = Boolean(request);
  const homeless = !folder;
  useEffect(() => {
    if (!sourceId) return;
    if (startable) startButton.current?.focus();
    else if (homeless) attachButton.current?.focus();
  }, [sourceId, startable, homeless]);

  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>Record a video</Trans></DialogTitle>
        <DialogDescription><Trans>Camera, voice and computer sound each save on their own track.</Trans></DialogDescription>
      </DialogHeader>

      <div className="@container flex min-w-0 flex-col gap-4">
        {source
          ? <Picked source={source} picking={picking} onChange={choose} />
          : <ChooseSource picking={picking} onChoose={choose} />}
        {missed && (
          <p role="alert" className="text-sm text-destructive">
            <Trans>Your Mac’s picker didn’t open. Try again, and if it happens twice, restart Duct.</Trans>
          </p>
        )}

        {source?.canTrim && (
          <label className="flex min-h-6 items-center gap-2 text-sm">
            <Checkbox checked={trim} onCheckedChange={(on) => setTrim(Boolean(on))} />
            <span className="shrink-0 font-medium"><Trans>Just the page</Trans></span>
            <span className="min-w-0 truncate text-muted-foreground"><HidesChrome name={source.name} /></span>
          </label>
        )}

        {ready ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CameraPill tracks={tracks} on={live.camera} cameras={devices?.camera || []} set={set} turn={turn} />
              <MicPill tracks={tracks} on={live.mic} mics={devices?.mic || []} set={set} turn={turn} recorder={recorder} />
              <SoundPill on={tracks.sound} onToggle={() => set({ sound: !tracks.sound })} />
              <ClicksPill on={live.clicks} onToggle={() => (allowed(access, Access.INPUT) ? set({ clicks: !tracks.clicks }) : onClicks())} />
            </div>
            {/* A take with no voice is the mistake found too late, so it is said in words, not only by a grey pill. */}
            {!live.mic && !asking && (
              <p role="status" className="flex items-start gap-1.5 text-xs font-medium">
                <MicOff className="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
                <NoVoice none={(devices?.mic || []).length === 0} denied={tracks.mic && access[Access.MIC] === AccessState.DENIED} />
              </p>
            )}
            {tracks.sound && soundIsNarrow(source) && (
              <p className="text-xs text-muted-foreground"><OwnSoundOnly name={source.name} /></p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2" aria-hidden="true">
            {["w-28", "w-24", "w-40", "w-20"].map((w) => <Skeleton key={w} className={cn("h-9 rounded-lg", w)} />)}
          </div>
        )}

        {!folder && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1"><Trans>Recordings are saved in a folder you attach.</Trans></span>
            {/* The next thing to do once something is picked, so then it is the filled one. */}
            <Button ref={attachButton} size="sm" variant={source ? "default" : "outline"} onClick={onAttach}>
              <FolderPlus aria-hidden="true" /> <Trans>Attach a folder</Trans>
            </Button>
          </div>
        )}
      </div>

      <DialogFooter>
        {isMac() && <Keys keys={recordKeys(access)} />}
        <Button variant="outline" onClick={onCancel}><Trans>Cancel</Trans></Button>
        {/* Filled once it can start: until then the one filled button is the step before it. */}
        <Button ref={startButton} variant={source && folder ? "default" : "outline"} onClick={() => onStart(request)} disabled={!request || starting}>
          {starting ? <Spinner /> : <CircleDot aria-hidden="true" />} <Trans>Start recording</Trans>
        </Button>
      </DialogFooter>
    </>
  );
}

// What each key does, in the bar's own words (desktop/src-tauri/src/recorder/bar.html).
const KEY_DOES = {
  [RecordKey.STOP]: msg`Stop and save`,
  [RecordKey.AGAIN]: msg`Start again`,
  [RecordKey.SHRINK]: msg`Shrink or show the controls`,
  [RecordKey.MARK]: msg`Mark this moment`,
  [RecordKey.MUTE]: msg`Mute or unmute your microphone`,
  [RecordKey.PAUSE]: msg`Pause or resume the recording`,
};

// The keys that work while recording, said before it starts: Stop's always,
// and the rest one press away where this Duct has them.
function Keys({ keys }) {
  const { i18n, t } = useLingui();
  return (
    <p className="mr-auto flex flex-wrap items-center gap-x-2 self-center text-xs text-muted-foreground">
      <span><Trans><kbd className="font-mono">⌘⇧2</kbd> stops from anywhere</Trans></span>
      {keys.length > 1 && (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="link" size="xs" className="h-auto p-0 text-xs"><Trans>More shortcuts</Trans></Button>
          </PopoverTrigger>
          <PopoverContent align="start" collisionPadding={16} className="w-72 p-4 text-sm">
            <p className="mb-2 font-medium"><Trans>Shortcuts while you record</Trans></p>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5" aria-label={t`Shortcuts while you record`}>
              {keys.map((key) => (
                <div key={key} className="contents">
                  <dt>{i18n._(KEY_DOES[key])}</dt>
                  <dd><kbd className="font-sans tracking-widest text-muted-foreground">{KEY_CAPS[key]}</kbd></dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground"><Trans>They work in any app, and only while Duct is recording.</Trans></p>
          </PopoverContent>
        </Popover>
      )}
    </p>
  );
}

function KindName({ kind }) {
  if (kind === SourceKind.WINDOW) return <Trans>Window</Trans>;
  if (kind === SourceKind.APP) return <Trans>App</Trans>;
  return <Trans>Screen</Trans>;
}

function HidesChrome({ name }) {
  return <Trans>hides {name}’s tabs and address bar</Trans>;
}

// Why the voice will not be in the take, and the way to put it there.
function NoVoice({ none, denied }) {
  if (none) return <Trans>Your voice won’t be recorded: no microphone is connected.</Trans>;
  if (denied) return <Trans>Your voice won’t be recorded: the mic is switched off for Duct in System Settings. Press Mic to open it.</Trans>;
  return <Trans>Your voice won’t be recorded. Press Mic to turn it on.</Trans>;
}

function OwnSoundOnly({ name }) {
  return <Trans>Sound comes from {name} only. To record everything your Mac plays, choose a screen.</Trans>;
}

// Nothing picked yet: the one button that opens Apple's picker, and what it offers.
function ChooseSource({ picking, onChoose }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-8">
      {/* Focused, so Record then Enter opens the picker. */}
      <Button autoFocus onClick={onChoose} disabled={picking}>
        {picking && <Spinner />} <Trans>Choose what to record</Trans>
      </Button>
      <p className="text-xs text-muted-foreground"><Trans>A screen, a window or an app</Trans></p>
    </div>
  );
}

// What was picked, as the shell names it: its picture where the shell took
// one, its kind's mark where it did not (small, so an empty frame never reads
// as a broken picture). A long window title is cut to a line. The shell holds
// no words of its own, so a screen comes with no name: its kind is the name.
function Picked({ source, picking, onChange }) {
  const Icon = KIND_ICON[source.kind] || Monitor;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-primary bg-primary/5 p-2">
      {source.image ? (
        <span className="relative block aspect-[16/10] w-24 shrink-0 overflow-hidden rounded-lg border border-border bg-muted @md:w-36">
          <img src={source.image} alt="" className="absolute inset-0 size-full object-cover" />
        </span>
      ) : (
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <Icon className="size-5" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{source.name || <KindName kind={source.kind} />}</span>
        <span className="block truncate text-xs text-muted-foreground">{source.detail || (source.name && <KindName kind={source.kind} />)}</span>
      </span>
      <Button size="sm" variant="outline" onClick={onChange} disabled={picking}>
        {picking && <Spinner />} <Trans>Change</Trans>
      </Button>
    </div>
  );
}

// One track: the pill turns it on or off. Where there is a device to choose,
// a caret beside it opens the menu. On is said twice, by a tick (or the mic's
// level) as well as the colour, and off by a crossed-out mark: with every
// pill on there is no grey one to compare against.
function TrackPill({ on, disabled, Icon, OffIcon, label, onToggle, menuLabel, extra, children }) {
  const Shown = on ? Icon : OffIcon;
  return (
    <div className={cn("inline-flex items-center rounded-lg border", on ? "border-primary bg-primary/5" : "border-border text-muted-foreground")}>
      <button type="button" aria-pressed={on} disabled={disabled} onClick={onToggle}
        className={cn(
          "inline-flex h-9 items-center gap-1.5 pl-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
          children ? "rounded-l-lg pr-2" : "rounded-lg pr-2.5",
        )}>
        <Shown className="size-4" aria-hidden="true" /> {label} {on && (extra || <Check className="size-3.5 text-brand" aria-hidden="true" />)}
      </button>
      {children && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={disabled}>
            <button type="button" aria-label={menuLabel}
              className="inline-flex h-9 items-center rounded-r-lg border-l border-border px-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">{children}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function Choice({ name, detail }) {
  return (
    <span className="flex min-w-0 flex-col">
      <span className="truncate">{name}</span>
      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
    </span>
  );
}

function CameraPill({ tracks, on, cameras, set, turn }) {
  const { t } = useLingui();
  const none = cameras.length === 0;
  return (
    <TrackPill on={on} disabled={none} Icon={Video} OffIcon={VideoOff} menuLabel={t`Choose camera`}
      label={t`Camera`} onToggle={() => (on ? set({ camera: false }) : turn(Access.CAMERA, { camera: true }))}>
      <DropdownMenuLabel><Trans>Camera</Trans></DropdownMenuLabel>
      <DropdownMenuRadioGroup value={on ? tracks.cameraId || "" : ""} onValueChange={(id) => turn(Access.CAMERA, { camera: true, cameraId: id })}>
        {cameras.map((c) => <DropdownMenuRadioItem key={c.id} value={c.id}><Choice name={c.name} detail={c.detail} /></DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => set({ camera: false })}>
        <Choice name={t`No camera`} detail={t`Turns the track off`} />
      </DropdownMenuItem>
    </TrackPill>
  );
}

function MicPill({ tracks, on, mics, set, turn, recorder }) {
  const { t } = useLingui();
  const none = mics.length === 0;
  return (
    <TrackPill on={on} disabled={none} Icon={Mic} OffIcon={MicOff} menuLabel={t`Choose mic`}
      label={t`Mic`} onToggle={() => (on ? set({ mic: false }) : turn(Access.MIC, { mic: true }))}
      extra={<Level recorder={recorder} mic={tracks.micId} />}>
      <DropdownMenuLabel><Trans>Microphone</Trans></DropdownMenuLabel>
      <DropdownMenuRadioGroup value={on ? tracks.micId || "" : ""} onValueChange={(id) => turn(Access.MIC, { mic: true, micId: id })}>
        {mics.map((m) => <DropdownMenuRadioItem key={m.id} value={m.id}><Choice name={m.name} detail={m.detail} /></DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      <p className="px-2 py-1.5 text-xs text-muted-foreground"><Trans>Talk to check the level. Too quiet? Move closer, Duct evens it out later.</Trans></p>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => set({ mic: false })}>
        <Choice name={t`No microphone`} detail={t`Turns the track off`} />
      </DropdownMenuItem>
    </TrackPill>
  );
}

// Whose sound it records follows from the pick (`soundIsNarrow`), so there is
// nothing to choose here: on or off.
function SoundPill({ on, onToggle }) {
  const { t } = useLingui();
  return <TrackPill on={on} Icon={Volume2} OffIcon={VolumeX} label={t`Computer sound`} onToggle={onToggle} />;
}

// Where the person clicks, for zooms. Off until macOS allows it: then the
// press leads to the screen that shows the way.
function ClicksPill({ on, onToggle }) {
  const { t } = useLingui();
  return <TrackPill on={on} Icon={MousePointerClick} OffIcon={MousePointer2Off} label={t({ message: "Clicks", context: "recorder track" })} onToggle={onToggle} />;
}

// The mic's level, live: talk and the bars move, so a muted or wrong mic
// shows before the recording rather than after it.
const BARS = 8;

function Level({ recorder, mic }) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!recorder?.level) return undefined;
    let alive = true;
    const read = () => recorder.level(mic).then((v) => alive && setLevel(Math.max(0, Math.min(1, Number(v) || 0))), () => {});
    read();
    const stop = pollWhileVisible(read, 120);
    return () => {
      alive = false;
      stop();
    };
  }, [recorder, mic]);
  const lit = Math.round(level * BARS);
  const heights = useMemo(() => Array.from({ length: BARS }, (_, n) => 25 + ((n * 37) % 70)), []);
  return (
    <span className="flex h-3.5 items-end gap-px pl-1" aria-hidden="true">
      {heights.map((h, n) => <span key={n} className={cn("w-[3px] rounded-sm", n < lit ? "bg-success" : "bg-muted-foreground/25")} style={{ height: `${h}%` }} />)}
    </span>
  );
}
