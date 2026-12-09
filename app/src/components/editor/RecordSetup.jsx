"use client";

// Record a video (#701): what to show, and which tracks. A screen, a window
// or an app, picked from pictures the shell took of each; then camera, mic
// and the computer's sound, each a pill that turns its track on or off, with
// a caret for its menu (which camera, which mic, whose sound).
//
// The pill is the switch and the menu is the detail, so the common case (all
// on, the usual devices) is one press of Start recording. The choice is kept
// for next time; the source is not, since the windows open change.

import { useEffect, useMemo, useState } from "react";
import {
  AppWindow, ChevronDown, CircleDot, FolderPlus, LayoutGrid, Mic, MicOff, Monitor, Video, VideoOff, Volume2, VolumeX,
} from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { isMac } from "@/lib/shell";
import {
  SoundFrom, SourceKind, firstKind, rememberTracks, rememberedTracks, startRequest, startingTracks,
} from "@/lib/recorder";
import { pollWhileVisible } from "@/lib/visibility";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const KINDS = [
  { kind: SourceKind.SCREEN, Icon: Monitor },
  { kind: SourceKind.WINDOW, Icon: AppWindow },
  { kind: SourceKind.APP, Icon: LayoutGrid },
];

/**
 * @param recorder  `sources()`, `devices()` and `level(mic)` are asked here.
 * @param folder    The grant recordings go into, or null: then Start waits for one.
 * @param starting  True while the shell starts recording.
 * @param onStart   (request) => void, with `startRequest`'s shape.
 * @param onAttach  Attach a folder, where none is.
 * @param onCancel  Close without recording.
 */
