"use client";

// Record in Duct (#701), one dialog for the whole walk: the first-time
// permission, the set-up, and the recording saved (or why not). While it
// records the dialog is closed: the person is on their own screen, with the
// shell's stop bar on top, and /editor shows a Stop of its own.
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
import { RecordCode, RecordPhase, Track, needsAccess } from "@/lib/recorder";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import RecordPermissions from "./RecordPermissions";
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
  [RecordCode.NO_ACCESS]: msg`macOS has switched off Duct’s permission to record the screen. Turn it on again, then record.`,
  [RecordCode.NO_SPACE]: msg`This Mac is out of space. Free some up, then record again.`,
  [RecordCode.SOURCE_GONE]: msg`The window you were recording closed, so the recording stopped.`,
  [RecordCode.REVOKED]: msg`The folder for recordings is no longer attached. Attach one, then record again.`,
  [RecordCode.BUSY]: msg`A recording is already running. Stop it from the bar at the top of your screen first.`,
  [RecordCode.FAILED]: msg`Something on this Mac stopped the recording. Try again, and if it happens twice, restart Duct.`,
};

const WIDTH = { access: "max-w-4xl", setup: "max-w-2xl", saved: "max-w-xl", failed: "max-w-md", wait: "max-w-2xl" };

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
  const [access, setAccess] = useState(null);
  // Whether this opening starts on the permission screen: decided by the
  // first answer, then kept until Continue, so a person who turns the screen
  // on still sees it ticked, and can turn on clicks, before moving on.
  const [gated, setGated] = useState(null);
  const [starting, setStarting] = useState(false);
  const { phase, file } = recording;

  const recheck = useCallback(() => {
    recorder.access().then(setAccess, () => setAccess({}));
  }, [recorder]);

  // Asked each time the dialog opens: a permission can be taken back between two recordings.
  useEffect(() => {
    if (!open) return;
    setAccess(null);
    setGated(null);
    recheck();
  }, [open, recheck]);

  useEffect(() => {
    if (access !== null && gated === null) setGated(needsAccess(access));
  }, [access, gated]);

  const done = phase === RecordPhase.SAVED || (phase === RecordPhase.FAILED && file);
  const step = done
    ? "saved"
    : phase === RecordPhase.FAILED
      ? "failed"
      : gated === null
        ? "wait"
        : gated
          ? "access"
          : "setup";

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
    setAccess(null);
    setGated(null);
    recheck();
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={`${WIDTH[step]} gap-5`}>
        {step === "wait" && (
          <>
            <DialogHeader>
              <DialogTitle><Trans>Record a video</Trans></DialogTitle>
              <DialogDescription className="sr-only"><Trans>Checking what this Mac lets Duct record.</Trans></DialogDescription>
            </DialogHeader>
            <div className="flex justify-center py-10"><Spinner /></div>
          </>
        )}
        {step === "access" && (
          <RecordPermissions access={access} folderName={folder?.name || null} onAllow={(kind) => recorder.allow(kind)} onRecheck={recheck}
            onContinue={() => setGated(false)} onCancel={() => close(false)} />
        )}
        {step === "setup" && (
          <RecordSetup recorder={recorder} folder={folder} starting={starting} onStart={start} onAttach={onAttach} onCancel={() => close(false)} />
        )}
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
        <Button onClick={onAgain}>
          {code === RecordCode.NO_ACCESS ? <Trans>Turn on</Trans> : <Trans>Record again</Trans>}
        </Button>
      </DialogFooter>
    </>
  );
}
