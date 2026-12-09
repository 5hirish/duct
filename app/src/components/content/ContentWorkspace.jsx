"use client";

import { useMemo, useRef, useState } from "react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import AgentChat from "../workspace/AgentChat";
import { TierDial } from "../workspace/ComposerDials";
import SplitWorkspace from "../workspace/SplitWorkspace";
import { useAgentSession } from "../../hooks/useAgentSession";
import { useChatFolders } from "../../hooks/useChatFolders";
import { Phase } from "../../lib/agentPhase";
import { Row } from "../../lib/agentSession";
import {
  CONTENT_AGENT_TYPE,
  archiveContentConversation,
  contentSessionBody,
  getPost,
  getSessionClip,
  getSlideRenderDoc,
  getSlideRun,
  mediaUrl,
  postOpeningStills,
  postSlideRender,
} from "../../lib/contentApi";
import { ContentEvent, ContentStep, STEP_LABELS } from "../../lib/contentEvents";
import { feedFromHistory } from "../../lib/contentFeed";
import { captureClipStills } from "../../lib/clipCapture";
import { captureSlideDocToPng } from "../../lib/slideCapture";
import { carouselRun, templateFor } from "../../lib/carouselRun";
import { mediaLinks } from "../../lib/artifactFormat";
import { brandVersion } from "../../lib/carouselBrand";

/**
 * One slide drawn by its post's carousel template, for the agent's
 * render_slide: `{ png, sizes }`, the first of the template's frames as the
 * main render and the rest by size. Null when the old engine draws the post,
 * or this app has no version of its template: the caller then asks for the
 * engine's doc. The template, and the code that draws stills, load only here:
 * most sessions never render a slide.
 */
async function renderWithTemplate(sessionId, event) {
  const found = await getSlideRun(sessionId, event.post_id, event.slide_id);
  if (!found?.drawn_by_template) return null;
  const [{ ARTIFACTS }, { captureSizes }] = await Promise.all([import("@/artifacts/index.gen"), import("@/lib/stageCapture")]);
  const artifact = templateFor({ carousel_template: found.template }, ARTIFACTS);
  if (!artifact) return null;
  const run = carouselRun([found.slide]);
  const media = found.pictures || {};
  // A picture the server could not read would be drawn as "not made yet",
  // saved, and published that way. Better the render fails: the agent is
  // told, and the slide keeps no render until it can be drawn whole.
  const unread = mediaLinks(run).filter((link) => !link.uri.startsWith("data:") && !media[link.uri]);
  if (unread.length) throw new Error(`${unread.length} picture(s) could not be read`);
  const [main, ...rest] = await captureSizes({
    artifact,
    run,
    media,
    // The project's own version of the template, when it keeps one.
    values: brandVersion(found.brand, artifact).values,
    sizes: artifact.manifest.stage.sizes,
  });
  return { png: main.frames[0].png, sizes: Object.fromEntries(rest.map((set) => [set.stage.size, set.frames[0].png])) };
}

/**
 * Universal split-pane workspace for the content agent.
 *
 * The session lifecycle — create, stream, reconnect, resume, pauses, retry,
 * start fresh — is `useAgentSession`; this component only knows what a plan
 * or a post is: the artifact payload, the inline image preview, and the
 * slide-render round trip the agent asks the browser for.
 *
 * Props:
 *   - mode: 'plan_month' | 'draft_post'
 *   - context: { projectId } | { projectId, planId, dayIndex, topic, pillar, postId, cloneUrl }
 *   - renderViewport: ({ payload, mode, sessionId, phase, steps, building, feed, idle, onSendMessage }) => ReactNode
 *     Called every render with the latest plan/post payload from the agent.
 *     onSendMessage(text) sends a chat turn into the live session (used by the
 *     viewport for "approve & generate images" / per-slide regenerate).
 *   - renderFooter?: ({ payload, idle, onSendMessage }) => ReactNode, drawn over
 *     the composer (the plan session's quick actions). `idle` is true while
 *     the session waits for the person: no turn running, nothing parked.
 */