export default function RecordSetup({ recorder, folder, starting, onStart, onAttach, onCancel }) {
  const { t } = useLingui();
  const [sources, setSources] = useState(null);
  const [devices, setDevices] = useState(null);
  const [kind, setKind] = useState(SourceKind.SCREEN);
  const [picked, setPicked] = useState(null);
  const [trim, setTrim] = useState(true);
  const [tracks, setTracks] = useState(null);

  useEffect(() => {
    let alive = true;
    recorder.sources().then(
      (found) => {
        if (!alive) return;
        setSources(found || {});
        const first = firstKind(found);
        setKind(first);
        setPicked(found?.[first]?.[0]?.id || null);
      },
      () => alive && setSources({}),
    );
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

  const list = sources?.[kind] || [];
  const source = list.find((s) => s.id === picked) || null;

  function choose(next) {
    setKind(next);
    // A tab's first picture is picked, so Start never waits on a second click.
    if (!(sources?.[next] || []).some((s) => s.id === picked)) setPicked(sources?.[next]?.[0]?.id || null);
  }

  function set(change) {
    setTracks((prev) => {
      const next = { ...prev, ...change };
      rememberTracks(next);
      return next;
    });
  }

  const request = source && tracks && folder ? startRequest({ source, kind, tracks, trim, grantId: folder.grant_id }) : null;

  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>Record a video</Trans></DialogTitle>
        <DialogDescription><Trans>Pick what to show. Camera, voice and sound each save on their own track.</Trans></DialogDescription>
      </DialogHeader>

      <div className="@container flex min-w-0 flex-col gap-4">
        <Tabs value={kind} onValueChange={choose}>
          <TabsList aria-label={t`What to show`}>
            {KINDS.map(({ kind: k, Icon }) => (
              <TabsTrigger key={k} value={k} className="gap-1.5">
                <Icon aria-hidden="true" /> <KindName kind={k} />
                {sources && <span className="text-xs tabular-nums text-muted-foreground">{(sources[k] || []).length}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {sources === null ? (
          <div className="grid grid-cols-2 gap-2 @md:grid-cols-3">
            {[0, 1, 2].map((n) => <Skeleton key={n} className="aspect-[16/10] w-full rounded-lg" />)}
          </div>
        ) : list.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            <NothingOpen kind={kind} />
          </p>
        ) : (
          <div role="radiogroup" aria-label={t`What to show`} className="grid max-h-[22rem] grid-cols-2 gap-2 overflow-y-auto p-0.5 @md:grid-cols-3">
            {list.map((s) => (
              <SourceTile key={s.id} source={s} checked={s.id === picked} onPick={() => setPicked(s.id)} />
            ))}
          </div>
        )}

        {source?.canTrim && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={trim} onCheckedChange={(on) => setTrim(Boolean(on))} />
            <span className="font-medium"><Trans>Just the page</Trans></span>
            <span className="min-w-0 truncate text-muted-foreground"><HidesChrome name={source.name} /></span>
          </label>
        )}

        {tracks && (
          <div className="flex flex-wrap items-center gap-2">
            <CameraPill tracks={tracks} cameras={devices?.camera || []} set={set} />
            <MicPill tracks={tracks} mics={devices?.mic || []} set={set} recorder={recorder} />
            <SoundPill tracks={tracks} kind={kind} source={source} set={set} />
          </div>
        )}

        {!folder && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1"><Trans>Recordings are saved in a folder you attach.</Trans></span>
            <Button size="sm" variant="outline" onClick={onAttach}>
              <FolderPlus aria-hidden="true" /> <Trans>Attach a folder</Trans>
            </Button>
          </div>
        )}
      </div>

      <DialogFooter>
        {isMac() && (
          <p className="mr-auto self-center text-xs text-muted-foreground">
            <Trans><kbd className="font-mono">⌘⇧2</kbd> stops from anywhere</Trans>
          </p>
        )}
        <Button variant="outline" onClick={onCancel}><Trans>Cancel</Trans></Button>
        <Button onClick={() => onStart(request)} disabled={!request || starting}>
          {starting ? <Spinner /> : <CircleDot aria-hidden="true" />} <Trans>Start recording</Trans>
        </Button>
      </DialogFooter>
    </>
  );
}

function KindName({ kind }) {
  if (kind === SourceKind.WINDOW) return <Trans>Window</Trans>;
  if (kind === SourceKind.APP) return <Trans>App</Trans>;
  return <Trans>Screen</Trans>;
}

function NothingOpen({ kind }) {
  if (kind === SourceKind.WINDOW) return <Trans>No windows are open.</Trans>;
  if (kind === SourceKind.APP) return <Trans>No apps are open.</Trans>;
  return <Trans>Duct could not see a screen. Turn recording on again in System Settings.</Trans>;
}

function HidesChrome({ name }) {
  return <Trans>hides {name}’s tabs and address bar</Trans>;
}

// A picture of what will be recorded, as the shell took it a moment ago.
function SourceTile({ source, checked, onPick }) {
  return (
    <label className={cn(
      "flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border p-1 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
      checked ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40",
    )}>
      <input type="radio" name="record-source" className="sr-only" checked={checked} onChange={onPick} />
      <span className="relative block aspect-[16/10] w-full overflow-hidden rounded border border-border bg-muted">
        {source.image ? <img src={source.image} alt="" className="absolute inset-0 size-full object-cover" /> : null}
      </span>
      <span className="block truncate px-0.5 text-xs">
        <span className="font-medium">{source.name}</span> {source.detail && <span className="text-muted-foreground">{source.detail}</span>}
      </span>
    </label>
  );
}

// One track: the pill turns it on or off, the caret opens its menu.
function TrackPill({ on, disabled, Icon, OffIcon, label, onToggle, menuLabel, extra, children }) {
  const Shown = on ? Icon : OffIcon;
  return (
    <div className={cn("inline-flex items-center rounded-lg border", on ? "border-primary bg-primary/5" : "border-border text-muted-foreground")}>
      <button type="button" aria-pressed={on} disabled={disabled} onClick={onToggle}
        className="inline-flex h-9 items-center gap-1.5 rounded-l-lg pl-2.5 pr-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
        <Shown className="size-4" aria-hidden="true" /> {label} {extra}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <button type="button" aria-label={menuLabel}
            className="inline-flex h-9 items-center rounded-r-lg border-l border-border px-1.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60">
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">{children}</DropdownMenuContent>
      </DropdownMenu>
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

function CameraPill({ tracks, cameras, set }) {
  const { t } = useLingui();
  const none = cameras.length === 0;
  return (
    <TrackPill on={tracks.camera && !none} disabled={none} Icon={Video} OffIcon={VideoOff} menuLabel={t`Choose camera`}
      label={t`Camera`} onToggle={() => set({ camera: !tracks.camera })}>
      <DropdownMenuLabel><Trans>Camera</Trans></DropdownMenuLabel>
      <DropdownMenuRadioGroup value={tracks.camera ? tracks.cameraId || "" : ""} onValueChange={(id) => set({ camera: true, cameraId: id })}>
        {cameras.map((c) => <DropdownMenuRadioItem key={c.id} value={c.id}><Choice name={c.name} detail={c.detail} /></DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={tracks.preview} onCheckedChange={(on) => set({ preview: Boolean(on) })} onSelect={(e) => e.preventDefault()}>
        <Choice name={t`Show me while recording`} detail={t`A small bubble only you see`} />
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => set({ camera: false })}>
        <Choice name={t`No camera`} detail={t`Turns the track off`} />
      </DropdownMenuItem>
      <p className="px-2 pb-1 pt-2 text-xs text-muted-foreground"><Trans>Bubble shape, size and corner: set while you edit.</Trans></p>
    </TrackPill>
  );
}

function MicPill({ tracks, mics, set, recorder }) {
  const { t } = useLingui();
  const none = mics.length === 0;
  const on = tracks.mic && !none;
  return (
    <TrackPill on={on} disabled={none} Icon={Mic} OffIcon={MicOff} menuLabel={t`Choose mic`}
      label={t`Mic`} onToggle={() => set({ mic: !tracks.mic })}
      extra={on && <Level recorder={recorder} mic={tracks.micId} />}>
      <DropdownMenuLabel><Trans>Microphone</Trans></DropdownMenuLabel>
      <DropdownMenuRadioGroup value={tracks.mic ? tracks.micId || "" : ""} onValueChange={(id) => set({ mic: true, micId: id })}>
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

function SoundPill({ tracks, kind, source, set }) {
  const { t } = useLingui();
  // Only one app's sound needs a window or an app to name.
  const narrow = kind !== SourceKind.SCREEN && source;
  const from = narrow ? tracks.soundFrom : SoundFrom.ALL;
  const name = source?.name || "";
  return (
    <TrackPill on={tracks.sound} Icon={Volume2} OffIcon={VolumeX} menuLabel={t`Choose computer sound`}
      label={t`Computer sound`} onToggle={() => set({ sound: !tracks.sound })}>
      <DropdownMenuLabel><Trans>Computer sound</Trans></DropdownMenuLabel>
      <DropdownMenuRadioGroup value={tracks.sound ? from : ""} onValueChange={(value) => set({ sound: true, soundFrom: value })}>
        <DropdownMenuRadioItem value={SoundFrom.ALL}>
          <Choice name={t`Everything this Mac plays`} detail={t`Chimes, videos, music`} />
        </DropdownMenuRadioItem>
        {narrow && (
          <DropdownMenuRadioItem value={SoundFrom.SOURCE}>
            <Choice name={t`Only ${name}`} detail={kind === SourceKind.APP ? t`The app you picked` : t`The window you picked`} />
          </DropdownMenuRadioItem>
        )}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => set({ sound: false })}>
        <Choice name={t`No computer sound`} detail={t`Turns the track off`} />
      </DropdownMenuItem>
    </TrackPill>
  );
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
