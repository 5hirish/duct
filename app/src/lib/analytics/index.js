"use client";

/**
 * The analytics seam.
 *
 * Everything above this line decides *whether* to measure — `lib/consent.js`
 * for the rule, `ProductAnalytics` for the flow. Everything below it decides
 * *how*, and names a vendor. Mirrors `desktop/src-tauri/src/telemetry/` on the
 * Rust side, for the same reason: the builds we distribute measure, and a fork
 * should be able to drop that or replace it without reading our consent logic.
 *
 * A provider may still refuse a surface on its own account, when the risk is
 * what the provider *is* rather than measurement as such. A tag manager would,
 * because it runs scripts configured outside this repository, so none is a
 * provider here. Google Analytics reaches this app from Cloudflare's tag gateway
 * at the edge instead, past this seam and past consent: see site/AGENTS.md.
 *
 * Selected by `NEXT_PUBLIC_ANALYTICS_PROVIDER`, a comma-separated list. Unset
 * means every provider whose own variable is set (`NEXT_PUBLIC_POSTHOG_KEY`
 * today), so a self-host build that sets none of them measures
 * nothing without having to opt out of anything. More than one runs as one:
 * every call goes to each, so the consent flow above never learns how many.
 *
 * Adding a provider is one file exporting the twelve members below, plus a
 * line in `PROVIDERS`. No other file should need to change. Error reporting
 * (`startErrorReporting`, `captureException`) lives on the same seam because
 * the vendor that measures is also the vendor that collects crashes, and two
 * seams would name it twice.
 */

import { none } from "./none";
import { posthog } from "./posthog";

const PROVIDERS = { posthog, none };

const CONFIGURED_BY = {
  posthog: () => Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY),
};

/** Several providers behind the one interface: each call fans out, any running counts. */
function combine(list) {
  if (list.length === 0) return none;
  if (list.length === 1) return list[0];
  const each = (method) => (...args) => {
    for (const provider of list) provider[method](...args);
  };
  return {
    id: list.map((p) => p.id).join("+"),
    isConfigured: () => list.some((p) => p.isConfigured()),
    startErrorReporting: each("startErrorReporting"),
    setDefaults: each("setDefaults"),
    setConsent: each("setConsent"),
    forgetStoredData: each("forgetStoredData"),
    start: each("start"),
    isRunning: () => list.some((p) => p.isRunning()),
    track: each("track"),
    identify: each("identify"),
    reset: each("reset"),
    captureException: each("captureException"),
  };
}

function resolve() {
  const requested = process.env.NEXT_PUBLIC_ANALYTICS_PROVIDER;
  if (requested) {
    const names = requested.split(",").map((name) => name.trim()).filter(Boolean);
    const unknown = names.filter((name) => !PROVIDERS[name]);
    if (unknown.length) {
      // A typo here would otherwise measure nothing and say nothing, which is the
      // failure you find out about a quarter later from an empty dashboard.
      console.warn(
        `[analytics] unknown NEXT_PUBLIC_ANALYTICS_PROVIDER "${unknown.join(", ")}" — ignored. ` +
          `Known providers: ${Object.keys(PROVIDERS).join(", ")}.`,
      );
    }
    return combine(names.filter((name) => PROVIDERS[name] && name !== "none").map((name) => PROVIDERS[name]));
  }
  return combine(Object.keys(CONFIGURED_BY).filter((name) => CONFIGURED_BY[name]()).map((name) => PROVIDERS[name]));
}

export const analytics = resolve();

/**
 * Every event Duct sends, and the only place their names are written.
 *
 * Deliberately small. These eight answer the questions an MVP has to answer —
 * did they sign up, did they connect something, did the product produce
 * anything, do they come back, do they let it act, do they invite anyone, do
 * they want the paid thing — and nothing else earns a place until one of those
 * is answered. Passive view events are absent on purpose: a screen that opens
 * automatically measures the router, not the user.
 *
 * `download_started` lives on the marketing site (`site/assets/duct-download.js`),
 * which shares no code with this app. PostHog takes every event by name, as
 * sent.
 */
