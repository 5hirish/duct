"use client";

// One video in Editor Studio (#599): its transcript with the cut list drawn
// on it, Apply, then the render and the publishing kit. The recording is on
// this computer and stays there; this page moves words and numbers between
// the render helper (through the desktop shell) and the backend.
//
// Arriving from New video carries `?start=<level>`: the person already said
// "propose cuts" there, so the transcription starts without a second click.
// The parameter is used once and taken off the address, so a reload never
// starts a paid transcription on its own. One recording does not start by
// itself: the first one opened on a computer that could have cleaner cuts
// and has not been offered them (`offerEdgesFirst`), which waits at its card.

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";
import EditorWorkspace from "@/components/editor/EditorWorkspace";
import LoadError from "@/components/LoadError";
import { Page, PageHeader } from "@/components/ui/page";
import { SkeletonDocument } from "@/components/ui/skeleton";
import { useEditorVideo } from "@/hooks/useEditorVideo";
import { CutLevel, EditorStatus } from "@/lib/editorEnums";
import { HelperState, helperState } from "@/lib/editorShell";
import { offerEdgesFirst, readLocalModels } from "@/lib/localModels";
import { recorderSupported, shellRecorder } from "@/lib/recorder";

export default function EditorVideoPage() {
  const { t } = useLingui();
  const { videoId } = useParams();
  const router = useRouter();
  const [helper, setHelper] = useState(null);
  const [canReveal, setCanReveal] = useState(false);
  const started = useRef(false);
  const editor = useEditorVideo(videoId, {
    notices: {
      rendered: { title: t`Your video is rendered`, body: t`It is saved beside the recording.` },
      published: { title: t`Your video is on its way`, body: t`The scheduler has it and is posting it.` },
    },
  });
  const { video, loadError, phase, transcribe } = editor;

  useEffect(() => {
    helperState().then(setHelper);
    // Finder is the recorder's to open: the one command that shows a file.
    recorderSupported().then(setCanReveal);
  }, []);

  useEffect(() => {
    if (started.current || !video || helper !== HelperState.READY) return;
    const level = new URLSearchParams(window.location.search).get("start");
    if (!level) return;
    started.current = true;
    router.replace(`/editor/${videoId}`);
    if (video.status !== EditorStatus.NEW || phase || !Object.values(CutLevel).includes(level)) return;
    // What this computer has is asked first; where that cannot be read, the recording starts as it always did.
    readLocalModels().catch(() => null).then((local) => {
      if (!offerEdgesFirst(local)) transcribe(level);
    });
  }, [video, helper, phase, transcribe, router, videoId]);

  if (!video) {
    return (
      <Page>
        <PageHeader title={t`Video`} back={{ href: "/editor", label: t`Editor Studio` }} />
        {loadError ? <LoadError what={t`this video`} detail={loadError} onRetry={editor.reload} /> : <SkeletonDocument />}
      </Page>
    );
  }

  const start = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("start");
  return (
    <EditorWorkspace
      video={video}
      canEdit={helper === HelperState.READY}
      phase={phase}
      progress={editor.progress}
      startedAt={editor.startedAt}
      problem={editor.problem}
      fellBackTo={editor.fellBack}
      outlets={editor.outlets}
      actions={editor}
      onReveal={canReveal ? () => shellRecorder().reveal(video.folder.grant_id, video.path).catch(() => {}) : undefined}
      initialLevel={Object.values(CutLevel).includes(start) ? start : undefined}
    />
  );
}
