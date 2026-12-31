"use client";

// One video, from a recording to a file: the screen `/editor/:id` draws, with
// the data and the steps handed in (`useEditorVideo`), so the preview can
// show every state of it without a backend or a shell.
//
// The page has one primary button and it is always the next step: Apply
// while a list waits for the person, Render once one is applied, and Render
// straight away when no cut is on, since there is nothing to approve. Apply is
// the approval: before it nothing is cut, and after it the original is
// still untouched, because a cut is a list of ranges and the render is a new
// file beside the recording.

import { useEffect, useMemo, useState } from "react";
import { Check, Film, FolderOpen, Scissors } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase, TRANSCRIBE_STEP } from "@/hooks/useEditorVideo";
import { glanceId, useRecordingGlances } from "@/hooks/useRecordingGlances";
import { useLiveCut } from "@/hooks/useLiveCut";
import { useRecordingMedia } from "@/hooks/useRecordingMedia";
import { useRecordingSound } from "@/hooks/useRecordingSound";
import { useRecordingOffers } from "@/hooks/useRecordingOffers";
import { useVideoName } from "@/hooks/useVideoName";
import { useVideoStills } from "@/hooks/useVideoStills";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { ApplyChange, addChapter, addCut, appliedIsCurrent, applyChange, chaptersOf, clock, hasChapters, cutTotals, heldCuts, markTimes, removeChapter, renameChapter, renderIsCurrent, setReason, thumbnailFits, toggleCut } from "@/lib/editor";
import { captionWords, captionsOn, setCaptions } from "@/lib/editorCaptions";
import { chosenLook, lookOf, setLook } from "@/lib/editorLooks";
import { ZoomState, decideZoom, framingAt, keepAllZooms, zoomRows, zoomState } from "@/lib/editorZooms";
import { CutLevel } from "@/lib/editorEnums";
import { speechPlan } from "@/lib/editorSpeech";
import { useSpeechSetup } from "@/hooks/useSpeechSetup";
import { EditorJob, JobCode, helperHas } from "@/lib/editorShell";
import { createPlayhead, cutSpans } from "@/lib/recordingPlayer";
import { BarButton } from "@/components/ui/app-bar";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Page, PageHeader } from "@/components/ui/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import CaptionsCard from "./CaptionsCard";
import CutItDown from "./CutItDown";
import CutPlayer from "./CutPlayer";
import CutPanel, { ChapterList, ProposeAgain } from "./CutPanel";
import CutTranscript from "./CutTranscript";
import EditorProblemNotice from "./EditorProblemNotice";
import FindingCuts from "./FindingCuts";
import JobProgress from "./JobProgress";
import LookPanel from "./LookPanel";
import PublishControls from "./PublishControls";
import { KitDetails, RenderSteps, VideoFrame, VideoTitle, useKitForm } from "./PublishPanel";
import RecordingPlayer from "./RecordingPlayer";
import ZoomPanel, { ZoomLanes } from "./ZoomPanel";

const BACK = { href: "/editor" };
// What the one filled button says Apply will put into the video (`applyChange`).
const APPLY_SAYS = {
  [ApplyChange.CUTS]: msg`Apply cuts`,
  [ApplyChange.ZOOMS]: msg`Apply zooms`,
  [ApplyChange.LOOK]: msg`Apply look`,
  [ApplyChange.CAPTIONS]: msg`Apply captions`,
  [ApplyChange.BOTH]: msg`Apply changes`,
};
// The steps the helper runs, which Cancel can stop.
const STOPPABLE = [EditorPhase.TRANSCRIBING, EditorPhase.APPLYING, EditorPhase.RENDERING];
// Steps with a card of their own, where they happen on the Publish tab.
const OWN_CARD = [EditorPhase.WRITING_KIT, EditorPhase.UPLOADING, EditorPhase.PUBLISHING];