export const AnalyticsEvent = {
  // Content Studio plans (#561): `source` is "goals" or "work" (from shipped
  // work). Decided carries `decision` (accepted | rejected) and `feed_days`,
  // the days planned from shipped work, so the feed's acceptance rate is
  // feed_days on accepted over feed_days on all decisions.
  ContentPlanStarted: "content_plan_started",
  ContentPlanDecided: "content_plan_decided",

  // Comment pins on an artifact (lib/pins.js): `reply` is false for the
  // comment that opens a thread; resolved carries the thread's `messages`.
  // `screen` is where the pin was dropped ("workspace" | "canvas"). Share of
  // report sessions with a comment, by screen, is the read on whether people
  // correct by pointing (docs/engineering/2026-12-05-canvas-plan.md).
  ArtifactCommentSent: "artifact_comment_sent",
  ArtifactCommentResolved: "artifact_comment_resolved",

  // A new conversation with an agent, counted where the session is created
  // (hooks/useAgentSession.js) and never on a resume. Carries `agent` and
  // `screen`, and only a workspace that names its screen is counted:
  // insights does ("workspace" | "canvas"), so the canvas's share of this
  // event is its adoption, measured the same way on both sides.
  // `artifact_generated` carries the same `screen`, which is the
  // denominator for comments by screen above. Not `surface`: the provider
  // puts that on every event already ("app"), and a param of the same name
  // would overwrite it.
  AgentSessionStarted: "agent_session_started",

  // The canvas (/canvas, lib/canvasTabs.js). Started is the first message on
  // a blank tab, the session it begins; opened is a stored session put in a
  // tab. Both carry `tabs`, how many were open: tabs above 1 is whether
  // anyone works on two jobs at once. Adoption is `agent_session_started` by
  // screen, not this. The helpers a session brings in are the backend's
  // `helper_finished`.
  CanvasSessionStarted: "canvas_session_started",
  CanvasSessionOpened: "canvas_session_opened",

  // A report the agent designed, set to refresh every week
  // (components/insights/ReportSchedule.jsx). Each refresh is the backend's
  // `report_refreshed`; scheduled over designed is the read on whether
  // people come back to a report they asked for once.
  ReportScheduled: "report_scheduled",

  // Public share links (#838), each carrying the link's `share_id` and
  // nothing about what it shows. Published is the backend's
  // (`share_published`). Viewed is the one passive event here on purpose: it
  // is the top of the loop the feature exists for, link opened → run pressed
  // → `sign_up` with the same `share_id` → a report of their own.
  ShareViewed: "share_viewed",
  ShareRunPressed: "share_run_pressed",

  // Acquisition — the denominator for everything below. Carries `share_id`
  // when a shared report sent them (lib/shareLinks.js `sharedFrom`).
  SignUp: "sign_up",

  // Activation: connected a tool, and the product made something.
  ConnectorConnected: "connector_connected",
  ArtifactGenerated: "artifact_generated",

  // Adoption: came back, let it act, brought someone.
  AppOpened: "app_opened",
  ExecutionApproved: "execution_approved",
  TeamMemberInvited: "team_member_invited",

  // Onboarding: the steps between first launch and the first finding, so a
  // drop-off has a place. `code` on a failed verify is the one to read first —
  // if `no_billing` dominates, the provider step's copy leads with it.
  OnboardingStarted: "onboarding_started",
  OnboardingSiteFound: "onboarding_site_found",
  OnboardingSiteFailed: "onboarding_site_failed",
  // The free answer reached the screen: the step between a found site and
  // the ask for a model. `reason` is the headline code (the weakest question,
  // or "clean").
  OnboardingAnswerShown: "onboarding_answer_shown",
  ProviderVerified: "provider_verified",
  ProviderSkipped: "provider_skipped",
  OnboardingAuditStarted: "onboarding_audit_started",
  // The report reached someone: `method` is "link" (copied) or "invite".
  AuditShared: "audit_shared",
  // A guest took the sign-in that also connects Search Console + Analytics,
  // from the connector prompt on the onboarding audit. Fired at the click,
  // before Google; whether the scopes were granted shows up as
  // connector_connected rows on the account, not here.
  SignInToConnect: "signin_to_connect",
  // An MCP server saved to the account, by sign-in, key or neither. Its own
  // event rather than connector_connected, which counts Duct's connectors:
  // `provider` is the preset id or "custom" for one added by URL, `method`
  // how it signs in (oauth | key | none). Fired once the server is saved,
  // never at the click — a sign-in abandoned at the vendor is not a connect.
  McpServerConnected: "mcp_server_connected",

  // A folder on the person's computer attached to a chat (#603), the test of
  // the feature's riskiest assumption: that a marketer will hand an agent a
  // folder at all. `source` is "picker" (the system dialog) or "recent" (one
  // click from the paperclip menu); the reuse rate is recent over all.
  FolderAttached: "folder_attached",
  // What the agent did there. A read or a write is counted when the computer
  // answered it (lib/deviceBridge.js). `bytes` true when the file went over
  // as it is, in pieces counted once: a PDF, deck or spreadsheet for the
  // readers, or a picture or clip brought into a post. A delete is the person's answer
  // on the card (ToolApproval.jsx), the measure of whether they trust it.
  FolderFileRead: "folder_file_read",
  FolderFileWritten: "folder_file_written",
  FolderDeleteApproved: "folder_delete_approved",
  FolderDeleteDeclined: "folder_delete_declined",

  // A take that landed in an attached folder, offered on Editor Studio
  // (#701): how often people come from recording straight to a cut, whatever
  // recorded it. `method` is "offered" (the card was shown, once a take) or
  // "opened" (Edit it was pressed).
  EditorNewTake: "editor_new_take",

  // A recording made in Duct (#701), as the shell reports it, never at the
  // click: started (`tracks`, and `kind`: screen | window | app), completed
  // (`tracks`, `duration` in seconds, `marks`, `mutes`, `pauses`, `sound_switches` and `camera_switches`) or failed (`code`, a RecordCode in
  // lib/recorder.js). Against editor_new_take, the share of people who
  // record in Duct rather than in the app they already had.
  EditorRecordStarted: "editor_record_started",
  EditorRecordCompleted: "editor_record_completed",
  EditorRecordFailed: "editor_record_failed",
  // What the bar's own buttons did to a take (#914), read from the shell's
  // answers since the page is not where they are pressed: thrown away, or
  // started again. Against editor_record_completed, how many takes it costs
  // to get one worth keeping.
  EditorRecordDiscarded: "editor_record_discarded",
  EditorRecordRestarted: "editor_record_restarted",

  // The editor's funnel (#599), each sent once the server has recorded the
  // step (lib/editorApi.js): added → transcribed → proposed → applied →
  // rendered → published. Sent from here and not the backend, because Editor
  // Studio runs only in the desktop app, where the Preferences switch is the
  // person's whole say over what is sent. Never a title, a path or a word.
  // `switched_off` over `cuts` on applied is how much of the proposal people
  // refuse, and `look` whether they frame the video or leave it plain (#905);
  // `took` on rendered, by `platform`, is whether their laptops cope.
  // Setting this computer up to do a job itself (a model download, #935):
  // started, finished, and where it stopped. `screen` is where she pressed
  // (editor | your-ai), `code` why a download ended early (offline |
  // unavailable | no_space | checksum | …), `took` the seconds it needed.
  // Started against finished is whether people get through the one wait this
  // feature asks of them. Never the computer's name.
  LocalModelSetUpStarted: "local_model_setup_started",
  LocalModelSetUpFinished: "local_model_setup_finished",
  LocalModelSetUpFailed: "local_model_setup_failed",
  LocalModelSetUpStopped: "local_model_setup_stopped",
  LocalModelRemoved: "local_model_removed",
  EditorVideoAdded: "editor_video_added",
  EditorVideoTranscribed: "editor_video_transcribed",
  EditorCutProposed: "editor_cut_proposed",
  // One of a flag's offers was taken in the transcript (#968): `offer` says
  // which. Against `marks` on a recording it says what marks are for: finding
  // a place, starting a chapter, or cutting a retake.
  EditorMarkUsed: "editor_mark_used",
  EditorCutApplied: "editor_cut_applied",
  EditorVideoRendered: "editor_video_rendered",
  EditorKitWritten: "editor_kit_written",
  EditorPublished: "editor_published",
  // A step that ended in a problem the person was shown: `step` and `code`
  // (hooks/useEditorVideo.js), never the message.
  EditorStepFailed: "editor_step_failed",

  // The GitHub star ask (#539, components/StarAsk.jsx). Three events because
  // the one question is shown → starred, and whether the second showing
  // ever earns its place. `method` on a star is where it came from
  // (notice | menu); on a dismissal, how (not_now | close). A star is the
  // click on the way to GitHub: nothing checks that one was given.
  StarAskShown: "star_ask_shown",
  StarAskStarred: "star_ask_starred",
  StarAskDismissed: "star_ask_dismissed",
};

