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
import { FileVideo, FolderPlus } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { addVideo } from "@/lib/editorApi";
import { probeBody, titleFromPath } from "@/lib/editor";
import { CutLevel } from "@/lib/editorEnums";
import { EditorJob, JobError, listRecordings, runJob } from "@/lib/editorShell";
import { getProviderKey } from "@/lib/providerKeys";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import EditorProblemNotice from "./EditorProblemNotice";
import LevelPicker from "./LevelPicker";
import { PROVIDERS_HREF } from "./copy";

// Past this many recordings a list is searched, not scanned.
const FILTER_FROM = 8;

// Module-level on purpose: a default made inline is a new function every
// render, and the effects below would ask the keychain again each time.
async function speechKeyIsSet() {
  return Boolean(await getProviderKey("openrouter"));
}

async function probeRecording(grantId, path) {
  return runJob({ job: EditorJob.PROBE, grantId, request: { path } });
}

/**
 * @param open, onOpenChange  The dialog's state.
 * @param projectId           The project the video is added to.
 * @param folders             `useFolderGrants()`: the grants and `add`.
 * @param onCreated           (video, level) => void, once the video exists.
 * @param listFiles, probe, hasSpeechKey  The shell's side, replaceable so the
 *                            preview can draw every state without a shell.
 */
export default function NewVideoDialog({
  open,
  onOpenChange,
  projectId,
  folders,
  onCreated,
  listFiles = listRecordings,
  probe = probeRecording,
  hasSpeechKey = speechKeyIsSet,
}) {
  const { t } = useLingui();
  const grants = useMemo(() => (folders?.grants || []).filter((g) => g.available), [folders?.grants]);
  const [grantId, setGrantId] = useState("");
  const [files, setFiles] = useState(null);
  const [truncated, setTruncated] = useState(false);
  const [filter, setFilter] = useState("");
  const [path, setPath] = useState("");
  const [level, setLevel] = useState(CutLevel.MEDIUM);
  const [keyed, setKeyed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  // The folder used last is the likeliest one, and grants come most recent first.
  useEffect(() => {
    if (open && !grants.some((g) => g.grant_id === grantId)) setGrantId(grants[0]?.grant_id || "");
  }, [open, grants, grantId]);

  useEffect(() => {
    if (!open) return;
    hasSpeechKey().then(setKeyed, () => setKeyed(true));
  }, [open, hasSpeechKey]);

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
        setFiles(found.files);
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
  }, [open, grantId, listFiles]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? (files || []).filter((f) => f.toLowerCase().includes(q)) : files || [];
  }, [files, filter]);

  async function addFolder() {
    const folder = await folders.add();
    if (folder) setGrantId(folder.grant_id);
  }

  async function submit() {
    const folder = grants.find((g) => g.grant_id === grantId);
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
      <DialogContent className="gap-5">
        <DialogHeader>
          <DialogTitle><Trans>New video</Trans></DialogTitle>
          <DialogDescription>
            <Trans>Pick a recording and Duct proposes the cuts. Nothing is cut until you apply.</Trans>
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor="editor-folder"><Trans>Which recording</Trans></Label>
            <div className="flex flex-wrap items-center gap-2">
              {grants.length > 0 && (
                <Select value={grantId} onValueChange={setGrantId} disabled={busy}>
                  <SelectTrigger id="editor-folder" className="min-w-40 flex-1">
                    <SelectValue placeholder={t`Choose a folder`} />
                  </SelectTrigger>
                  <SelectContent>
                    {grants.map((g) => <SelectItem key={g.grant_id} value={g.grant_id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <Button type="button" variant="outline" onClick={addFolder} disabled={busy}>
                <FolderPlus aria-hidden="true" /> <Trans>Add a folder</Trans>
              </Button>
            </div>

            {grants.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <Trans>Add the folder your recordings are in. Duct reads them there and saves the edit beside them. Nothing uploads.</Trans>
              </p>
            ) : files === null ? (
              <p className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
                <Spinner /> <Trans>Looking in the folder</Trans>
              </p>
            ) : files.length === 0 && !problem ? (
              <p className="py-3 text-xs text-muted-foreground">
                <Trans>No recordings in this folder. Duct reads mp4, mov, m4v, mkv and webm, and audio files.</Trans>
              </p>
            ) : (
              files.length > 0 && (
                <>
                  {files.length > FILTER_FROM && (
                    <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t`Filter by name`} aria-label={t`Filter recordings by name`} />
                  )}
                  <ul role="radiogroup" aria-label={t`Recordings in this folder`} className="flex max-h-52 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1">
                    {shown.map((file) => (
                      <li key={file}>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={file === path}
                          disabled={busy}
                          onClick={() => setPath(file)}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30",
                            file === path && "bg-secondary font-medium",
                          )}
                        >
                          <FileVideo className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 truncate">{file}</span>
                        </button>
                      </li>
                    ))}
                    {shown.length === 0 && <li className="px-2 py-1.5 text-xs text-muted-foreground"><Trans>Nothing matches.</Trans></li>}
                  </ul>
                  {truncated && (
                    <p className="text-xs text-muted-foreground"><Trans>This folder is large, so not everything is listed. Attach the folder the recording is in.</Trans></p>
                  )}
                </>
              )
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label><Trans>How hard to cut</Trans></Label>
            <LevelPicker value={level} onChange={setLevel} label={t`How hard to cut`} disabled={busy} />
          </div>

          {!keyed && (
            <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs">
              <Trans>
                Transcription runs on your OpenRouter key, and there is none on this computer.{" "}
                <Link href={PROVIDERS_HREF} className="font-medium underline underline-offset-2">Add one in Settings</Link>
              </Trans>
            </p>
          )}
          <EditorProblemNotice problem={problem} />
        </div>

        {/* What leaves the computer is said where the button is, on a line
            of its own: beside the buttons it wrapped to four. */}
        <p className="text-xs text-muted-foreground">
          <Trans>On your own model keys. Audio and transcript leave this computer, the video stays.</Trans>
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}><Trans>Cancel</Trans></Button>
          <Button onClick={submit} disabled={!path || busy || !keyed}>
            {busy && <Spinner />} <Trans>Propose cuts</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
