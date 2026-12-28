"use client";

// New video: which recording, and how hard to cut it. The recording is chosen
// from a folder the person has attached to Duct, by its name inside that
// folder: the page never holds a path on their disk, only the grant and the
// name, and the helper is the one that opens the file.
//
// Pressing the button measures the recording (a second or two) and opens the
// video, where the transcription and the proposal run. Nothing is cut here
// or there until the person applies a list.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Lock } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { EditorProblem } from "@/hooks/useEditorVideo";
import { useExpectedCost } from "@/hooks/useExpectedCost";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { addVideo } from "@/lib/editorApi";
import { speechPlan } from "@/lib/editorSpeech";
import { LocalState } from "@/lib/localModels";
import { isMac } from "@/lib/shell";
import { useSpeechSetup } from "@/hooks/useSpeechSetup";
import LocalSetup from "@/components/models/LocalSetup";
import { SETUP_REFUSED, sentenceFor } from "@/components/models/localCopy";
import { probeBody, titleFromPath } from "@/lib/editor";
import { CutLevel } from "@/lib/editorEnums";
import { EditorJob, GLANCE_BATCH, JobError, listRecordings, runJob } from "@/lib/editorShell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import EditorProblemNotice from "./EditorProblemNotice";
import LevelPicker from "./LevelPicker";
import RecordingThumb, { RecordingFacts } from "./RecordingThumb";
import SpeechKeys from "./SpeechKeys";
import { FileTile, FolderTile, RecordTile } from "./StartTile";
import { PROVIDERS_HREF, TRANSCRIPTS_HREF } from "./copy";

// Past this many recordings a list is searched, not scanned.
const FILTER_FROM = 8;
// How many tiles get a picture: two jobs' worth, which is two screens of the
// list. A folder of hundreds is filtered by name, and the filter brings its
// matches into these.
const GLANCED = 2 * GLANCE_BATCH;

/** Measure a recording: a second or two, on this computer. */
export async function probeRecording(grantId, path) {
  return runJob({ job: EditorJob.PROBE, grantId, request: { path } });
}

/**
 * @param open, onOpenChange  The dialog's state.
 * @param projectId           The project the video is added to.
 * @param folders             `useFolderGrants()`: the grants and `add`.
 * @param onCreated           (video, level) => void, once the video exists.
 * @param chosen              `{ grant, path }` to open with picked: a recording that was just added.
 * @param adder               `useAddRecording()`: one file by itself, where the shell can add one.
 * @param onRecord            Opens Record instead; omit where this computer cannot.
 * @param listFiles, glance, canGlance, probe, askSpeech  The shell's side and the backend's,
 *                            replaceable so the preview can draw every state without a shell.
 */