/**
 * @param video      The full video (`GET /editor/videos/:id`).
 * @param canEdit    Whether this window has the editor (the desktop app, helper ready).
 * @param phase, progress, startedAt, problem, outlets  From `useEditorVideo`.
 * @param actions    `{ edit, correct, transcribe, propose, apply, render, cancel, writeKit, saveKit, loadOutlets, publish, dismissProblem }`.
 * @param canUpload  Whether the helper here can send a file; read from the shell unless given (the preview gives it).
 * @param glanceWith  `{ glance, can }` for the video's picture, in place of the shell's (the preview gives it).
 * @param stillsWith  Takes the frames offered as its thumbnail, in place of the helper (the preview gives it).
 * @param openWith   What to play, in place of the shell's (the preview gives it).
 * @param listenWith  The recording's sound, in place of the helper's (the preview gives it).
 * @param compileWith  The exact joins after an edit, in place of the helper's (the preview gives it).
 * @param offersWith  What the helper offers for the recording (a take's clicks and suggested zooms, the looks it
 *                    can be given, the moments marked in it), in place of the helper's (the preview gives it).
 * @param askSpeech  Where a transcript would be made: this computer or one of the person's keys (`speechPlan`); the preview gives its own.
 * @param localWith  This computer's models and presses, in place of the shell's (the preview gives its own).
 * @param fellBackTo The provider that finished the last transcript because this computer could not, or "".
 * @param onReveal   Shows the recording in Finder; omit where nothing can.
 * @param initialLevel, initialTab  For the preview; a person never sets them.
 */
