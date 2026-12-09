"use client";

// One video, from a recording to a file: the screen `/editor/:id` draws, with
// the data and the steps handed in (`useEditorVideo`), so the preview can
// show every state of it without a backend or a shell.
//
// The page has one primary button and it is always the next step: Apply
// while a list waits for the person, Render once one is applied. Apply is
// the approval: before it nothing is cut, and after it the original is
// still untouched, because a cut is a list of ranges and the render is a new
// file beside the recording.

import { useMemo, useState } from "react";
import { Scissors } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase } from "@/hooks/useEditorVideo";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { addCut, appliedIsCurrent, clock, cutTotals, renderIsCurrent, setReason, toggleCut } from "@/lib/editor";
import { CutLevel } from "@/lib/editorEnums";
import { EditorJob, helperHas } from "@/lib/editorShell";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Page, PageHeader } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import CutPanel, { ChapterList } from "./CutPanel";
import CutTranscript from "./CutTranscript";
import EditorProblemNotice from "./EditorProblemNotice";
import JobProgress from "./JobProgress";
import LevelPicker from "./LevelPicker";
import PublishControls from "./PublishControls";
import { KitDetails, RenderSteps, VideoFrame, VideoTitle, useKitForm } from "./PublishPanel";

const BACK = { href: "/editor" };
// The steps the helper runs, which Cancel can stop.
const STOPPABLE = [EditorPhase.TRANSCRIBING, EditorPhase.APPLYING, EditorPhase.RENDERING];
// Steps with a card of their own, where they happen on the Publish tab.
const OWN_CARD = [EditorPhase.WRITING_KIT, EditorPhase.UPLOADING, EditorPhase.PUBLISHING];

/**
 * @param video      The full video (`GET /editor/videos/:id`).
 * @param canEdit    Whether this window has the editor (the desktop app, helper ready).
 * @param phase, progress, startedAt, problem, outlets  From `useEditorVideo`.
 * @param actions    `{ edit, transcribe, propose, apply, render, cancel, writeKit, saveKit, loadOutlets, publish, dismissProblem }`.
 * @param canUpload  Whether the helper here can send a file; read from the shell unless given (the preview gives it).
 * @param glanceWith  `{ glance, can }` for the video's picture, in place of the shell's (the preview gives it).
 * @param initialLevel, initialTab  For the preview; a person never sets them.
 */
