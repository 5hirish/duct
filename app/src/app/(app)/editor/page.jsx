"use client";

// Editor Studio (#599): the active project's videos, and New video. A video
// here is a recording on this computer with a cut list a person approves;
// the list lives in the backend, the recording never does.
//
// Where there is no editor (a browser, or a desktop app from before it) the
// page says what the desktop app does and still lists the project's videos,
// read-only: the words and the cut list are the backend's, so they can be
// read anywhere.

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Clapperboard, Plus } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import EditorDesktopHero from "@/components/editor/EditorDesktopHero";
import NewVideoDialog, { probeRecording } from "@/components/editor/NewVideoDialog";
import RecordingShelf, { SHELF_TILES } from "@/components/editor/RecordingShelf";
import VideoCard from "@/components/editor/VideoCard";
import VideoHero from "@/components/editor/VideoHero";
import { HELPER_SAYS } from "@/components/editor/copy";
import LoadError from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import EmptyState from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { SkeletonList } from "@/components/ui/skeleton";
import { useFolderGrants } from "@/hooks/useFolderGrants";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { notEditedYet, probeBody, titleFromPath, waitingVideo } from "@/lib/editor";
import { addVideo, deleteVideo, listVideos } from "@/lib/editorApi";
import { CutLevel } from "@/lib/editorEnums";
import { HelperState, JobError, helperState, listRecordings } from "@/lib/editorShell";
import { getActiveProjectId } from "@/lib/projects";
import { isDesktopShell } from "@/lib/shell";

// The folders a shelf reads: the ones this project's videos came from, the
// most recent first. More than a couple and opening the page walks a disk.
const SHELF_FOLDERS = 2;
// How many videos get a picture: with the shelf's tiles, two jobs for the helper.
const GLANCED_VIDEOS = 20;
const NO_PICTURE = Object.freeze({ image: null });

/**
 * The recordings in this project's folders that are not a video yet, as
 * `[{ grant, path, modified? }]`, newest first where the shell gives a date.
 * Empty until the shell has answered, and where it cannot (a folder since
 * revoked): the shelf is a shortcut, never the only way in, so a folder that
 * does not answer is left out without a word.
 */
function useNotEditedYet(rows, grants, enabled) {
  const [found, setFound] = useState([]);
  // The folders as a string, so a list read again with the same videos asks nothing.
  const wanted = useMemo(() => {
    if (!enabled || !rows?.length || !grants?.length) return "";
    const ids = [...new Set(rows.map((row) => row.folder?.grant_id))];
    return ids.filter((id) => grants.some((g) => g.grant_id === id && g.available)).slice(0, SHELF_FOLDERS).join(",");
  }, [enabled, rows, grants]);
  const taken = useMemo(() => (rows || []).map((row) => `${row.folder?.grant_id}/${row.path}`).join("\n"), [rows]);

  useEffect(() => {
    if (!wanted) {
      setFound([]);
      return undefined;
    }
    let alive = true;
    Promise.all(
      wanted.split(",").map(async (grantId) => {
        const grant = grants.find((g) => g.grant_id === grantId);
        const { files, stats = {} } = await listRecordings(grantId).catch(() => ({ files: [] }));
        return notEditedYet(files, rows, grantId, stats).map((path) => ({ grant, path, modified: stats[path]?.modified }));
      }),
    ).then((lists) => alive && setFound(lists.flat().sort((a, b) => (b.modified || 0) - (a.modified || 0))));
    return () => {
      alive = false;
    };
    // `taken` stands for `rows` and `wanted` for `grants`: both are new arrays on every read.
  }, [wanted, taken]);

  return found;
}

