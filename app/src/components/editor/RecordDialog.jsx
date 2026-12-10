"use client";

// Record in Duct (#701), one dialog for the whole walk: the set-up, the way
// to switch clicks on for whoever asks for it, and the recording saved (or
// why not). While it records the dialog is closed: the person is on their own
// screen, with the shell's stop bar on top, and /editor shows a Stop of its own.
//
// Nothing gates the set-up: what to record is chosen in Apple's picker, which
// needs no permission, and the rest is asked where it is used. This dialog
// holds what macOS allows and reads it again whenever the window comes back
// to the front, since every answer is given outside it (a macOS prompt,
// System Settings).
//
// Saved, the one thing to do next is Edit in Editor Studio, which measures
// the file and opens it with its cuts on the way, the same as Edit on any
// recording in the folder.

import { useCallback, useEffect, useState } from "react";
import { FolderOpen, RotateCcw, Scissors } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { titleFromPath } from "@/lib/editor";
import { Access, RecordCode, RecordPhase, Track, allowed, rememberTracks, rememberedTracks } from "@/lib/recorder";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import RecordClicksAccess from "./RecordClicksAccess";
import RecordSetup from "./RecordSetup";
import RecordingThumb from "./RecordingThumb";

// What each track is called in "Screen, camera, voice and computer sound".
const TRACK_NAMES = {
  [Track.SCREEN]: msg`screen`,
  [Track.CAMERA]: msg`camera`,
  [Track.MIC]: msg`voice`,
  [Track.SOUND]: msg`computer sound`,
};

// Why a recording did not start or stopped early, and what to do about it.
const FAILED = {
  [RecordCode.NO_SPACE]: msg`This Mac is out of space. Free some up, then record again.`,
  [RecordCode.SOURCE_GONE]: msg`The window you were recording closed, so the recording stopped.`,
  [RecordCode.REVOKED]: msg`The folder for recordings is no longer attached. Attach one, then record again.`,
  [RecordCode.BUSY]: msg`A recording is already running. Stop it from the bar at the top of your screen first.`,
  [RecordCode.FAILED]: msg`Something on this Mac stopped the recording. Try again, and if it happens twice, restart Duct.`,
};

const WIDTH = { setup: "max-w-2xl", clicks: "max-w-xl", saved: "max-w-xl", failed: "max-w-md" };

/**
 * @param open, onOpenChange  The dialog's state.
 * @param recorder    The shell's recorder (`shellRecorder()`) or the stand-in.
 * @param recording   `useRecorder(recorder)`: its phase, file and code, and start and reset.
 * @param folder      The grant recordings go into, or null.
 * @param onAttach    Attach a folder.
 * @param opening     True while Edit in Editor Studio measures the file.
 * @param onEdit      ({ grant, path, modified }) => void.
 * @param glanceWith  The helper's side of the picture, replaceable for the preview.
 */