/**
 * The parameter vocabulary: one name per idea, so a filter on `provider` finds
 * every event that carries one. Adding a param means adding it here.
 */
export const AnalyticsParam = {
  Method: "method",       // how they signed up: "google"; how an MCP server signs in: "oauth" | "key" | "none"; a star ask answered; a new take: "offered" | "opened"
  Provider: "provider",   // connector id: "ga4" | "google_ads" | "meta_ads" | ...
  Agent: "agent",         // agent_type that produced an artifact
  Kind: "kind",           // artifact kind, or change-set kind, or what a recording showed: screen | window | app
  Os: "os",               // marketing-site download target
  Reason: "reason",       // why a site could not be read: invalid_url | unreachable
  Code: "code",           // why a key failed to verify: invalid_key | no_billing | …
  Ok: "ok",               // "true" | "false" on a verify
  Documents: "documents", // files read beside the site when an onboarding audit starts: "0".."5"
  Reply: "reply",         // a comment pin: false for the comment that opens a thread
  Messages: "messages",   // a resolved comment pin: how many messages its thread held
  Screen: "screen",       // where it happened (a session started, an artifact made, a comment pin dropped): "workspace" | "canvas"
  Tabs: "tabs",           // sessions open on the canvas when one was started or opened
  Tracks: "tracks",       // a recording's tracks, comma-separated: screen,camera,mic,sound
  Duration: "duration",   // a recording's or a finished video's length in whole seconds
  Marks: "marks",         // how many moments the person marked while they recorded (#914), and how many a cut proposal was shown (#968)
  Offer: "offer",         // what a flag in the transcript was used for: play | chapter | cut | uncut
  Mutes: "mutes",         // how many times they muted the mic while they recorded (#914)
  Pauses: "pauses",       // how many times they paused the take (#914)
  SoundSwitches: "sound_switches", // how many times they switched the computer's sound off or on while they recorded (#947)
  CameraSwitches: "camera_switches", // how many times they switched the camera off or on while they recorded (#948)
  DurationBefore: "duration_before", // a recording's length before its cuts, beside `duration` after them
  Took: "took",           // whole seconds the person waited for a render
  Captions: "captions",   // what a render did with the words: off | file (a caption file beside the video) | burned (on the video too) (#965)
  Words: "words",         // words in a transcript
  Place: "place",         // where a transcript was made: "here" (this computer) | "online"
  FellBack: "fell_back",  // "true" when a provider finished a transcript this computer started
  Aligned: "aligned",      // "true" when the words were put on their real edges on this computer (#966)
  Model: "model",         // a model on this computer, by Duct's own id ("parakeet-v3"), never a provider's key or a path
  Level: "level",         // how hard a cut was asked for: light | medium | heavy
  Cuts: "cuts",           // cuts in a list: all of them on proposed, the ones left on when applied
  SwitchedOff: "switched_off", // cuts the person refused before Apply
  Look: "look",           // how an applied video is framed: "plain", or a look's id ("sky-card")
  Step: "step",           // where the editor stopped: transcribe | propose | cut | render | kit | publish | …
  State: "state",         // a published video: publishing | published | failed
  ShareId: "share_id",    // a public share link, by its id (never its address): viewed, run pressed, and the sign-up it led to
  Destination: "destination", // where a video was published: "youtube". Not `platform`, which is the computer's, on every event
};

/**
 * Push a custom event. Safe before consent resolves: PostHog holds a few events
 * until the answer and sends them only on a yes, and a provider that never
 * starts drops them, which is the intent.
 */
export function trackEvent(event, params = {}) {
  if (typeof window === "undefined") return;
  analytics.track(event, params);
}

/**
 * Start error reporting, from the first client module (`instrumentation-client`).
 * Light by design: it listens for errors at once and loads the reporter when
 * the page is idle, so a crash during hydration is still caught and the first
 * paint carries none of the reporter's weight.
 */
export function startErrorReporting() {
  if (typeof window === "undefined") return;
  analytics.startErrorReporting();
}

/**
 * Report an error something caught: an error boundary, a failed save worth
 * knowing about. Uncaught errors need no call; they are reported already.
 */
export function reportError(error, properties = {}) {
  if (typeof window === "undefined" || !error) return;
  analytics.captureException(error, properties);
}