export default function EditorPage() {
  const { i18n, t } = useLingui();
  const router = useRouter();
  const folders = useFolderGrants();
  const { confirm, dialog } = useConfirm();
  const [projectId, setProjectId] = useState(null);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [helper, setHelper] = useState(null);
  const [adding, setAdding] = useState(false);
  const [measuring, setMeasuring] = useState(null);
  const [shelfProblem, setShelfProblem] = useState(null);

  const load = useCallback(async (id) => {
    try {
      setRows(await listVideos(id));
      setError("");
    } catch (e) {
      setError(e?.message || "");
    }
  }, []);

  useEffect(() => {
    const id = getActiveProjectId();
    setProjectId(id);
    if (id) load(id);
    else setRows([]);
    helperState().then((state) => {
      setHelper(state);
      // A link to "/editor#new" opens the dialog, where there is an editor to open it for.
      if (state === HelperState.READY && window.location.hash === "#new") setAdding(true);
    });
  }, [load]);

  async function remove(video) {
    const ok = await confirm({
      title: t`Remove this video from the editor?`,
      description: t`Its transcript and cut list are deleted. The recording and anything rendered stay in your folder.`,
      action: t`Remove`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteVideo(video.id);
      setRows((prev) => prev.filter((r) => r.id !== video.id));
    } catch (e) {
      setError(e?.message || "");
    }
  }

  const ready = helper === HelperState.READY;
  const noEditor = helper === HelperState.NO_DESKTOP;
  const count = Array.isArray(rows) ? rows.length : 0;
  // In a browser the screen's hero is the desktop app; the cuts wait there.
  const waiting = noEditor ? null : waitingVideo(rows);
  const recordings = useNotEditedYet(rows, folders?.grants, ready);
  const others = (rows || []).filter((video) => video.id !== waiting?.id);
  // One look for everything the page shows: the shelf's tiles, then the videos.
  const looked = useMemo(
    () => [
      ...recordings.slice(0, SHELF_TILES).map((r) => ({ grantId: r.grant.grant_id, path: r.path, modified: r.modified })),
      ...(rows || []).slice(0, GLANCED_VIDEOS).map((video) => ({ grantId: video.folder?.grant_id, path: video.path })),
    ],
    [recordings, rows],
  );
  const glances = useRecordingGlances(looked, { enabled: ready });
  const thumbs = Boolean(glances);
  // Nothing yet while a video is looked at. One far down a long list is not
  // looked at, and keeps the box with its icon so the rows stay in line.
  const glanceOf = (video) => {
    const grantId = video.folder?.grant_id;
    return glances?.[glanceId(grantId, video.path)] || (grantId && (rows || []).indexOf(video) < GLANCED_VIDEOS ? undefined : NO_PICTURE);
  };
  const list = others.length > 0 && (
    <div className="flex flex-col gap-3">
      {others.map((video) => <VideoCard key={video.id} video={video} thumb={thumbs} glance={glanceOf(video)} onDelete={() => remove(video)} />)}
    </div>
  );

  // Edit on the shelf: measure the recording, then open it at the usual level.
  async function edit(recording) {
    const key = `${recording.grant.grant_id}/${recording.path}`;
    if (measuring || !projectId) return;
    setMeasuring(key);
    setShelfProblem(null);
    try {
      const measured = await probeRecording(recording.grant.grant_id, recording.path);
      const video = await addVideo({
        projectId,
        title: titleFromPath(recording.path),
        folder: recording.grant,
        path: recording.path,
        probe: probeBody(measured),
      });
      router.push(`/editor/${video.id}?start=${CutLevel.MEDIUM}`);
    } catch (e) {
      setShelfProblem(e instanceof JobError ? { step: "probe", code: e.code } : { step: "probe", code: "save_failed", message: e?.message || "" });
      setMeasuring(null);
    }
  }

  const cuts = waiting?.cuts?.on || 0;
  const waitingTitle = waiting?.title || waiting?.path;
  const videos = <Plural value={count} one="# video" other="# videos" />;

  return (
    <Page>
      <PageHeader
        title={waiting ? <Plural value={cuts} one="# cut is ready to review" other="# cuts are ready to review" /> : t`Editor Studio`}
        status={rows === null || count === 0 ? undefined : waiting ? <>{waitingTitle} · {videos}</> : videos}
        help={t`Pick a recording on this computer and Duct proposes what to cut: fillers, retakes, long pauses. You review the list on the transcript and apply it, then the edit is rendered beside the original. The recording never leaves your computer; its audio goes to the speech model and its words to your own model, on your keys.`}
        actions={ready && (
          // The cuts that wait are the screen's one filled button; New video steps back for them.
          <Button variant={waiting ? "outline" : "default"} onClick={() => setAdding(true)} disabled={!projectId}>
            <Plus aria-hidden="true" /> <Trans>New video</Trans>
          </Button>
        )}
      />
      {dialog}
      {noEditor && <EditorDesktopHero outdated={isDesktopShell()} />}
      {helper && !ready && !noEditor && (
        <p role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm">
          {i18n._(HELPER_SAYS[helper] || HELPER_SAYS[HelperState.FAILED])}
        </p>
      )}
      {error && <LoadError what={t`your videos`} detail={error} onRetry={() => { setError(""); if (projectId) load(projectId); }} />}

      {rows === null || helper === null ? (
        <SkeletonList rows={2} />
      ) : noEditor ? (
        count > 0 && (
          <Section title={t`Edited on your desktop`}>
            <div className="flex flex-col gap-3">
              {rows.map((video) => <VideoCard key={video.id} video={video} onDelete={() => remove(video)} />)}
            </div>
          </Section>
        )
      ) : count > 0 ? (
        <>
          {waiting && <VideoHero video={waiting} thumb={thumbs} glance={glanceOf(waiting)} />}
          {ready && (
            <RecordingShelf
              recordings={recordings}
              total={recordings.length}
              glances={glances}
              adding={measuring}
              problem={shelfProblem}
              onEdit={edit}
              onBrowse={() => setAdding(true)}
            />
          )}
          {list && (waiting || recordings.length > 0 ? <Section title={waiting ? t`Other videos` : t`Videos`}>{list}</Section> : list)}
        </>
      ) : (
        <EmptyState
          icon={Clapperboard}
          title={t`No videos yet`}
          actions={ready && (
            <Button size="sm" onClick={() => setAdding(true)} disabled={!projectId}>
              <Trans>New video</Trans>
            </Button>
          )}
        >
          <Trans>Pick a recording and Duct proposes the cuts. Nothing is cut until you apply.</Trans>
        </EmptyState>
      )}

      {ready && projectId && (
        <NewVideoDialog
          open={adding}
          onOpenChange={setAdding}
          projectId={projectId}
          folders={folders}
          onCreated={(video, level) => router.push(`/editor/${video.id}?start=${level}`)}
        />
      )}
    </Page>
  );
}