export default function EditorWorkspace({ video, canEdit, phase, progress, startedAt, problem, outlets, actions, canUpload, glanceWith, initialLevel, initialTab = "cut" }) {
  const { t } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [level, setLevel] = useState(initialLevel || video.cut?.level || CutLevel.MEDIUM);
  const [tab, setTab] = useState(initialTab);

  const words = video.transcript?.captions;
  const cut = video.cut;
  const applied = appliedIsCurrent(video);
  const rendered = renderIsCurrent(video);
  const busy = Boolean(phase);
  const kit = useKitForm(video, actions.saveKit);

  // The Publish tab's picture: a frame of the rendered file once there is
  // one, of the recording until then. Asked of the helper only where there
  // is one, so a browser draws the tab without the box.
  const grantId = video.folder?.grant_id;
  const framePath = rendered ? video.render.out : video.path;
  const framed = useMemo(() => [{ grantId, path: framePath }], [grantId, framePath]);
  const glances = useRecordingGlances(framed, { enabled: canEdit && Boolean(video.applied), ...glanceWith });
  const frame = glances && glances[glanceId(grantId, framePath)];
  const source = clock(video.probe?.seconds);
  const cuts = cutTotals(cut).on;

  let status = source;
  if (applied) status = t`${clock(video.applied.compiled.seconds.cut)} from ${source}`;
  else if (cut) status = t`${source} · not applied yet`;

  async function proposeAgain() {
    const edited = (cut?.cuts || []).some((c) => c.off || c.why === "yours");
    if (edited) {
      const ok = await confirm({
        title: t`Replace this cut list?`,
        description: t`A new proposal starts over. The cuts you switched off and the ones you made yourself are not carried across.`,
        action: t`Propose again`,
      });
      if (!ok) return;
    }
    actions.propose(level);
  }

  function startRender() {
    setTab("publish");
    actions.render();
  }

  let primary = null;
  if (canEdit && cut && !applied) {
    primary = (
      <Button onClick={actions.apply} disabled={busy}>
        <Scissors aria-hidden="true" /> <Trans>Apply cuts</Trans>
      </Button>
    );
  } else if (canEdit && applied && !rendered) {
    primary = <Button onClick={startRender} disabled={busy}><Trans>Render</Trans></Button>;
  }

  const retry = {
    [EditorJob.TRANSCRIBE]: () => actions.transcribe(level),
    propose: () => actions.propose(level),
    [EditorJob.CUT]: actions.apply,
    [EditorJob.RENDER]: actions.render,
    kit: actions.writeKit,
  }[problem?.step];
  // The kit's wait is its own button's and a send is the publish card's;
  // every other step gets the card.
  const progressCard = busy && !OWN_CARD.includes(phase) && (
    <JobProgress phase={phase} progress={progress} startedAt={startedAt} onCancel={STOPPABLE.includes(phase) ? actions.cancel : undefined} />
  );

  return (
    <Page className="@container">
      <PageHeader title={video.title || video.path} status={status} back={{ ...BACK, label: t`Editor Studio` }} actions={primary} />
      {dialog}
      <EditorProblemNotice problem={problem} onRetry={canEdit ? retry : undefined} />
      {!canEdit && (
        <p className="text-sm text-muted-foreground">
          <Trans>Open this video in Duct for desktop, on the computer the recording is on, to change the cut or render it.</Trans>
        </p>
      )}

      {!cut ? (
        progressCard || (
          <Card className="max-w-2xl">
            <div className="flex flex-col gap-1">
              <p className="font-semibold">
                {words ? <Trans>Transcribed. Ready for a cut list.</Trans> : <Trans>Not transcribed yet</Trans>}
              </p>
              <p className="text-sm text-muted-foreground">
                {words ? (
                  <Trans>Duct reads the transcript and proposes what to cut. Nothing is cut until you apply.</Trans>
                ) : (
                  <Trans>Duct transcribes the recording, then proposes what to cut. Nothing is cut until you apply.</Trans>
                )}
              </p>
            </div>
            {canEdit && (
              <>
                <LevelPicker value={level} onChange={setLevel} label={t`How hard to cut`} />
                <div>
                  <Button onClick={() => (words ? actions.propose(level) : actions.transcribe(level))}>
                    {words ? <Trans>Propose cuts</Trans> : <Trans>Transcribe and propose cuts</Trans>}
                  </Button>
                </div>
              </>
            )}
          </Card>
        )
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="gap-6">
          <TabsList>
            <TabsTrigger value="cut"><Trans>Cut</Trans></TabsTrigger>
            <TabsTrigger value="publish" disabled={!video.applied}><Trans>Publish</Trans></TabsTrigger>
          </TabsList>

          <TabsContent value="cut">
            <div className="grid gap-8 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="order-2 max-w-3xl @4xl:order-1">
                <CutTranscript
                  words={words}
                  cut={cut}
                  readOnly={!canEdit || busy}
                  onToggle={(at) => actions.edit(toggleCut(cut, at))}
                  onAdd={(first, last) => actions.edit(addCut(cut, first, last, words))}
                />
              </div>
              <aside className="order-1 flex flex-col gap-3 @4xl:order-2">
                {progressCard}
                <CutPanel
                  video={video}
                  applied={applied}
                  level={level}
                  onLevel={setLevel}
                  onPropose={proposeAgain}
                  onReason={(why, off) => actions.edit(setReason(cut, why, off))}
                  disabled={!canEdit || busy}
                />
                <ChapterList video={video} applied={applied} />
                {cuts === 0 && (
                  <p className="text-xs text-muted-foreground">
                    <Trans>With every cut switched off, applying still shortens the long pauses.</Trans>
                  </p>
                )}
              </aside>
            </div>
          </TabsContent>

          <TabsContent value="publish" className="flex flex-col gap-4">
            {!applied && (
              <p className="text-sm text-muted-foreground">
                <Trans>The cut list changed since it was applied. What is here belongs to the list applied before; apply again to bring it up to date.</Trans>
              </p>
            )}
            {/* The video as it goes out on the left: its picture, its title and the one button. Its words on the right. */}
            <div className="grid items-start gap-6 @4xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
              <div className="flex min-w-0 max-w-2xl flex-col gap-4">
                {phase === EditorPhase.RENDERING ? (
                  <JobProgress phase={phase} progress={progress} startedAt={startedAt} onCancel={actions.cancel}>
                    <RenderSteps video={video} />
                  </JobProgress>
                ) : (
                  <VideoFrame video={video} glance={frame} current={rendered} canRender={canEdit && applied} disabled={busy} onRender={actions.render} />
                )}
                <VideoTitle video={video} kit={kit} disabled={busy} />
                <PublishControls
                  video={video}
                  outlets={outlets}
                  phase={phase}
                  progress={progress}
                  startedAt={startedAt}
                  canPublish={canEdit && applied}
                  canUpload={canUpload ?? helperHas(EditorJob.UPLOAD)}
                  quiet={!video.kit}
                  disabled={busy}
                  onLoad={actions.loadOutlets}
                  onPublish={actions.publish}
                  onCancel={actions.cancel}
                />
              </div>
              <KitDetails
                video={video}
                kit={kit}
                writing={phase === EditorPhase.WRITING_KIT}
                disabled={busy}
                first={canEdit && applied && rendered}
                onWrite={actions.writeKit}
              />
            </div>
          </TabsContent>
        </Tabs>
      )}
    </Page>
  );
}