export default function EditorWorkspace({ video, canEdit, phase, progress, startedAt, problem, outlets, actions, canUpload, glanceWith, stillsWith, openWith, listenWith, compileWith, offersWith, askSpeech = speechPlan, localWith, fellBackTo = "", onReveal, initialLevel, initialTab = "cut" }) {
  const { i18n, t } = useLingui();
  const { confirm, dialog } = useConfirm();
  const [level, setLevel] = useState(initialLevel || video.cut?.level || CutLevel.MEDIUM);
  const [tab, setTab] = useState(initialTab);

  const words = video.transcript?.captions;
  const cut = video.cut;
  const applied = appliedIsCurrent(video);
  const rendered = renderIsCurrent(video);
  const busy = Boolean(phase);
  const cuts = cutTotals(cut).on;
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

  // The frames the thumbnail can be, taken once the tab offers an account
  // that sets one and a frame is wide enough to be one. The one picked
  // becomes the tab's picture, so what is shown is what goes out; a new
  // render starts again from its first frame.
  const out = rendered ? video.render.out : null;
  const thumbnails = thumbnailFits(video) && Boolean(outlets?.destinations?.some((d) => d.thumbnail));
  const stills = useVideoStills(grantId, out, video.render?.seconds, {
    enabled: tab === "publish" && canEdit && applied && thumbnails,
    ...(stillsWith && { take: stillsWith }),
  });
  const [pick, setPick] = useState({ out: null, at: 0 });
  const picked = pick.out === out ? pick.at : 0;
  const shown = stills?.[picked]?.image;
  const picture = shown ? { ...frame, image: shown } : frame;

  // The recording itself, where this window can play it: a player on its left,
  // and the transcript following along. `answer` is null where it cannot, and
  // the page is laid out without one.
  const answer = useRecordingMedia(canEdit ? grantId : null, video.path, openWith);
  const player = canEdit && answer !== null;
  const playhead = useMemo(() => createPlayhead(), []);
  // Where the helper can hand over the sound, the player plays the edit itself; null where it cannot.
  const sound = useRecordingSound(player && !answer?.code ? grantId : null, video.path, listenWith);
  const now = useLiveCut(video, { enabled: canEdit, compile: compileWith });
  // A habit cut the helper left in, so as not to clip the word beside it, is shown as the video has it: not cut.
  const shownCut = useMemo(() => heldCuts(cut, now?.compiled || (applied ? video.applied.compiled : null)), [cut, now, applied, video.applied]);
  const spans = useMemo(() => cutSpans(shownCut, words), [shownCut, words]);
  const [lit, setLit] = useState(null);
  const name = useVideoName()(video);

  // Zooms (#701): suggested by the helper from a take's clicks, decided here, kept in the list.
  const take = useRecordingOffers(canEdit ? grantId : null, video.path, offersWith);
  const zooms = useMemo(() => zoomRows(take?.zooms, cut), [take, cut]);
  // Looks (#905): listed by the helper for this recording, chosen here, kept in the list. The player
  // draws the one on screen on every tab, so a cut and a zoom are judged in the frame they will have.
  const looks = take?.looks;
  const look = useMemo(() => chosenLook(looks, cut), [looks, cut]);
  // Moments marked while recording (#914): flags on the player's bar and in the words, to go back to.
  const moments = take?.moments;
  // Captions on the video (#965), where the helper here can draw them and its font can write this
  // recording's words (#991): one switch under the cuts, and the player shows the words the render will
  // draw while they are on.
  const drawnCaptions = useMemo(() => captionWords(words, take), [words, take]);
  const captioned = Boolean(drawnCaptions);
  const captions = captioned && captionsOn(cut);
  // The same moments as a cut proposal is sent them, so the model reads a flag where the person sees one (#968).
  const marks = useMemo(() => markTimes(moments), [moments]);
  // Where a flag may start a chapter: the chapters shown, or nothing for a video too short to have any.
  const shownChapters = hasChapters(video) ? chaptersOf(video) : null;
  const [pickedZoom, setPickedZoom] = useState(null);
  const width = video.probe?.width;
  const height = video.probe?.height;
  // The Cut tab plays the zooms that will be in the video; the Zooms tab also the ones still to decide.
  const framing = useMemo(() => {
    const showing = zooms.filter((z) => (tab === "zooms" ? zoomState(z) !== ZoomState.SKIPPED : z.kept));
    return width && height && showing.length ? (at) => framingAt(showing, at, { width, height }) : undefined;
  }, [zooms, tab, width, height]);

  // Whether a transcription could start. Unknown is taken as yes: pressing
  // the button asks again, and says so if not.
  const asksKey = canEdit && !cut;
  const { speech, setup, checkAgain } = useSpeechSetup({ enabled: asksKey, askSpeech, localWith });
  const needsKey = asksKey && !words && ((speech && !speech.provider) || problem?.code === JobCode.NO_KEY);

  const kept = clock(now?.seconds);
  let status = [source, video.folder?.name].filter(Boolean).join(" · ");
  if (applied) status = t`${clock(video.applied.compiled.seconds.cut)} from ${source}`;
  else if (cut && cuts) status = now?.exact ? t`${kept} from ${source} · not applied yet` : t`${source} · not applied yet`;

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
    actions.propose(level, marks);
  }

  function pickZoom(zoom) {
    setPickedZoom(zoom.click);
    playhead.playFrom(zoom.start);
  }

  // Picking a depth for a zoom nobody has decided on yet keeps it: that is what the depth is for.
  function decide(zoom, { kept, depth }) {
    const next = kept !== undefined ? kept : zoom.kept ?? true;
    actions.edit(decideZoom(cut, zoom, { kept: next, depth: depth ?? zoom.depth }));
  }

  function startRender() {
    setTab("publish");
    actions.render();
  }

  // No cut is on: the click that asks for the video is the only one there is to make.
  async function renderAsItIs() {
    if (await actions.apply()) startRender();
  }

  const change = applyChange(video.applied?.cut, cut);
  // The video's one next step, in the top bar: this page's header (ui/app-bar.jsx).
  let primary = !cut && onReveal && answer?.code !== JobCode.NOT_FOUND ? <BarButton icon={FolderOpen} onClick={onReveal}><Trans>Show in Finder</Trans></BarButton> : null;
  if (canEdit && cut && !applied && !cuts) {
    primary = <BarButton icon={Film} primary onClick={renderAsItIs} disabled={busy}><Trans>Render the video</Trans></BarButton>;
  } else if (canEdit && cut && !applied) {
    primary = (
      // Scissors are for cutting: a zoom or a look applied on its own cuts nothing.
      <BarButton icon={change === ApplyChange.CUTS ? Scissors : Check} primary onClick={actions.apply} disabled={busy}>
        {i18n._(APPLY_SAYS[change])}
      </BarButton>
    );
  } else if (canEdit && applied && !rendered) {
    primary = <BarButton icon={Film} primary onClick={startRender} disabled={busy}><Trans>Render</Trans></BarButton>;
  }

  const retry = {
    [TRANSCRIBE_STEP]: () => actions.transcribe(level),
    propose: () => actions.propose(level, marks),
    [EditorJob.CUT]: actions.apply,
    [EditorJob.RENDER]: actions.render,
    kit: actions.writeKit,
  }[problem?.step];
  // The kit's wait is its own button's and a send is the publish card's;
  // every other step gets the card.
  const progressCard = busy && !OWN_CARD.includes(phase) && (
    <JobProgress phase={phase} progress={progress} startedAt={startedAt} onCancel={STOPPABLE.includes(phase) ? actions.cancel : undefined} />
  );

  const watch = answer !== null && !answer?.code && sound !== null ? (
    <CutPlayer
      key={video.path}
      media={answer?.media}
      sound={sound}
      path={video.path}
      seconds={video.probe?.seconds}
      width={video.probe?.width}
      height={video.probe?.height}
      fps={now?.compiled?.fps || video.probe?.fps}
      laid={now?.laid}
      cuts={spans}
      lit={lit}
      moments={moments}
      playhead={playhead}
      framing={framing}
      look={look}
      captionWords={captions ? drawnCaptions : null}
    />
  ) : (
    <RecordingPlayer
      key={video.path}
      answer={answer}
      path={video.path}
      seconds={video.probe?.seconds}
      width={video.probe?.width}
      height={video.probe?.height}
      cuts={spans}
      lit={lit}
      moments={moments}
      playhead={playhead}
    />
  );

  return (
    <Page className="@container">
      <PageHeader title={name} status={status} back={{ ...BACK, label: t`Editor Studio` }} actions={primary} />
      {dialog}
      {/* A missing key is said on the card that needs it, beside the way to add one. */}
      <EditorProblemNotice problem={needsKey && problem?.code === JobCode.NO_KEY ? null : problem} onRetry={canEdit ? retry : undefined} />
      {!canEdit && (
        <p className="text-sm text-muted-foreground">
          <Trans>Open this video in Duct for desktop, on the computer the recording is on, to change the cut or render it.</Trans>
        </p>
      )}

      {!cut ? (
        <div className={cn("grid items-start gap-x-8 gap-y-6", player && "[--stage-max:max(14rem,calc(100svh-27rem))] @min-[52rem]:grid-cols-[minmax(0,1fr)_clamp(16rem,29cqw,20rem)] @min-[52rem]:[--stage-max:max(14rem,calc(100svh-17rem))]")}>
          {player && watch}
          <div className={cn("min-w-0", !player && "max-w-2xl")}>
            {[EditorPhase.TRANSCRIBING, EditorPhase.PROPOSING].includes(phase) ? (
              <FindingCuts phase={phase} progress={progress} edges={Boolean(speech?.edges)} onCancel={actions.cancel} />
            ) : progressCard || (
              <CutItDown
                transcribed={Boolean(words)}
                canEdit={canEdit}
                needsKey={needsKey}
                speech={speech}
                setup={setup}
                fellBackTo={fellBackTo}
                onCheckAgain={checkAgain}
                seconds={video.probe?.seconds}
                level={level}
                onLevel={setLevel}
                onStart={() => (words ? actions.propose(level, marks) : actions.transcribe(level, marks))}
              />
            )}
          </div>
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="gap-6">
          <TabsList>
            <TabsTrigger value="cut"><Trans>Cut</Trans></TabsTrigger>
            {zooms.length > 0 && (
              <TabsTrigger value="zooms">
                <Trans>Zooms</Trans> <span className="text-xs tabular-nums text-muted-foreground">{zooms.length}</span>
              </TabsTrigger>
            )}
            {looks?.length > 0 && <TabsTrigger value="look"><Trans context="how a video is framed">Look</Trans></TabsTrigger>}
            <TabsTrigger value="publish" disabled={!video.applied}><Trans>Publish</Trans></TabsTrigger>
          </TabsList>

          <TabsContent value="cut">
            {/* What will be cut on the left, kept in view beside the words it is cut from. Without a player that side is
                only a few numbers, so it goes narrow and to the right. */}
            <div
              className={cn(
                "grid items-start gap-x-8 gap-y-6 [--stage-max:max(13rem,calc(100svh-37rem))]",
                player ? "@min-[52rem]:grid-cols-[minmax(0,13fr)_minmax(0,10fr)] @min-[52rem]:[--stage-max:max(13rem,calc(100svh-30rem))]" : "@4xl:grid-cols-[minmax(0,1fr)_20rem]",
              )}
            >
              <div className={cn("flex min-w-0 flex-col gap-5", player ? "@min-[52rem]:sticky @min-[52rem]:top-18" : "@4xl:order-2")}>
                {player && watch}
                {progressCard}
                <CutPanel
                  video={video}
                  applied={applied}
                  compiled={now?.compiled}
                  onReason={(why, off) => actions.edit(setReason(cut, why, off))}
                  onLight={player ? setLit : undefined}
                  disabled={!canEdit || busy}
                >
                  {canEdit && <ProposeAgain level={level} onLevel={setLevel} onPropose={proposeAgain} disabled={busy} />}
                </CutPanel>
                {captioned && <CaptionsCard on={captions} onChange={(on) => actions.edit(setCaptions(cut, on))} disabled={!canEdit || busy} />}
              </div>
              <div className="flex min-w-0 max-w-3xl flex-col gap-6">
                <CutTranscript
                  words={words}
                  cut={shownCut}
                  readOnly={!canEdit || busy}
                  onToggle={(at) => actions.edit(toggleCut(cut, at))}
                  onAdd={(first, last) => actions.edit(addCut(cut, first, last, words))}
                  onFix={actions.correct}
                  playhead={player && answer?.media ? playhead : undefined}
                  moments={moments}
                  chapters={shownChapters}
                  onChapter={shownChapters ? (word) => actions.edit(addChapter(cut, word, words)) : undefined}
                  onMarkUsed={(offer) => trackEvent(AnalyticsEvent.EditorMarkUsed, { [AnalyticsParam.Offer]: offer })}
                />
                <ChapterList
                  video={video}
                  compiled={now?.compiled || (applied ? video.applied.compiled : null)}
                  moments={moments}
                  onRename={canEdit && !busy ? (word, title) => actions.edit(renameChapter(cut, word, title)) : undefined}
                  onRemove={canEdit && !busy ? (word) => actions.edit(removeChapter(cut, word)) : undefined}
                />
              </div>
            </div>
          </TabsContent>

          {zooms.length > 0 && (
            <TabsContent value="zooms">
              <div
                className={cn(
                  "grid items-start gap-x-8 gap-y-6 [--stage-max:max(13rem,calc(100svh-37rem))]",
                  player ? "@min-[52rem]:grid-cols-[minmax(0,13fr)_minmax(0,10fr)] @min-[52rem]:[--stage-max:max(13rem,calc(100svh-34rem))]" : "@4xl:grid-cols-[minmax(0,1fr)_20rem]",
                )}
              >
                <div className={cn("flex min-w-0 flex-col gap-5", player && "@min-[52rem]:sticky @min-[52rem]:top-18")}>
                  {player && watch}
                  {progressCard}
                  <ZoomLanes
                    seconds={video.probe?.seconds || 1}
                    rows={zooms}
                    clicks={take?.clicks}
                    cuts={spans}
                    selected={pickedZoom}
                    onSelect={pickZoom}
                    playhead={player && answer?.media ? playhead : undefined}
                  />
                </div>
                <ZoomPanel
                  rows={zooms}
                  clicks={take?.clicks?.length ?? zooms.reduce((n, z) => n + (z.clicks || 0), 0)}
                  selected={pickedZoom}
                  onSelect={pickZoom}
                  onDecide={decide}
                  onKeepAll={() => actions.edit(keepAllZooms(cut, zooms))}
                  pending={!applied && zooms.some((z) => z.kept)}
                  disabled={!canEdit || busy}
                />
              </div>
            </TabsContent>
          )}

          {looks?.length > 0 && (
            <TabsContent value="look">
              <div
                className={cn(
                  // Nothing sits under the player here, so it may be taller than on the other tabs.
                  "grid items-start gap-x-8 gap-y-6 [--stage-max:max(13rem,calc(100svh-30rem))]",
                  player ? "@min-[52rem]:grid-cols-[minmax(0,13fr)_minmax(0,10fr)] @min-[52rem]:[--stage-max:max(13rem,calc(100svh-21rem))]" : "max-w-2xl",
                )}
              >
                {(player || progressCard) && (
                  <div className={cn("flex min-w-0 flex-col gap-5", player && "@min-[52rem]:sticky @min-[52rem]:top-18")}>
                    {player && watch}
                    {progressCard}
                  </div>
                )}
                <LookPanel
                  looks={looks}
                  value={lookOf(cut)}
                  onChoose={(id) => actions.edit(setLook(cut, id))}
                  ratio={width && height ? width / height : undefined}
                  // The helper places a camera in a look only for a recording that has one, so that is how Plain's drawing knows.
                  camera={Boolean(looks[0]?.camera)}
                  pending={lookOf(cut) !== lookOf(video.applied?.cut)}
                  disabled={!canEdit || busy}
                />
              </div>
            </TabsContent>
          )}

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
                  <VideoFrame video={video} glance={picture} current={rendered} canRender={canEdit && applied} disabled={busy} onRender={actions.render} />
                )}
                <VideoTitle video={video} kit={kit} disabled={busy} />
                <PublishControls
                  video={video}
                  outlets={outlets}
                  stills={stills}
                  stillAt={picked}
                  onStill={(at) => setPick({ out, at })}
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