export default function NewVideoDialog({
  open,
  onOpenChange,
  projectId,
  folders,
  onCreated,
  onRecord,
  chosen,
  adder,
  listFiles = listRecordings,
  glance,
  canGlance,
  probe = probeRecording,
  askSpeech = speechPlan,
  localWith,
}) {
  const { i18n, t } = useLingui();
  const grants = useMemo(() => (folders?.grants || []).filter((g) => g.available), [folders?.grants]);
  const [grantId, setGrantId] = useState("");
  const [files, setFiles] = useState(null);
  const [stats, setStats] = useState({});
  const [recorded, setRecorded] = useState(() => new Set());
  const [truncated, setTruncated] = useState(false);
  const [filter, setFilter] = useState("");
  const [path, setPath] = useState("");
  const [level, setLevel] = useState(CutLevel.MEDIUM);
  // Where the words would be made; null until the answer is in, which is not
  // a no. With it, this computer's own set-up, run here in the dialog.
  const { speech, setup, checkAgain } = useSpeechSetup({ enabled: open, askSpeech, localWith });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  // The folder used last is the likeliest one, and grants come most recent first.
  useEffect(() => {
    if (open && !grants.some((g) => g.grant_id === grantId)) setGrantId(grants[0]?.grant_id || "");
  }, [open, grants, grantId]);
  useEffect(() => {
    if (chosen) setGrantId(chosen.grant.grant_id);
  }, [chosen]);

  useEffect(() => {
    if (!open || !grantId) return undefined;
    let alive = true;
    setFiles(null);
    setPath("");
    setFilter("");
    setProblem(null);
    listFiles(grantId).then(
      (found) => {
        if (!alive) return;
        // Newest first where the shell says when: the take just made is the one wanted.
        const changed = (file) => found.stats?.[file]?.modified || 0;
        setFiles([...found.files].sort((a, b) => changed(b) - changed(a)));
        setStats(found.stats || {});
        setRecorded(new Set(found.recorded));
        if (chosen?.grant.grant_id === grantId && found.files.includes(chosen.path)) setPath(chosen.path);
        setTruncated(found.truncated);
      },
      (error) => {
        if (!alive) return;
        setFiles([]);
        setProblem({ step: "list", code: error instanceof JobError ? error.code : "failed" });
      },
    );
    return () => {
      alive = false;
    };
  }, [open, grantId, listFiles, chosen]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? (files || []).filter((f) => f.toLowerCase().includes(q)) : files || [];
  }, [files, filter]);

  const keyless = Boolean(speech) && !speech.provider;
  const unsure = Boolean(speech?.blocked) && speech.why === "unknown";
  const settingUp = Boolean(setup) && setup.model.state !== LocalState.READY;
  const backup = speech?.fallbackLabel;
  const mac = isMac();
  const folder = grants.find((g) => g.grant_id === grantId);
  const folderName = folder?.name;

  // Pictures for the first two screens of tiles; past that a tile has its name and date.
  const looked = useMemo(
    () => shown.slice(0, GLANCED).map((file) => ({ grantId, path: file, modified: stats[file]?.modified })),
    [shown, grantId, stats],
  );
  const glances = useRecordingGlances(looked, { enabled: open && Boolean(grantId), ...(glance && { glance }), ...(canGlance && { can: canGlance }) });

  // Said once a recording is picked: its length is known by then, and with it the price.
  const cost = useExpectedCost()(speech, glances?.[glanceId(grantId, path)]?.seconds);

  async function addFolder() {
    const folder = await folders.add();
    if (folder) setGrantId(folder.grant_id);
  }

  async function submit() {
    if (!folder || !path || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const measured = await probe(grantId, path);
      const video = await addVideo({ projectId, title: titleFromPath(path), folder, path, probe: probeBody(measured) });
      onCreated(video, level);
    } catch (error) {
      setProblem(error instanceof JobError ? { step: "probe", code: error.code } : { step: "probe", code: "save_failed", message: error?.message || "" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={busy ? undefined : onOpenChange}>
      <DialogContent className="max-w-3xl gap-5">
        <DialogHeader>
          <DialogTitle><Trans>New video</Trans></DialogTitle>
          <DialogDescription>
            <Trans>Pick a recording and Duct proposes the cuts. Nothing is cut until you apply.</Trans>
          </DialogDescription>
        </DialogHeader>

        {/* A container, so the tiles count the dialog's width and not the window's. */}
        <div className="@container flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
              <Label htmlFor={grants.length > 1 ? "editor-folder" : undefined}><Trans>Which recording</Trans></Label>
              {grants.length > 1 ? (
                <Select value={grantId} onValueChange={setGrantId} disabled={busy}>
                  <SelectTrigger id="editor-folder" size="sm" className="max-w-56" aria-label={t`Folder`}>
                    <SelectValue placeholder={t`Choose a folder`} />
                  </SelectTrigger>
                  <SelectContent>
                    {grants.map((g) => <SelectItem key={g.grant_id} value={g.grant_id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              ) : (
                folder && <span className="truncate text-xs text-muted-foreground"><Trans>In {folderName}</Trans></span>
              )}
            </div>

            {files?.length > FILTER_FROM && (
              <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t`Filter by name`} aria-label={t`Filter recordings by name`} />
            )}
            {/* Padded so a tile's focus ring is not clipped by the scroll box. */}
            <div role="radiogroup" aria-label={t`Recordings in this folder`} className={cn("-m-1 grid auto-rows-max grid-cols-1 gap-2 overflow-y-auto p-1 @md:grid-cols-2 @xl:grid-cols-3", glances ? "max-h-104" : "max-h-64")}>
              {onRecord && !filter && <RecordTile onClick={onRecord} disabled={busy} className="rounded-lg" />}
              {adder?.canChoose && !filter && <FileTile onClick={adder.choose} drop={adder.canDrop} disabled={busy || adder.busy} className="rounded-lg" />}
              {shown.map((file, index) => (
                <button
                  key={file}
                  type="button"
                  role="radio"
                  aria-checked={file === path}
                  disabled={busy}
                  onClick={() => setPath(file)}
                  className={cn(
                    "flex min-h-16 min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30",
                    glances && "p-2",
                    file === path && "border-primary bg-primary/5 hover:bg-primary/5",
                  )}
                >
                  {glances && index < GLANCED && <RecordingThumb path={file} glance={glances[glanceId(grantId, file)]} className="mb-1" />}
                  <span className="line-clamp-2 text-sm font-medium break-words">{titleFromPath(file)}</span>
                  <span className="w-full truncate text-xs text-muted-foreground">
                    <RecordingFacts modified={stats[file]?.modified} recorded={recorded.has(file)} where={file} locale={i18n.locale} />
                  </span>
                </button>
              ))}
              <FolderTile onClick={addFolder} disabled={busy} className="rounded-lg" {...(adder?.canChoose && { title: <Trans>Add a folder</Trans>, says: <Trans>For many recordings</Trans> })} />
            </div>

            {grants.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <Trans>Add the folder your recordings are in. Duct reads them there and saves the edit beside them. Nothing uploads.</Trans>
              </p>
            ) : files === null ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner /> <Trans>Looking in the folder</Trans>
              </p>
            ) : files.length === 0 && !problem ? (
              <p className="text-xs text-muted-foreground">
                <Trans>No recordings in this folder. Duct reads mp4, mov, m4v, mkv and webm, and audio files.</Trans>
              </p>
            ) : shown.length === 0 && files.length > 0 ? (
              <p className="text-xs text-muted-foreground"><Trans>Nothing matches.</Trans></p>
            ) : (
              truncated && (
                <p className="text-xs text-muted-foreground"><Trans>This folder is large, so not everything is listed. Attach the folder the recording is in.</Trans></p>
              )
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Label><Trans>How hard to cut</Trans></Label>
            <LevelPicker value={level} onChange={setLevel} label={t`How hard to cut`} disabled={busy} layout="row" />
          </div>

          {keyless && unsure && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
              <p className="min-w-0 flex-1"><Trans>Couldn’t check this computer. Nothing will be sent anywhere.</Trans></p>
              <Button type="button" variant="outline" size="sm" onClick={checkAgain}><Trans>Check again</Trans></Button>
            </div>
          )}
          {/* This computer could do it after a download: started and shown here, so the dialog is never a dead end. */}
          {keyless && !unsure && settingUp && (
            <div className="flex flex-col gap-2 rounded-lg border px-3 py-3 text-xs">
              {setup.model.state !== LocalState.FAILED && (
                <p>
                  {setup.model.state === LocalState.DOWNLOADING ? (
                    mac ? <Trans>Getting this Mac ready.</Trans> : <Trans>Getting this computer ready.</Trans>
                  ) : mac ? (
                    <Trans>This Mac can transcribe it for free.</Trans>
                  ) : (
                    <Trans>This computer can transcribe it for free.</Trans>
                  )}
                </p>
              )}
              <LocalSetup model={setup.model} left={setup.left} size="sm" onSetUp={setup.onSetUp} onStop={setup.onStop} />
              {setup.refused && <p className="text-destructive" role="alert">{i18n._(sentenceFor(SETUP_REFUSED, setup.refused))}</p>}
              {setup.model.state !== LocalState.DOWNLOADING && (
                <p className="text-muted-foreground">
                  {speech.online ? (
                    <Trans>Or <Link href={TRANSCRIPTS_HREF} className="underline underline-offset-2">use an online model</Link></Trans>
                  ) : (
                    <Trans>Or <Link href={PROVIDERS_HREF} className="underline underline-offset-2">add a key</Link></Trans>
                  )}
                </p>
              )}
            </div>
          )}
          {keyless && !unsure && !settingUp && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
              <SpeechKeys works={speech.works_with} />{" "}
              <Link href={PROVIDERS_HREF} className="font-medium underline underline-offset-2"><Trans>Add a key</Trans></Link>
            </p>
          )}
          <EditorProblemNotice problem={adder?.failed ? { step: "add", code: EditorProblem.NOT_ADDED } : problem} />
        </div>

        {/* What leaves the computer is said where the button is. Its auto
            margin keeps it left in the row and in the phone's stack alike. */}
        <DialogFooter>
          <p className="mr-auto flex max-w-80 items-start gap-2 self-center text-xs text-muted-foreground">
            <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            {/* Transcribed here, only the words go on to the model that marks the cuts. */}
            {keyless ? (
              // Nothing can find the words yet, so nothing leaves: said plainly, not a claim about keys she does not have.
              <Trans>Nothing leaves this computer until something can transcribe.</Trans>
            ) : speech?.here && backup ? (
              // "The audio stays" is only said while nothing of hers may finish the job online.
              <Trans>Transcribed on this computer. If it can’t finish, {backup} does, and that part of the audio leaves it. The video stays.</Trans>
            ) : speech?.here ? (
              cost ? (
                <Trans>{cost} on your own model keys. Transcribed on this computer: the transcript leaves it, the audio and video stay.</Trans>
              ) : (
                <Trans>Transcribed on this computer: the transcript leaves it, the audio and video stay.</Trans>
              )
            ) : cost ? (
              <Trans>{cost} on your own model keys. Audio and transcript leave this computer, the video stays.</Trans>
            ) : (
              <Trans>On your own model keys. Audio and transcript leave this computer, the video stays.</Trans>
            )}
          </p>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}><Trans>Cancel</Trans></Button>
          <Button onClick={submit} disabled={!path || busy || keyless}>
            {busy && <Spinner />} <Trans>Propose cuts</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