export default function RecordDialog({ open, onOpenChange, recorder, recording, folder, onAttach, opening = false, onEdit, glanceWith }) {
  // What macOS allows, or null while it is asked.
  const [access, setAccess] = useState(null);
  // What was picked in Apple's picker, kept here so the clicks screen does not lose it.
  const [source, setSource] = useState(null);
  const [clicksGuide, setClicksGuide] = useState(false);
  const [starting, setStarting] = useState(false);
  const { phase, file } = recording;

  const recheck = useCallback(() => {
    const read = (answer) => {
      const next = answer || {};
      setAccess(next);
      return next;
    };
    return recorder.access().then(read, () => read(null));
  }, [recorder]);

  // Asked each time the dialog opens: a permission can be taken back between two recordings.
  useEffect(() => {
    if (!open) return;
    setAccess(null);
    setSource(null);
    setClicksGuide(false);
    recheck();
  }, [open, recheck]);

  // And each time the window comes back to the front: from a macOS prompt, or
  // from System Settings with a switch turned on.
  useEffect(() => {
    if (!open) return undefined;
    const again = () => {
      if (document.visibilityState !== "hidden") recheck();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [open, recheck]);

  // Clicks switched on while its screen was up: back to the set-up, where the pill is now on.
  const clicksAllowed = allowed(access, Access.INPUT);
  useEffect(() => {
    if (clicksAllowed) setClicksGuide(false);
  }, [clicksAllowed]);

  const allow = useCallback(
    async (kind) => {
      try {
        await recorder.allow(kind);
      } catch {
        /* the answer is read again either way */
      }
      return recheck();
    },
    [recorder, recheck],
  );

  // Wanted from now on: if macOS restarts Duct to apply the switch, the pill
  // is on the next time Record is pressed.
  function allowClicks() {
    rememberTracks({ ...rememberedTracks(), clicks: true });
    return allow(Access.INPUT);
  }

  const done = phase === RecordPhase.SAVED || (phase === RecordPhase.FAILED && file);
  const step = done ? "saved" : phase === RecordPhase.FAILED ? "failed" : clicksGuide ? "clicks" : "setup";

  function close(next) {
    if (!next && (phase === RecordPhase.SAVED || phase === RecordPhase.FAILED)) recording.reset();
    onOpenChange(next);
  }

  async function start(request) {
    setStarting(true);
    const ok = await recording.start(request);
    setStarting(false);
    // Recording: out of the way, so the screen being recorded is the person's own.
    if (ok) onOpenChange(false);
  }

  function again() {
    recording.reset();
    setSource(null);
    setClicksGuide(false);
    recheck();
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={`${WIDTH[step]} gap-5`}>
        {step === "setup" && (
          <RecordSetup recorder={recorder} access={access} onAllow={allow} onClicks={() => setClicksGuide(true)} source={source} onSource={setSource}
            folder={folder} starting={starting} onStart={start} onAttach={onAttach} onCancel={() => close(false)} />
        )}
        {step === "clicks" && <RecordClicksAccess onAllow={allowClicks} onBack={() => setClicksGuide(false)} />}
        {step === "saved" && (
          <Saved file={file} code={phase === RecordPhase.FAILED ? recording.code : null} folder={folder} recorder={recorder}
            opening={opening} onEdit={onEdit} onAgain={again} glanceWith={glanceWith} />
        )}
        {step === "failed" && <Failed code={recording.code} onAgain={again} onClose={() => close(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function Saved({ file, code, folder, recorder, opening, onEdit, onAgain, glanceWith }) {
  const { i18n } = useLingui();
  const item = { grantId: file.grantId, path: file.path, modified: file.modified };
  const glances = useRecordingGlances([item], { enabled: true, ...glanceWith });
  const glance = glances === null ? { image: null } : glances[glanceId(file.grantId, file.path)];
  const names = (file.tracks || []).filter((track) => TRACK_NAMES[track]).map((track) => i18n._(TRACK_NAMES[track]));
  const listed = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(names);
  const tracks = listed.charAt(0).toLocaleUpperCase(i18n.locale) + listed.slice(1);
  const title = titleFromPath(file.path);
  const where = folder?.grant_id === file.grantId ? `${folder.name} / ${file.path}` : file.path;
  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>Recording saved</Trans></DialogTitle>
        <DialogDescription>
          {names.length > 1 ? <Trans>{tracks}, each on its own track.</Trans> : <Trans>The screen only, with no sound.</Trans>}
        </DialogDescription>
      </DialogHeader>
      {code && <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">{i18n._(FAILED[code] || FAILED[RecordCode.FAILED])}</p>}
      <RecordingThumb path={file.path} glance={glance} seconds={file.seconds} className="rounded-xl" />
      <div className="flex items-center gap-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <FolderOpen className="size-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{where}</span>
        </span>
        {recorder.reveal && (
          <Button size="sm" variant="outline" onClick={() => recorder.reveal(file.grantId, file.path).catch(() => {})}>
            <Trans>Show in Finder</Trans>
          </Button>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" className="mr-auto" onClick={onAgain} disabled={opening}>
          <RotateCcw aria-hidden="true" /> <Trans>Record again</Trans>
        </Button>
        {/* Focused, so Enter goes straight to the cuts. */}
        <Button autoFocus onClick={() => onEdit({ grantId: file.grantId, path: file.path, modified: file.modified })} disabled={opening}>
          {opening ? <Spinner /> : <Scissors aria-hidden="true" />} <Trans>Edit in Editor Studio</Trans>
        </Button>
      </DialogFooter>
    </>
  );
}

function Failed({ code, onAgain, onClose }) {
  const { i18n } = useLingui();
  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>The recording didn’t go through</Trans></DialogTitle>
        <DialogDescription>{i18n._(FAILED[code] || FAILED[RecordCode.FAILED])}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}><Trans>Close</Trans></Button>
        <Button onClick={onAgain}><Trans>Record again</Trans></Button>
      </DialogFooter>
    </>
  );
}