export default function ContentWorkspace({ mode, context, renderViewport, renderFooter }) {
  const { t, i18n } = useLingui();
  const [payload, setPayload] = useState(null);
  const [channelNote, setChannelNote] = useState(null);
  // What a plan from shipped work read, from the transcript on a reopened
  // thread; a live run has it on its read step instead.
  const [storedFeed, setStoredFeed] = useState(null);

  const artifactType = mode === "plan_month" ? "plan" : "post";
  const artifactId = mode === "plan_month" ? context.planId : context.postId;
  const contextKey = JSON.stringify(context);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const body = useMemo(() => contentSessionBody(mode, context), [mode, contextKey]);

  // Scoped to the artifact so a reload of this post's workspace resumes
  // this post's run (and finds this post's draft) and never a different
  // one's. A clone has no artifact yet, so its link scopes it: cloning a
  // second post in the same tab must start a second run, not reattach to
  // the first. A new plan is scoped by its period for the same reason.
  // A plan from shipped work is its own run, never a reattach to a plan
  // from goals over the same dates.
  const periodKey = context.startDate && `${context.feed ? "work:" : ""}from:${context.startDate}+${context.days || ""}`;
  const handleKey = `${CONTENT_AGENT_TYPE}:${mode}:${artifactId || context.cloneUrl || periodKey || context.projectId || ""}`;
  // A reopened thread comes back with the folders it was given (#603).
  const seedFolders = useRef(null);
  const agent = useAgentSession({
    agentType: CONTENT_AGENT_TYPE,
    notifyAs: t`Content Studio`,
    body,
    handleKey,
    onEvent: handleEvent,
    onHydrate: (events, conversation) => {
      setStoredFeed(feedFromHistory(events));
      restoreDraft(conversation);
      seedFolders.current?.(conversation?.meta);
    },
  });
  const folders = useChatFolders({ agentType: CONTENT_AGENT_TYPE, sessionId: agent.sessionId });
  seedFolders.current = folders.seed;
  const feed = agent.steps.find((s) => s.step_id === ContentStep.READ_WORK)?.payload || storedFeed;

  // A reload reattaches to the run but streams only what came after the
  // stored transcript, and a draft is a row, not a transcript event: the
  // pane sat on "Drafting the post…" over a post that was already written.
  // The conversation names the post it drafted, so the pane reads it back.
  async function restoreDraft(conversation) {
    if (mode === "plan_month" || conversation?.artifact_type !== "post" || !conversation.artifact_id) return;
    try {
      const post = await getPost(conversation.artifact_id);
      // A live event that landed meanwhile is newer than this read.
      setPayload((prev) => prev || { type: "post", ...post });
    } catch {
      /* the pane keeps waiting; the next draft event fills it */
    }
  }

  function handleEvent(event, { appendMessage, sessionId }) {
    switch (event.event) {
      // PIPELINE_STARTED carries the resolved channel; note when we fell back.
      case ContentEvent.PIPELINE_STARTED:
        if (event.channel) {
          const channelLabel = event.channel_label || event.channel;
          setChannelNote(
            event.channel_supported === false
              ? t`Using the TikTok playbook — no dedicated ${channelLabel} agent yet.`
              : null,
          );
        }
        break;

      // The pane shows this session's kind of artifact and no other: a plan
      // session that drafts a post, asked to in chat, must not swap the plan
      // for a post the plan pane cannot show (it read as the plan vanishing).
      case ContentEvent.PLAN_GENERATED:
        if (mode !== "plan_month") break;
        setPayload({ type: "plan", ...event.payload });
        break;

      case ContentEvent.POST_DRAFT_UPDATED: {
        if (mode === "plan_month") break;
        const ip = event.inline_preview;
        // A slide that just got its image is where the preview should be:
        // the person reviews each frame as it lands (`_focus`, PostViewport).
        const base = { type: "post", ...event.payload, ...(ip?.slide_id ? { _focus: { slide_id: ip.slide_id, at: Date.now() } } : {}) };
        if (!ip?.data_uri) {
          setPayload(base);
          break;
        }
        // Instant first paint: render the inline data URI now, then preload the
        // real CDN image and drop the preview so the iframe shows full-res
        // (cached) — avoids a visible CDN round-trip on the freshly generated slide.
        setPayload(applyPreview(base, ip.slide_id, ip.item_index, ip.data_uri));
        const realUrl = findSlideImage(base, ip.slide_id, ip.item_index);
        if (realUrl && typeof window !== "undefined") {
          const pre = new window.Image();
          const drop = () => setPayload((prev) => applyPreview(prev, ip.slide_id, ip.item_index, null));
          pre.onload = drop;
          pre.onerror = drop;
          pre.src = mediaUrl(realUrl);
        }
        // No image bubble here any more. `generate_image` is on the shared
        // activity allowlist (agents/core/activity.py), so the picture and
        // the slide it landed on are already a row in the transcript — this
        // appended a second copy of the same image directly beneath it, and
        // a per-agent bubble is exactly the fork the shared vocabulary
        // exists to replace. The preview above is a different job: it paints
        // the slide in the right-hand pane before the CDN URL resolves.
        break;
      }

      case ContentEvent.SLIDE_RENDER_REQUESTED:
        // The agent is looking at this slide composed; so should the person.
        setPayload((prev) => (prev?.type === "post" ? { ...prev, _focus: { slide_id: event.slide_id, at: Date.now() } } : prev));
        handleSlideRender(event, sessionId);
        break;

      case ContentEvent.OPENING_STILLS_REQUESTED:
        handleOpeningStills(event, sessionId);
        break;

      default:
        break;
    }
  }

  // The agent asked to SEE a composed slide: draw it in the browser and POST
  // the PNG back. A post drawn by a carousel template is drawn by it at every
  // frame it has (9:16 for the agent and most platforms, 4:5 for Instagram);
  // any other post by the old engine's self-contained doc, at 9:16. On any
  // failure we POST an empty result so the agent's render_slide tool fails fast.
  async function handleSlideRender(event, sessionId) {
    if (!sessionId) return;
    let png = "";
    let sizes = {};
    try {
      const drawn = await renderWithTemplate(sessionId, event);
      if (drawn) {
        ({ png, sizes } = drawn);
      } else {
        const { html } = await getSlideRenderDoc(sessionId, event.post_id, event.slide_id);
        png = await captureSlideDocToPng(html);
      }
    } catch {
      png = "";
      sizes = {};
    }
    try {
      await postSlideRender(sessionId, { render_id: event.render_id, image_base64: png, sizes });
    } catch {
      /* the tool will time out and degrade gracefully */
    }
  }

  // The agent asked to SEE a video's first two seconds: read the clip through
  // the API, sample it at the seconds asked for, and POST the stills back. On
  // any failure we POST none, so see_opening says the opening went unseen.
  async function handleOpeningStills(event, sessionId) {
    if (!sessionId) return;
    let frames = [];
    try {
      const blob = await getSessionClip(sessionId, event.post_id);
      frames = await captureClipStills(blob, event.seconds || []);
    } catch {
      frames = [];
    }
    try {
      await postOpeningStills(sessionId, { render_id: event.render_id, frames });
    } catch {
      /* the tool will time out and degrade gracefully */
    }
  }

  function handleRetry() {
    setPayload(null);
    setChannelNote(null);
    agent.retry();
  }

  // Abandon the current conversation, keep the artifact. The new conversation
  // binds to the same artifact so it stays the post's active chat; start_fresh
  // on the backend archives the old one as the backstop.
  async function handleStartFresh() {
    if (agent.conversationId) await archiveContentConversation(agent.conversationId);
    setPayload(null);
    agent.startFresh(artifactType && artifactId ? { artifact_type: artifactType, artifact_id: artifactId } : {});
  }

  function handleStop() {
    // Stopping mid-chat with a draft on screen is not a failure.
    agent.stop({ keepReady: agent.phase === Phase.CHATTING && Boolean(payload) });
  }

  const hasPayload = Boolean(payload);
  // The right viewport is mid-build whenever there's no payload yet and the run
  // hasn't failed — including while a question is pending.
  const viewportBuilding = !hasPayload && agent.phase !== Phase.FAILED && !(feed && !feed.worth_a_plan);
  const paneLabel = mode === "plan_month" ? t`Content plan` : t`Post draft`;
  // STEP_LABELS is a module-level table of descriptors; resolve here so the
  // shared StepProgress receives plain strings whatever it does with them.
  const stepLabels = Object.fromEntries(
    Object.entries(STEP_LABELS).map(([id, label]) => [id, i18n._(label)]),
  );
  const rightStatus = hasPayload ? "ready" : agent.isRunning ? "busy" : "idle";
  // Waiting on the person: no turn running, nothing parked, not reconnecting.
  const idle = agent.phase === Phase.READY && !agent.reconnecting;

  const viewportEl = (
    <div className="flex h-full flex-col overflow-hidden">
      {channelNote && (
        <div className="shrink-0 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-warning">
          {channelNote}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-hidden">
        {renderViewport ? (
          renderViewport({
            payload,
            mode,
            sessionId: agent.sessionId,
            phase: agent.phase,
            steps: agent.steps,
            building: viewportBuilding,
            feed,
            // The slide strip offers "Looks good" only while the agent listens.
            idle,
            // A run that failed is not coming back on its own: a wait on it
            // (the post's review) ends there.
            failed: agent.phase === Phase.FAILED,
            onSendMessage: agent.send,
          })
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Trans>No viewport configured.</Trans>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <SplitWorkspace
      storageKey="content_split_w"
      rightLabel={paneLabel}
      rightStatus={rightStatus}
      right={viewportEl}
      left={
        <AgentChat
          title={context.cloneUrl ? t`Cloning a TikTok` : MODE_LABELS[mode] ? i18n._(MODE_LABELS[mode]) : t`Content agent`}
          draftKey={handleKey}
          phase={agent.phase}
          steps={agent.steps}
          todos={agent.todos}
          messages={agent.messages}
          pending={agent.pending}
          errorMsg={agent.error}
          errorCode={agent.errorCode}
          errorRetryable={agent.errorRetryable}
          retrying={agent.retrying}
          tierStepDown={agent.tierStepDown}
          usage={agent.usage}
          compacting={agent.compacting}
          draft={agent.draft}
          isAgentTyping={agent.isAgentTyping}
          isStreaming={agent.isStreaming}
          reconnecting={agent.reconnecting}
          inputDisabled={agent.inputDisabled}
          answerDisabled={!agent.attached}
          onAnswer={agent.answer}
          onSendMessage={agent.send}
          onRetrySend={agent.send}
          onRetry={handleRetry}
          onStop={handleStop}
          onStartFresh={handleStartFresh}
          canStartFresh={Boolean(agent.conversationId) && (agent.phase === Phase.READY || agent.phase === Phase.CHATTING)}
          stepLabels={stepLabels}
          composerAside={<TierDial agent="tiktok_studio" deferred />}
          composerFolders={folders}
          inputPlaceholder={t`Ask Duct to refine the plan or post…`}
          inputAriaLabel={t`Message the content agent`}
          footer={
            renderFooter
              ? renderFooter({
                  payload,
                  idle,
                  onSendMessage: agent.send,
                })
              : null
          }
        />
      }
    />
  );
}

const MODE_LABELS = {
  plan_month: msg`Content plan`,
  draft_post: msg`Drafting post`,
};

/** The real (CDN) image_url for a slide or one of its cells, from a post payload. */
function findSlideImage(payload, slideId, itemIndex) {
  const slide = (payload?.slides || []).find((s) => String(s.slide_id) === String(slideId));
  if (!slide) return null;
  if (itemIndex == null) return slide.image_url || null;
  return slide.items?.[itemIndex]?.image_url || null;
}

/** Set (or clear, when uri is null) the transient _preview_uri on a slide/cell —
 * the instant-paint inline data URI. Returns a new payload; leaves image_url
 * (the saved value) untouched. */
function applyPreview(payload, slideId, itemIndex, uri) {
  if (!payload?.slides) return payload;
  const apply = (obj) => {
    const next = { ...obj };
    if (uri) next._preview_uri = uri;
    else delete next._preview_uri;
    return next;
  };
  const slides = payload.slides.map((s) => {
    if (String(s.slide_id) !== String(slideId)) return s;
    if (itemIndex == null) return apply(s);
    const items = (s.items || []).map((it, i) => (i === itemIndex ? apply(it) : it));
    return { ...s, items };
  });
  return { ...payload, slides };
}
