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
import { useCallback, useEffect, useState } from "react";
import { Clapperboard, Plus } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import EditorDesktopHero from "@/components/editor/EditorDesktopHero";
import NewVideoDialog from "@/components/editor/NewVideoDialog";
import VideoCard from "@/components/editor/VideoCard";
import { HELPER_SAYS } from "@/components/editor/copy";
import LoadError from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import EmptyState from "@/components/ui/empty-state";
import { Page, PageHeader, Section } from "@/components/ui/page";
import { SkeletonList } from "@/components/ui/skeleton";
import { useFolderGrants } from "@/hooks/useFolderGrants";
import { deleteVideo, listVideos } from "@/lib/editorApi";
import { HelperState, helperState } from "@/lib/editorShell";
import { getActiveProjectId } from "@/lib/projects";
import { isDesktopShell } from "@/lib/shell";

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
  const list = count > 0 && (
    <div className="flex flex-col gap-3">
      {rows.map((video) => <VideoCard key={video.id} video={video} onDelete={() => remove(video)} />)}
    </div>
  );

  return (
    <Page>
      <PageHeader
        title={t`Editor Studio`}
        status={rows === null || count === 0 ? undefined : <Plural value={count} one="# video" other="# videos" />}
        help={t`Pick a recording on this computer and Duct proposes what to cut: fillers, retakes, long pauses. You review the list on the transcript and apply it, then the edit is rendered beside the original. The recording never leaves your computer; its audio goes to the speech model and its words to your own model, on your keys.`}
        actions={ready && (
          <Button onClick={() => setAdding(true)} disabled={!projectId}>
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
        list && <Section title={t`Edited on your desktop`}>{list}</Section>
      ) : (
        list || (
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
        )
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
