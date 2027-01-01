"use client";

// What the preview route renders.
//
// One entry per state worth looking at — including the ones nobody opens by
// accident, which is where layouts actually break: a partial grant, a name
// long enough to wrap, an empty list, a failed fetch. Adding a state here is
// how it gets reviewed; a component whose only scene is the happy path is a
// component whose other states have never been seen.
//
// Scenes import the real components and pass real props. Nothing here
// reconstructs markup.
//
// Shape: `{ id, group, title, state, note, render }`. `id` is the URL handle —
// /preview/frame?scene=<id>&surface=<surface>&theme=dark — so every state is
// addressable without clicking anything. `state` says which conditions the
// scene covers, so "did anyone look at the error case" is answerable by
// reading the list.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ContextCompressionCard from "@/components/ContextCompressionCard.jsx";
import FrontDoor from "@/components/onboarding/FrontDoor";
import Aqueduct, { STEP_TODO } from "@/components/onboarding/Aqueduct";
import { MOSAIC } from "@/components/MosaicPanel";
import Invitation, { InviteState } from "@/components/onboarding/Invitation";
import SignInCard from "@/components/onboarding/SignInCard";
import Threshold from "@/components/onboarding/Threshold";
import DocumentPicker, { DocumentState } from "@/components/onboarding/DocumentPicker";
import AgentAccess from "@/components/settings/AgentAccess";
import AgentConsent, {
  CONSENT_ALLOWED,
  CONSENT_ASK,
  CONSENT_EXPIRED,
  CONSENT_SIGN_IN,
} from "@/components/settings/AgentConsent";
import { DocumentError } from "@/lib/onboardingApi";
import Desk from "@/components/insights/Desk";
import DeskComposer from "@/components/insights/desk/DeskComposer";
import ComposerDials, { TierDial } from "@/components/workspace/ComposerDials";
import ChatInput from "@/components/workspace/ChatInput";
import { DropHint } from "@/components/workspace/Attachments";
import { AUTONOMY_ASK } from "@/lib/projectsApi";
import { CornerNotice } from "@/components/ui/corner-notice";
import { UpdateNotice } from "@/components/UpdateToast";
import { CalendarPlus, Circle, FolderOpen, Plus, RefreshCw, Square } from "lucide-react";
import { CookieConsent } from "@/components/CookieConsent";
import { StarAskNotice, StarAskView } from "@/components/StarAsk";
import LoadError from "@/components/LoadError";
import CloneFromUrlDialog from "@/components/content/CloneFromUrlDialog";
import FeedPlanDialog from "@/components/content/FeedPlanDialog";
import { DEFAULT_FEED } from "@/lib/contentFeed";
import FeedSummary from "@/components/content/FeedSummary";
import ScheduleCard from "@/components/schedules/ScheduleCard";
import EditorDesktopHero from "@/components/editor/EditorDesktopHero";
import FirstVideo from "@/components/editor/FirstVideo";
import EditorProblemNotice from "@/components/editor/EditorProblemNotice";
import EditorWorkspace from "@/components/editor/EditorWorkspace";
import JobProgress from "@/components/editor/JobProgress";
import NewVideoDialog from "@/components/editor/NewVideoDialog";
import PublishControls from "@/components/editor/PublishControls";
import RecordingDrop from "@/components/editor/RecordingDrop";
import RecordingShelf from "@/components/editor/RecordingShelf";
import RecordingThumb from "@/components/editor/RecordingThumb";
import NewTakeNotice from "@/components/editor/NewTakeNotice";
import RecordClicksAccess from "@/components/editor/RecordClicksAccess";
import RecordDialog from "@/components/editor/RecordDialog";
import RecordSetup from "@/components/editor/RecordSetup";
import { useRecorder } from "@/hooks/useRecorder";
import { clock } from "@/lib/editor";
import { RecordCode, RecordPhase, SourceKind, Track } from "@/lib/recorder";
import { ALL_ALLOWED, FIRST_TIME, MIC_DENIED, RECORDED_PATH, RECORDER_PICKS, standInRecorder } from "@/lib/__fixtures__/recorder.mjs";
import VideoCard from "@/components/editor/VideoCard";
import VideoHero from "@/components/editor/VideoHero";
import { keptByWords } from "@/lib/cutTimeline";
import { notEditedYet, sameList } from "@/lib/editor";
import { glanceId } from "@/hooks/useRecordingGlances";
import { EditorPhase, EditorProblem } from "@/hooks/useEditorVideo";
import { JobCode } from "@/lib/editorShell";
import {
  EDITOR_FOLDER, EDITOR_GOING_UP, EDITOR_NEW, EDITOR_NO_CHANNEL, EDITOR_NO_SCHEDULER, EDITOR_OUTLETS, EDITOR_OUTLETS_NO_CAPTIONS, EDITOR_OUTLETS_SHORT, EDITOR_OUTLETS_TWO,
  EDITOR_LOOKING, EDITOR_PROPOSED, EDITOR_PUBLISHED, EDITOR_PUBLISH_FAILED, EDITOR_RECORDINGS, EDITOR_RENDERED, EDITOR_SKY_URL, EDITOR_TAKE, EDITOR_TAKE_CLICKS, EDITOR_TAKE_LOOKS, EDITOR_TAKE_MEDIA, EDITOR_TAKE_MOMENTS, EDITOR_TALL_FRAME, EDITOR_ZOOMING, editorFrame, editorGlance, editorStats, editorStill, editorSummary,
} from "@/lib/__fixtures__/editorStory.mjs";
import CloneSourceNote from "@/components/content/CloneSourceNote";
import { FormatCard, FormatDetailSheet, FormatEditorSheet } from "@/components/content/FormatLibrary";
import { DeskConnectFirst } from "@/components/insights/desk/DeskCards";
import FirstSourceCelebration from "@/components/connections/FirstSourceCelebration";
import SplitWorkspace from "@/components/workspace/SplitWorkspace";
import DocEditor from "@/components/docs/DocEditor";
import { SaveState } from "@/hooks/useAutosave";
import { ArtifactPaneHeader, BriefPane, DataPane, DocumentFocus } from "@/components/insights/InsightsWorkspace";
import CanvasBoard from "@/components/canvas/CanvasBoard";
import { ShowFrameProvider } from "@/components/workspace/FrameLink";
import { frameKeyOf } from "@/lib/frameLinks";
import { AssetLoader } from "@/components/media/AssetMedia";
import CanvasStart from "@/components/canvas/CanvasStart";
import CanvasWorkspace from "@/components/canvas/CanvasWorkspace";
import CanvasTabs from "@/components/canvas/CanvasTabs";
import { ActivityGroup, ActivityRow } from "@/components/workspace/ActivityRow";
import { MemoryRecall } from "@/components/workspace/MemoryRows";
import { activitiesFromEvents, contextActivity, dataSourceRollup } from "@/lib/toolActivity";
import { sniffFormat } from "@/lib/brief";
import { FrameFormat, frameFormat } from "@/lib/canvasFrames";
import { fileFrame } from "@/lib/filePreview";
import { foldDraft } from "@/lib/reportDraft";
import { ArtifactGallery } from "@/components/artifacts/ArtifactCards";
import { ChartJsonView } from "@/components/artifacts/ArtifactRenderer";
import { DESK_SCENARIOS, deskScenario } from "@/lib/__fixtures__/deskScenarios.mjs";
import { HOME_CONFIG, HOME_PROJECT, HOME_SCENARIOS, homeScenario } from "@/lib/__fixtures__/homeReports.mjs";
import { KANBAN_SCENARIO_IDS, PLAN_PICKER_SCENARIOS, PLAN_SCENARIOS, planChangeScenario, planPickerScenario, planScenario } from "@/lib/__fixtures__/planScenarios.mjs";
import { PlanBoardView, PlanView } from "@/components/content/PlanBoard";
import { startOfDay } from "@/lib/contentSchedule";
import ConnectorDialog from "@/components/connections/ConnectorDialog";
import ConnectorPermissions from "@/components/connections/ConnectorPermissions";
import ConnectorTile from "@/components/connections/ConnectorTile";
import ManualConnectorCard from "@/components/connections/ManualConnectorCard";
import VendorKeyConnectorCard from "@/components/connections/VendorKeyConnectorCard";
import OAuthConnectorCard from "@/components/connections/OAuthConnectorCard";
import McpConnectDialog from "@/components/connections/McpConnectDialog";
import McpConnectors, { useMcpConnectors } from "@/components/connections/McpConnectors";
import { NATIVE_SOURCE, mcpSource } from "@/lib/connectorSource";
import BringAnyTool from "@/components/connections/BringAnyTool";
import ConnectorBrowser, { NO_FILTERS } from "@/components/connections/ConnectorBrowser";
import { FolderTile, folderTiles } from "@/components/connections/FolderTiles";
import { SkillTile, skillTiles } from "@/components/connections/SkillTiles";
import { SKILLS } from "@/lib/skills";
import ToolboxHero from "@/components/connections/ToolboxHero";
import { CATALOG_SCENARIOS, STARTERS as CATALOG_STARTERS, catalogScenario } from "@/lib/__fixtures__/connectorCatalogs.mjs";
import { FIGMA_LISTINGS, GATEWAY_ONLY_LISTINGS, STRIPE_LISTINGS } from "@/lib/__fixtures__/mcpRegistry.mjs";
import PauseCard from "@/components/workspace/PauseCard";
import { AgentEvent } from "@/lib/agentEvents";
import ProviderCard from "@/components/connections/ProviderCard";
import InstanceProviderCard from "@/components/connections/InstanceProviderCard";
import EndpointProviderCard from "@/components/connections/EndpointProviderCard";
import { LOGOS } from "@/components/connections/logos";
import { ENDPOINT_PROVIDER, INSTANCE_PROVIDERS, PROVIDERS } from "@/lib/providerKeys";
import EntityAvatar from "@/components/connections/EntityAvatar";
import ProjectEntitySelect from "@/components/connections/ProjectEntitySelect";
import StorageBadge from "@/components/connections/StorageBadge";
import ContextRing from "@/components/workspace/ContextRing";
import ModeList from "@/components/models/ModeList";
import JobPlaces from "@/components/models/JobPlaces";
import { useLocalModels } from "@/hooks/useLocalModels";
import { readyEdgesModel, readySpeechModel, speechSetUp } from "@/lib/localModels";
import { JobList, SourceCards, Welcome } from "@/components/models/YourAiOverview";
import { jobStates, sources as yourAiSources } from "@/lib/yourAi";
import AdvancedSettings from "@/components/models/AdvancedSettings";
import { TelemetryPanel } from "@/components/TelemetryCard";
import ChangeSetCard from "@/components/execution/ChangeSetCard";
import ChangeSetSheet from "@/components/execution/ChangeSetSheet";
import SiteHealthReport from "@/components/audit/SiteHealthReport";
import PinLayer from "@/components/artifacts/PinLayer";
import { markResolved, pinThreads, threadsOn } from "@/lib/pins";
import ShareSheet from "@/components/share/ShareSheet";
import SharedReport from "@/components/share/SharedReport";
import DESIGNED_FIXTURE from "@/lib/__fixtures__/designed-report.json";
import DESIGNED_STORY from "@/lib/__fixtures__/designed-story.json";
import PAGE_REPORT from "@/lib/__fixtures__/page-report.json";
import DESIGNED_PIECE from "@/lib/__fixtures__/designed-piece.json";
import HARD_PAGE from "@/lib/__fixtures__/hard-piece.json";
import REPORT_DRAFT from "@/lib/__fixtures__/report-draft.json";
import REPORT_DRAFT_STORED from "@/lib/__fixtures__/report-draft-stored.json";
import REACT_APP from "@/lib/__fixtures__/react-app.json";
import BUDGET_APP from "@/lib/__fixtures__/budget-app.json";
import { AppHostContext, AppPageContext } from "@/components/artifacts/host/AppView";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import { photographPiece } from "@/lib/pieceCamera";
import { Skeleton } from "@/components/ui/skeleton";
import SEARCH_GROWTH_SAMPLE from "@/artifacts/search-growth/sample.json";
import SEARCH_GROWTH_QUIET from "@/artifacts/search-growth/tests/runs/nothing-moved.json";
import GROWTH_OVERVIEW_SAMPLE from "@/artifacts/growth-overview/sample.json";
import SOCIAL_POSTS_SAMPLE from "@/artifacts/social-posts/sample.json";
import PRODUCT_GROWTH_SAMPLE from "@/artifacts/product-growth/sample.json";
import PRODUCT_GROWTH_QUIET from "@/artifacts/product-growth/tests/runs/nothing-moved.json";
import ArtifactView from "@/components/artifacts/host/ArtifactView";
import StageView from "@/components/artifacts/host/StageView";
import { sizeRatio } from "@/lib/artifactFormat";
import { captureSizes } from "@/lib/stageCapture";
import { exportClip, recordType } from "@/lib/stageExport";
import { brandValues } from "@/lib/carouselBrand";
import { SAMPLE_BRAND } from "@/lib/__fixtures__/carouselBrand.mjs";
import CarouselLook from "@/components/content/CarouselLook";
import BrandFontsField from "@/components/content/BrandFontsField";
import { MarkdownView } from "@/components/artifacts/ArtifactRenderer";
import { AssetBytesLoader, BrandFontsContext } from "@/hooks/useFrameMedia";
import { ARTIFACTS } from "@/artifacts/index.gen";
import SAMPLE_CAROUSEL from "@/artifacts/carousel/sample.json";
import SAMPLE_SHORT from "@/artifacts/captioned-short/sample.json";
import MemoryTimeline from "@/components/memory/MemoryTimeline";
import PlanKanban from "@/components/content/PlanKanban";
import PlanStrategy from "@/components/content/PlanStrategy";
import PlanDayOne from "@/components/content/PlanDayOne";
import AccountsTab from "@/components/content/AccountsTab";
import AnalyticsView, { AnalyticsGate } from "@/components/content/AnalyticsView";
import { GROWTH_REPORT } from "@/lib/__fixtures__/growthReport.mjs";
import { DiscoverGate } from "@/components/content/DiscoverPage";
import PlanList from "@/components/content/PlanList";
import PostMiniCard from "@/components/content/PostMiniCard";
import { PlanPeriodMenu, PlanPeriodToggle } from "@/components/content/PlanPeriodPicker";
import { planPeriodOptions } from "@/lib/contentSchedule";
import PlanViewport from "@/components/content/PlanViewport";
import PlanQuickActions from "@/components/content/PlanQuickActions";
import PostMetricsForm from "@/components/content/PostMetricsForm";
import PostVideo from "@/components/content/PostVideo";
import PostViewport from "@/components/content/PostViewport";
import PublishModal from "@/components/content/PublishModal";
import SlidesCarousel from "@/components/content/SlidesCarousel";
import { DESIGN_SLIDES, DESIGN_SLIDE_HEAD, EARLIER_COVER } from "@/lib/__fixtures__/designSlides.mjs";
import VendorKeyForm from "@/components/content/VendorKeyForm";
import SynthesisPanel from "@/components/content/SynthesisPanel";
import PublishReviewPanel from "@/components/content/PublishReviewPanel";
import TextPostEditor from "@/components/content/TextPostEditor";
import PostCard from "@/components/content/PostCard";
import DraftsQueue from "@/components/content/DraftsQueue";
import ReminderSetting from "@/components/content/ReminderSetting";
import WritingSamples from "@/components/content/WritingSamples";
import VoiceRulesFields from "@/components/content/VoiceRulesFields";
import { PROJECT_KIND_GROUPS, USER_KIND_GROUPS } from "@/lib/memoryApi";
import { ANSWERS as STORY_ANSWERS, AUDIT_REPORT as STORY_AUDIT, CHANGE_SET as STORY_CHANGE_SET, CONNECTORS as STORY_CONNECTORS, MEMORIES as STORY_MEMORIES, PLAN as STORY_PLAN, PRODUCT_CHANGE_SET as STORY_PRODUCT_CHANGE_SET, POSTS as STORY_POSTS } from "@/lib/__fixtures__/solo-story.mjs";
import ActivityDays from "@/components/activity/ActivityDays";
import WaitingChanges from "@/components/activity/WaitingChanges";
import UndoEdit from "@/components/activity/UndoEdit";
import { toEntries } from "@/lib/activityFeed";
import AgentChat, { TranscriptRow, TranscriptRows, WorkingIndicator } from "@/components/workspace/AgentChat";
import WorkBurst from "@/components/workspace/WorkBurst";
import BriefWriting from "@/components/insights/BriefWriting";
import StepProgress from "@/components/workspace/StepProgress";
import { PASSED_ON, Row as ChatRow } from "@/lib/agentSession";
import { StepStatus } from "@/lib/agentSteps";
import VoiceSample from "@/components/profile/VoiceSample";
import UsagePanel, { UsageEmpty, UsageReport } from "@/components/models/UsagePanel";
import { TIERS } from "@/lib/modelTiers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import AdsNextCard from "@/components/audit/AdsNextCard";
import { DeepAuditCard, QuickCheckGroups, QuickCheckQuestions, QuickCheckScan, QuickCheckScore } from "@/components/audit/QuickCheck";
import QuickAnswer from "@/components/audit/QuickAnswer";
import ProviderStep from "@/components/onboarding/ProviderStep";
import { SOLO_QUICK_CHECK, SOLO_QUICK_CHECK_NEARLY, SOLO_QUICK_CHECK_WAITING } from "@/lib/__fixtures__/quickCheck.mjs";
import { SidebarMenu, SidebarProvider } from "@/components/ui/sidebar";
import { NAV_SECTIONS } from "@/lib/navigation";
import { AccountMenuItems, AppsNavRow, NavRow, NotificationRow } from "@/components/AppSidebar";
import AppCard, { AppAccessLine } from "@/components/apps/AppCard";
import AppsView from "@/components/apps/AppsView";
import PinToggle from "@/components/apps/PinToggle";
import AppBeside, { AskDuctButton } from "@/components/apps/AppBeside";
import AppChangeLine from "@/components/apps/AppChangeLine";
import { AppChatIntro } from "@/components/apps/AppChat";
import { useChatBeside } from "@/hooks/useChatBeside";
import { wordsOf } from "@/lib/appChat";
import { VersionAction, WHY_CHANGES_APP, changeLine } from "@/lib/ownVersion";
import { openDuctTool } from "@/lib/appHost";
import { PinRefusal, appsFrom, pinnedApps, togglePin } from "@/lib/appPins";
import { FIXTURE_MAX_PINS, SOLO_APPS, SOLO_APP_ROWS, appsResponse } from "@/lib/__fixtures__/apps.mjs";
import { DAILY_BRIEF, DAILY_BRIEF_REFUSALS } from "@/lib/__fixtures__/dailyBrief.mjs";
import { PLANNER, PLANNER_REFUSALS } from "@/lib/__fixtures__/planner.mjs";
import { POSTS, POST_ART, POST_REFUSALS, RULE_SHORTER, postsDesk } from "@/lib/__fixtures__/postStudio.mjs";
import { SEO_AUDIT, SEO_AUDIT_REFUSALS } from "@/lib/__fixtures__/seoAudit.mjs";
import { BarFrame } from "./shell";
import { Page, PageHeader, TileGrid } from "@/components/ui/page";
import { LanguageMenuItem } from "@/components/LanguageMenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  STORAGE_CLOUD,
  STORAGE_KEYCHAIN,
  STORAGE_LOCAL,
  STORAGE_NONE,
  STORAGE_SESSION,
} from "@/lib/credentialStorage";

const LOGO = (
  <span
    aria-hidden="true"
    style={{ width: 24, height: 24, borderRadius: 6, background: "var(--muted-foreground)", opacity: 0.35, display: "block" }}
  />
);

/** Shaped exactly like `service/connector_scopes.py::scope_rows` returns. */
const GTM_SCOPES = [
  {
    scope: "tagmanager.readonly",
    label: "Tag Manager",
    why: "Reads your containers so you can pick one, and their tags and variables so a proposed change is shown beside what is there now.",
    access: "read",
    required: true,
    granted: true,
  },
  {
    scope: "tagmanager.edit.containers",
    label: "Tag Manager drafts",
    why: "Stages measurement fixes in a container workspace. Staged only — nothing reaches your site until it is published.",
    access: "write",
    required: false,
    granted: true,
  },
  {
    scope: "tagmanager.edit.containerversions",
    label: "Tag Manager versions",
    why: "Saves a staged workspace as a container version, the step Tag Manager requires before anything can be published. A saved version is not live.",
    access: "write",
    required: false,
    granted: false,
  },
  {
    scope: "tagmanager.publish",
    label: "Tag Manager publishing",
    why: "Publishes a staged container version once you approve it, and is what makes a one-click rollback possible.",
    access: "write",
    required: false,
    granted: false,
  },
];

const GSC_SCOPES = [
  {
    scope: "webmasters.readonly",
    label: "Search Console",
    why: "Reads queries, pages, clicks, impressions and average position. Read-only: Duct cannot change anything in Search Console.",
    access: "read",
    required: true,
    granted: true,
  },
];

/** Shaped exactly like an adapter's `list_accounts` rows. */
const GSC_ENTITIES = [
  {
    account_id: "sc-domain:daspire.com",
    account_name: "daspire.com",
    entity_url: "https://daspire.com",
    entity_detail: "Domain property",
    entity_meta: [{ label: "Access", value: "Owner" }],
  },
  {
    account_id: "https://designsense.ai/",
    account_name: "designsense.ai",
    entity_url: "https://designsense.ai/",
    entity_detail: "URL prefix",
    entity_meta: [{ label: "Access", value: "Full access" }],
  },
  {
    account_id: "act_1234567890",
    account_name: "Acme Ads — Europe, Middle East and Africa",
    entity_detail: "Acme Holdings Business",
    entity_meta: [
      { label: "Currency", value: "EUR" },
      { label: "Timezone", value: "Europe/Dublin" },
    ],
  },
  { account_id: "properties/449182773", account_name: "Website — GA4" },
];

const stubLoader = (payload, { delayMs = 0, fail = "" } = {}) =>
  async function load() {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (fail) throw new Error(fail);
    return payload;
  };

const NOUNS = { entity_noun: "property", entity_noun_plural: "properties" };

// A keychain that holds the key and will not hand it over: what macOS answers
// a build whose signature is not the one that saved the item, or a Deny. The
// sentence is the shell's own (`describe_keyring_error`), shown off a Mac.
// Module level so the card's read effect does not rerun on every render.
const REFUSING_KEYCHAIN = async () => ({
  key: "",
  error:
    "the keychain would not release this item (Platform secure storage failure: errSecAuthFailed (-25293)). macOS grants access per application signature, so a rebuilt or re-signed app cannot read what an earlier build stored. Saving it again fixes it.",
});

/** A dialog has to be opened to be looked at; this is the trigger. */
function DialogScene({ label, ...props }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConnectorDialog open={open} onOpenChange={setOpen} {...props} />
    </>
  );
}

// The star ask's card, live: Star swaps to the thank-you, Not now and the ✕
// put it away, and a button brings it back. The rules that decide when it
// appears are lib/starAsk.js and its tests; nothing here imitates them.
function StarAskScene({ start = StarAskView.ASK }) {
  const [view, setView] = useState(start);
  if (!view) {
    return (
      <Button size="sm" variant="outline" onClick={() => setView(StarAskView.ASK)}>
        Ask again
      </Button>
    );
  }
  return (
    <StarAskNotice
      view={view}
      onStar={(event) => {
        // Stay in the preview; the real card opens the repository.
        event.preventDefault();
        setView(StarAskView.THANKS);
      }}
      onNotNow={() => setView(null)}
      onClose={() => setView(null)}
    />
  );
}

// Comment pins over the audit report, live: a comment gets a canned answer a
// moment later, so the waiting pulse and the reply can both be seen. Threads
// are read off the rows with lib/pins.js, as the workspace does.
const PIN_TARGET = "site-health@v1";
const PIN_SEED = [
  { role: "user", text: "Is 68 bad for a site our size?", pin: { thread_id: "pin-a", artifact_id: PIN_TARGET, block: "overview", pointer: "/score", label: "Overview", title: "the site audit report", x: 0.12, y: 0.3 } },
  { role: "assistant", text: "It is middling. Most of the gap is the five fixes below: titles, two broken links and a slow hero image. Fix those and it lands near 85." },
  { role: "user", text: "Why is this one first?", pin: { thread_id: "pin-b", artifact_id: PIN_TARGET, block: "actions", pointer: "/actions", label: "Actions", title: "the site audit report", x: 0.6, y: 0.2 } },
];

function PinnedReportScene() {
  const [rows, setRows] = useState(PIN_SEED);
  const threads = useMemo(() => threadsOn(rows, PIN_TARGET), [rows]);
  const onSend = useCallback((text, pin) => {
    setRows((r) => [...r, { role: "user", text, pin }]);
    setTimeout(() => setRows((r) => [...r, { role: "assistant", text: `Looked at ${pin.label}: here is what the data says.` }]), 1500);
  }, []);
  const onResolve = useCallback((pin) => setRows((r) => markResolved(r, pin.thread_id)), []);
  return (
    <PinLayer threads={threads} artifactId={PIN_TARGET} title="the site audit report" onSend={onSend} onResolve={onResolve}>
      <SiteHealthReport data={STORY_AUDIT} onFix={() => {}} pinnable />
    </PinLayer>
  );
}

// Comments on a report the agent wrote as a page, which is drawn in a sealed
// frame: before the sheet, a click there reached nothing and no pin dropped.
function PinnedPageScene() {
  const [rows, setRows] = useState([]);
  const threads = useMemo(() => threadsOn(rows, PAGE_ROW.id), [rows]);
  const onSend = useCallback((text, pin) => {
    setRows((r) => [...r, { role: "user", text, pin }]);
    setTimeout(() => setRows((r) => [...r, { role: "assistant", text: "Looked at that area: here is what changed." }]), 1500);
  }, []);
  const onResolve = useCallback((pin) => setRows((r) => markResolved(r, pin.thread_id)), []);
  return (
    <div className="@container max-w-3xl">
      <PinLayer threads={threads} artifactId={PAGE_ROW.id} title={PAGE_ROW.title} onSend={onSend} onResolve={onResolve}>
        <StoredArtifactRun artifact={PAGE_ROW} pinnable />
      </PinLayer>
    </div>
  );
}

// A report the agent built, in the insights pane with comment pins live.
// The row is the backend's fixture, as stored; a comment gets a canned reply.
const DESIGNED_ROW = {
  id: "6c1f5d1e-designed", group_id: "6c1f5d1e-group", title: DESIGNED_FIXTURE.run.title,
  meta: DESIGNED_FIXTURE.meta, structured_json: DESIGNED_FIXTURE.run,
};

// Public share links (#838). The calls lib/shareLinks.js makes are answered
// here from the designed-report fixture, so each state opens with no backend.
const SHARE_COPY = { title: DESIGNED_ROW.title, run: DESIGNED_ROW.structured_json, meta: DESIGNED_ROW.meta };
// Made up: no link has this token. Built, not written out, for the reason
// `previewPlaintext` below gives (scripts/security/audit.py).
const SHARE_TOKEN = ["example", "share", "link", "example", "token"].join("-");
const shareRow = (over = {}) => ({
  id: "share-sample", artifact_id: DESIGNED_ROW.id, status: "draft", mode: "sample", token: "", leaks: [], views: 0, runs: 0, snapshot: SHARE_COPY, ...over,
});
const later = (value, ms = 400) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

function fakeShareApi({ current = null, leaks = [] } = {}) {
  return {
    getShare: () => later({ available: true, share: current }, 100),
    readShare: () => later(shareRow({ leaks })),
    // A sample is a model call, so it takes a moment; real numbers are a copy.
    previewShare: (_id, mode) => later(shareRow({ id: `share-${mode}`, mode, leaks: mode === "sample" ? leaks : [] }), mode === "sample" ? 1400 : 200),
    fixShare: () => later(shareRow()),
    publishShare: (id) => later(shareRow({ id, status: "live", token: SHARE_TOKEN, mode: id === "share-real" ? "real" : "sample" })),
    turnOffShare: () => later(null, 200),
  };
}

function ShareSheetScene({ current = null, leaks }) {
  const api = useMemo(() => fakeShareApi({ current, leaks }), [current, leaks]);
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>Share</Button>
      <ShareSheet doc={DESIGNED_ROW} open={open} onOpenChange={setOpen} api={api} />
    </>
  );
}

const SHARE_LEAKS = [
  { kind: "name", text: "Solo brand EU", where: "page", path: "", suggestion: "Brand search" },
  { kind: "figure", text: "610", where: "page", path: "" },
];
const SHARE_LIVE = shareRow({ status: "live", token: SHARE_TOKEN, views: 42, runs: 3 });

function SharedReportScene({ gone = false }) {
  const api = useMemo(
    () => ({
      readSharedReport: () => (gone ? Promise.reject(Object.assign(new Error("gone"), { status: 404 })) : later({ id: "share-sample", sample: true, ...SHARE_COPY }, 200)),
      countShare: async () => {},
      reportSharedPage: () => later(null),
    }),
    [gone],
  );
  return <SharedReport token={SHARE_TOKEN} api={api} />;
}

function DesignedReportScene({ schedule = null, topModel }) {
  const [rows, setRows] = useState([]);
  const threads = useMemo(() => pinThreads(rows).filter((th) => !th.resolved), [rows]);
  const onSend = useCallback((text, pin) => {
    setRows((r) => [...r, { role: "user", text, pin }]);
    setTimeout(() => setRows((r) => [...r, { role: "assistant", text: `Revising ${pin.label}: version 2 is on its way.` }]), 1500);
  }, []);
  const onResolve = useCallback((pin) => setRows((r) => markResolved(r, pin.thread_id)), []);
  return (
    <div className="@container h-[44rem] max-w-3xl overflow-hidden rounded-xl border border-border">
      <BriefPane
        brief={{ title: DESIGNED_ROW.title, version: 1, format: "run", content: "", row: DESIGNED_ROW }}
        pins={{ threads, onSend, onResolve, disabled: false }}
        projectId="preview"
        schedule={schedule}
        topModel={topModel}
      />
    </div>
  );
}

// One stored document, as the insights pane draws it, at whatever height it
// needs. The QA agent's camera (scripts/shots/board.mjs) hands the row in as
// `window.__qaArtifact` before the page loads and photographs the whole of
// it; opened by hand, the scene shows the designed-report fixture.
//
// The format is read the way the workspace reads a stored row
// (InsightsWorkspace, "The stored MIME type is authoritative"). A report and
// a Markdown brief take their own height, so one picture holds all of it. An
// HTML brief is a sealed frame nothing out here can measure: the camera reads
// its height through the browser and sets `--qa-height`.
const QA_FIXTURE_ROW = { ...DESIGNED_ROW, version: 1, content_type: "application/vnd.duct.artifact-run+json", content: "" };

// A designed report drawn whole, as the QA camera draws it, from a fixture
// row: the story shape in sections, or the same report written as a page.
const STORY_ROW = {
  id: "6c1f5d1e-story", group_id: "6c1f5d1e-story-g", title: DESIGNED_STORY.run.title, version: 1, content: "",
  content_type: "application/vnd.duct.artifact-run+json", meta: DESIGNED_STORY.meta, structured_json: DESIGNED_STORY.run,
};
const PAGE_ROW = { ...PAGE_REPORT.row, content: "" };
const APP_ROW = { ...REACT_APP.row, content: "" };
const BUDGET_ROW = { ...BUDGET_APP.row, content: "" };

// The host an app calls, faked: this month's spend from `fetch_data`, and a
// storage that keeps what the app saves while the scene is open, starting
// with two scenarios. The real one is POST /api/user/apps/{id}/call.
function useFakeAppHost() {
  const [kept] = useState(() => new Map([["scenarios", [
    { name: "Cut Performance Max", budgets: { "Brand search": 600, "Performance Max": 900, "Freelance tax tools": 640 }, total: 2140, expected: 176, saved: "2026-12-10T09:00:00Z" },
    { name: "As November", budgets: { "Brand search": 312.4, "Performance Max": 1840, "Freelance tax tools": 640 }, total: 2792.4, expected: 167, saved: "2026-12-09T09:00:00Z" },
  ]]]));
  return useCallback(async (_artifact, { name, arguments: args }) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const answer = (structuredContent) => ({ content: [], structuredContent, isError: false });
    if (name === "fetch_data") return answer({ status: "ok", entity_id: args.entity_id, totals: { spend: 1204.1, conversions: 71 } });
    if (name === "storage" && args.op === "get") return answer({ key: args.key, value: kept.get(args.key) ?? null, found: kept.has(args.key) });
    if (name === "storage" && args.op === "set") {
      kept.set(args.key, args.value);
      return answer({ key: args.key, saved: true });
    }
    return { content: [], structuredContent: { error: "not in this scene", code: "not_declared" }, isError: true };
  }, [kept]);
}

// An app that reads the person's own OpenSEO (a vetted read-only MCP tool):
// the first call is refused with needs_consent and AppView asks, outside the
// frame; on Allow the call goes again and is answered.
const CONSENT_SOURCE = `import { useTool } from "duct/host";
export default function App({ data }) {
  const volume = useTool("mcp/openseo/keyword_volume", { keyword: "budget app" });
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-3 px-4 py-6">
      <h1 className="text-2xl font-bold leading-tight">{data.verdict}</h1>
      <p className="rounded-xl bg-muted px-4 py-3">
        {volume.loading ? "Asking your OpenSEO…" : volume.error ? "Not read: " + volume.error : "People search for budget app " + volume.data.structured.volume + " times a month (from your OpenSEO)."}
      </p>
    </main>
  );
}
`;
const CONSENT_ROW = {
  ...BUDGET_ROW,
  id: "5b1f7e2a-consent",
  meta: {
    ...BUDGET_ROW.meta,
    app: { entry: "App.jsx", files: { "App.jsx": CONSENT_SOURCE } },
    manifest: { ...BUDGET_ROW.meta.manifest, capabilities: {
      tools: ["mcp/openseo/keyword_volume", "fetch_data", "propose_change"],
      entities: ["campaign_performance"],
      sources: ["Google Ads"],
      reasons: { "mcp/openseo/keyword_volume": "It shows how often “budget app” is searched.", fetch_data: "Fills in what you spend now.", propose_change: "Sets the budget you pick." },
    } },
  },
};

function AppConsentScene() {
  const [asked] = useState(() => ({ once: false }));
  const send = useMemo(() => Object.assign(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (!asked.once) {
      asked.once = true;
      return { content: [], structuredContent: { code: "needs_consent", error: "asks" }, isError: true };
    }
    return { content: [], structuredContent: { structured: { volume: 1300 } }, isError: false };
  }, { servers: { openseo: { name: "OpenSEO", url: "https://app.openseo.so/mcp" } } }), [asked]);
  return (
    <AppHostContext.Provider value={send}>
      <StoredReportScene row={CONSENT_ROW} />
    </AppHostContext.Provider>
  );
}

// The Apps section (#915), from Solo's nine apps (lib/__fixtures__/apps.mjs).
// A card reads its app's stored row to draw the look inside; here that is
// the fixture row, and one that never arrives or is refused on request.
const NEVER_ARRIVES = "never-arrives";
const REFUSED = "refused";
const loadAppRow = (id) => {
  if (id === NEVER_ARRIVES) return new Promise(() => {});
  return SOLO_APP_ROWS[id] ? Promise.resolve(SOLO_APP_ROWS[id]) : Promise.reject(new Error("no such row"));
};
const SOLO_APP = Object.fromEntries(SOLO_APPS.map((app) => [app.title, app]));
// What a card has to hold: a name and a line somebody wrote at length, the
// same card in German (about a third longer), and an app with neither a line
// nor an icon the app knows, whose look inside could not be read.
const HARD_APPS = [
  {
    ...SOLO_APP["Late-fee calculator"], app_id: "hard-long",
    title: "Late-fee and statutory interest calculator for overdue freelance invoices in the EU and the UK",
    description: "Readers of the blog type in what they are owed and how late it is, and it works out the interest and the flat fee the law lets them add, country by country, with the rule it used.",
  },
  {
    ...SOLO_APP["Ad budget planner"], app_id: "hard-german",
    title: "Werbebudgetplaner für den nächsten Monat",
    description: "Ein Plan für die Werbeausgaben des nächsten Monats. Er ändert nichts an Ihren Kampagnen.",
  },
  { ...SOLO_APP["Weekly numbers"], app_id: "hard-bare", artifact_id: REFUSED, title: "Untitled 3", description: "", icon: "a-name-from-later", version: 0 },
  { ...SOLO_APP["Hashtag helper"], app_id: "hard-waiting", artifact_id: NEVER_ARRIVES },
];

// A project whose only apps are the four Duct ships.
const DUCT_ONLY = [SOLO_APP["Daily brief"], SOLO_APP.Planner, SOLO_APP["Post studio"], SOLO_APP["SEO audit"]];

/** The Apps page over fixtures, with pins that answer a click. `refuse` makes
 *  every pin fail the way a second tab taking the last place would. */
function AppsPageScene({ pinned = 3, members = 1, apps = SOLO_APPS, refuse = "" }) {
  const start = useMemo(() => appsFrom(appsResponse({ pinned, members, apps })), [pinned, members, apps]);
  const [pins, setPins] = useState(start.pins);
  const [refusal, setRefusal] = useState("");
  const toggle = (appId) => {
    const next = togglePin(pins, appId, start.maxPins);
    if (refuse && !next.refused && next.pins.length > pins.length) return setRefusal(refuse);
    setRefusal(next.refused);
    return setPins(next.pins);
  };
  return (
    <AppsPageFrame>
      <AppsView apps={start.apps} pins={pins} maxPins={start.maxPins} members={start.members} refusal={refusal} onTogglePin={toggle} loadRow={loadAppRow} />
    </AppsPageFrame>
  );
}

/** A framed page as the shell draws it: the top bar, which is the page's
 *  header, over the column the page sits in (`.app-main`), whose width cap is
 *  part of how wide a card can get. `fill` is an app's own page: a window
 *  under the bar. */
function AppsPageFrame({ children, fill = false }) {
  return <BarFrame page={fill ? "fill" : true}>{children}</BarFrame>;
}

/** One sidebar's worth of rows around Apps, so its marks line up against its
 *  neighbours'. `pinned` is how many of Maya's pins show; `at` the open page. */
function AppsNavScene({ pinned = 3, at = "/apps", startOpen = true, auditWorking = false, label }) {
  const [open, setOpen] = useState(startOpen);
  const { apps, pins } = useMemo(() => appsFrom(appsResponse({ pinned })), [pinned]);
  const shown = pinnedApps(apps, pins);
  const activeAppId = at.startsWith("/apps/") ? at.slice("/apps/".length) : "";
  const ownRowShowing = open && shown.some((app) => app.app_id === activeAppId);
  // As the sidebar marks it: the SEO audit app's row, or Apps when that row is not showing.
  const workingAppId = auditWorking ? SOLO_APP["SEO audit"].app_id : "";
  const workingRowShowing = open && shown.some((app) => app.app_id === workingAppId);
  const work = NAV_SECTIONS[0].items;
  const row = (key) => work.find((item) => item.key === key);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="w-64 rounded-xl border border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
        <SidebarMenu>
          <NavRow item={row("canvas")} />
          <AppsNavRow
            item={row("apps")}
            pinned={shown}
            activeAppId={activeAppId}
            workingAppId={workingAppId}
            active={at.startsWith("/apps") && !ownRowShowing}
            working={Boolean(workingAppId) && !workingRowShowing}
            open={open}
            onToggle={() => setOpen((was) => !was)}
          />
          <NavRow item={row("editor")} />
          <NavRow item={row("scheduled")} waiting={1} />
        </SidebarMenu>
      </div>
    </div>
  );
}

// Daily brief (#910), the app Duct ships, drawn as its own page draws it
// (app/(app)/apps/[appId]) from the Apps fixtures' row, which holds the real
// source. The host is faked: `post_ideas` answers with `answer` after a
// moment (or refuses, or never answers), storage keeps the person's place
// while the scene is open and can start with ideas already passed on, and
// "Draft this" shows what would be typed into Canvas under the app, where
// the real host would have opened Canvas with it.
const BRIEF_APP = SOLO_APPS[0];
const BRIEF_ROW = SOLO_APP_ROWS[BRIEF_APP.artifact_id];
// The key the app keeps its place under starts with this and ends with the day.
const PASSED_PREFIX = "passed:";
// Named once, out here: a list made in a render is a new list every render,
// and the fake host (and what it has kept) would be made again with it.
const NONE_PASSED = [];
const ALL_PASSED = DAILY_BRIEF.ideas.ideas.map((idea) => idea.id);
const answered = (structuredContent) => ({ content: [], structuredContent, isError: false });
// A refusal keeps whatever else it carried (a `reason`, a `retry_after`): an app may word it from those.
const refused = ({ error, ...more }) => ({ content: [{ type: "text", text: error }], structuredContent: { error, ...more }, isError: true });

function DailyBriefScene({ answer = DAILY_BRIEF.ideas, refusal = null, never = false, passed = NONE_PASSED }) {
  const [typed, setTyped] = useState("");
  const send = useMemo(() => {
    const kept = new Map();
    const host = async (_artifact, { name, arguments: args }) => {
      if (name === "storage" && args.op === "get") {
        const value = kept.has(args.key) ? kept.get(args.key) : args.key.startsWith(PASSED_PREFIX) && passed.length ? passed : null;
        return answered({ key: args.key, value, found: value !== null });
      }
      if (name === "storage" && args.op === "set") {
        kept.set(args.key, args.value);
        return answered({ key: args.key, saved: true });
      }
      if (name === "post_ideas") {
        // Never answered: the host gives up after its own limit and the app says so.
        if (never) return new Promise(() => {});
        return later(refusal ? refused(refusal) : answered(answer), 600);
      }
      return refused({ code: "not_declared", error: "not in this scene" });
    };
    // This host's own tool, in place of the real one that would leave the scene for Canvas.
    return Object.assign(host, { local: { ask_duct: async ({ text }) => { setTyped(text); return answered({ opened: true }); } } });
  }, [answer, refusal, never, passed]);
  return (
    <AppHostContext.Provider value={send}>
      <AppsPageFrame>
        <Page>
          <PageHeader
            back={{ href: "/apps", label: "Apps" }}
            title={BRIEF_APP.title}
            status={<AppAccessLine app={BRIEF_APP} members={1} className="text-sm" />}
            actions={<PinToggle compact title={BRIEF_APP.title} pinned onToggle={() => {}} />}
          />
          <StoredArtifactRun artifact={BRIEF_ROW} className="max-w-6xl" />
          {typed && (
            <div className="mt-6 flex flex-col gap-2 rounded-xl border border-dashed border-border p-4" data-preview-note="">
              <p className="text-xs text-muted-foreground">Preview only: what Canvas would open with, typed and not sent</p>
              <pre className="text-sm whitespace-pre-wrap">{typed}</pre>
            </div>
          )}
        </Page>
      </AppsPageFrame>
    </AppHostContext.Provider>
  );
}

// The same app with no host at all, as a public share link draws it (a row
// with no id): every call is refused `no_host` and it shows its cover.
function DailyBriefCoverScene() {
  return (
    <div className="max-w-3xl rounded-xl border border-border">
      <StoredArtifactRun artifact={{ ...BRIEF_ROW, id: "" }} className="px-4 py-5" />
    </div>
  );
}

// SEO audit (#950), the second app Duct ships, drawn as its own page draws it
// from the Apps fixtures' row, which holds the real source. The host is
// faked: `site_check` answers with `answer` for her own site and with
// `competitor` for any address typed into "Check a competitor" (or refuses
// with `refusal`, or `typedRefusal` for a typed address, or never answers),
// stamped with the day the app asked for so "checked today" is true whenever
// the scene is opened. `opensOn` is what the very first call is answered, for
// a scene that starts on a competitor's result and can still go back to hers. A button that types a request shows it under the app,
// where the real host would have opened Canvas with it.
const AUDIT_APP = SOLO_APP["SEO audit"];
const AUDIT_ROW = SOLO_APP_ROWS[AUDIT_APP.artifact_id];

function SeoAuditScene({ answer = SEO_AUDIT.seven, competitor = SEO_AUDIT.competitor, opensOn = null, refusal = null, typedRefusal = SEO_AUDIT_REFUSALS.notNamed, never = false }) {
  const [typed, setTyped] = useState("");
  const send = useMemo(() => {
    let calls = 0;
    const host = async (_artifact, { name, arguments: args }) => {
      // The stored audit is its own tool: the scene's answer holds it as the app does once both are in.
      if (name === "audit_summary") return later(answered({ audit: answer?.audit ?? null }), 200);
      if (name !== "site_check") return refused({ code: "not_declared", error: "not in this scene" });
      // Never answered: the host gives up after its own limit and the app says so.
      if (never) return new Promise(() => {});
      calls += 1;
      if (args.url && !competitor) return later(refused(typedRefusal), 600);
      if (!args.url && refusal) return later(refused(refusal), 600);
      const first = calls === 1 && opensOn;
      return later(answered({ ...(first || (args.url ? competitor : answer)), day: args.today }), args.again ? 1400 : 600);
    };
    // This host's own tool, in place of the real one that would leave the scene for Canvas.
    return Object.assign(host, { local: { ask_duct: async ({ text }) => { setTyped(text); return answered({ opened: true }); } } });
  }, [answer, competitor, opensOn, refusal, typedRefusal, never]);
  return (
    <AppHostContext.Provider value={send}>
      <AppsPageFrame>
        <Page>
          <PageHeader
            back={{ href: "/apps", label: "Apps" }}
            title={AUDIT_APP.title}
            status={<AppAccessLine app={AUDIT_APP} members={1} className="text-sm" />}
            actions={<PinToggle compact title={AUDIT_APP.title} pinned onToggle={() => {}} />}
          />
          <StoredArtifactRun artifact={AUDIT_ROW} className="max-w-6xl" />
          {typed && (
            <div className="mt-6 flex flex-col gap-2 rounded-xl border border-dashed border-border p-4" data-preview-note="">
              <p className="text-xs text-muted-foreground">Preview only: what Canvas would open with, typed and not sent</p>
              <pre className="text-sm whitespace-pre-wrap">{typed}</pre>
            </div>
          )}
        </Page>
      </AppsPageFrame>
    </AppHostContext.Provider>
  );
}

// The same app with no host at all, as a public share link and a card's look inside draw it.
function SeoAuditCoverScene() {
  return (
    <div className="max-w-3xl rounded-xl border border-border">
      <StoredArtifactRun artifact={{ ...AUDIT_ROW, id: "" }} className="px-4 py-5" />
    </div>
  );
}

// Planner (#962), the third app Duct ships, drawn as its own page draws it
// from the Apps fixtures' row, which holds the real source. The host is
// faked: `read_plans` answers with `answer`, or with `picked` once another
// plan is chosen in the menu (or refuses, or never answers). Its two host
// tools show under the app what they would have done: the request typed into
// Canvas, and the page that would have opened. That page's address comes from
// the real `openDuctTool`, so a scene shows what the product would do.
const PLANNER_APP = SOLO_APP.Planner;
const PLANNER_ROW = SOLO_APP_ROWS[PLANNER_APP.artifact_id];

function PlannerScene({ answer = PLANNER.week, picked = null, refusal = null, pickRefusal = null, never = false, chat = "" }) {
  const [did, setDid] = useState(null);
  const send = useMemo(() => {
    const host = async (_artifact, { name, arguments: args }) => {
      // The page tells Duct a host tool ran, and does not wait to hear back.
      if (name === "ask_duct" || name === "open_duct") return answered({ recorded: true });
      if (name !== "read_plans") return refused({ code: "not_declared", error: "not in this scene" });
      // Never answered: the host gives up after its own limit and the app says so.
      if (never) return new Promise(() => {});
      const other = args.plan && args.plan !== answer.plan?.id;
      if (other && pickRefusal) return later(refused(pickRefusal), 600);
      return later(refusal ? refused(refusal) : answered(other && picked ? picked : answer), 600);
    };
    const local = {
      // With the chat beside it the host's own ask_duct runs, and types there.
      ...(chat ? {} : {
        ask_duct: async ({ text }) => {
          setDid({ what: "what Canvas would open with, typed and not sent", text });
          return answered({ opened: true });
        },
      }),
      open_duct: openDuctTool({ open: (href) => setDid({ what: "the page Duct would open", text: href }) }),
    };
    return Object.assign(host, { local });
  }, [answer, picked, refusal, pickRefusal, never, chat]);
  return (
    <AppHostContext.Provider value={send}>
      <AppsPageFrame>
        <Page>
          <PageHeader
            back={{ href: "/apps", label: "Apps" }}
            title={PLANNER_APP.title}
            status={<AppAccessLine app={PLANNER_APP} members={1} className="text-sm" />}
            actions={<PinToggle compact title={PLANNER_APP.title} pinned onToggle={() => {}} />}
          />
          <StoredArtifactRun artifact={PLANNER_ROW} className="max-w-6xl" />
          {did && (
            <div className="mt-6 flex flex-col gap-2 rounded-xl border border-dashed border-border p-4" data-preview-note="">
              <p className="text-xs text-muted-foreground">Preview only: {did.what}</p>
              <pre className="text-sm whitespace-pre-wrap">{did.text}</pre>
            </div>
          )}
        </Page>
      </AppsPageFrame>
    </AppHostContext.Provider>
  );
}

// The same app with no host at all, as a public share link and a card's look inside draw it.
function PlannerCoverScene() {
  return (
    <div className="max-w-3xl rounded-xl border border-border">
      <StoredArtifactRun artifact={{ ...PLANNER_ROW, id: "" }} className="px-4 py-5" />
    </div>
  );
}

// Post studio (#963), the fourth app Duct ships, drawn as its own page draws it
// from the Apps fixtures' row, which holds the real source. The host is faked
// over `postsDesk`, a project's posts that change as they are answered, so a
// press here leads where it does in Duct: Skip and Take it back first raise
// the page's own question (answering "Don't allow" is only kept until the
// next press, because this host cannot see the answer), and Approve and
// schedule opens Duct's real publish dialog over a scheduler that is not
// there. Under the app is what the last press did outside it: the request
// typed into Canvas, the page that would have opened, or what the scheduler
// would have been handed. `refusal` refuses the reading, `later` every
// reading but the first, `skips` and `takes` that one press; `never` never answers.
//
// With `chat` the scene is the app's page with Duct's chat beside it (#981),
// held by the page's own `useChatBeside`, `AppBeside` and the host's own
// `ask_duct` and `stop_duct`. Only the conversation is played
// (`SceneAppChat`): a message sent there takes a few seconds, during which
// the lead draft says Duct is working on it, and then its words are shorter
// and the app reads again. `chat` is where it starts: "closed", "open" (an
// empty chat), "no-ai", "working" (a job that never ends, to look at) or
// "changed" (the job done).
const POST_STUDIO_APP = SOLO_APP["Post studio"];
const POST_STUDIO_ROW = SOLO_APP_ROWS[POST_STUDIO_APP.artifact_id];
// Two accounts for each channel the scheduler has, one of them linked to the project.
const SOLO_ACCOUNTS = [["instagram", "solobudget"], ["tiktok", "solobudget"], ["linkedin", "solo-budget"], ["youtube", "solobudget"], ["facebook", "Solo"], ["twitter", "solobudget"]]
  .map(([platform, username], i) => ({ id: 41 + i, platform, username, publisher: "postbridge", publisher_label: "PostBridge" }));

/** One of Solo's pictures as a PNG: its words on its ground, laid out as the design lays them. */
async function drawnPicture({ headline, line, ground, ink, ratio, cover }) {
  const width = 720;
  const height = Math.round(width / ratio);
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const pen = canvas.getContext("2d");
  pen.fillStyle = ground;
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = ink;
  const face = "Arial, Helvetica, sans-serif";
  // `[weight, size]`, smaller when one word would run off the side.
  const wrap = (words, [weight, size], x, y, leading) => {
    const setTo = (px) => { pen.font = `${weight} ${px}px ${face}`; };
    setTo(size);
    const longest = Math.max(...words.split(" ").map((word) => pen.measureText(word).width));
    setTo(Math.min(size, Math.floor((size * (width - 2 * x)) / longest)));
    const lines = words.split(" ").reduce((all, word) => {
      const next = `${all.at(-1)} ${word}`.trim();
      return pen.measureText(next).width > width - 2 * x && all.at(-1) ? [...all, word] : [...all.slice(0, -1), next];
    }, [""]);
    lines.forEach((each, i) => pen.fillText(each, x, y + i * leading));
    return y + lines.length * leading;
  };
  if (!headline) {
    // A photo: two shapes, enough to see how it is cropped.
    pen.globalAlpha = 0.35;
    pen.beginPath();
    pen.arc(width * 0.7, height * 0.3, width * 0.22, 0, 2 * Math.PI);
    pen.fill();
    pen.fillRect(0, height * 0.72, width, height * 0.28);
  } else if (ratio < 0.7) wrap(headline, ["bold", 78], 64, 132, 88);
  else {
    pen.font = `bold 40px ${face}`;
    pen.fillText("solo", 60, 96);
    const end = wrap(headline, ["bold", cover ? 81 : 66], 60, headline.length > 48 ? 320 : cover ? 410 : 350, cover ? 88 : 73);
    if (line) wrap(line, ["normal", 40], 60, end + 10, 56);
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob.arrayBuffer();
}

/** Solo's pictures drawn, and one real clip for every video: what `useAsset` is handed in these scenes. */
async function loadSoloAsset(id) {
  const uri = `duct://assets/${id}`;
  if (POST_ART[id]) return { id, uri, mimeType: "image/png", buffer: await drawnPicture(POST_ART[id]), title: POST_ART[id].headline, animated: false };
  const clip = await fetch(here("/art/preview-clip.mp4")).then((answer) => answer.arrayBuffer());
  return { id, uri, mimeType: "video/mp4", buffer: clip, title: "Clip", animated: false };
}

// A change to the app itself (#982): what she asked, the card Duct answers with, and what it says afterwards.
const SCENE_CHANGE = {
  asked: { role: "user", text: "Show views next to every post that went out, most viewed first." },
  what: ["The Went out list will be sorted by views, most viewed first.", "Each post’s views will stand beside it, ahead of its other numbers."],
  done: { role: "assistant", text: "Done. Went out now starts with your most viewed post, and each one shows its views first.\n\nIt is changed for you only. Undo the change, above the app, puts it back how it was." },
  kept: { role: "assistant", text: "Left as it is." },
};
const SCENE_CHANGE_CARD = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED, interrupt_id: "preview-change", why: WHY_CHANGES_APP, tool: "ChangeApp",
  title: "Post studio", made_by_duct: true, estimate_usd: 0.3, lines: SCENE_CHANGE.what,
};
const sceneAnswered = (approved) => ({ role: ChatRow.PAUSE_ANSWER, pause: SCENE_CHANGE_CARD, answers: { approved } });
// Her own version of the app, as the list would say it (`changedFrom`).
const sceneOwn = (state, extra = {}) => ({
  state, shown: state === "on" ? "own" : "", artifactId: "own", what: ["Went out is sorted by views, most viewed first.", "Each post’s views stand beside it."],
  at: new Date(Date.now() - 90_000).toISOString(), needs: [], refused: false, newer: false, broken: false, why: "", failed: [], ...extra,
});
const SCENE_OWN = {
  on: () => sceneOwn("on"),
  waiting: () => sceneOwn("waiting", { needs: ["data"] }),
  newer: () => sceneOwn("on", { newer: true }),
  back: () => sceneOwn("off"),
  broken: () => sceneOwn("off", { broken: true, why: "views is not defined", failed: ["Went out is sorted by views, most viewed first."] }),
};

const SCENE_CHAT = {
  asked: { role: "user", text: "Make the top draft shorter" },
  done: { role: "assistant", text: "Cut it from 53 words to 38, and the line about the full breakdown is gone.\n\nThe hashtags, the six slides and the time are as they were." },
  stopped: { role: "assistant", text: "Stopped. The draft is as it was." },
};
// How long the played job takes: long enough to read the draft's line and press Stop.
const SCENE_JOB_MS = 4000;

/**
 * Duct's chat beside an app with no session behind it. It reports to the page
 * what `AppChat` reports (`onSession`, `onTurnEnded`, `stopper`), so the page,
 * the split and the app behave as they do in Duct. `begin` is `chat` above;
 * `lead` the draft the job is about; `change()` what the job does to the desk.
 */
function SceneAppChat({ app, begin, lead, change, draft, onExample, onSession, onTurnEnded, onOwn, stopper }) {
  const [rows, setRows] = useState(() => ({
    working: [SCENE_CHAT.asked], changed: [SCENE_CHAT.asked, SCENE_CHAT.done],
    "change-card": [SCENE_CHANGE.asked], "change-making": [SCENE_CHANGE.asked, sceneAnswered(true)],
    "change-done": [SCENE_CHANGE.asked, sceneAnswered(true), SCENE_CHANGE.done],
  }[begin] || []));
  const [working, setWorking] = useState(begin === "working" || begin === "change-making");
  // The card that asks before the app is changed, and whether she said yes to it.
  const [card, setCard] = useState(begin === "change-card" ? SCENE_CHANGE_CARD : null);
  const [making, setMaking] = useState(begin === "change-making");
  const job = useRef(0);
  useEffect(() => () => clearTimeout(job.current), []);
  useEffect(() => {
    onSession?.({ conversationId: rows.length ? "preview" : "", working, needsYou: Boolean(card), post: working && !making ? lead : "", making: working && making });
  }, [onSession, rows.length, working, lead, card, making]);
  const answerCard = ({ approved }) => {
    setCard(null);
    setRows((was) => [...was, sceneAnswered(approved)]);
    if (!approved) return setRows((was) => [...was, SCENE_CHANGE.kept]);
    setWorking(true);
    setMaking(true);
    job.current = setTimeout(() => {
      onOwn?.();
      setMaking(false);
      end(SCENE_CHANGE.done);
    }, SCENE_JOB_MS);
    return undefined;
  };
  const end = (said) => {
    clearTimeout(job.current);
    setWorking(false);
    setRows((was) => [...was, said]);
    onTurnEnded?.();
  };
  const stop = () => end(SCENE_CHAT.stopped);
  useEffect(() => {
    if (!stopper) return undefined;
    stopper.current = async () => {
      if (!working) return false;
      stop();
      return true;
    };
    return () => { stopper.current = null; };
  });
  const send = (content) => {
    setRows((was) => [...was, { role: "user", text: wordsOf(content) }]);
    setWorking(true);
    job.current = setTimeout(() => {
      change();
      end(SCENE_CHAT.done);
    }, SCENE_JOB_MS);
  };
  return (
    <AgentChat
      title="Ask Duct"
      draftKey={`preview_app_chat:${begin}`}
      phase={card ? "questions" : working ? "chatting" : "ready"}
      messages={rows}
      pending={card}
      onAnswer={answerCard}
      draft={draft}
      isAgentTyping={working}
      onSendMessage={send}
      onStop={stop}
      inputDisabled={begin === "no-ai"}
      inputAttach={rows.length > 0}
      inputPlaceholder="Ask Duct…"
      inputAriaLabel="Message Duct"
      startingLabel={false}
      readyHint={<AppChatIntro app={app} ai={{ connected: begin !== "no-ai", name: "Claude" }} onExample={onExample} />}
    />
  );
}

function PostStudioScene({ posts = POSTS.waiting, refusal = null, later: laterRefusal = null, skips = null, takes = null, never = false, fill = false, chat = "", own: ownAtFirst = "" }) {
  const [did, setDid] = useState(null);
  // Her own version of the app (#982), as apps/[appId]/page.jsx holds it: `own` is how the scene opens.
  const [own, setOwn] = useState(() => SCENE_OWN[ownAtFirst]?.() || null);
  const [undone, setUndone] = useState(ownAtFirst === "back");
  const answerOwn = async (action) => {
    // Leaving a change that did not work is not an Undo she will want back (apps/[appId]/page.jsx).
    setUndone(action === VersionAction.UNDO && !own?.broken);
    setOwn(action === VersionAction.UNDO ? SCENE_OWN.back() : action === VersionAction.REFUSE ? sceneOwn("off", { refused: true }) : SCENE_OWN.on());
  };
  // No app id: whether the chat is open is the scene's, and is kept nowhere.
  const beside = useChatBeside("", POST_STUDIO_ROW.project_id);
  const { toggle } = beside;
  useEffect(() => {
    if (chat && chat !== "closed") toggle();
    // Once, as the scene opens: after that Ask Duct is hers to press.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const send = useMemo(() => {
    const desk = postsDesk(posts);
    const asked = new Set();
    let readings = 0;
    const attempt = (work) => {
      try {
        return answered(work());
      } catch (why) {
        return refused(why);
      }
    };
    const act = (question, refuses, work) => {
      if (refuses) return refused(refuses);
      if (asked.has(question.permission)) return attempt(work);
      asked.add(question.permission);
      return refused(question);
    };
    const host = async (_artifact, { name, arguments: args }) => {
      // The page tells Duct a host tool ran, and does not wait to hear back.
      if (name === "ask_duct" || name === "open_duct" || name === "publish_post" || name === "stop_duct") return answered({ recorded: true });
      if (name === "restore_words") return later(act(POST_REFUSALS.restoreConsent, null, () => desk.restore(args)), 400);
      if (name === "skip_draft") return later(act(POST_REFUSALS.skipConsent, skips, () => desk.skip(args)), 400);
      if (name === "take_back") return later(act(POST_REFUSALS.takeConsent, takes, () => desk.takeBack(args)), 400);
      if (name !== "read_posts") return refused({ code: "not_declared", error: "not in this scene" });
      // Never answered: the host gives up after its own limit and the app says so.
      if (never) return new Promise(() => {});
      readings += 1;
      const no = refusal || (readings > 1 && laterRefusal);
      return later(no ? refused(no) : answered(desk.read(args)), 600);
    };
    const local = {
      ask_duct: async ({ text }) => {
        setDid({ what: "what Canvas would open with, typed and not sent", text });
        return answered({ opened: true });
      },
      open_duct: openDuctTool({ open: (href) => setDid({ what: "the page Duct would open", text: href }), listApps: async () => ({ apps: SOLO_APPS }) }),
    };
    // What the publish dialog reads, and what pressing its button would have handed the scheduler.
    const stored = (reference) => {
      const post = desk.find(reference);
      if (!post) throw new Error("not found");
      return {
        id: post.post, project_id: POST_STUDIO_ROW.project_id, status: post.scheduler_said === undefined ? "draft" : "failed", topic: post.title,
        caption: post.words, hashtags: post.hashtags, platforms: post.channels, post_type: post.kind, slides: [], slide_count: post.slides_total,
      };
    };
    let opened = null;
    const publish = {
      getPost: async (reference) => {
        opened = desk.find(reference);
        return stored(reference);
      },
      // In the reader's own zone, as Duct answers it: the dialog shows the hour the app does.
      getBestSlot: async () => ({ ...opened.suggested, at: new Date(`${opened.suggested.day}T${opened.suggested.time}`).toISOString() }),
      api: {
        listSocialAccounts: async () => SOLO_ACCOUNTS,
        listLinkedAccounts: async () => SOLO_ACCOUNTS,
        getPost: async (reference) => stored(reference),
        publishPost: async (reference, { socialAccountIds, scheduledAt = "" }) => {
          const post = stored(reference);
          desk.publish(reference, scheduledAt);
          const accounts = SOLO_ACCOUNTS.filter((one) => socialAccountIds.includes(one.id)).map((one) => `${one.platform} @${one.username}`);
          setDid({ what: "what the scheduler would have been handed", text: `${post.topic}\n${accounts.join(", ")}\n${scheduledAt || "now"}` });
          return { ...post, status: scheduledAt ? "scheduled" : "posted", scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null };
        },
      },
    };
    return Object.assign(host, { local, publish, desk });
  }, [posts, refusal, laterRefusal, skips, takes, never, chat]);
  const lead = posts.waiting?.[0]?.post || "";
  const windowed = fill || Boolean(chat);
  const listed = { ...POST_STUDIO_APP, changed: own };
  const app = (
    <>
      <AppChangeLine line={changeLine(listed, { making: beside.session.making, undone })} app={listed} onAnswer={answerOwn} onFix={beside.type} className="mx-4 mt-3 mb-3 max-w-[70rem]" />
      <StoredArtifactRun artifact={POST_STUDIO_ROW} className="max-w-6xl" fill={windowed} />
      {did && (
        <div className="mt-6 flex flex-col gap-2 rounded-xl border border-dashed border-border p-4" data-preview-note="">
          <p className="text-xs text-muted-foreground">Preview only: {did.what}</p>
          <pre className="text-sm whitespace-pre-wrap">{did.text}</pre>
        </div>
      )}
    </>
  );
  return (
    <AssetBytesLoader.Provider value={loadSoloAsset}>
      <AppHostContext.Provider value={send}>
        <AppsPageFrame fill={windowed}>
          {/* As apps/[appId]/page.jsx draws it: with `fill` the page is a window and the app scrolls inside its frame. */}
          <Page className={windowed ? "min-h-0 flex-1" : undefined}>
            <PageHeader
              back={{ href: "/apps", label: "Apps" }}
              title={POST_STUDIO_APP.title}
              status={<AppAccessLine app={listed} members={1} className="text-sm" />}
              actions={
                <>
                  {chat && <AskDuctButton open={beside.open} onToggle={beside.toggle} />}
                  <PinToggle compact title={POST_STUDIO_APP.title} pinned onToggle={() => {}} />
                </>
              }
              stateListed={Boolean(chat)}
            />
            {chat ? (
              <AppBeside
                name={POST_STUDIO_APP.title}
                open={beside.open}
                bring={beside.bring}
                working={beside.session.working}
                chat={beside.opened && (
                  <SceneAppChat
                    app={POST_STUDIO_APP}
                    begin={chat}
                    lead={lead}
                    change={() => send.desk.change(lead, RULE_SHORTER)}
                    draft={beside.asked}
                    onExample={beside.type}
                    onSession={beside.setSession}
                    onTurnEnded={beside.turnEnded}
                    onOwn={() => setOwn(SCENE_OWN.on())}
                    stopper={beside.stopper}
                  />
                )}
              >
                <AppPageContext.Provider value={beside.forApp}>{app}</AppPageContext.Provider>
              </AppBeside>
            ) : app}
          </Page>
        </AppsPageFrame>
      </AppHostContext.Provider>
    </AssetBytesLoader.Provider>
  );
}

// The same app with no host at all, as a public share link and a card's look inside draw it.
function PostStudioCoverScene() {
  return (
    <div className="max-w-3xl rounded-xl border border-border">
      <StoredArtifactRun artifact={{ ...POST_STUDIO_ROW, id: "" }} className="px-4 py-5" />
    </div>
  );
}

function AppHostScene() {
  const send = useFakeAppHost();
  return (
    <AppHostContext.Provider value={send}>
      <StoredReportScene row={BUDGET_ROW} />
    </AppHostContext.Provider>
  );
}

// Report blocks added beyond Chart/BarList/Table/KpiStrip: Multi-series Chart,
// Funnel, Comparison, CategoryBar, and Tracker (45 daily ticks to test phone width).
const EXTENDED_TRACKER_DAYS = Array.from({ length: 45 }, (_, i) => {
  const day = `Nov ${i + 1}`;
  if (i === 14 || i === 15) return { label: day, status: "fail", detail: "Spend spike (+88%)" };
  if (i === 7 || i === 22 || i === 33) return { label: day, status: "warn", detail: "CPA above target" };
  if (i === 28) return { label: day, status: "off", detail: "Campaign paused" };
  return { label: day, status: "ok", detail: "Within CPA target" };
});

const EXTENDED_BLOCKS_ROW = {
  id: "6c1f5d1e-extended",
  group_id: "6c1f5d1e-extended-g",
  title: "Acquisition efficiency across channels",
  version: 1,
  content: "",
  content_type: "application/vnd.duct.artifact-run+json",
  meta: {
    artifact_id: "duct/artifacts/runtime",
    artifact_version: "1.1.0",
    schema: { type: "object" },
    layout: {
      version: "1.0",
      catalogId: "https://getduct.ai/catalogs/report/v1/catalog.json",
      components: [
        {
          id: "root",
          component: "Column",
          children: [
            "summary",
            "channel_cpa",
            "onboarding_funnel",
            "campaign_split",
            "spend_mix",
            "cpa_streak",
            "sources",
          ],
        },
        {
          id: "summary",
          component: "Summary",
          verdict: { "@path": "/verdict" },
          summary: { "@path": "/summary" },
          takeaway: { "@path": "/takeaway" },
          window: { "@path": "/window" },
        },
        {
          id: "channel_cpa",
          title: "Search CPA held steady while paid social climbed after Nov 14",
          component: "Chart",
          data: { "@path": "/channel_cpa/points" },
          series: { "@path": "/channel_cpa/series" },
          unit: { "@path": "/channel_cpa/unit" },
          highlight: { "@path": "/channel_cpa/highlight" },
          marks: { "@path": "/channel_cpa/marks" },
          note: { "@path": "/channel_cpa/note" },
          source: { "@path": "/channel_cpa/source" },
          spec: { mark: "line", encoding: { x: { field: "date", type: "temporal" }, y: { field: "value", type: "quantitative" } } },
          when: { "@path": "/channel_cpa/unit" },
        },
        {
          id: "onboarding_funnel",
          title: "Signup and activation funnel",
          component: "Funnel",
          items: { "@path": "/onboarding_funnel/items" },
          unit: { "@path": "/onboarding_funnel/unit" },
          highlight: { "@path": "/onboarding_funnel/highlight" },
          note: { "@path": "/onboarding_funnel/note" },
          source: { "@path": "/onboarding_funnel/source" },
          when: { "@path": "/onboarding_funnel/items" },
        },
        {
          id: "campaign_split",
          title: "Brand search vs Non-brand search",
          component: "Comparison",
          left: { "@path": "/campaign_split/left" },
          right: { "@path": "/campaign_split/right" },
          winner: { "@path": "/campaign_split/winner" },
          rows: { "@path": "/campaign_split/rows" },
          note: { "@path": "/campaign_split/note" },
          source: { "@path": "/campaign_split/source" },
          when: { "@path": "/campaign_split/rows" },
        },
        {
          id: "spend_mix",
          title: "Spend allocation by channel",
          component: "CategoryBar",
          items: { "@path": "/spend_mix/items" },
          unit: { "@path": "/spend_mix/unit" },
          highlight: { "@path": "/spend_mix/highlight" },
          note: { "@path": "/spend_mix/note" },
          source: { "@path": "/spend_mix/source" },
          when: { "@path": "/spend_mix/items" },
        },
        {
          id: "cpa_streak",
          title: "Daily CPA target status (45 days)",
          component: "Tracker",
          items: { "@path": "/cpa_streak/items" },
          summary: { "@path": "/cpa_streak/summary" },
          note: { "@path": "/cpa_streak/note" },
          source: { "@path": "/cpa_streak/source" },
          when: { "@path": "/cpa_streak/items" },
        },
        {
          id: "sources",
          component: "Sources",
          sources: { "@path": "/sources" },
          gaps: { "@path": "/could_not_check" },
          method: { "@path": "/method_note" },
          when: { "@path": "/sources" },
        },
      ],
    },
  },
  structured_json: {
    title: "Acquisition efficiency across channels",
    window: { from: "2026-10-18", to: "2026-12-01" },
    verdict: "Shift 30% of paid social spend into non-brand search before December.",
    summary: "Non-brand search stayed under $52 per trial while paid social rose 46% after the creative swap.",
    takeaway: "Non-brand search converts trials at half the cost of paid social.",
    channel_cpa: {
      unit: "$",
      series: [
        {
          label: "Non-brand search",
          points: [
            { date: "2026-11-01", value: 44 },
            { date: "2026-11-08", value: 46 },
            { date: "2026-11-15", value: 49 },
            { date: "2026-11-22", value: 51 },
            { date: "2026-11-29", value: 48 },
          ],
        },
        {
          label: "Paid social (video & carousels)",
          points: [
            { date: "2026-11-01", value: 68 },
            { date: "2026-11-08", value: 74 },
            { date: "2026-11-15", value: 96 },
            { date: "2026-11-22", value: 109 },
            { date: "2026-11-29", value: 104 },
          ],
        },
        {
          label: "Partner newsletter",
          points: [
            { date: "2026-11-01", value: 55 },
            { date: "2026-11-08", value: 58 },
            { date: "2026-11-15", value: 53 },
            { date: "2026-11-22", value: 54 },
            { date: "2026-11-29", value: 50 },
          ],
        },
      ],
      marks: [{ date: "2026-11-15", label: "Creative swap" }],
      note: "Weekly blended cost per started trial.",
      source: "Google Ads · Meta Ads",
    },
    onboarding_funnel: {
      unit: "users",
      highlight: "Trial started",
      items: [
        { label: "Landing page visitors (all campaigns)", value: 18420, sub: "Unique sessions" },
        { label: "Pricing & comparison page viewed on mobile or desktop", value: 6140 },
        { label: "Trial started", value: 921, sub: "Biggest drop from pricing" },
        { label: "First report exported", value: 488 },
      ],
      note: "Biggest drop is between pricing view and trial start.",
      source: "GA4",
    },
    campaign_split: {
      left: { label: "Brand search", badge: "Saturated", summary: "94% impression share, overlaps organic" },
      right: { label: "Non-brand search", badge: "Winner", summary: "Incremental net-new founders" },
      winner: "right",
      rows: [
        { label: "Spend", left: "$1,420", right: "$3,180", delta: "+$1,760", tone: "neutral" },
        { label: "Started trials", left: "34", right: "66", delta: "+94%", tone: "good" },
        { label: "Cost per trial", left: "$41.76", right: "$48.18", delta: "+$6.42", tone: "bad" },
        { label: "Net-new share", left: "18%", right: "84%", delta: "+66 pts", tone: "good" },
      ],
      source: "Google Ads · GA4",
    },
    spend_mix: {
      unit: "$",
      highlight: "Non-brand search",
      items: [
        { label: "Non-brand search", value: 3180 },
        { label: "Paid social — video & carousels", value: 2640 },
        { label: "Brand search", value: 1420 },
        { label: "Partner newsletter", value: 680, tone: "good" },
      ],
      source: "Google Ads · Meta Ads",
    },
    cpa_streak: {
      summary: "91.1% on track",
      items: EXTENDED_TRACKER_DAYS,
      source: "Google Ads",
    },
    sources: [{ id: "google_ads", status: "read", window: "Oct 18 to Dec 1" }],
    could_not_check: ["Creative view-through attribution beyond 7 days"],
  },
};

const COMBOBOX_APP_SOURCE = `import { useMemo, useState } from "react";
import { Badge, Card, CardContent, CardHeader, CardTitle, Combobox } from "duct/ui";
import { CategoryBar, Tracker } from "duct/blocks";

const CHANNELS = [
  { value: "google", label: "Google Non-Brand" },
  { value: "meta", label: "Meta Paid Social" },
  { value: "newsletter", label: "Partner Newsletter" },
  { value: "brand", label: "Google Brand Search" },
];

const METRICS = [
  { value: "spend", label: "Ad Spend ($)" },
  { value: "trials", label: "Started Trials" },
];

export default function App({ data }) {
  const [selectedChannels, setSelectedChannels] = useState(["google", "meta", "newsletter"]);
  const [metric, setMetric] = useState("spend");

  const filteredSpend = useMemo(
    () => (data.channel_rows || []).filter((r) => selectedChannels.includes(r.id)),
    [data.channel_rows, selectedChannels]
  );

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">Interactive explorer</Badge>
          <span className="text-xs text-muted-foreground">{selectedChannels.length} channels active</span>
        </div>
        <h1 className="text-2xl font-bold leading-tight">{data.verdict}</h1>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Channels (multi-select Combobox)</span>
          <Combobox
            multiple
            options={CHANNELS}
            value={selectedChannels}
            onValueChange={setSelectedChannels}
            placeholder="Pick channels…"
            searchPlaceholder="Filter channels…"
            aria-label="Filter channels"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Metric (single-select Combobox)</span>
          <Combobox
            options={METRICS}
            value={metric}
            onValueChange={setMetric}
            placeholder="Pick metric…"
            searchPlaceholder="Search metrics…"
            aria-label="Select metric"
          />
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{metric === "spend" ? "Spend split across selected channels" : "Trials across selected channels"}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <CategoryBar
            rows={filteredSpend}
            label="label"
            value={metric}
            format={metric === "spend" ? "currency:USD" : "number"}
          />
          <Tracker
            title="14-day channel pacing status"
            rows={data.tracker_rows || []}
          />
        </CardContent>
      </Card>
    </main>
  );
}
`;

const COMBOBOX_APP_ROW = {
  ...BUDGET_ROW,
  id: "5b1f7e2a-combobox",
  group_id: "5b1f7e2a-combobox-g",
  title: "Channel explorer with Combobox & blocks",
  meta: {
    artifact_id: "duct/artifacts/runtime",
    artifact_version: "1.1.0",
    layout: null,
    schema: { type: "object" },
    app: { entry: "App.jsx", files: { "App.jsx": COMBOBOX_APP_SOURCE } },
    manifest: {
      ...BUDGET_ROW.meta.manifest,
      title: "Channel explorer with Combobox & blocks",
      capabilities: { tools: [], entities: [], sources: ["Google Ads", "Meta Ads"] },
    },
  },
  structured_json: {
    title: "Channel explorer with Combobox & blocks",
    window: { from: "2026-11-01", to: "2026-11-30" },
    verdict: "Compare spend mix and daily pacing across selected acquisition channels",
    channel_rows: [
      { id: "google", label: "Google Non-Brand", spend: 3180, trials: 66 },
      { id: "meta", label: "Meta Paid Social", spend: 2640, trials: 25 },
      { id: "newsletter", label: "Partner Newsletter", spend: 680, trials: 14 },
      { id: "brand", label: "Google Brand Search", spend: 1420, trials: 34 },
    ],
    tracker_rows: Array.from({ length: 14 }, (_, i) => ({
      label: `Nov ${i + 15}`,
      status: i === 6 ? "fail" : i === 3 || i === 10 ? "warn" : "ok",
      detail: i === 6 ? "CPA spike" : "Within range",
    })),
  },
};

function StoredReportScene({ row }) {
  const brief = { title: row.title, version: row.version, format: "run", content: "", row };
  return (
    <div className="@container flex flex-col overflow-hidden rounded-xl border border-border" data-export-scope="">
      <ArtifactPaneHeader pane="brief" onPane={() => {}} title={brief.title} status={`v${brief.version}`} exporting={brief} />
      <BriefPane brief={brief} projectId="preview" schedule={null} />
    </div>
  );
}

function qaBrief(row) {
  const stored = frameFormat(row);
  const content = row.content || "";
  const format = stored === FrameFormat.RUN ? "run" : stored === FrameFormat.HTML ? "html" : sniffFormat(content);
  return { title: row.title || "", version: row.version || 1, format, content: format === "run" ? "" : content, row };
}

const DOC_TEXT = `# Return on ads is up. Signups are down. One campaign explains both.

Return on ad spend is up 14% this week, and signups fell 9%. Both are true. The campaign behind the rise, PMax Freelancers, brings in Android users, and most of them leave within a week.

## Who stayed

| Source | Signups | Cost each | Here after a week |
| --- | ---: | ---: | ---: |
| PMax Freelancers | 94 | €19.40 | 11% |
| Brand search | 128 | €8.70 | 46% |
| Organic search | 203 | | 52% |

## What to do this week

1. Pause **PMax Freelancers**. It costs €19.40 a signup against a €12 target.
2. Keep [brand search](https://ads.google.com) on at €8.70.
3. Leave the Legacy brand campaign alone, as you asked in August.

- [x] Read the campaign report
- [ ] Tell the freelancer

\`\`\`mermaid
graph LR
  A[Ad] --> B[Signup]
  B --> C[Stays a week]
\`\`\`
`;
const DOC_QUOTE = "The campaign behind the rise, PMax Freelancers, brings in Android users, and most of them leave within a week.";
const DOC_THREAD = {
  id: "pin-doc", resolved: false, waiting: false,
  pin: { thread_id: "pin-doc", artifact_id: "g", block: "text", label: "the words they picked", quote: DOC_QUOTE },
  messages: [
    { role: "user", text: "Did they leave because of the new sign-up form?" },
    { role: "assistant", text: "Partly. Clarity shows rage clicks on it, on Android only. I added that line." },
  ],
};

/** The pane as it is beside a chat. `beaten` has Duct write a version first,
 *  so the first save meets it; `broken` is text the editor cannot model. */
function DocEditorScene({ beaten = false, broken = false, documents = false }) {
  const tries = useRef(0);
  const [saving, setSaving] = useState(SaveState.IDLE);
  const [said, setSaid] = useState("");
  const [doc] = useState(() => ({ id: "v2", groupId: "g", version: 2, title: "Signups brief, 8 to 14 Sep", content: `---\ntitle: x\n---\n${broken ? "# A page\n\n<Widget {...\n" : DOC_TEXT}` }));
  const [threads, setThreads] = useState([DOC_THREAD]);
  const revise = async () => {
    tries.current += 1;
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (beaten && tries.current === 1) throw Object.assign(new Error("newer"), { status: 409 });
    return { id: `v-${tries.current}`, group_id: "g", version: beaten ? 4 : 3, title: doc.title };
  };
  const versions = [
    { version: 1, at: "2026-12-14T09:00:00Z" }, { version: 2, at: "2026-12-17T09:00:00Z" },
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="@container flex h-[48rem] flex-col overflow-hidden rounded-xl border border-border">
        <ArtifactPaneHeader pane="brief" onPane={() => {}} board title={doc.title} saving={saving} versions={versions} onSelect={() => {}} docCount={3} onShowGallery={() => {}} />
        <div className="@container min-h-0 flex-1 overflow-y-auto bg-card">
          <div className="mx-auto flex min-h-full max-w-3xl flex-col *:flex-1">
            <DocEditor
              doc={doc}
              projectId="preview"
              revise={revise}
              newest={async () => ({ id: "v3", version: 3 })}
              onState={setSaving}
              onNewer={() => setSaid("Shows version 3")}
              onAsk={documents ? () => setSaid("Opens a chat about it") : undefined}
              remember={documents ? (words) => setSaid(`Remembers “${words}”`) : undefined}
              comments={documents ? null : {
                threads,
                onSend: (text, pin) => setThreads((all) => [...all.filter((th) => th.id !== pin.thread_id), { id: pin.thread_id, pin, messages: [...(all.find((th) => th.id === pin.thread_id)?.messages || []), { role: "user", text }], waiting: true }]),
                onResolve: (pin) => setThreads((all) => all.filter((th) => th.id !== pin.thread_id)),
              }}
            />
          </div>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">{said}</p>
    </div>
  );
}

function QaArtifactScene() {
  // Read after mount: the server renders this frame too, and has no window.
  const [row, setRow] = useState(null);
  useEffect(() => setRow(window.__qaArtifact || QA_FIXTURE_ROW), []);
  if (!row) return null;
  const brief = qaBrief(row);
  return (
    <div data-qa-artifact={brief.format} className="@container flex flex-col overflow-hidden rounded-xl border border-border">
      <ArtifactPaneHeader pane="brief" onPane={() => {}} title={brief.title} status={`v${brief.version}`} />
      <div data-qa-document style={brief.format === "html" ? { height: "var(--qa-height, 44rem)" } : undefined}>
        {/* `schedule={null}` is "none yet", so the bar a designed report
            carries is drawn and nothing is asked of a server. */}
        <BriefPane brief={brief} projectId="qa" schedule={null} />
      </div>
    </div>
  );
}

// The canvas (/canvas): a session's documents as frames, its sessions as tabs.
// Fixtures stand in for the three fetches: the document list, each frame's
// bytes and the conversation list.
const CANVAS_DOCS = [
  // `kind` is what makes a frame shareable (lib/shareLinks.js `canShare`), so its Share tool shows here.
  { id: DESIGNED_ROW.id, group_id: DESIGNED_ROW.group_id, kind: "custom-report", title: DESIGNED_ROW.title, version: 2, has_content: false, content_type: "application/vnd.duct.artifact-run+json", created_at: "2026-12-05T09:10:00Z" },
  { id: "canvas-brief", group_id: "canvas-brief-g", title: "Why trials fell in November", version: 1, has_content: true, content_type: "text/markdown", created_at: "2026-12-05T08:40:00Z" },
];
// A report on the board while it is written: one canvas job's stream
// (lib/__fixtures__/report-draft.json), folded as far as `upTo` draft frames,
// and the row it is stored as once its repair lands.
const DRAFT_EVENTS = REPORT_DRAFT.filter((e) => e.kind === "draft");
const DRAFT_STORED_ROW = { ...REPORT_DRAFT_STORED.row, content: "" };
const DRAFT_STORED_DOC = {
  id: DRAFT_STORED_ROW.id, group_id: DRAFT_STORED_ROW.group_id, title: DRAFT_STORED_ROW.title, version: 1, has_content: false,
  content_type: DRAFT_STORED_ROW.content_type, created_at: "2026-12-12T09:20:00Z",
};
const draftAt = (upTo) => DRAFT_EVENTS.slice(0, upTo).reduce(foldDraft, null);
// An app being built: its run's figures have arrived, its files are on their way.
const APP_DRAFT = foldDraft(null, {
  activity_id: "app-1", status: "running", meta: { whole: false, draft: {
    title: "Search terms to explore",
    run: {
      verdict: "Eighteen terms on page two: filter by how often they show",
      window: { from: "2026-11-14", to: "2026-12-11" },
      page_two: { terms: 18, impressions: 41200, clicks: 96 },
      queries: Array.from({ length: 23 }, (_, i) => ({ query: `term ${i + 1}`, impressions: 900 + i * 37 })),
    },
    app: { entry: "App.jsx", files: { "App.jsx": "import { useState } from \"react\";\nexport default function App({ data }) {\n  const [band" } },
  } },
});

const CANVAS_CONVERSATIONS = [
  { id: "cv-1", title: "When to stop Google Ads", status: "active", run_status: "running", last_active_at: "2026-12-05T09:12:00Z" },
  { id: "cv-2", title: "Why trials fell in November", status: "active", run_status: "paused", last_active_at: "2026-12-05T08:41:00Z" },
  { id: "cv-3", title: "Which landing pages earn their traffic", status: "active", run_status: "completed", last_active_at: "2026-12-03T15:00:00Z" },
  { id: "cv-4", title: "A longer session title that has to give way to the status beside it", status: "active", run_status: "completed", last_active_at: "2026-11-28T11:00:00Z" },
];
// What is on each, by conversation: `cv-4` has nothing on it yet.
const CANVAS_ART = { "cv-1": ["report", "app", "doc"], "cv-2": ["report"], "cv-3": ["page", "page", "table", "slide", "video"] };
const CANVAS_TABS = {
  tabs: [
    { key: "t1", conversationId: "cv-1", prompt: "" },
    { key: "t2", conversationId: "cv-2", prompt: "" },
    { key: "t3", conversationId: "", prompt: "Which landing pages earn their traffic and which only look busy?" },
    { key: "t4", conversationId: "", prompt: "" },
  ],
  active: "t1",
};

// Pictures and clips by id, and one nobody can load any more.
const canvasMedia = (n, url, mime_type, params) => ({ id: `0b7e6c1a-1111-4222-8333-44445555666${n}`, url, mime_type, params });
const CANVAS_MEDIA = [
  canvasMedia(1, "/art/mosaic/otium.webp", "image/webp", { title: "The studio on a slow morning", aspect_ratio: "1:1" }),
  canvasMedia(2, "/art/preview-clip.mp4", "video/mp4", { title: "Kettle coming to the boil", aspect_ratio: "9:16", duration_seconds: 3 }),
];
const loadCanvasAsset = async (id) => {
  const found = CANVAS_MEDIA.find((m) => m.id === id);
  if (!found) throw new Error("not found");
  return fromHere(found);
};
// A stored address is relative to the API; the preview's files are the app's.
const fromHere = (made) => ({ ...made, url: `${window.location.origin}${made.url}` });
const MEDIA_SECTION = { type: ["object", "null"], required: ["items"], additionalProperties: false, properties: { items: { type: "array" }, note: { type: "string" } } };
const MEDIA_ROW = {
  ...DESIGNED_ROW,
  id: "canvas-media-report",
  structured_json: {
    ...DESIGNED_FIXTURE.run,
    look: { items: [{ asset: CANVAS_MEDIA[0].id, caption: "What the ad shows now" }, { asset: CANVAS_MEDIA[1].id, caption: "The clip to try next" }], note: "Both were generated." },
  },
  meta: {
    ...DESIGNED_FIXTURE.meta,
    schema: { ...DESIGNED_FIXTURE.meta.schema, properties: { ...DESIGNED_FIXTURE.meta.schema.properties, look: MEDIA_SECTION } },
    layout: {
      ...DESIGNED_FIXTURE.meta.layout,
      components: [
        { id: "root", component: "Column", children: ["summary", "look"] },
        ...DESIGNED_FIXTURE.meta.layout.components.filter((c) => c.id === "summary"),
        { id: "look", component: "Media", title: "What people see", items: { "@path": "/look/items" }, note: { "@path": "/look/note" } },
      ],
    },
  },
};
const MEDIA_BRIEF = `# A picture in a brief

The shot we agreed on, for the top of the landing page.

![The studio on a slow morning](duct://assets/${CANVAS_MEDIA[0].id})

One that was deleted since, and one at an address Duct does not hold:

![Gone](duct://assets/0b7e6c1a-1111-4222-8333-444455556669)

![A chart on another site](https://example.com/chart.png)
`;

async function loadCanvasFrame(doc) {
  if (doc.id === DESIGNED_ROW.id) return { format: "run", row: DESIGNED_ROW };
  if (doc.id === DRAFT_STORED_ROW.id) return { format: "run", row: DRAFT_STORED_ROW };
  if (doc.id === MEDIA_ROW.id) return { format: "run", row: MEDIA_ROW };
  if (doc.id === "canvas-media-brief") return { format: "markdown", content: MEDIA_BRIEF };
  return { format: "markdown", content: BRIEF_MARKDOWN };
}

// Pieces the agent designed (lib/artboards.js), as stored: a landing page, a
// three-slide deck and a phone screen, beside a report.
const PIECE_ROWS = [DESIGNED_PIECE.row, DESIGNED_PIECE.deck, DESIGNED_PIECE.phone];
const PIECE_DOCS = [CANVAS_DOCS[0], ...PIECE_ROWS.map((row, i) => ({ ...row, has_content: false, created_at: `2026-12-16T10:0${i}:00Z` }))];
const HARD_PIECE = {
  ...DESIGNED_PIECE.row, id: "hard-piece", title: "Hard to photograph",
  meta: { ...DESIGNED_PIECE.row.meta, page: HARD_PAGE.page },
};
const LOOKED_AT = { page: DESIGNED_PIECE.row, deck: DESIGNED_PIECE.deck, phone: DESIGNED_PIECE.phone, app: { ...REACT_APP.row, meta: { ...REACT_APP.row.meta, artboard: "desktop" } }, hard: HARD_PIECE, broken: { ...HARD_PIECE, meta: { ...HARD_PIECE.meta, page: '<!doctype html><html><body><h1>Half</h1><script>nothing.here()</script></body></html>' } } };

/** A piece as the agent is shown it (lib/pieceCamera.js), taken in this browser. */
function PieceLookScene({ piece }) {
  const [look, setLook] = useState(null);
  useEffect(() => {
    let live = true;
    photographPiece(LOOKED_AT[piece]).catch((error) => ({ pictures: [], problem: error.message })).then((taken) => live && setLook(taken));
    return () => {
      live = false;
    };
  }, [piece]);
  if (!look) return <Skeleton className="h-96 w-full" />;
  return (
    <div data-look={piece} data-pictures={look.pictures.length} data-drawn={look.drawn} data-whole={look.whole} data-problem={look.problem} className="flex flex-col gap-4">
      {look.problem && <p className="text-sm">{look.problem}</p>}
      {look.pictures.map((picture, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i} src={`data:image/jpeg;base64,${picture}`} alt={`Picture ${i + 1} of ${look.pictures.length}`} className="w-full max-w-4xl border border-border" />
      ))}
    </div>
  );
}
const loadPiece = async (doc) => {
  const row = PIECE_ROWS.find((r) => r.id === doc.id);
  return row ? { format: "run", row } : loadCanvasFrame(doc);
};

// Files on the board (lib/filePreview.js): what a person attached and what
// the agent wrote, each a row of kind `file` whose bytes come from here.
const fileDoc = (n, filename, content_type, size_bytes, created_at) => ({
  id: `canvas-file-${n}`, group_id: `canvas-file-${n}-g`, kind: "file", title: filename, filename, content_type,
  size_bytes, version: 1, has_content: true, created_at,
});
const CHANNELS = ["Google Ads", "Meta", "LinkedIn", "Newsletter", "Organic search"];
const FILE_CSV = [
  "date,campaign,channel,spend,clicks,signups",
  ...Array.from({ length: 2400 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 10, 1) + (i % 30) * 864e5).toISOString().slice(0, 10);
    const campaign = i % 7 === 0 ? '"Black Friday, early access"' : `Always-on ${1 + (i % 4)}`;
    return [day, campaign, CHANNELS[i % 5], (12 + ((i * 37) % 400) + (i % 3) / 4).toFixed(2), 40 + ((i * 13) % 900), i % 11].join(",");
  }),
].join("\n");
const FILE_JSON = JSON.stringify({
  property: "acme.studio", window: { from: "2026-11-01", to: "2026-11-30" },
  pages: [
    { path: "/pricing", sessions: 4120, conversion_rate: 0.062, sources: { organic: 2210, paid: 1410, referral: 500 } },
    { path: "/blog/launch-checklist", sessions: 2980, conversion_rate: 0.011, sources: { organic: 2770, paid: 0, referral: 210 } },
    { path: "/", sessions: 8800, conversion_rate: 0.024, sources: { organic: 5100, paid: 2900, referral: 800 } },
  ],
  notes: null,
}, null, 2);
const FILE_DOCS = [
  fileDoc(1, "november-spend.csv", "text/csv", FILE_CSV.length, "2026-12-12T09:00:00Z"),
  fileDoc(2, "Q3 board pack.pdf", "application/pdf", 1337, "2026-12-12T09:01:00Z"),
  fileDoc(3, "studio-morning.webp", "image/webp", 98304, "2026-12-12T09:02:00Z"),
  fileDoc(4, "ga4-pages.json", "application/json", FILE_JSON.length, "2026-12-12T09:03:00Z"),
  fileDoc(5, "Q4 forecast.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 2_457_600, "2026-12-12T09:04:00Z"),
];

async function loadFileFrame(doc) {
  if (doc.kind !== "file") return loadCanvasFrame(doc);
  const fetched = async (path, type) => new Blob([await (await fetch(path)).arrayBuffer()], { type });
  const blob = {
    "canvas-file-1": () => new Blob([FILE_CSV], { type: "text/csv" }),
    "canvas-file-2": () => fetched("/art/preview-board-pack.pdf", "application/pdf"),
    "canvas-file-3": () => fetched("/art/mosaic/otium.webp", "image/webp"),
    "canvas-file-4": () => new Blob([FILE_JSON], { type: "application/json" }),
  }[doc.id];
  return { format: FrameFormat.FILE, file: await fileFrame(doc, blob ? await blob() : null) };
}

function CanvasBoardScene({ docs = CANVAS_DOCS, writing = "", draft = null, loading = false, planStatus = "", posts = [], media = [], videos = [], openVideo, conversationId = "", tall = false, loadFrame = loadCanvasFrame, layoutStore = null, onSendMessage = NO_SEND, idle = true }) {
  const plan = useMemo(() => (planStatus ? planPayload({ scenario: "fresh", status: planStatus }) : null), [planStatus]);
  const [rows, setRows] = useState([]);
  const threads = useMemo(() => pinThreads(rows).filter((th) => !th.resolved), [rows]);
  const onSend = useCallback((text, pin) => {
    setRows((r) => [...r, { role: "user", text, pin }]);
    setTimeout(() => setRows((r) => [...r, { role: "assistant", text: `Revising ${pin.label}: version 3 is on its way.` }]), 1500);
  }, []);
  const onResolve = useCallback((pin) => setRows((r) => markResolved(r, pin.thread_id)), []);
  return (
    <div className={`@container overflow-hidden rounded-xl border border-border ${tall ? "h-[calc(100dvh-2rem)] min-h-[32rem]" : "h-[46rem]"}`}>
      <CanvasBoard
        conversationId={conversationId}
        layoutStore={layoutStore}
        docs={docs}
        writing={writing}
        draft={draft}
        loading={loading}
        pins={{ threads, onSend, onResolve, disabled: false }}
        loadFrame={loadFrame}
        onOpen={() => {}}
        plan={plan}
        sessionId="preview"
        onSendMessage={onSendMessage}
        posts={posts}
        media={media}
        videos={videos}
        openVideo={openVideo}
        idle={idle}
      />
    </div>
  );
}
const NO_SEND = () => {};

// The SEO audit run as a skill on the canvas: the row the audit's own adapter
// stores for the chat (backend agents/audit/v1/canvas.py), listed with its
// type and drawn from `structured_json.structured_data`.
const AUDIT_FRAME_ROW = {
  id: "canvas-audit", group_id: "canvas-audit-g", agent_type: "insights", kind: "report", version: 1,
  content_type: "application/vnd.duct.report+json", title: "SEO audit — solobudget.app",
  structured_json: { structured_data: STORY_AUDIT },
};
const AUDIT_FRAME_DOCS = [
  { id: AUDIT_FRAME_ROW.id, group_id: AUDIT_FRAME_ROW.group_id, agent_type: "insights", kind: "report", title: AUDIT_FRAME_ROW.title, version: 1, has_content: false, content_type: AUDIT_FRAME_ROW.content_type, created_at: "2026-12-05T09:30:00Z" },
  CANVAS_DOCS[1],
];
const loadAuditFrame = async (doc) => (doc.id === AUDIT_FRAME_ROW.id ? { format: FrameFormat.AUDIT, row: AUDIT_FRAME_ROW } : loadCanvasFrame(doc));
// How long the canned agent "works" on a fix before the buttons come back.
const AUDIT_FIX_MS = 2500;

/** The board with an audit on it. A fix pressed is a message to the chat: the
 *  line above the board is that message, and the buttons wait as they do
 *  while the agent answers. */
function CanvasAuditScene() {
  const [sent, setSent] = useState("");
  const [idle, setIdle] = useState(true);
  const send = useCallback((text) => {
    setSent(text);
    setIdle(false);
    setTimeout(() => setIdle(true), AUDIT_FIX_MS);
  }, []);
  return (
    <div className="flex flex-col gap-2">
      {/* Above the board, which is as tall as the window. */}
      <p data-sent-to-chat className="text-xs text-muted-foreground">
        {sent ? `Sent to the chat: ${sent}` : "Press Draft the fix on a card: what the chat is sent shows here."}
      </p>
      <CanvasBoardScene docs={AUDIT_FRAME_DOCS} loadFrame={loadAuditFrame} conversationId="preview-audit" onSendMessage={send} idle={idle} tall />
    </div>
  );
}

// The chat beside a board of six frames: pressing a frame's name in the reply
// brings it up (workspace/FrameLink.jsx).
const LINKED = [
  ["Why trials fell in November", "0a000000-0000-4000-8000-000000000001"],
  ["What does a sign-up cost in each campaign?", "0a000000-0000-4000-8000-000000000002"],
  ["Is the invoice template worth more work?", "0a000000-0000-4000-8000-000000000003"],
  ["Should we keep paying for Performance Max?", "0a000000-0000-4000-8000-000000000004"],
  ["Why did the blog bring fewer visits?", "0a000000-0000-4000-8000-000000000005"],
  ["Next month's ad budget", "0a000000-0000-4000-8000-000000000006"],
];
const LINKED_DOCS = LINKED.map(([title, id], i) => ({
  ...CANVAS_DOCS[i % 2 ? 0 : 1], id: i % 2 ? DESIGNED_ROW.id : `canvas-linked-${i}`, group_id: id, title, version: 1, created_at: `2026-12-05T0${i + 1}:00:00Z`,
}));
// The same six as one job left them: the budget rests on two of the reports,
// and one question stands alone.
const RESTS_ON = { 1: [0], 3: [1], 4: [0], 5: [1, 3] };
const FAMILY_DOCS = LINKED_DOCS.map((doc, i) => ({ ...doc, builds_on: (RESTS_ON[i] || []).map((n) => LINKED[n][1]) }));
/** The last frame lands a moment after the rest, beside what it builds on. */
function CanvasFamilyScene() {
  const [docs, setDocs] = useState(() => FAMILY_DOCS.slice(0, -1));
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="outline" className="self-start" disabled={docs.length === FAMILY_DOCS.length} onClick={() => setDocs(FAMILY_DOCS)}>
        Add next month’s budget
      </Button>
      <CanvasBoardScene docs={docs} tall />
    </div>
  );
}
const LINKED_CHAT = [
  { role: ChatRow.USER, text: "Where does next month's ad budget come from?" },
  { role: ChatRow.ASSISTANT, text: `Brand search stays at what it spends now, **€1,115**, and Performance Max gets **€60 a day**. The cap was decided in [${LINKED[3][0]}](duct://frames/${LINKED[3][1]}): a sign-up from it costs €19.55, over your €12 target.\n\nThe sum itself is in [${LINKED[5][0]}](duct://frames/${LINKED[5][1]}).` },
];

function CanvasFrameLinksScene() {
  const [look, setLook] = useState({ key: "", n: 0 });
  const show = useCallback((id) => setLook((was) => ({ key: frameKeyOf(LINKED_DOCS, id), n: was.n + 1 })), []);
  const looked = useCallback(() => setLook((was) => ({ ...was, key: "" })), []);
  return (
    <ShowFrameProvider value={show}>
      <div className="h-[calc(100dvh-2rem)] min-h-[32rem] overflow-hidden rounded-xl border border-border">
        <SplitWorkspace
          left={<div className="h-full overflow-y-auto p-4"><TranscriptRows messages={LINKED_CHAT} /></div>}
          right={
            <CanvasBoard docs={LINKED_DOCS} loadFrame={loadCanvasFrame} onOpen={() => {}} look={look} onLooked={looked} idle />
          }
          storageKey="preview_frame_links"
          initialSplit={36}
          rightLabel="Canvas"
          rightStatus="ready"
          bringRight={look.n}
        />
      </div>
    </ShowFrameProvider>
  );
}

// Comments on the board itself: a thread on two frames with its answer, and one
// on an empty spot. Sending one answers it, and one that asks for something new
// gets a frame, which lands on the spot (or beside the frames it is on).
const onBoard = (board) => ({ dx: undefined, dy: undefined, w: 0, h: 0, frames: [], around: [], ...board });
const BOARD_COMMENTS = [
  {
    role: ChatRow.USER, text: "Combine these two into one page for the board meeting.",
    pin: { thread_id: "bc-1", artifact_id: "", block: "", label: `${LINKED[0][0]} and ${LINKED[1][0]}`, board: onBoard({ x: 640, y: 0, dx: 640, dy: 0, frames: LINKED.slice(0, 2).map(([title, id]) => ({ id, kind: "run", title })) }) },
  },
  { role: ChatRow.ASSISTANT, text: `Done: [${LINKED[5][0]}](duct://frames/${LINKED[5][1]}) has both, the cause first and what a sign-up costs under it. The two you marked are unchanged.` },
];

function CanvasCommentsScene() {
  const [rows, setRows] = useState(BOARD_COMMENTS);
  const [docs, setDocs] = useState(LINKED_DOCS);
  const [idle, setIdle] = useState(true);
  const threads = useMemo(() => pinThreads(rows).filter((th) => !th.resolved), [rows]);
  const onSend = useCallback((text, pin) => {
    setRows((was) => [...was, { role: "user", text, pin }]);
    setIdle(false);
    setTimeout(() => {
      if (pin.board) setDocs((was) => [...was, { ...CANVAS_DOCS[1], id: `canvas-made-${was.length}`, group_id: `canvas-made-${was.length}`, title: `Made for: ${text.slice(0, 40)}`, created_at: new Date().toISOString() }]);
      setRows((was) => [...was, { role: "assistant", text: `It is on the board now, made for your comment on ${pin.label}.` }]);
    }, 1500);
    setTimeout(() => setIdle(true), 2000);
  }, []);
  const onResolve = useCallback((pin) => setRows((was) => markResolved(was, pin.thread_id)), []);
  return (
    <div className="@container h-[calc(100dvh-2rem)] min-h-[32rem] overflow-hidden rounded-xl border border-border">
      <CanvasBoard docs={docs} pins={{ threads, onSend, onResolve, disabled: false }} loadFrame={loadCanvasFrame} onOpen={() => {}} idle={idle} />
    </div>
  );
}

/** The stream replayed: a frame lands at its verdict, the page grows, it is
 *  refused and repaired, and the stored report takes its place. Starts again
 *  a few seconds after it lands. */
function CanvasDraftStreamScene() {
  const [step, setStep] = useState(1);
  const done = step > DRAFT_EVENTS.length;
  useEffect(() => {
    const timer = setTimeout(() => setStep((n) => (n > DRAFT_EVENTS.length ? 1 : n + 1)), done ? 4000 : 1400);
    return () => clearTimeout(timer);
  }, [step, done]);
  const draft = draftAt(Math.min(step, DRAFT_EVENTS.length));
  return <CanvasBoardScene docs={done ? [CANVAS_DOCS[1], DRAFT_STORED_DOC] : [CANVAS_DOCS[1]]} draft={draft} conversationId="preview-draft-stream" tall />;
}

function CanvasMediaScene() {
  // After mount: the frame is rendered on the server first, with no origin.
  const [media, setMedia] = useState([]);
  useEffect(() => setMedia(CANVAS_MEDIA.map(fromHere)), []);
  return (
    <AssetLoader.Provider value={loadCanvasAsset}>
      <CanvasBoardScene
        media={media}
        docs={[
          { ...CANVAS_DOCS[0], id: MEDIA_ROW.id, group_id: "canvas-media-report-g" },
          { ...CANVAS_DOCS[1], id: "canvas-media-brief", group_id: "canvas-media-brief-g", title: "A picture in a brief" },
        ]}
      />
    </AssetLoader.Provider>
  );
}

const HYDRATE_GIF_ID    = "0b7e6c1a-2222-4222-8333-444455556661";
const HYDRATE_SVG_ID    = "0b7e6c1a-2222-4222-8333-444455556662";
const HYDRATE_WAV_ID    = "0b7e6c1a-2222-4222-8333-444455556663";
const HYDRATE_MP4_ID    = "0b7e6c1a-2222-4222-8333-444455556664";
const HYDRATE_POSTER_ID = "0b7e6c1a-2222-4222-8333-444455556665";
const HYDRATE_FONT_ID   = "0b7e6c1a-2222-4222-8333-444455556666";

const SAMPLE_INLINE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 64" width="240" height="64"><rect width="240" height="64" rx="10" fill="rgb(31,28,25)"/><circle cx="32" cy="32" r="14" fill="rgb(235,94,40)"/><rect x="58" y="20" width="112" height="10" rx="5" fill="rgb(247,244,239)"/><rect x="58" y="36" width="76" height="8" rx="4" fill="rgb(180,171,160)"/></svg>`;

function b64ToBuffer(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function previewCarouselFontBuffer() {
  const page = String(ARTIFACTS["duct/artifacts/carousel"]?.page || "");
  const m = /data:font\/woff2;base64,([^")]+)/.exec(page);
  return m ? b64ToBuffer(m[1]) : new Uint8Array(0).buffer;
}

function previewAnimatedGifBuffer() {
  // Valid 24x24 2-frame looping GIF89a (NETSCAPE2.0) alternating warm orange and charcoal frames
  // encoded with uncompressed Clear-code blocks so every browser decodes a crisp visual tile.
  const w = 24, h = 24;
  const encodeBlock = (colorIndex) => {
    const out = [2]; // LZW min code size = 2
    const total = w * h;
    for (let i = 0; i < total; i += 64) {
      const chunk = Math.min(64, total - i);
      out.push(chunk + 1, 0x04); // Clear code (4) before chunk of pixel indices (3-bit packed? No, use 8-bit code size 7 for 1:1 literal bytes!)
    }
    return out;
  };
  void encodeBlock;
  // Use 7-bit LZW code size (minCodeSize = 7, clear = 128, eoi = 129) where every pixel byte fits in 1 byte (0x00 or 0x01)!
  const lzwSolid = (pixel) => {
    const data = [7]; // LZW minimum code size 7
    // First sub-block: clear(128) + 125 pixels (2..126 bytes), or pack simple 126 bytes per sub-block:
    // Actually packed 8-bit codes with clear every 124 pixels so code width stays 8 bits!
    let rem = w * h;
    while (rem > 0) {
      const n = Math.min(120, rem);
      rem -= n;
      const bytes = [0x80, ...new Array(n).fill(pixel)];
      if (rem === 0) bytes.push(0x81); // EOI
      data.push(bytes.length, ...bytes);
    }
    data.push(0); // block terminator
    return data;
  };
  const palette = new Array(128 * 3).fill(0);
  palette[0] = 0xeb; palette[1] = 0x5e; palette[2] = 0x28; // index 0: Duct orange
  palette[3] = 0x2a; palette[4] = 0x25; palette[5] = 0x21; // index 1: warm charcoal
  return new Uint8Array([
    0x47,0x49,0x46,0x38,0x39,0x61, w,0x00,h,0x00, 0x86,0x00,0x00, ...palette,
    0x21,0xff,0x0b, 0x4e,0x45,0x54,0x53,0x43,0x41,0x50,0x45,0x32,0x2e,0x30, 0x03,0x01,0x00,0x00,0x00,
    0x21,0xf9,0x04,0x04,0x46,0x00,0x00,0x00, 0x2c,0x00,0x00,0x00,0x00, w,0x00,h,0x00, 0x00, ...lzwSolid(0),
    0x21,0xf9,0x04,0x04,0x46,0x00,0x00,0x00, 0x2c,0x00,0x00,0x00,0x00, w,0x00,h,0x00, 0x00, ...lzwSolid(1),
    0x3b,
  ]).buffer;
}

function previewWavBuffer() {
  const sampleRate = 8000;
  const count = 16000; // 2.0 seconds so player displays 0:00 / 0:02
  const buf = new ArrayBuffer(44 + count);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF"); view.setUint32(4, 36 + count, true); writeStr(8, "WAVE");
  writeStr(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  writeStr(36, "data"); view.setUint32(40, count, true);
  for (let i = 0; i < count; i += 1) view.setUint8(44 + i, 128 + Math.round(28 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)));
  return buf;
}

function useHydrationPreviewAssets() {
  const [binaries, setBinaries] = useState(null);
  useEffect(() => {
    let live = true;
    const gifBuf = previewAnimatedGifBuffer();
    const svgBuf = new TextEncoder().encode(SAMPLE_INLINE_SVG).buffer;
    const wavBuf = previewWavBuffer();
    const fontBuf = previewCarouselFontBuffer();
    Promise.all([
      fetch(`${window.location.origin}/art/preview-clip.mp4`).then((r) => r.arrayBuffer()).catch(() => new Uint8Array(0).buffer),
      fetch(`${window.location.origin}/art/mosaic/otium.webp`).then((r) => r.arrayBuffer()).catch(() => new Uint8Array(0).buffer),
    ]).then(([mp4Buf, posterBuf]) => {
      if (!live) return;
      setBinaries({
        [HYDRATE_GIF_ID]: { id: HYDRATE_GIF_ID, uri: `duct://assets/${HYDRATE_GIF_ID}`, mimeType: "image/gif", buffer: gifBuf, posterBuffer: posterBuf, posterMime: "image/webp", title: "Launch animation loop", aspectRatio: "16 / 9", animated: true },
        [HYDRATE_SVG_ID]: { id: HYDRATE_SVG_ID, uri: `duct://assets/${HYDRATE_SVG_ID}`, mimeType: "image/svg+xml", buffer: svgBuf, title: "Brand vector mark", aspectRatio: "16 / 9", animated: false },
        [HYDRATE_WAV_ID]: { id: HYDRATE_WAV_ID, uri: `duct://assets/${HYDRATE_WAV_ID}`, mimeType: "audio/wav", buffer: wavBuf, title: "Voiceover take", animated: false },
        [HYDRATE_MP4_ID]: { id: HYDRATE_MP4_ID, uri: `duct://assets/${HYDRATE_MP4_ID}`, mimeType: "video/mp4", buffer: mp4Buf, posterBuffer: posterBuf, posterMime: "image/webp", title: "Kettle loop", aspectRatio: "9 / 16", animated: false },
        [HYDRATE_POSTER_ID]: { id: HYDRATE_POSTER_ID, uri: `duct://assets/${HYDRATE_POSTER_ID}`, mimeType: "image/webp", buffer: posterBuf, title: "First-frame poster", animated: false },
        [HYDRATE_FONT_ID]: { id: HYDRATE_FONT_ID, uri: `duct://assets/${HYDRATE_FONT_ID}`, mimeType: "font/woff2", buffer: fontBuf, title: "Playfair Display", animated: false },
      });
    });
    return () => { live = false; };
  }, []);

  const loadBytes = useCallback(async (id) => {
    const hit = binaries?.[id];
    if (!hit) throw new Error("not loaded");
    return { ...hit, buffer: hit.buffer.slice(0), posterBuffer: hit.posterBuffer ? hit.posterBuffer.slice(0) : null };
  }, [binaries]);

  const loadAssetMeta = useCallback(async (id) => {
    const origin = window.location.origin;
    if (id === HYDRATE_GIF_ID) {
      return {
        id, mime_type: "image/gif",
        url: URL.createObjectURL(new Blob([previewAnimatedGifBuffer()], { type: "image/gif" })),
        params: { title: "Launch animation loop", first_frame_url: `${origin}/art/mosaic/otium.webp` },
      };
    }
    if (id === HYDRATE_SVG_ID) {
      return {
        id, mime_type: "image/svg+xml",
        url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SAMPLE_INLINE_SVG)}`,
        params: { title: "Vector campaign badge" },
      };
    }
    if (id === HYDRATE_WAV_ID) {
      return {
        id, mime_type: "audio/wav",
        url: URL.createObjectURL(new Blob([previewWavBuffer()], { type: "audio/wav" })),
        params: { title: "Podcast ad read (take 2)" },
      };
    }
    if (id === HYDRATE_MP4_ID) {
      return {
        id, mime_type: "video/mp4",
        url: `${origin}/art/preview-clip.mp4`,
        params: { title: "Product loop clip", first_frame_url: `${origin}/art/mosaic/otium.webp` },
      };
    }
    throw new Error("not found");
  }, []);

  return { binaries, loadBytes, loadAssetMeta };
}

const PREVIEW_BRAND_FONTS = {
  heading: { asset_id: HYDRATE_FONT_ID, family: "Playfair Display" },
};

function BrandFontsScene() {
  const [fonts, setFonts] = useState(PREVIEW_BRAND_FONTS);
  const loadFontBytes = useCallback(async () => ({
    buffer: previewCarouselFontBuffer(),
    mimeType: "font/woff2",
  }), []);
  return (
    <div className="@container mx-auto max-w-2xl p-4">
      <BrandFontsField
        projectId="preview-project"
        value={fonts}
        onChange={setFonts}
        loadFontBytes={loadFontBytes}
      />
    </div>
  );
}

const HYDRATION_MARKDOWN = `# Multi-format brief hydration

Animated raster (honors reduced motion with poster + Play GIF), vector SVG mark, audio clip, and Mermaid architecture diagram:

![Launch animation loop](duct://assets/${HYDRATE_GIF_ID})

![Vector campaign badge](duct://assets/${HYDRATE_SVG_ID})

![Podcast ad read](duct://assets/${HYDRATE_WAV_ID})

\`\`\`mermaid
flowchart LR
  Asset["duct://assets/id"] --> Host["Host Fetch + Auth"]
  Host -->|Transferable ArrayBuffer| Frame["Sandboxed Blob URL"]
\`\`\`
`;

const HYDRATION_HTML_BRIEF = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; padding: 20px; font-family: var(--duct-font-body, "DM Sans", system-ui, sans-serif); color: rgb(28, 25, 23); background: rgb(250, 249, 246); }
  h2 { font-family: var(--duct-font-heading, "DM Sans", serif); font-size: 26px; margin: 0 0 8px; letter-spacing: -0.02em; }
  p { margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: rgb(87, 83, 78); }
  .grid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); }
  figure { margin: 0; padding: 12px; border: 1px solid rgb(231, 229, 228); border-radius: 10px; background: white; }
  figcaption { margin-top: 8px; font-size: 12px; color: rgb(120, 113, 108); }
  img, video, audio { width: 100%; border-radius: 6px; display: block; }
  [data-mermaid] { margin-top: 16px; padding: 12px; border: 1px solid rgb(231, 229, 228); border-radius: 10px; background: white; overflow-x: auto; }
</style>
</head>
<body>
  <h2>Brand Typography & Sealed Asset Hydration</h2>
  <p>Headline rendered in custom uploaded Playfair Display WOFF2; SVG, GIF, video, and audio hydrated over postMessage with zero iframe network fetches.</p>
  <div class="grid">
    <figure><img src="duct://assets/${HYDRATE_SVG_ID}" alt="Uploaded brand badge" /><figcaption>SVG loaded inside &lt;img&gt;</figcaption></figure>
    <figure><img src="duct://assets/${HYDRATE_GIF_ID}" alt="Animated GIF preview" /><figcaption>Animated GIF + poster fallback</figcaption></figure>
    <figure><video src="duct://assets/${HYDRATE_MP4_ID}" muted controls playsinline></video><figcaption>Hydrated MP4 clip + poster</figcaption></figure>
  </div>
  <figure style="margin-top:14px"><audio controls src="duct://assets/${HYDRATE_WAV_ID}"></audio><figcaption>Audio waveform playback</figcaption></figure>
  <div data-mermaid="flowchart LR&#10; Brief[HTML Brief] --> Bridge[Host Bridge]&#10; Bridge --> Mermaid[Sanitized SVG]"></div>
</body>
</html>`;

const DIAGRAM_REPORT_ROW = {
  ...DESIGNED_ROW,
  id: "canvas-diagram-report",
  title: "Canvas hydration architecture",
  version: 1,
  structured_json: {
    ...DESIGNED_FIXTURE.run,
    flow: {
      chart: "flowchart LR\n  Member[Project Member Auth] --> Host[Host Asset Loader]\n  Host -->|Cloned ArrayBuffer| Sandbox[Sandboxed Frame]",
      note: "Rendered lazily on the host with Mermaid strict mode + DOMPurify.",
      source: "Canvas runtime",
    },
  },
  meta: {
    ...DESIGNED_FIXTURE.meta,
    schema: {
      ...DESIGNED_FIXTURE.meta.schema,
      properties: {
        ...DESIGNED_FIXTURE.meta.schema.properties,
        flow: { type: "object", properties: { chart: { type: "string" }, note: { type: "string" }, source: { type: "string" } } },
      },
    },
    layout: {
      ...DESIGNED_FIXTURE.meta.layout,
      components: [
        { id: "root", component: "Column", children: ["summary", "flow"] },
        ...DESIGNED_FIXTURE.meta.layout.components.filter((c) => c.id === "summary"),
        { id: "flow", component: "Diagram", title: "Cross-origin hydration pipeline", chart: { "@path": "/flow/chart" }, note: { "@path": "/flow/note" }, source: { "@path": "/flow/source" } },
      ],
    },
  },
};

const APP_MEDIA_SOURCE = `import { useAsset } from "duct/host";
import { Diagram, KpiTile } from "duct/blocks";

export default function App({ data }) {
  const svg = useAsset("duct://assets/${HYDRATE_SVG_ID}");
  const clip = useAsset("duct://assets/${HYDRATE_MP4_ID}");
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight" style={{ fontFamily: "var(--duct-font-heading, var(--sans))" }}>
          {data.verdict}
        </h2>
        <p className="text-sm text-muted-foreground">Custom brand typography + hydrated media + Mermaid block inside a React app.</p>
      </div>
      <div className="grid gap-3 @sm:grid-cols-2">
        <div className="rounded-lg border border-border p-3">
          {svg.url ? <img src={svg.url} alt="Brand mark" className="w-full rounded" /> : <p className="text-xs text-muted-foreground">Loading SVG...</p>}
        </div>
        <div className="rounded-lg border border-border p-3">
          {clip.url ? <video src={clip.url} poster={clip.posterUrl || undefined} muted controls playsInline className="w-full max-h-52 rounded bg-black object-contain" /> : <p className="text-xs text-muted-foreground">Loading clip...</p>}
        </div>
      </div>
      <KpiTile label="Hydrated assets" value="assetCount" />
      <Diagram title="App hydration flow" chart={"sequenceDiagram\\n  App->>Host: useAsset(duct://assets/...)\\n  Host-->>App: Cloned ArrayBuffer -> blob: URL\\n  App->>Host: renderDiagram(mermaid)\\n  Host-->>App: DOMPurify SVG"} />
    </div>
  );
}
`;

const APP_MEDIA_ROW = {
  ...BUDGET_ROW,
  id: "5b1f7e2a-app-media",
  group_id: "5b1f7e2a-app-media-g",
  title: "Studio app with useAsset, Diagram, and Brand Fonts",
  meta: {
    artifact_id: "duct/artifacts/runtime",
    artifact_version: "1.1.0",
    layout: null,
    schema: { type: "object" },
    app: { entry: "App.jsx", files: { "App.jsx": APP_MEDIA_SOURCE } },
    manifest: {
      ...BUDGET_ROW.meta.manifest,
      title: "Studio app with useAsset, Diagram, and Brand Fonts",
      capabilities: { tools: [], entities: [], sources: ["Canvas Studio"] },
    },
  },
  structured_json: {
    title: "Studio app with useAsset, Diagram, and Brand Fonts",
    window: { from: "2026-12-01", to: "2026-12-16" },
    verdict: "Hydrate SVG, video, diagrams, and custom brand fonts cleanly inside React apps",
    assetCount: 2,
  },
};

function CanvasHydrationScene() {
  const { binaries, loadBytes, loadAssetMeta } = useHydrationPreviewAssets();
  if (!binaries) return null;
  return (
    <BrandFontsContext.Provider value={PREVIEW_BRAND_FONTS}>
      <AssetBytesLoader.Provider value={loadBytes}>
        <AssetLoader.Provider value={loadAssetMeta}>
          <div className="space-y-6 p-4">
            <div className="rounded-lg border border-border p-4">
              <MarkdownView source={HYDRATION_MARKDOWN} />
            </div>
            <div className="h-[56rem] overflow-hidden rounded-lg border border-border">
              <BriefPane
                brief={{ title: "Sealed HTML hydration", version: 2, format: "html", content: HYDRATION_HTML_BRIEF }}
                projectId="preview"
                schedule={null}
              />
            </div>
            <StoredReportScene row={DIAGRAM_REPORT_ROW} />
          </div>
        </AssetLoader.Provider>
      </AssetBytesLoader.Provider>
    </BrandFontsContext.Provider>
  );
}

function MediaAppScene() {
  const { binaries, loadBytes } = useHydrationPreviewAssets();
  if (!binaries) return null;
  return (
    <BrandFontsContext.Provider value={PREVIEW_BRAND_FONTS}>
      <AssetBytesLoader.Provider value={loadBytes}>
        <StoredReportScene row={APP_MEDIA_ROW} />
      </AssetBytesLoader.Provider>
    </BrandFontsContext.Provider>
  );
}

function CanvasOfflineRecoveryScene() {
  const recoveredRef = useRef(false);
  const loadRecoverable = useCallback(async (doc) => {
    if (doc.id === CANVAS_DOCS[1].id && !recoveredRef.current) {
      throw new TypeError("Failed to fetch");
    }
    return loadCanvasFrame(doc);
  }, []);
  return (
    <div onClickCapture={() => { recoveredRef.current = true; }}>
      <CanvasBoardScene loadFrame={loadRecoverable} />
    </div>
  );
}

// Every way a frame can fail, one frame each: a file kept on another copy of
// Duct (404), a server fault, and a request that never got an answer.
function frameFails(error) {
  return async (doc) => {
    if (doc.id === CANVAS_DOCS[1].id) throw error;
    return loadCanvasFrame(doc);
  };
}
const FILE_MISSING = Object.assign(new Error("Artifact content unavailable"), { status: 404, reason: "content_missing" });
const SERVER_FAULT = Object.assign(new Error("Server error 502"), { status: 502 });

const noConversations = async () => [];
const noDocuments = async () => [];
const loadPreviewPost = async () => LINKEDIN_POST;
// A 9:16 short Duct cut in a folder, and a recording whose cuts wait.
const CANVAS_VIDEOS = [
  { kind: "file", id: "grant-launch:launch-short.mp4", title: "Launch short", grant_id: "grant-launch", folder: "Launch", path: "launch-short.mp4", seconds: 28.4, width: 1080, height: 1920 },
  { kind: "cuts", id: "video-1", title: "Founder interview, take 2", folder: "Launch", path: "Founder interview, take 2.mov", seconds: 1284, cuts: 37, level: "medium" },
];
const playHere = async () => ({ media: { video: { url: CLIP } } });
const noPlayer = async () => null;

/** The desk with five frames of four kinds: a report, a brief, a plan, a post
 *  and a picture. Its layout is kept under a preview conversation, so a frame
 *  moved here is where it was after a reload; "Arrange automatically" in the
 *  Frames menu puts them back. */
function CanvasDeskScene() {
  const [media, setMedia] = useState([]);
  useEffect(() => setMedia(CANVAS_MEDIA.slice(0, 1).map(fromHere)), []);
  return (
    <AssetLoader.Provider value={loadCanvasAsset}>
      <CanvasBoardScene
        tall
        conversationId="preview-desk"
        planStatus="proposed"
        posts={[{ ...LINKEDIN_POST, status: "pending" }]}
        media={media}
      />
    </AssetLoader.Provider>
  );
}

/** The same desk opened on a second device: the arrangement comes from the
 *  conversation, played here by what was arranged in the canvas-desk scene. */
const ELSEWHERE_ID = "8d3f2a10-5c4b-4e7a-9f21-0b6c7d8e9f01";
const elsewhereStore = {
  loadLayout: async () => {
    try {
      const saved = JSON.parse(window.localStorage.getItem("duct:canvas_layout:preview-desk") || "null");
      return saved ? { frames: saved.frames, at: Date.now() } : null;
    } catch {
      return null;
    }
  },
  saveLayout: async (id, layout) => layout,
};

function CanvasDeskElsewhereScene() {
  const [media, setMedia] = useState([]);
  useEffect(() => setMedia(CANVAS_MEDIA.slice(0, 1).map(fromHere)), []);
  return (
    <AssetLoader.Provider value={loadCanvasAsset}>
      <CanvasBoardScene
        tall
        conversationId={ELSEWHERE_ID}
        layoutStore={elsewhereStore}
        planStatus="proposed"
        posts={[{ ...LINKEDIN_POST, status: "pending" }]}
        media={media}
      />
    </AssetLoader.Provider>
  );
}

function CanvasTabsScene({ initial = CANVAS_TABS }) {
  const [state, setState] = useState(initial);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="overflow-hidden rounded-xl border border-border">
        <CanvasTabs
          state={state}
          conversations={CANVAS_CONVERSATIONS}
          lives={{ [state.active]: { working: true } }}
          onSelect={(key) => setState((s) => ({ ...s, active: key }))}
          onClose={(key) => setState((s) => ({ ...s, tabs: s.tabs.filter((tab) => tab.key !== key) }))}
          onNew={() => {}}
        />
        {/* The session under the row, so the join with the tab on screen shows. */}
        <div className="h-24 bg-background" />
      </div>
    </div>
  );
}

/** A chat alone until "Write the brief" puts a document beside it. */
function SplitArrives() {
  const [written, setWritten] = useState(false);
  return (
    <div className="h-[26rem] overflow-hidden rounded-xl border border-border">
      <SplitWorkspace
        storageKey="preview_split_arrives"
        leftLabel="Chat"
        rightLabel="Artifact"
        rightEmpty={!written}
        rightStatus={written ? "ready" : "idle"}
        left={
          <div className="flex flex-col items-start gap-3 p-4 text-sm text-muted-foreground">
            Spend was €1,240 over the last 12 months, for 3,180 clicks and 41 conversions.
            <Button size="sm" variant="outline" onClick={() => setWritten((w) => !w)}>
              {written ? "Close the brief" : "Write the brief"}
            </Button>
          </div>
        }
        right={
          <BriefPane
            brief={written ? { title: "Paid search, last 12 months", version: 1, format: "markdown", content: BRIEF_MARKDOWN } : null}
            empty={!written}
          />
        }
      />
    </div>
  );
}

function Row({ children }) {
  return <div className="flex flex-wrap items-center gap-4">{children}</div>;
}

const INVITATION = { project_name: "Solo", invited_email: "jonas@example.com", inviter_name: "Maya Lindqvist", inviter_email: "maya@example.com" };

/** The front door as the page lays it out: the story column, then the stage
 *  with the offer, "or" and the sign-in card. The frame is the unit to judge,
 *  because the point of it is that `/start` stands on the same one. An ended
 *  session, or a guest with work to keep, puts the card first. */
function FrontDoorScene({ error = "", expired = false, guestWork = "", notice = null }) {
  const [url, setUrl] = useState("");
  const [remember, setRemember] = useState(true);
  const steps = [
    { key: "answer", label: "Your answer", state: STEP_TODO },
    { key: "ai", label: "Your AI", state: STEP_TODO },
    { key: "audit", label: "The full audit", state: STEP_TODO },
  ];
  const offer = <FrontDoor key="offer" url={url} onUrlChange={setUrl} error={error} onSubmit={(e) => e.preventDefault()} />;
  const or = <p key="or" className="start-or"><span>or</span></p>;
  const signIn = (
    <SignInCard key="signin" expired={expired} guestWork={guestWork} remember={remember} onRemember={setRemember} onSignIn={() => {}} notice={notice} />
  );
  return (
    <div className="start-frame">
      <Threshold
        panel={MOSAIC.fons}
        className="front-threshold"
        headline="Find the ad wasting your money."
        lede="Duct shows you. You decide."
        promises={
          <>
            <li>Ads that bring nobody</li>
            <li>Pages Google skips</li>
            <li>Nothing changes without your yes</li>
          </>
        }
      >
        <Aqueduct steps={steps} reached={0} className="start-aqueduct" />
      </Threshold>
      <section className="start-stage">
        <div className="start-stage-inner front-stage">{expired || guestWork ? [signIn, or, offer] : [offer, or, signIn]}</div>
      </section>
    </div>
  );
}

const DOCUMENTS_MIXED = [
  { key: "1", name: "acme-seed-deck.pdf", state: DocumentState.READY, pages: 14 },
  { key: "2", name: "positioning.docx", state: DocumentState.READING },
  { key: "3", name: "board-update-q3-final-final-v7-with-appendix-and-financials.pdf", state: DocumentState.READY, pages: 80, truncated: true },
  { key: "4", name: "scanned-brochure.pdf", state: DocumentState.FAILED, error: DocumentError.NO_TEXT },
  { key: "5", name: "pricing.pptx", state: DocumentState.FAILED, error: DocumentError.ENCRYPTED },
];

/** The picker holds its rows in the page; here a scene holds them, so remove
 *  works and the add button comes back when a slot frees up. */
function DocumentPickerScene({ initial = [] }) {
  const [documents, setDocuments] = useState(initial);
  return (
    <div className="max-w-xl p-4">
      <DocumentPicker
        documents={documents}
        onAdd={(files) =>
          setDocuments((prev) => [
            ...prev,
            ...files.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, state: DocumentState.READY, pages: 3 })),
          ])
        }
        onRemove={(key) => setDocuments((prev) => prev.filter((d) => d.key !== key))}
      />
    </div>
  );
}

const PREVIEW_MCP_URL = "https://api.example.com/mcp";
const AGENT_TOKENS = [
  {
    id: "a1", kind: "agent", name: "Claude Code", hint: "",
    created_at: "2026-10-30T09:00:00Z", expires_at: "2027-01-28T09:00:00Z",
    last_used_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    scopes: ["projects", "data", "memory", "reports"], project_ids: ["p-kestrel", "p-wren"],
  },
  {
    id: "a2", kind: "agent", name: "Visual Studio Code, the Kestrel rebrand workspace with its two landing pages", hint: "",
    created_at: "2026-11-01T09:00:00Z", expires_at: "2027-01-30T09:00:00Z", last_used_at: null,
    scopes: ["projects"], project_ids: null,
  },
  {
    id: "t1", kind: "token", name: "CI on GitHub Actions", hint: "Q7mz",
    created_at: "2026-09-02T09:00:00Z", expires_at: "2027-09-02T09:00:00Z",
    last_used_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    scopes: ["projects", "data", "reports"], project_ids: ["p-kestrel"],
  },
  {
    id: "t2", kind: "token", name: "Cursor, client laptop for the Kestrel rebrand and its two landing pages", hint: "b81X",
    created_at: "2026-10-20T09:00:00Z", expires_at: "2027-10-20T09:00:00Z", last_used_at: null,
  },
];

/** The page holds the tokens and the one-time plaintext; here a scene does,
 *  so create and revoke both work. The list arrives after mount, as it does
 *  on the page: "3h ago" is Node's ICU on the server and "3 hr ago" the
 *  browser's, so rendering it on both sides is a hydration error. */
const NO_TOKENS = [];

// The person's projects, for "Only the ones I pick". The second is long on
// purpose: a name that has to truncate in a narrow card.
const AGENT_PROJECTS = [
  { id: "p-kestrel", name: "Kestrel Studio" },
  { id: "p-wren", name: "Wren & Co, the spring relaunch of the online shop and its two landing pages" },
  { id: "p-moor", name: "Moorland Coffee" },
];

// Built, not written out: scripts/security/audit.py reads `token: "…"` with
// eight or more characters as a hardcoded secret, and baselining this file
// would stop it checking every other scene here.
const previewPlaintext = (hint) => `duct_mcp_preview-only-not-a-real-token-${hint}`;

/** `signInAfterMs` plays the page's watch: copying step 1 starts it, and a
 *  Claude Code agent signs in that long after, as the poll would find it. */
function AgentAccessScene({
  initial = NO_TOKENS, mintedFirst = false, error = "", signInAvailable = true, deepLinks = true, signInAfterMs = 0,
  defaultGrant = null,
}) {
  const [tokens, setTokens] = useState(null);
  const [watching, setWatching] = useState(false);
  useEffect(() => setTokens(initial), [initial]);
  useEffect(() => {
    if (!watching || !signInAfterMs) return undefined;
    const timer = setTimeout(() => {
      setTokens((prev) => [
        {
          id: `a${Date.now()}`, kind: "agent", name: "Claude Code", hint: "", created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 90 * 86400_000).toISOString(), last_used_at: null,
        },
        ...(prev || []),
      ]);
    }, signInAfterMs);
    return () => clearTimeout(timer);
  }, [watching, signInAfterMs]);
  const [minted, setMinted] = useState(() => {
    const first = initial.find((row) => row.kind === "token");
    return mintedFirst && first ? { ...first, token: previewPlaintext(first.hint) } : null;
  });
  return (
    <div className="p-6">
      <AgentAccess
        serverUrl={PREVIEW_MCP_URL}
        tokens={tokens}
        minted={minted}
        error={error}
        signInAvailable={signInAvailable}
        watching={watching}
        deepLinks={deepLinks}
        projects={AGENT_PROJECTS}
        defaultGrant={defaultGrant}
        onWatch={setWatching}
        onCreate={(name, grant) => {
          const row = {
            id: `t${Date.now()}`, kind: "token", name, hint: "Zp4c", created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 365 * 86400_000).toISOString(), last_used_at: null,
            scopes: grant?.scopes || ["projects"], project_ids: grant?.project_ids ?? null,
          };
          setTokens((prev) => [row, ...(prev || [])]);
          setMinted({ ...row, token: previewPlaintext(row.hint) });
        }}
        onRevoke={(id) => {
          setTokens((prev) => (prev || []).filter((row) => row.id !== id));
          setMinted((prev) => (prev?.id === id ? null : prev));
        }}
      />
    </div>
  );
}

/** Autonomy is controlled from the parent in the real Desk — stub that here
 *  so picking an option actually round-trips back into the trigger's label. */
// What GET /api/engines/thinking answers: the model a tier runs on, and the
// efforts that model takes.
const TIER_MODELS = { max: "Claude Fable 5.2", heavy: "Claude Opus 5.5", standard: "Claude Sonnet 5.5", light: "Claude Haiku 5.5" };
const loadTierModel = async (_engine, { tier } = {}) => ({
  supported: true,
  dial: "effort",
  model_label: TIER_MODELS[tier] || TIER_MODELS.heavy,
  // An Anthropic key reaches Fable, so the panel offers Max.
  top_model_label: TIER_MODELS.max,
  levels: [
    { level: "quick", label: "Quick", blurb: "Answers fast. Best for a lookup or a number you already trust." },
    { level: "balanced", label: "Balanced", blurb: "Thinks before it answers." },
    { level: "deep", label: "Deep", blurb: "Takes its time." },
    { level: "exhaustive", label: "Exhaustive", blurb: "Leaves nothing unchecked. Slowest." },
  ],
});

function DialsScene() {
  const [autonomy, setAutonomy] = useState(AUTONOMY_ASK);
  return <ComposerDials projectId="p1" autonomy={autonomy} onAutonomyChange={setAutonomy} deferred />;
}

// The whole right pane, wired: the tabs switch, the shelf button opens the
// gallery and a card there comes back to the document. Height is fixed
// because the real pane gets its height from the split, and every question
// worth asking here — does the document fill it, does it scroll itself, does
// the header stay put — is a question about that height.
function ArtifactPaneScene({ format = "html", docCount = GALLERY_DOCS.length }) {
  const [pane, setPane] = useState("brief");
  const [shelf, setShelf] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [focused, setFocused] = useState(false);
  const brief =
    format === "html"
      ? { title: "Paid ads, week of 1 Sept", version: 2, format: "html", content: GALLERY_HTML }
      : { title: "Organic growth, week of 8 Sept", version: 2, format: "markdown", content: BRIEF_MARKDOWN };
  const versions = [
    { version: 1, label: "First pass" },
    { version: 2, label: "Update 2" },
  ];
  return (
    <div className="@container flex h-[34rem] flex-col overflow-hidden rounded-xl border border-border" data-export-scope="">
      <ArtifactPaneHeader
        pane={pane}
        onPane={setPane}
        dataCount={2}
        title={shelf ? "All documents" : brief.title}
        status={shelf ? "in this thread" : ""}
        docCount={shelf ? 0 : docCount}
        onShowGallery={() => setShelf(true)}
        exporting={shelf ? null : brief}
        onFocus={shelf ? null : () => setFocused(true)}
        versions={shelf ? [] : versions}
        selected={selected}
        onSelect={setSelected}
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        {pane === "data" ? (
          <DataPane
            fetched={[
              { label: "GA4 · landing pages · 30 d", ok: true },
              { label: "Google Ads · campaigns · 30 d", ok: true },
            ]}
          />
        ) : shelf ? (
          <div className="h-full overflow-y-auto bg-muted/30">
            <ArtifactGallery
              docs={GALLERY_DOCS}
              onOpen={() => setShelf(false)}
              loadContent={(id) =>
                id === "never" ? new Promise(() => {}) : Promise.resolve(GALLERY_CONTENT[id])
              }
            />
          </div>
        ) : (
          <BriefPane brief={brief} />
        )}
      </div>
      <DocumentFocus
        open={focused}
        onOpenChange={setFocused}
        brief={brief}
        title={brief.title}
        sub="v2"
      />
    </div>
  );
}

// Opens on mount: the scene *is* the overlay, so there is nothing to click
// first. Reopening after Escape is what the button in `artifact-pane` covers.
function DocumentFocusScene() {
  const [open, setOpen] = useState(true);
  // Built here rather than beside the other fixtures: the module's brief
  // fixtures are declared further down, and a const read above its own
  // declaration is a blank screen with a TDZ error behind it.
  const brief = { title: "Paid ads, week of 1 Sept", version: 2, format: "html", content: GALLERY_HTML };
  return (
    <div className="p-4 text-sm text-muted-foreground">
      <button type="button" className="underline" onClick={() => setOpen(true)}>
        Reopen the focus view
      </button>
      <DocumentFocus
        open={open}
        onOpenChange={setOpen}
        brief={brief}
        title={brief.title}
        sub="v2"
      />
    </div>
  );
}

function DeskComposerScene(props) {
  const [autonomy, setAutonomy] = useState(AUTONOMY_ASK);
  return <DeskComposer {...props} autonomy={autonomy} onAutonomyChange={setAutonomy} />;
}

// Long on purpose — an agent wrote this, not someone picking a label short
// enough to fit. The desk's own long titles are in deskScenarios.mjs.
const LONG_TITLE =
  "North-star window: Next 90 days: get net new MRR positive and keep it there. Measured 30-day position — $219.95 of new MRR against $297.86 lost to failed payments plus $209.88 sitting past-due, so the window is still net negative.";


// A brief the way the agent actually writes one: a decision up top, the
// evidence as a table, the gaps as a list. Enough element kinds to catch a
// missing typography rule.
const BRIEF_MARKDOWN = `## Cut the blog from the plan; double down on the comparison pages

Organic sessions are flat week on week, but the mix moved. The three comparison
pages now carry **41% of non-brand clicks**, up from 29%, while the blog lost
position on every query it ranked for.

### What the numbers say

| Page | Clicks | Δ vs prior week | Avg. position |
| --- | ---: | ---: | ---: |
| /compare/duct-vs-looker | 812 | +38% | 4.2 |
| /compare/duct-vs-hex | 540 | +22% | 6.1 |
| /blog/weekly-review-template | 133 | −44% | 11.8 |

### What to do this week

1. Add a \`Pricing\` section to the two comparison pages; both rank for pricing queries they do not answer.
2. Redirect the three thinnest blog posts to the comparison hub rather than rewriting them.
3. Hold the ad budget for the blog cluster until the redirect settles.

### Could not verify

- Search Console's token expired on Tuesday, so the query-level split is from the 7 days before that.
- GA4 key events were renamed mid-week; \`sign_up\` counts before Wednesday are not comparable.

> A number nobody checked should never be presented with the same confidence as one that was.
`;

const GALLERY_HTML = `<!doctype html><html><head><style>
body{font-family:system-ui;margin:0;padding:32px;color:black;background:white}h1{font-size:28px;margin:0 0 8px}
.k{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:20px 0}
.k div{border:1px solid silver;border-radius:10px;padding:14px}.k b{display:block;font-size:24px}
p{line-height:1.5;max-width:60ch}.bar{height:10px;background:darkorange;border-radius:5px;width:64%;margin:6px 0 16px}
</style></head><body><h1>Paid ads, week of 1 Sept</h1><p>Spend is up 12% on flat conversions; the new broad-match campaign is where the money went.</p>
<div class="k"><div>Spend<b>€4,120</b></div><div>Conversions<b>61</b></div><div>CPA<b>€67.5</b></div></div>
<div class="bar"></div><p>Three of the four new ad groups have no negative keywords yet, and the search-terms report shows them matching on competitor names.</p></body></html>`;

// A run's tool traffic as the recorder stores it: the call, then the body the
// tool handed the model. Both the transcript's cards and the Data roll-up are
// built from this one fixture, because in the app they are built from one
// stream of events — a scene that faked either separately could show them
// agreeing when the code does not.
const use = (name, id, input) => ({ kind: "tool_use", data: { name, tool_use_id: id, input } });
const returned = (name, id, payload, isError = false) => ({
  kind: "tool_result",
  data: { name, tool_use_id: id, result: JSON.stringify(payload), is_error: isError },
});

const TOOL_TRAFFIC = [
  use("FetchData", "t1", { entity_id: "gsc_queries" }),
  returned("FetchData", "t1", {
    status: "ok", entity_id: "gsc_queries", connector_id: "gsc",
    date_from: "2026-08-20", date_to: "2026-09-17", data: { rows: new Array(500).fill(0) },
  }),
  use("FetchData", "t2", { entity_id: "ga4_landing_pages" }),
  returned("FetchData", "t2", {
    status: "ok", entity_id: "ga4_landing_pages", connector_id: "ga4",
    date_from: "2026-08-20", date_to: "2026-09-17", data: { rows: new Array(842).fill(0) },
  }),
  // A window that crosses a year says both years: a year of search terms
  // once read "Dec 22 → Dec 21".
  use("FetchData", "t2b", { entity_id: "search_terms" }),
  returned("FetchData", "t2b", {
    status: "ok", entity_id: "search_terms", connector_id: "google_ads",
    date_from: "2025-09-18", date_to: "2026-09-17", data: { rows: new Array(100).fill(0) },
  }),
  use("FetchData", "t3", { entity_id: "google_ads_campaigns" }),
  returned("FetchData", "t3", {
    status: "reauth_required", entity_id: "google_ads_campaigns", connector_id: "google_ads",
    message: "google_ads rejected its stored credential (expired or revoked). Nothing from this source can be fetched until the user reconnects it in the Toolbox.",
  }),
  use("WebSearch", "t4", { query: "self-hosted AI gateway 2026 alternatives" }),
  returned("WebSearch", "t4", {
    status: "ok", query: "self-hosted AI gateway 2026 alternatives", grounded: true,
    sources: [
      { title: "docs.litellm.ai", url: "https://docs.litellm.ai/docs/proxy" },
      { title: "portkey.ai", url: "https://portkey.ai/docs" },
      { title: "github.com", url: "https://github.com/BerriAI/litellm" },
    ],
  }),
  use("WebFetch", "t5", { url: "https://docs.litellm.ai/docs/proxy/deploy" }),
  returned("WebFetch", "t5", { status: "ok", url: "https://docs.litellm.ai/docs/proxy/deploy", truncated: true }),
  use("task", "t6", { subagent_type: "verify", description: "Check every number in the brief against the pulls it cites." }),
  { kind: "tool_result", data: { name: "task", tool_use_id: "t6", result: "Checked 9 figures. Two were stated without their window; both corrected.", is_error: false } },
  use("task", "t6b", { subagent_type: "research_pillar", description: "Fresh angles for the before-and-after pillar." }),
  { kind: "tool_result", data: { name: "task", tool_use_id: "t6b", result: "Six candidate topics, three with a sound trending this week.", is_error: false } },
  use("task", "t6c", { subagent_type: "research_pillar", description: "Fresh angles for the cheat-sheet pillar." }),
  use("SearchMemory", "t7", { query: "pricing change" }),
  returned("SearchMemory", "t7", { count: 2, memories: [{ title: "Pricing changed on 4 Sept" }, { title: "Mobile is the growth channel" }] }),
  use("ListDataSources", "t8", {}),
  returned("ListDataSources", "t8", { status: "ok", sources: [{ id: "ga4" }, { id: "gsc" }, { id: "google_ads" }, { id: "mixpanel" }] }),
  use("GetArtifact", "t9", { artifact_id: "a1" }),
  returned("GetArtifact", "t9", { artifact_id: "a1", title: "Organic growth, week of 8 Sept", kind: "brief", version: 3 }),
  use("FetchPages", "t10", { urls: ["https://acme.io/", "https://acme.io/pricing", "https://acme.io/blog/launch"] }),
  returned("FetchPages", "t10", { pages: [{ url: "https://acme.io/" }, { url: "https://acme.io/pricing" }], errors: ["https://acme.io/blog/launch: 404"] }),
  use("discover_tiktok", "t13", { reason: "Which hooks pull saves this week", hashtags: ["skincareroutine", "glassskin"] }),
  returned("discover_tiktok", "t13", { status: "ok", count: 15, found: 30, searched: ["skincareroutine", "glassskin"], posts: new Array(15).fill({}) }),
  use("discover_tiktok", "t14", { reason: "Trending sounds this week", hashtags: [] }),
  returned("discover_tiktok", "t14", { status: "skipped", message: "for the model" }),
  use("publish_post", "t15", { post_id: "p2" }),
  returned("publish_post", "t15", { status: "skipped", post_id: "p2", topic: "Three fixes before Monday's call", message: "for the model" }),
  use("submit_assessment", "t12", { markers: [], notes: "" }),
  returned("submit_assessment", "t12", { status: "ok", post_id: "p1", topic: "Why your colours look off", overall: 56, band: "needs_work" }),
  use("publish_post", "t11", { post_id: "p1" }),
  returned("publish_post", "t11", { status: "ok", post_id: "p1", publisher: "zernio", publisher_post_id: "zp1", status_label: "scheduled", scheduled_at: "2026-09-23T09:00:00Z" }),
];

// A post's pre-publish review as `PostOut.assessment` carries it. Ids only —
// the panel words them — and the scores already weighed by the server.
const REVIEW_CHECKS = [
  { id: "slides_have_images", passed: true, severity: "hard", offenders: [] },
  { id: "images_fresh", passed: true, severity: "hard", offenders: [] },
  { id: "slides_have_headlines", passed: true, severity: "hard", offenders: [] },
  { id: "caption_present", passed: true, severity: "hard", offenders: [] },
  { id: "caption_length", passed: true, severity: "soft", offenders: [] },
  { id: "no_placeholder_text", passed: true, severity: "hard", offenders: [] },
  { id: "hashtags_present", passed: true, severity: "soft", offenders: [] },
  { id: "hashtags_unique", passed: true, severity: "soft", offenders: [] },
];
const failing = (overrides) => REVIEW_CHECKS.map((c) => (overrides[c.id] ? { ...c, passed: false, offenders: overrides[c.id] } : c));
const REVIEW_MARKERS = [
  { id: "hook_strength", score: 58, weight: 0.25, verdict: "Reads as advice, not a confession.", why: "", fix: "Open on the $300 appointment: \"I paid a colourist $300 to tell me what a free app did in 30 seconds.\"" },
  { id: "narrative_momentum", score: 74, weight: 0.2, verdict: "Slide 2 opens a real loop.", why: "", fix: "Hold the third finding back until slide 5; slide 4 gives it away." },
  { id: "save_worthiness", score: 81, weight: 0.2, verdict: "The vein test on slide 3 is screenshot-worthy.", why: "", fix: "" },
  { id: "shareability_resonance", score: 66, weight: 0.15, verdict: "Relatable, a little generic.", why: "", fix: "Name the moment: the wedding photo where the dress looked grey." },
  { id: "visual_quality", score: 52, weight: 0.12, verdict: "The caption sits on her face on slide 4.", why: "", fix: "Move slide 4's caption to the top safe area, or switch it to the pill style." },
  { id: "cta_caption_fit", score: 70, weight: 0.08, verdict: "Save CTA is clear.", why: "", fix: "Tie the follow to a named next post: the undertone test for jewellery." },
];
const REVIEW_SCORED = {
  overall: 56, content_score: 67, band: "needs_work", stale: false,
  scored_at: new Date(Date.now() - 4 * 60_000).toISOString(),
  notes: "A strong middle held back by a soft hook and one caption over a face.",
  meant: "Your undertone, not the dress, decides whether a colour suits you.",
  markers: REVIEW_MARKERS,
  checks: failing({ images_fresh: ["slide-04"], hashtags_unique: ["#colouranalysis"] }),
};
// The project's audience personas, role-played by the reviewer: why they'd
// scroll past first, then their words, the opening that would stop them and
// what they'd do. The panel ranked the brand's last 8 posts close to their
// real saves and shares, so the chips show. A persona the post is not for says no.
const REVIEW_WITH_PERSONAS = {
  ...REVIEW_SCORED,
  hooks: [
    "The grey dress wasn't the problem",
    "Three weddings, three photos where I looked ill",
    "Your undertone in 10 seconds, with a vein",
  ],
  baseline: { persona: "Anyone scrolling", scroll_past: "Looks like another colour-season ad.", reaction: "A dress, a colour wheel. I've seen this one.", pick: 1, stop: "maybe", comment: "no", save: "no", share: "no", click: "no", fix: "", took_away: "Some app does colour seasons.", heard: "lost" },
  personas: [
    { persona: "Maya, guest at three weddings this year", scroll_past: "If it opens on the app, I'm gone.", reaction: "Wait, that grey dress was my undertone, not the dress? I'm keeping the vein test for Saturday.", pick: 1, stop: "yes", comment: "yes", save: "yes", share: "yes", click: "maybe", fix: "Show the before and after in one frame on slide 1.", took_away: "The grey dress was my undertone, not the dress.", heard: "match" },
    { persona: "Tess, stylist with a waiting list", scroll_past: "I tell clients this every week; nothing new for me.", reaction: "Nice for my clients, but I'd want to know the app's accuracy before I send it on.", pick: 2, stop: "yes", comment: "maybe", save: "maybe", share: "no", click: "maybe", fix: "Say how the app reads colour, in one line on slide 5.", took_away: "There's an app that does what I do.", heard: "drift" },
    { persona: "Jo, sceptical of beauty filters", scroll_past: "Another app telling me my season.", reaction: "Another app telling me my season. Scrolling.", pick: 1, stop: "no", comment: "no", save: "no", share: "no", click: "no", fix: "Open on the $300 appointment it replaced, not the app.", took_away: "Nothing I can use.", heard: "lost" },
  ],
  panel_check: { metric: "intent", posts: 8, pairs: 28, agreed: 21, fit: "tracks" },
};
// The same panel with nothing to test it on yet: words only, no chips, and
// personas that read the post exactly as anyone would.
const REVIEW_PANEL_UNTESTED = {
  ...REVIEW_WITH_PERSONAS,
  baseline: { ...REVIEW_WITH_PERSONAS.baseline, pick: 0, stop: "maybe", comment: "no", save: "maybe", share: "no", click: "no" },
  personas: REVIEW_WITH_PERSONAS.personas.slice(0, 2).map((r) => ({ ...r, pick: 0, stop: "maybe", comment: "no", save: "maybe", share: "no", click: "no" })),
  panel_check: null,
};
const REVIEW_STALE = {
  ...REVIEW_SCORED, overall: 67, stale: true, checks: REVIEW_CHECKS,
  scored_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
};
const REVIEW_UNSCORED = {
  overall: null, content_score: null, band: null, stale: false, scored_at: "", notes: "", markers: [],
  checks: failing({ slides_have_images: ["slide-03", "slide-06"], caption_present: [], no_placeholder_text: ["slide-02", "caption"] }),
};

// The run's own notice comes first: it is what the opening turn was built
// from, before any tool ran.
// One reply, start to finish, for the chat scenes: the Solo week's question,
// what Duct read to answer it, a question it asked on the way, what it kept,
// and a change to approve. The pulls include a first try that stopped for an
// account, which the chat folds into the pull that followed (lib/transcript.js).
const REPLY_WINDOW = { date_from: "2026-09-08", date_to: "2026-09-14" };
const VERIFY_REPORT = [
  "Checked every figure the brief quotes against its source, 8 to 14 September.",
  "",
  "**Trust these numbers**",
  "- **Signups:** 812, matches Google Analytics",
  "- **Cost per signup, PMax · Freelancers:** €19.40, matches Google Ads",
  "- **Cost per signup, Brand search:** €8.70, matches Google Ads",
  "- **Still here after 7 days, PMax Android:** 31%, matches Google Analytics",
  "- **MRR:** €18,400, matches Stripe",
  "- **Rage-click clusters:** 3, matches Microsoft Clarity",
  "",
  "**Could not verify**",
  "- None",
].join("\n");
const REPLY_PULLS = [
  { id: "cr-ads", kind: "data", status: "success", title: "google_ads_campaigns", source: "google_ads", meta: { ...REPLY_WINDOW, rows: 42 } },
  { id: "cr-ga-wait", kind: "data", status: "error", reason: "needs_account", error: "Call SelectAccount first, then fetch again.", title: "ga4_retention_by_source", source: "ga4", meta: { ...REPLY_WINDOW } },
  { id: "cr-ga", kind: "data", status: "success", title: "ga4_retention_by_source", source: "ga4", meta: { ...REPLY_WINDOW, rows: 1204 } },
  { id: "cr-stripe", kind: "data", status: "success", title: "stripe_subscriptions", source: "stripe", meta: { ...REPLY_WINDOW, rows: 96 } },
  { id: "cr-clarity", kind: "data", status: "success", title: "clarity_rage_clicks", source: "clarity", meta: { ...REPLY_WINDOW, rows: 3 } },
  { id: "cr-verify", kind: "subagent", tool: "task", status: "success", title: "verify", meta: { summary: VERIFY_REPORT.slice(0, 140), report: VERIFY_REPORT } },
];
const REPLY_QUESTION = {
  event: AgentEvent.QUESTIONS_REQUIRED,
  interrupt_id: "preview-reply-question",
  questions: [
    {
      question: "Which should the brief lead with?",
      header: "Lead",
      multiSelect: false,
      options: [
        { label: "Retention", description: "Who is still here after a week, by source." },
        { label: "Cost per signup", description: "CPA against the €12 target, by campaign." },
        { label: "Both, briefly", description: "A paragraph each, no deep dive." },
      ],
    },
  ],
};
const REPLY_CHANGE_SET = {
  change_set_id: "cs_reply",
  connector_type: "google_ads",
  account_name: "Solo · EU",
  title: "Pause Performance Max, keep brand search",
  context: "PMax · Freelancers costs €19.40 a signup against your €12 target.",
  status: "proposed",
  source: "agent",
  applied_by: "",
  changes: [
    { id: "r1", op_type: "pause_campaign", diff: "Pause PMax · Freelancers", status: "pending", destructive: true },
    { id: "r2", op_type: "add_negative_keywords", diff: "Add 14 negative keywords to Brand search", status: "pending" },
    { id: "r3", op_type: "set_campaign_budget", diff: "Raise Brand search from €40 to €60 a day", status: "blocked",
      guardrail_violations: ["Over the 25% budget limit on this account"] },
  ],
};
const REASONING = "ROAS rose because spend fell faster than revenue. Check whether the campaign that grew is the one whose users stay.";
// The turn the 2026-12-14 review photographed: work on two servers, cut by a
// compaction, a memory kept, reasoning, then a stop.
const turnTool = (id, server, title, extra = {}) => ({
  id, kind: "connected_tool", status: "success", tool: "CallConnectedTool", title, source: server,
  subtitle: server === "posthog" ? "PostHog" : "OpenSEO", meta: {}, ...extra,
});
const TURN_NOTES = [
  { role: ChatRow.USER, text: "Where is Duct with its organic growth?", at: Date.now() - 2 * 3600_000 },
  { role: ChatRow.NOTICE, kind: "model", label: "Claude Opus 5.5", model: "claude-opus-5-5" },
  { role: ChatRow.ACTIVITY, activity: turnTool("t1", "openseo", "", { meta: { listing: true } }) },
  { role: ChatRow.ACTIVITY, activity: turnTool("t2", "posthog", "", { meta: { listing: true } }) },
  { role: ChatRow.ACTIVITY, activity: turnTool("t3", "openseo", "get_search_console_performance") },
  { role: ChatRow.NOTICE, kind: "compacted", before: 180000, after: null, summary: "" },
  { role: ChatRow.ACTIVITY, activity: turnTool("t4", "openseo", "list_google_analytics_properties") },
  { role: ChatRow.ACTIVITY, activity: turnTool("t5", "posthog", "exec") },
  { role: ChatRow.ACTIVITY, activity: turnTool("t6", "posthog", "exec") },
  { role: ChatRow.MEMORY_NOTE, memories: [{ memory_id: "preview-ga", title: "getduct.ai Google Analytics is property 528408137, not DesignSense AI" }] },
  { role: ChatRow.ASSISTANT, text: "", thinking: "The GA4 property on file was the wrong site; the right one is 528408137. Search Console shows 71 clicks over the window.", thinkingStartedAt: 1, thinkingEndedAt: 9000 },
  { role: ChatRow.NOTICE, kind: "stopped", text: "Stopped here — the turn was interrupted." },
];
// A thread opened again the next day, on another model than it last ran on:
// nothing has been asked since, so the model is not news yet.
const REOPENED = [
  { role: ChatRow.USER, text: "Which page should I fix first?" },
  { role: ChatRow.ASSISTANT, text: "The freelance tax guide. It slipped from position 3 to 6 and lost 537 clicks in two weeks.", at: Date.now() - 21 * 3600_000 },
  { role: ChatRow.NOTICE, kind: "model", label: "Claude Opus 5.5", model: "claude-opus-5-5", from: "gemini-3.8-flash" },
];
// A long answer in the shape the canvas agent wrote them in December 2026
// (a goal restated, run-in labels, nested lists, a numbered close), with the
// figures invented. The renderer has to make this readable, because replies
// like it are already stored.
const LONG_REPLY_TODAY = [
  "You want to know whether organic search for your shop is growing, flat or slipping, and why. You'll have a verdict on the last four weeks against the four before, the pages behind it, and the next moves.",
  "",
  "Organic search has stalled. In the last four weeks (16 November to 13 December), Google clicks fell to 212, against 298 in the four weeks before. Google showed the site about as often (41,200 times against 40,900), so the drop is in clicks, not visibility. Your two gift-guide pages are slipping, and they're where to start. The report on your board is updated.",
  "",
  "**What's behind it:**",
  "- **Homepage:** it accounts for 31 of the 86 lost clicks. Its brand ranking barely moved (position 2.1, was 1.8), so this part is probably noise.",
  "- **The two gift guides:** this is the real slide.",
  "  - Candle gift guide: dropped from position 6.2 to 11.4 and from 61 clicks to 18.",
  "  - Scent quiz: dropped from 8.9 to 13.0.",
  "",
  "  Both get thousands of impressions at positions where few people click. The slide started before the 10 December retitles, so those changes didn't cause it.",
  "- **Healthy:** impressions grew from about 900 a day in September to about 1,400 by late October, and have held there.",
  "",
  "**What the data can't settle:**",
  "- The 10 December changes have only 4 days of data.",
  "- 40 of the 212 clicks have no visible search, so I can't say how much is brand.",
  "- Google Analytics is tied to another property, so I couldn't cross-check visits.",
  "",
  "**Next:**",
  "1. Rebuild the two gift-guide pages: add a comparison table and link both from the homepage. I can draft that copy now.",
  "2. Check again on 7 January, four weeks after the changes.",
  "3. Reconnect Google Analytics to the shop's own property (that one's yours).",
].join("\n");

// The same findings written the way the reply rules ask (item 8 of the canvas
// agent's HOW_YOU_WORK, and SayGoal's note): the answer first and in bold,
// one idea a paragraph, what could not be checked said once, one next step.
// No table: on the canvas the figures are a frame on the board.
const LONG_REPLY_TARGET = [
  "**Organic search has stalled: clicks fell from 298 to 212 in four weeks, while Google showed the site just as often.** Your two gift guides slipped down page one, so start there.",
  "",
  "**Why**",
  "Both guides fell off the top of page one, where most clicks happen: the candle guide from position 6 to 11, the scent quiz from 9 to 13. The slide began before your 10 December retitles, so those didn't cause it. The homepage lost clicks too, but its brand ranking barely moved, so that part is likely noise.",
  "",
  "**What I couldn't check**",
  "The retitles have only four days of data. Google Analytics points at another property, so I couldn't cross-check visits.",
  "",
  "**Next**",
  "I'll draft a comparison table for both guides, linked from the homepage. Look again on 7 January. The figures are in the report on your board.",
].join("\n");

// Where a chat does draw a table (a stored reply, an agent with no board):
// rules between rows, figures on the right in the numeric face.
const REPLY_TABLE = [
  "Spend and return by campaign, last 7 days. `Performance Max` brings back least:",
  "",
  "| Campaign | Spend | Back per €1 |",
  "|---|---:|---:|",
  "| Brand search | €420 | €6.10 |",
  "| Performance Max | €1,180 | €0.90 |",
  "| Spring sale, Meta | €640 | €1.70 |",
].join("\n");

const CHAT_REPLY = [
  { role: ChatRow.USER, text: "Why are signups down when ROAS is up?" },
  { role: ChatRow.MEMORY_RECALL, memories: [
    { id: "m_1a2b3c4d", memory_id: "preview-1", kind: "goal", title: "Target cost per signup is €12" },
    { id: "m_5e6f7a8b", memory_id: "preview-2", kind: "decision", title: "Leave the Legacy brand campaign alone" },
    { id: "m_9c0d1e2f", memory_id: "preview-3", kind: "status", title: "PMax · Freelancers launched 1 September" },
  ] },
  ...REPLY_PULLS.map((activity) => ({ role: ChatRow.ACTIVITY, activity })),
  { role: ChatRow.ASSISTANT, text: "One thing before I write this up.", thinking: REASONING, thinkingStartedAt: 1000, thinkingEndedAt: 7000 },
  { role: ChatRow.PAUSE_ANSWER, pause: REPLY_QUESTION, answers: { [REPLY_QUESTION.questions[0].question]: "Retention" } },
  { role: ChatRow.MEMORY_NOTE, memories: [{ id: "m_77aa88bb", memory_id: "preview-4", kind: "finding", title: "PMax Android users leave within a week" }] },
  { role: ChatRow.ASSISTANT, text: "Retention it is. **ROAS is up 14%, and that is the problem:** the campaign driving it brings in Android users who leave within a week. The brief is on the right. One change to approve below." },
  { role: ChatRow.CHANGE_SET_CARD, changeSet: REPLY_CHANGE_SET },
  { role: ChatRow.ASSISTANT, text: "The Legacy brand campaign (`Solo · Brand · Legacy`) stays untouched, as you asked in August.", at: Date.now() - 60_000 },
];
// A content run reads no connector: its folded line names its steps instead.
const CONTENT_BURST = [
  { id: "cb-1", kind: "context", tool: "fetch_brand_context", status: "success", title: "", meta: {} },
  { id: "cb-2", kind: "context", tool: "fetch_topic_bank", status: "success", title: "", meta: { count: 18 } },
  { id: "cb-3", kind: "web_search", status: "success", title: "balayage aftercare questions 2026", meta: { source_count: 6 } },
  { id: "cb-4", kind: "image", status: "success", title: "A stylist's hands holding a printed brief", meta: {} },
];
const FAILED_BURST = [
  REPLY_PULLS[0],
  { id: "fb-gsc", kind: "data", status: "error", reason: "reauth_required", error: "Token has been expired or revoked.", title: "gsc_queries", source: "gsc", meta: { ...REPLY_WINDOW } },
  REPLY_PULLS[3],
];
// An HTML brief part-way through: the title and two sections have closed.
const BRIEF_SO_FAR = [
  '<!doctype html><html><head><title>Signups brief</title><style>.kpi{display:grid}</style></head><body>',
  "<h1>Signups are down. ROAS is up. Same campaign.</h1>",
  '<section class="kpi"><h2>The decision</h2><p>Pause PMax &amp; keep brand search.</p></section>',
  '<section><h2>Findings</h2><div class="card"><p>Android users from PMax',
].join("");

const ACTIVITIES = [
  contextActivity({ resume: false, blocks: { business_context: "…", user_context: "…", memory: "…", data_sources: "ga4, gsc", artifact_format: "html" } }, "context-1"),
  ...activitiesFromEvents(TOOL_TRAFFIC),
];

// MCP servers, shaped exactly as /api/user/mcp/presets and /servers return
// them (backend/service/mcp/presets.py, store.list_servers).
const MCP_PRESETS = [
  { id: "openseo", label: "OpenSEO", url: "https://app.openseo.so/mcp", home: "https://openseo.so", publisher: "OpenSEO", key_url: "https://app.openseo.so/settings", trust_read_only: true },
  { id: "notion", label: "Notion", url: "https://mcp.notion.com/mcp", home: "https://www.notion.so", publisher: "Notion", key_url: "", trust_read_only: true },
  { id: "linear", label: "Linear", url: "https://mcp.linear.app/mcp", home: "https://linear.app", publisher: "Linear", key_url: "", trust_read_only: true },
  { id: "posthog", label: "PostHog", url: "https://mcp.posthog.com/mcp", home: "https://posthog.com", publisher: "PostHog", key_url: "https://app.posthog.com/settings/user-api-keys", trust_read_only: true },
  { id: "railway", label: "Railway", url: "https://mcp.railway.com", home: "https://railway.com", publisher: "Railway", key_url: "", trust_read_only: false },
  { id: "cloudflare", label: "Cloudflare", url: "https://mcp.cloudflare.com/mcp", home: "https://www.cloudflare.com", publisher: "Cloudflare", key_url: "", trust_read_only: false },
  { id: "hubspot", label: "HubSpot", url: "https://mcp.hubspot.com", home: "https://www.hubspot.com", publisher: "HubSpot", key_url: "", trust_read_only: false, pre_registered: true },
];

const mcpServer = (id, fields) => ({
  id,
  key: id,
  preset: "",
  auth: "oauth",
  status: "connected",
  last_validated_at: "2026-10-18T09:00:00Z",
  created_at: "2026-10-12T09:00:00Z",
  ...fields,
});

const MCP_NONE = [];

const MCP_SERVERS = [
  mcpServer("openseo", { url: "https://app.openseo.so/mcp", name: "OpenSEO", preset: "openseo", auth: "key" }),
  mcpServer("notion", { url: "https://mcp.notion.com/mcp", name: "Notion", preset: "notion", status: "needs_reauth" }),
  mcpServer("acme", {
    url: "https://mcp.acme-internal-tools.example.com/v1/mcp",
    name: "Acme customer relationship manager (production workspace)",
    auth: "none",
  }),
];

// One server per reason the backend records (store.PROBLEM), so every
// "Needs attention" line is on screen at once.
const MCP_ATTENTION = [
  mcpServer("openseo", { url: "https://app.openseo.so/mcp", name: "OpenSEO", preset: "openseo", auth: "key", status: "needs_reauth", problem: "key_refused", problem_at: "2026-11-01T08:12:00Z" }),
  mcpServer("notion", { url: "https://mcp.notion.com/mcp", name: "Notion", preset: "notion", status: "needs_reauth", problem: "signed_out", problem_at: "2026-10-30T19:40:00Z" }),
  mcpServer("linear", { url: "https://mcp.linear.app/mcp", name: "Linear", preset: "linear", status: "needs_reauth", problem: "unreadable" }),
  mcpServer("posthog", { url: "https://mcp.posthog.com/mcp", name: "PostHog", preset: "posthog", status: "failing", problem: "unreachable", problem_at: "2026-11-02T03:05:00Z" }),
  mcpServer("docs", { url: "https://mcp.docs-search.example.com/mcp", name: "Docs search", auth: "none", status: "needs_reauth", problem: "auth_required" }),
  mcpServer("acme", { url: "https://mcp.acme-tools.example.com/mcp", name: "Acme CRM", status: "failing", problem: "failing" }),
  // From a Duct older than recorded reasons: a status alone.
  mcpServer("railway", { url: "https://mcp.railway.com", name: "Railway", preset: "railway", status: "needs_reauth" }),
];

// A run's connected-tool traffic as the recorder stores it: what the agent
// asked each server, and what came back. Every outcome the row has words for.
const MCP_TRAFFIC = [
  use("ListConnectedTools", "m1", {}),
  returned("ListConnectedTools", "m1", { servers: [{ server: "openseo", name: "OpenSEO", status: "ok", tools: [] }], note: "data" }),
  use("CallConnectedTool", "m2", { server: "openseo", tool: "get_keyword_metrics", arguments: "{\"keywords\": [\"open source seo\"]}" }),
  returned("CallConnectedTool", "m2", { status: "ok", server: "openseo", name: "OpenSEO", tool: "get_keyword_metrics", content: "…" }),
  use("CallConnectedTool", "m3", { server: "notion", tool: "create_page", reason: "To file the brief in the team wiki." }),
  returned("CallConnectedTool", "m3", { status: "skipped", server: "notion", tool: "create_page", message: "The user did not approve this call." }),
  use("CallConnectedTool", "m4", { server: "linear", tool: "create_issue" }),
  returned("CallConnectedTool", "m4", { status: "needs_approval", server: "linear", tool: "create_issue", message: "Nobody is here to approve it." }),
  use("CallConnectedTool", "m4b", { server: "notion", tool: "update_page" }),
  returned("CallConnectedTool", "m4b", { status: "arguments_too_long", server: "notion", name: "Notion", tool: "update_page", message: "Too long to show for approval, so nothing was sent." }),
  use("CallConnectedTool", "m5", { server: "notion", tool: "search" }),
  returned("CallConnectedTool", "m5", { server: "notion", name: "Notion", status: "reauth_required", message: "Notion refused the stored sign-in. Reconnect it in the Toolbox." }),
  use("CallConnectedTool", "m6", { server: "posthog", tool: "query_insights" }),
  returned("CallConnectedTool", "m6", { server: "posthog", name: "PostHog", status: "unreachable", message: "mcp.posthog.com did not answer within 30 seconds." }),
  use("CallConnectedTool", "m7", { server: "openseo", tool: "research_keywords" }),
  returned("CallConnectedTool", "m7", { status: "tool_error", server: "openseo", name: "OpenSEO", tool: "research_keywords", content: "Out of credits." }),
  use("CallConnectedTool", "m8", { server: "openseo", tool: "rank_everything" }),
  returned("CallConnectedTool", "m8", { status: "unknown_tool", server: "openseo", tool: "rank_everything", tools: ["get_keyword_metrics"], message: "OpenSEO has no tool by that name." }),
];

const MCP_ACTIVITIES = [
  ...activitiesFromEvents(MCP_TRAFFIC),
  { id: "m9", kind: "connected_tool", tool: "CallConnectedTool", status: "running", title: "get_serp_results", source: "openseo", subtitle: "", meta: { listing: false } },
];

// A read through PostHog's one tool: the card offers every read in this project.
const TOOL_APPROVAL_READ = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-approval-read",
  server: "posthog",
  server_name: "PostHog",
  server_url: "https://mcp.posthog.com/mcp",
  tool: "exec",
  tool_title: "Execute PostHog command",
  reason: "To count visits to getduct.ai arriving from Google, last 4 weeks against the 4 before.",
  why: "not_read_only",
  read_call: "execute-sql",
  arguments: JSON.stringify({ command: 'call execute-sql {"query": "SELECT count() FROM events WHERE event = \'$pageview\'"}' }, null, 2),
};
const TOOL_APPROVAL = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-approval",
  server: "notion",
  server_name: "Notion",
  server_url: "https://mcp.notion.com/mcp",
  tool: "notion-create-pages",
  tool_title: "Create pages",
  reason: "To file this week's brief in your Growth wiki, under Weekly briefs.",
  arguments: JSON.stringify(
    { parent: { page_id: "1a2b3c4d" }, pages: [{ properties: { title: "Organic growth, week of 13 Oct" }, content: "## What changed\n…" }] },
    null,
    2,
  ),
};

// The agent's publish (agents/content/publishing.publish_card): the same
// card, read from the post and the scheduler rather than the model's words.
const PUBLISH_APPROVAL = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-publish-approval",
  server: "zernio",
  server_name: "Zernio",
  server_url: "https://zernio.com",
  tool: "publish_post",
  tool_title: "",
  reason: "Why your colours look off under office lights",
  why: "publishes",
  fingerprint: "preview",
  arguments: JSON.stringify(
    {
      post: "Why your colours look off under office lights",
      channel: "tiktok",
      accounts: ["101"],
      when: "2026-11-13T09:00:00+01:00",
      as_a_tiktok_draft: false,
      caption: "Your foundation isn't wrong, your lighting is. Three fixes before Monday's call.",
      replies: [],
      replies_you_post_by_hand: 0,
      media: ["slide-01.png", "slide-02.png", "slide-03.png", "slide-04.png", "slide-05.png", "slide-06.png"],
    },
    null,
    2,
  ),
};

// The content agents' TikTok search (agents/tools/discover.py): the same
// card, with the arguments Discover's policy built and its own words.
// A folder the person attached (#603): the file is named inside its folder,
// never by a path on the disk (agents/core/device_backend.py).
const FOLDER_TRASH_APPROVAL = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-folder-trash",
  server: "Exports",
  server_name: "Exports",
  tool: "q2/signups-old.csv",
  tool_title: "signups-old.csv",
  reason: "The Q3 export has every row this one has, and you asked to tidy the folder.",
  why: "trashes_file",
  arguments: "",
};

const FOLDER_EDIT_APPROVAL = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-folder-edit",
  server: "Launch",
  server_name: "Launch",
  tool: "plan.md",
  tool_title: "plan.md",
  reason: "",
  why: "edits_their_file",
  arguments: "Where it says:\nSignups target: 900 a week\n\nIt will say:\nSignups target: 1,000 a week (Q3 ran 812 at best)",
};

const TIKTOK_APPROVAL = {
  event: AgentEvent.TOOL_APPROVAL_REQUIRED,
  interrupt_id: "preview-tiktok-approval",
  server: "apify",
  server_name: "Apify",
  server_url: "https://apify.com",
  tool: "discover_tiktok",
  tool_title: "",
  reason: "To see which skincare hooks are pulling saves this week before I re-think Thursday's post.",
  why: "spends_credits",
  arguments: JSON.stringify(
    { hashtags: ["skincareroutine", "glassskin"], resultsPerPage: 30, shouldDownloadVideos: false, shouldDownloadCovers: false, shouldDownloadSubtitles: false },
    null,
    2,
  ),
};

// The AskUserQuestion pause in the shape the agent is told to write
// (agents/core/lc.py): a label that is the choice itself, one clause under it.
// The card draws these as rows; a question whose options are all a word or
// three and carry no description gets chips instead.
const QUESTIONS_DIRECTION = {
  event: AgentEvent.QUESTIONS_REQUIRED,
  interrupt_id: "preview-questions-direction",
  questions: [
    {
      question: "Where should the plan for 8–30 November go?",
      header: "Direction",
      multiSelect: false,
      options: [
        { label: "Keep the current plan", description: "The 23 days as scheduled: 16 videos, 4 slideshows, 3 cheat sheets." },
        { label: "Pivot to cheat sheets", description: "More image cheat sheets and shopping carousels to break the saves stall." },
        { label: "Double down on video", description: "Before-and-afters only, the format with the best completion." },
        { label: "Start over", description: "Clear the schedule and draft a new angle for one audience." },
      ],
    },
  ],
};

const QUESTIONS_QUICK = {
  event: AgentEvent.QUESTIONS_REQUIRED,
  interrupt_id: "preview-questions-quick",
  questions: [
    {
      question: "Which channel should the first week lead on?",
      header: "Channel",
      multiSelect: false,
      options: [{ label: "Instagram" }, { label: "TikTok" }, { label: "YouTube Shorts" }],
    },
    {
      question: "What should the posts push?",
      header: "Goal",
      multiSelect: true,
      options: [{ label: "Trial sign-ups" }, { label: "Saves" }, { label: "Follows" }, { label: "Comments" }],
    },
  ],
};

const QUESTIONS_EDGES = {
  event: AgentEvent.QUESTIONS_REQUIRED,
  interrupt_id: "preview-questions-edges",
  questions: [
    {
      question: "Welche Zielgruppe soll der Plan für die zweite Novemberhälfte in den Mittelpunkt stellen?",
      header: "Zielgruppe",
      multiSelect: false,
      options: [
        {
          label: "Wiederkehrende Kundinnen und Kunden mit abgelaufener Testphase",
          description: "Die Gruppe mit der höchsten Abschlussquote im Oktober, aber ohne einen einzigen gespeicherten Beitrag seit drei Wochen.",
        },
        { label: "Neue Besucher aus der Suche", description: "Kurze Erklärvideos, die die erste Frage beantworten." },
      ],
    },
    {
      question: "Keep the Thursday slot?",
      header: "Slot",
      multiSelect: false,
      options: [{ label: "Yes" }],
    },
    {
      question: "Which of the three series carries on, if any?",
      header: "Series",
      multiSelect: true,
      options: [
        { label: "Before and after", description: "Six episodes posted, completion holding." },
        { label: "One-minute cheat sheet", description: "Three posted, the only series with saves." },
        { label: "Founder diary", description: "Two posted, no signal yet." },
      ],
    },
  ],
};

// A card after its answer (PauseCard's `answer`): what the person sent, in the
// shape each card sends it. The same shapes the backend stores as an `answer`
// row, so these are also what a reopened thread draws.
const ANSWER_DIRECTION = { [QUESTIONS_DIRECTION.questions[0].question]: "Pivot to cheat sheets" };
const ANSWER_DIRECTION_OTHER = {
  [QUESTIONS_DIRECTION.questions[0].question]: "Keep the plan, but move the three cheat sheets to Sundays",
};
const ANSWER_QUICK = {
  [QUESTIONS_QUICK.questions[0].question]: "TikTok",
  [QUESTIONS_QUICK.questions[1].question]: "Saves, Follows",
};
// "Let Duct decide" sends every question back empty.
const ANSWER_QUICK_LEFT = {
  [QUESTIONS_QUICK.questions[0].question]: "",
  [QUESTIONS_QUICK.questions[1].question]: "",
};

// The agent needs a source the project has not connected (RequestConnection).
const CONNECTION_REQUEST = {
  event: AgentEvent.CONNECTION_REQUIRED,
  interrupt_id: "preview-connection",
  connector_id: "gsc",
  label: "Search Console",
  reason: "To see which searches bring people to the pricing page, and which stopped.",
  auth_kind: "oauth",
  authorize_path: "/auth/google/authorize",
};
// Connected, but Google refused the stored sign-in: the card asks again.
const RECONNECT_REQUEST = {
  ...CONNECTION_REQUEST,
  interrupt_id: "preview-reconnect",
  reason: "To compare the last four weeks of organic search with the four before.",
  reconnect: true,
};
// A Search Console account with creator profiles beside its sites: long
// ids that are their own names, on one line each.
// An agency's Ads login: dozens of client accounts, and one it reads now.
const AGENCY_CLIENTS = ["Lefties shop", "Northwind Dental", "Casa Valencia", "Bluebird Yoga", "Orchard Bakery", "Harbor Legal", "Pixel Forge", "Sunrise Pediatrics", "Granite Roofing", "Tidewater Kayaks", "Maple Street Books", "Copperline Coffee", "Riverside Vets", "Atlas Movers", "Juniper Florist", "Summit Physio", "Lantern Studio", "Oakridge Realty", "Brightside Solar", "Fable & Fern"];
const ACCOUNT_REQUEST_MANY = {
  event: AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  interrupt_id: "preview-account-many",
  connector_id: "google_ads",
  label: "Google Ads",
  current: "382-114-7720",
  candidates: [
    { account_id: "382-114-7720", account_name: "Lefties shop" },
    ...AGENCY_CLIENTS.slice(1).flatMap((name, i) => [
      { account_id: `${410 + i}-220-${1000 + i * 37}`, account_name: name },
      { account_id: `${510 + i}-330-${2000 + i * 41}`, account_name: `${name} · Brand` },
    ]),
  ],
};
const ACCOUNT_REQUEST_LONG = {
  event: AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  interrupt_id: "preview-account-long",
  connector_id: "gsc",
  label: "Google Search Console",
  candidates: [
    { account_id: "sc-creator-profile:twitter.com/5hirish", account_name: "sc-creator-profile:twitter.com/5hirish" },
    { account_id: "sc-creator-profile:youtube.com/channel/elq6davgu-oakstgd57ska", account_name: "sc-creator-profile:youtube.com/channel/elq6davgu-oakstgd57ska" },
    { account_id: "sc-domain:getduct.ai", account_name: "getduct.ai" },
    { account_id: "https://getduct.ai/", account_name: "https://getduct.ai/" },
    { account_id: "sc-domain:maxauralab.com", account_name: "maxauralab.com" },
  ],
};
// What a reopened thread knows of it: the call it interrupted, nothing else.
const CONNECTION_REQUEST_REPLAYED = {
  event: AgentEvent.CONNECTION_REQUIRED,
  connector_id: "gsc",
  reason: CONNECTION_REQUEST.reason,
};

// The connector is authorized and has more than one property (SelectAccount).
const ACCOUNT_REQUEST = {
  event: AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  interrupt_id: "preview-account",
  connector_id: "ga4",
  label: "Google Analytics",
  candidates: [
    { account_id: "412338871", account_name: "Sictec — Web" },
    { account_id: "398110254", account_name: "Sictec — App" },
    { account_id: "301775620", account_name: "Sictec Schweiz (alte Property, nur lesen)" },
  ],
};
const ACCOUNT_ANSWER = { account_id: "412338871", account_name: "Sictec — Web" };
// Reopened: only the chosen account was stored, so it is the one chip.
const ACCOUNT_REQUEST_REPLAYED = {
  event: AgentEvent.ACCOUNT_SELECTION_REQUIRED,
  connector_id: "ga4",
  candidates: [ACCOUNT_ANSWER],
};

const TOOL_APPROVAL_LONG = {
  ...TOOL_APPROVAL,
  interrupt_id: "preview-approval-long",
  server: "acme",
  server_name: "Acme customer relationship manager (production workspace)",
  server_url: "https://mcp.acme-internal-tools.example.com/v1/mcp",
  tool: "bulk_update_contacts",
  tool_title: "",
  reason: "",
  // Added by address, so Duct asks even though the server calls it read-only.
  why: "added_by_address",
  // Long, and whole: the backend refuses a call too long to show rather than
  // cutting it, so the fold scrolls instead.
  arguments: JSON.stringify(
    { contacts: Array.from({ length: 40 }, (_, i) => ({ id: `c_${i}`, lifecycle_stage: "customer", owner: "growth@acme.example" })) },
    null,
    2,
  ),
};

// Reports Duct designed, as the library lists them: the run left out, so a
// card reads the whole row (`loadRow`) and draws it with its own view.
const DESIGNED_GALLERY_ROWS = Object.fromEntries([STORY_ROW, PAGE_ROW, APP_ROW].map((row) => [row.id, row]));
const DESIGNED_GALLERY = [
  [STORY_ROW, "report"],
  [PAGE_ROW, "report"],
  [APP_ROW, "app"],
].map(([row, type], i) => ({
  id: row.id, group_id: row.group_id, title: row.title, version: 1, version_count: 1, type,
  content_type: row.content_type, has_content: false, meta: {}, created_at: new Date(Date.now() - (i + 1) * 3600_000).toISOString(),
}));
// And a picture and a clip Duct made, as the library lists them beside.
const LIBRARY_MEDIA = () => CANVAS_MEDIA.map((made, i) => ({
  id: made.id, type: "media", created_at: new Date(Date.now() - (i + 4) * 3600_000).toISOString(),
  asset: { ...fromHere(made), created_at: new Date(Date.now() - (i + 4) * 3600_000).toISOString() },
}));
const GALLERY_DOCS = [
  { id: "g1", group_id: "g1", title: "Organic growth, week of 8 Sept", version: 3, version_count: 3, content_type: "text/markdown", has_content: true, created_at: new Date(Date.now() - 2 * 3600_000).toISOString() },
  { id: "g2", group_id: "g2", title: "Paid ads, week of 1 Sept", version: 1, version_count: 1, content_type: "text/html", has_content: true, created_at: new Date(Date.now() - 6 * 86400_000).toISOString() },
  { id: "never", group_id: "g3", title: "Landing-page audit, 24 Aug", version: 2, version_count: 2, content_type: "text/markdown", has_content: true, created_at: new Date(Date.now() - 20 * 86400_000).toISOString() },
  { id: "g4", group_id: "g4", title: "Signup funnel, paid search", version: 1, version_count: 1, content_type: "image/svg+xml", has_content: true, created_at: new Date(Date.now() - 3 * 86400_000).toISOString() },
];
// A figure the agent drew itself, the way every frontier model can: a funnel
// with the numbers on it. The card shows it as a picture, never as source.
// Named colours because the figure is content with its own palette, like a
// slide; the hex ratchet guards chrome, not what an agent drew.
const GALLERY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 260" font-family="system-ui, sans-serif" font-size="14">
  <rect x="40" y="20" width="400" height="44" rx="6" fill="darkorange"/>
  <text x="240" y="48" text-anchor="middle" fill="white">Paid sessions · 2,681</text>
  <rect x="90" y="84" width="300" height="44" rx="6" fill="sandybrown"/>
  <text x="240" y="112" text-anchor="middle" fill="black">Signups · 418</text>
  <rect x="140" y="148" width="200" height="44" rx="6" fill="peachpuff"/>
  <text x="240" y="176" text-anchor="middle" fill="black">First render · 210</text>
  <rect x="190" y="212" width="100" height="36" rx="6" fill="seashell"/>
  <text x="240" y="236" text-anchor="middle" fill="black">Paid · 0</text>
</svg>`;
const GALLERY_CONTENT = { g1: BRIEF_MARKDOWN, g2: GALLERY_HTML, g4: GALLERY_SVG };

const DESK_ACTIVITY = [
  { id: "a1", category: "check", action: "checked_search_console", summary: LONG_TITLE, source: "auto", created_at: "2026-09-09T05:57:00Z" },
  { id: "a2", category: "sync", action: "synced_ga4", summary: "", source: "agent", created_at: "2026-09-09T05:40:00Z" },
  { id: "a3", category: "change", action: "applied_change", summary: "Applied: pause 3 underperforming ad groups", source: "agent", created_at: "2026-09-08T18:12:00Z" },
];

// Delayed on purpose: after the first paint, dispatch `visibilitychange` in
// the frame and confirm the desk stays visible while this re-read is pending.
const PREVIEW_DESK_DATA = {
  memories: [],
  conversations: [
    {
      id: "preview-thread",
      status: "active",
      run_status: "running",
      title: "Check our Google Search performance",
      created_at: "2026-09-09T06:00:00Z",
      last_active_at: "2026-09-09T06:00:00Z",
      last_seq: 4,
    },
  ],
  artifacts: [],
  activity: DESK_ACTIVITY,
  changeSets: [],
  sourceCount: 2,
};
const loadPreviewDesk = stubLoader(PREVIEW_DESK_DATA, { delayMs: 500 });

// The same desk as it was a moment ago, which is what an overtaken load is
// carrying: a thread that has since finished, still saying "Working…".
const PREVIEW_DESK_STALE = {
  ...PREVIEW_DESK_DATA,
  activity: [],
  conversations: [
    { ...PREVIEW_DESK_DATA.conversations[0], title: "Stale answer — the desk must never show this" },
  ],
};

/** Answers out of order on purpose: slow first, fast afterwards. */
function racingLoader() {
  let asked = 0;
  return async function load() {
    asked += 1;
    const first = asked === 1;
    await new Promise((r) => setTimeout(r, first ? 1500 : 150));
    return first ? PREVIEW_DESK_STALE : PREVIEW_DESK_DATA;
  };
}

/**
 * The race, driven for you.
 *
 * The overtaking refresh has to be issued while the first load is still in
 * flight, and a second and a half is not a window anyone hits from a console —
 * so the scene fires it rather than asking for it. `useMemo` rather than module
 * scope: the loader must keep one identity for as long as the desk is mounted
 * (it is a dependency of the desk's refresh, and a new one every render would
 * restart the load forever), and must start over on the next mount, or the
 * scene works once per page load and shows a finished desk ever after.
 */
const CATALOG_TONE = { connected: "on", attention: "partial", available: "off" };
const CATALOG_STATUS = { connected: "Connected", attention: "Needs reconnecting", available: "Not connected" };

/** A fixture entry as the tile the page would draw for it. */
function catalogTile(entry, extra = {}) {
  return (
    <ConnectorTile
      key={entry.id}
      logo={<EntityAvatar name={entry.logo} className="conn-favicon" />}
      title={entry.title}
      description={entry.description}
      source={entry.origin === "duct" ? NATIVE_SOURCE : mcpSource(entry.publisher)}
      tone={CATALOG_TONE[entry.status]}
      status={CATALOG_STATUS[entry.status]}
      onClick={() => {}}
      {...extra}
    />
  );
}

// Folders a desktop app has granted, for the Toolbox scenes: two found, one
// moved since. `last_used` is seconds, as the shell sends it.
const SCENE_FOLDERS = {
  supported: true,
  grants: [
    { grant_id: "g1", name: "Q3 exports", available: true, last_used: 1764400000 },
    { grant_id: "g2", name: "Board decks and recordings from the offsite", available: true, last_used: 1763000000 },
    { grant_id: "g3", name: "Old campaign", available: false, last_used: 1760000000 },
  ],
  revoke: async () => true,
  add: async () => null,
};

/** One generated catalogue through the real browser, search and filters live.
 *  `folders` adds the desktop app's folders among what is yours. */
function CatalogScenario({ id, initialFilters, folders = null, desktop = false }) {
  const entries = useMemo(
    () => catalogScenario(id).map((e) => ({ ...e, render: () => catalogTile(e) })),
    [id],
  );
  const byId = useMemo(() => Object.fromEntries(entries.map((e) => [e.id, e])), [entries]);
  const [filters, setFilters] = useState({ ...NO_FILTERS, ...initialFilters });
  const anyConnected = entries.some((e) => e.status !== "available") || Boolean(folders?.grants?.length);
  return (
    <div className="flex flex-col gap-10">
      <ConnectorBrowser
        entries={entries}
        filters={filters}
        onFiltersChange={setFilters}
        featured={CATALOG_STARTERS}
        renderFeatured={(fid) => catalogTile(byId[fid], { featured: true, benefit: byId[fid].description })}
        hero={(searchFor) => (
          <ToolboxHero
            anyConnected={anyConnected}
            onAddServer={() => {}}
            onSearch={searchFor}
            folders={folders || { supported: desktop }}
            onAddFolder={() => {}}
          />
        )}
        extras={folderTiles(folders)}
        skills={skillTiles()}
        trailing={
          <ConnectorTile
            key="add"
            logo={<Plus className="mcp-add-icon" aria-hidden="true" />}
            title="Any MCP server"
            source={mcpSource("")}
            description="Paste the address of any remote MCP server."
            status="Add by address"
            onClick={() => {}}
          />
        }
      />
    </div>
  );
}

/**
 * The Toolbox search with the MCP Registry asked too, over a stub that
 * answers like `GET /api/user/mcp/registry`: `answer` is "results" (the
 * fixture matching the query), "gateways", "failed" (the server says so),
 * "unreachable" (the request never landed), "off" or "slow". A
 * connect with a key saves on the spot; Figma's without one waits on the
 * browser; anything else connects as an open server would. Either way the
 * server leaves the registry's section for the catalogue's results.
 */
function RegistryScenario({ id = "today", query, answer = "results", servers = MCP_NONE }) {
  const [message, setMessage] = useState({});
  const entries = useMemo(
    () => catalogScenario(id).map((e) => ({ ...e, render: () => catalogTile(e) })),
    [id],
  );
  const byId = useMemo(() => Object.fromEntries(entries.map((e) => [e.id, e])), [entries]);
  const [filters, setFilters] = useState({ ...NO_FILTERS, query });
  const api = useMemo(() => {
    let rows = [...servers];
    return {
      listPresets: async () => MCP_PRESETS,
      listServers: async () => rows,
      systemBrowser: async () => true,
      openSignIn: async () => "browser",
      claim: async () => null,
      remove: async (sid) => {
        rows = rows.filter((r) => r.id !== sid);
      },
      check: async () => ({ server: rows[0], tools: 3 }),
      searchRegistry: async (q) => {
        if (answer === "slow") return new Promise(() => {});
        await new Promise((r) => setTimeout(r, 400));
        if (answer === "failed") throw Object.assign(new Error("The MCP Registry didn't answer in time."), { status: 502 });
        if (answer === "unreachable") throw new TypeError("Load failed");
        if (answer === "off") return { available: false, servers: [] };
        if (answer === "gateways") return { available: true, servers: GATEWAY_ONLY_LISTINGS };
        const all = [...STRIPE_LISTINGS, ...FIGMA_LISTINGS];
        const words = q.toLowerCase().split(/\s+/).filter(Boolean);
        const found = all.filter((l) => words.every((w) => `${l.name} ${l.title} ${l.description}`.toLowerCase().includes(w)));
        return { available: true, servers: found };
      },
      connect: async ({ url, name, apiKey }) => {
        await new Promise((r) => setTimeout(r, 500));
        if (!apiKey && url.includes("figma")) return { status: "authorize", authorize_url: "https://example.com/authorize" };
        const server = mcpServer(`reg-${rows.length}`, { url, name, auth: apiKey ? "key" : "none" });
        rows = [...rows.filter((r) => r.url !== url), server];
        return { status: "connected", server };
      },
    };
  }, [servers, answer]);
  const mcp = useMcpConnectors({ signedIn: true, search: filters.query, api, onMessage: setMessage });
  return (
    <div className="flex flex-col gap-10">
      <McpMessage message={message} />
      <ConnectorBrowser
        entries={[...entries, ...mcp.entries]}
        filters={filters}
        onFiltersChange={setFilters}
        featured={CATALOG_STARTERS}
        renderFeatured={(fid) => catalogTile(byId[fid], { featured: true, benefit: byId[fid].description })}
        hero={
          mcp.phase === "ready"
            ? (searchFor) => <BringAnyTool onAdd={mcp.addServer} onSearch={mcp.registryAvailable ? searchFor : null} />
            : null
        }
        trailing={mcp.phase === "ready" ? mcp.addTile() : mcp.placeholder}
        moreResults={mcp.registry}
        searchPlaceholder={mcp.registryAvailable ? "Search any tool or MCP server" : ""}
      />
      {mcp.overlays}
    </div>
  );
}

/**
 * The board with its plan picker open, over one of the picker's situations,
 * relative to today. Picking a plan shows it; the running plan's posts come
 * from its board scenario.
 */
function PlanPickerScenario({ id }) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const plans = useMemo(() => planPickerScenario(id, today), [id, today]);
  const board = useMemo(() => planScenario("mid-month", today), [today]);
  const [activeId, setActiveId] = useState(board.plan.id);
  const plan = plans.find((p) => p.id === activeId) || plans[0];
  return (
    <BarFrame page="wide" className="min-h-[600px]">
      <PlanBoardView
        plans={plans}
        activeId={plan.id}
        onSelectPlan={setActiveId}
        plan={plan}
        postsById={plan.id === board.plan.id ? board.postsById : {}}
        view={PlanView.LIST}
        onViewChange={() => {}}
        calView="month"
        onCalViewChange={() => {}}
        today={today}
        onStartPlan={() => {}}
        onRevisePlan={() => {}}
        onReviseDay={() => {}}
        pickerOpen
      />
    </BarFrame>
  );
}

/** A plan session's composer with the quick actions over it, for one plan scenario. */
function PlanQuickActionsScene({ scenario }) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const { plan } = useMemo(() => planScenario(scenario, today), [scenario, today]);
  const [sent, setSent] = useState("");
  return (
    <div className="max-w-[720px]">
      <PlanQuickActions plan={plan} today={today} onSend={setSent} />
      <ChatInput onSend={() => {}} draftKey={`preview:plan-actions-${scenario}`} placeholder="Ask Duct to refine the plan or post…" />
      {sent && <p className="mt-3 px-3 text-xs text-muted-foreground">Sent as your message: {sent}</p>}
    </div>
  );
}

/** One generated plan through the real board view, every control live. */
function PlanScenario({ id, view = PlanView.LIST, channel = null }) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const data = useMemo(() => planScenario(id, today), [id, today]);
  const [current, setCurrent] = useState(view);
  const [calView, setCalView] = useState("month");
  const [activeId, setActiveId] = useState(data.plan.id);
  return (
    // Under the shell's top bar: the board's name, its views and its buttons are drawn there.
    <BarFrame page="wide">
      <PlanBoardView
        plans={data.plans}
        activeId={activeId}
        onSelectPlan={setActiveId}
        plan={data.plan}
        postsById={data.postsById}
        view={current}
        onViewChange={setCurrent}
        calView={calView}
        onCalViewChange={setCalView}
        today={today}
        onStartPlan={() => {}}
        onRevisePlan={() => {}}
        onReviseDay={() => {}}
        defaultChannel={channel}
      />
    </BarFrame>
  );
}

/**
 * The plan pane as a PLAN_GENERATED event leaves it, over one of the plan
 * scenarios: proposed (over a live plan or fresh), accepted, or rejected.
 * The same plan data the board scenes use, with the proposal fields the
 * backend adds on top.
 */
function planPayload({ scenario, status, replaces = false, change = null }) {
  const today = startOfDay(new Date());
  const { plan } = change ? { plan: planChangeScenario(change, today) } : planScenario(scenario, today);
  const proposed = status === "proposed";
  return {
    type: "plan",
    ...plan,
    id: proposed ? null : plan.id,
    status,
    proposal_id: proposed ? "proposal-preview" : null,
    replaces_plan_id: replaces ? "plan-live" : null,
  };
}

function PlanViewportScene({ scenario, status, replaces = false, change = null }) {
  const payload = useMemo(
    () => planPayload({ scenario, status, replaces, change }),
    [scenario, status, replaces, change]
  );
  return (
    <div style={{ height: 720, display: "flex" }} className="bg-background">
      <div className="flex-1 min-w-0">
        <PlanViewport payload={payload} sessionId="preview" onSendMessage={() => {}} />
      </div>
    </div>
  );
}

/** One generated desk, loaded once per mount like the real one. */
function DeskScenario({ id }) {
  const load = useMemo(() => stubLoader(deskScenario(id)), [id]);
  return <Desk projectIdOverride="preview" loadDeskFn={load} />;
}

/**
 * Home's report row (#619) in one situation: the desk and the row each get
 * the payload the scenario holds, and Build it answers "writing" after a
 * beat, as the backend does.
 */
function HomeReportsScenario({ id }) {
  const scenario = useMemo(() => homeScenario(id), [id]);
  const project = useMemo(
    () => ({ ...HOME_PROJECT, targets: { ...HOME_PROJECT.targets, north_star_metric: scenario.goal } }),
    [scenario],
  );
  const loadDeskFn = useMemo(() => stubLoader(scenario.desk), [scenario]);
  const loadReportsFn = useMemo(() => stubLoader(scenario.reports), [scenario]);
  const loadConfigFn = useMemo(() => stubLoader(HOME_CONFIG), []);
  const buildReportFn = useCallback(async (projectId, template) => {
    await new Promise((r) => setTimeout(r, 400));
    return { ...scenario.reports.states[template], generating: true };
  }, [scenario]);
  return (
    <Desk
      projectIdOverride="preview"
      projectOverride={project}
      loadDeskFn={loadDeskFn}
      loadReportsFn={loadReportsFn}
      loadConfigFn={loadConfigFn}
      buildReportFn={buildReportFn}
    />
  );
}

function DeskRaceScene() {
  const load = useMemo(racingLoader, []);
  useEffect(() => {
    const t = setTimeout(() => document.dispatchEvent(new Event("visibilitychange")), 300);
    return () => clearTimeout(t);
  }, []);
  return <Desk projectIdOverride="preview" loadDeskFn={load} />;
}


// ── Your AI (was Models & providers) ──────────────────────────────────────
//
// Thinking and writing, opened, is a summary plus a fold, so the state that matters is which
// of them a reader lands on and whether the summary is honest when a tier
// cannot run. Both the collapsed and blocked cases are unreachable on a
// healthy dev install, which is exactly why they are pinned here.

const MODEL_CATALOGUE = {
  models: [
    { id: "gemini-4-neon", label: "Gemini 4 Neon", provider: "google_genai", engines: ["v1"] },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", provider: "google_genai", engines: ["v1"] },
    { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", provider: "google_genai", engines: ["v1"] },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", provider: "anthropic", engines: ["v1"] },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", provider: "anthropic", engines: ["v1"] },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", provider: "anthropic", engines: ["v1"] },
    { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", provider: "openai", engines: ["v1"] },
    { id: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai", engines: ["v1"] },
  ],
  tiers: [
    { id: "heavy", default_model: "gemini-4-neon", jobs: ["analysis", "audit"] },
    { id: "standard", default_model: "gemini-4-hydrogen", jobs: ["verification", "synthesis", "drafting", "chat"] },
    { id: "light", default_model: "gemini-3.5-flash-lite", jobs: ["research", "memory", "recap"] },
  ],
  image_models: [
    { id: "gemini-nano-banana-2.1", label: "Nano Banana 2.1", provider: "google_genai", default: true },
    { id: "gemini-3-pro-image", label: "Nano Banana Pro", provider: "google_genai" },
    { id: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare", provider: "openai" },
  ],
  image_provider_order: ["google_genai", "openai", "xai"],
  video_models: [
    { id: "gemini-omni-1.2-flash", label: "Gemini Omni 1.2 Flash", provider: "google_genai", default: true },
    { id: "bytedance/seedance-2.0-mini", label: "Seedance 2.0 Mini", provider: "openrouter", default: true },
    { id: "bytedance/seedance-2.5", label: "Seedance 2.5", provider: "openrouter" },
  ],
  video_provider_order: ["google_genai", "openrouter"],
  provider_triples: {
    anthropic: { heavy: "claude-opus-5-5", standard: "claude-sonnet-5-5", light: "claude-haiku-5-5" },
    google_genai: { heavy: "gemini-4-neon", standard: "gemini-4-hydrogen", light: "gemini-3.5-flash-lite" },
  },
};

const MODEL_PROVIDERS = {
  google_genai: { id: "google_genai", label: "Google Gemini", source: "env", reachable: true, engines: ["v1"] },
  anthropic: { id: "anthropic", label: "Anthropic", source: "none", reachable: false, engines: ["v1"] },
  openai: { id: "openai", label: "OpenAI", source: "none", reachable: false, engines: ["v1"] },
};

// The one credential that is a live provider and no way to draw: a ChatGPT
// plan reaches the Codex backend, and the image API is a different door.
const MODEL_PROVIDERS_ON_PLAN = {
  ...MODEL_PROVIDERS,
  google_genai: { ...MODEL_PROVIDERS.google_genai, source: "none", reachable: false },
  openai: { id: "openai", label: "OpenAI", source: "subscription", reachable: true, engines: ["v1"] },
};

// Two keys that can both draw: the Pictures view becomes a real choice.
const MODEL_PROVIDERS_TWO_KEYS = {
  ...MODEL_PROVIDERS,
  openai: { id: "openai", label: "OpenAI", source: "stored", reachable: true, engines: ["v1"] },
};

// One month where the conversation ran on a ChatGPT plan and the pictures on
// a Gemini key: the plan's calls count as usage and never as spend.
const USAGE_WITH_PLAN = {
  window_days: 30,
  total: { calls: 67, plan_calls: 41, input_tokens: 4_100_000, output_tokens: 132_000, cached_tokens: 3_500_000, total_tokens: 4_232_000, cost_usd: 0.42 },
  by_agent: [{ key: "content", calls: 67, plan_calls: 41, total_tokens: 4_232_000, cached_tokens: 3_500_000, cost_usd: 0.42 }],
  by_model: [
    { key: "Gemini 4 Hydrogen", calls: 26, plan_calls: 0, total_tokens: 1_600_000, cached_tokens: 1_200_000, cost_usd: 0.42 },
    { key: "GPT-6.1 Sol", calls: 41, plan_calls: 41, total_tokens: 2_632_000, cached_tokens: 2_300_000, cost_usd: null },
  ],
  by_provider: [
    { key: "google_genai", calls: 26, plan_calls: 0, total_tokens: 1_600_000, cached_tokens: 1_200_000, cost_usd: 0.42 },
    { key: "openai", calls: 41, plan_calls: 41, total_tokens: 2_632_000, cached_tokens: 2_300_000, cost_usd: null },
  ],
  daily: [],
};

const MODEL_PICKS = {
  heavy: "gemini-4-neon",
  standard: "gemini-4-hydrogen",
  light: "gemini-3.5-flash-lite",
};

const MODEL_PREVIEW_OK = {
  heavy: { id: "heavy", provider: "google_genai", model: "gemini-4-neon", runnable: true },
  standard: { id: "standard", provider: "google_genai", model: "gemini-4-hydrogen", runnable: true },
  light: { id: "light", provider: "google_genai", model: "gemini-3.5-flash-lite", runnable: true },
};

// The same three on OpenAI, for the ChatGPT-plan label.
const MODEL_PICKS_OPENAI = { heavy: "gpt-6.1-sol", standard: "gpt-6.1-sol", light: "gpt-6-luna" };
const MODEL_PREVIEW_OPENAI = {
  heavy: { id: "heavy", provider: "openai", model: "gpt-6.1-sol", runnable: true },
  standard: { id: "standard", provider: "openai", model: "gpt-6.1-sol", runnable: true },
  light: { id: "light", provider: "openai", model: "gpt-6-luna", runnable: true },
};

// Heavy set to a provider with no key — the case the summary has to surface
// rather than hide, since the fold is closed and the cards are not on screen.
const MODEL_PREVIEW_BLOCKED = {
  ...MODEL_PREVIEW_OK,
  heavy: {
    id: "heavy",
    provider: "anthropic",
    model: "claude-opus-5-5",
    runnable: false,
    reason: "no_credential",
    serves: { model: "gemini-4-hydrogen", engine_default: false },
  },
};

const MODEL_FILLABLE = [
  { id: "anthropic", statusId: "anthropic", label: "Anthropic" },
  { id: "gemini", statusId: "google_genai", label: "Google Gemini" },
];

/** Thinking and writing, opened: the three modes holding their own picks, as the page does. */
function ModeListScene({ picks, previewByTier, providersById = MODEL_PROVIDERS }) {
  const [value, setValue] = useState(picks);
  return (
    <ModeList
      picks={value}
      models={MODEL_CATALOGUE.models}
      providersById={providersById}
      previewByTier={previewByTier}
      engine="v1"
      onChange={(tier, model) => setValue((current) => ({ ...current, [tier]: model }))}
    />
  );
}

// What the server answers when nothing she has can do a job.
const NO_RUN = { provider: null, model: null, source: "none" };

// The catalogue's facts about each model, as the backend builds them from the
// feeds (agents/media_facts.py from OpenRouter's catalogue, agents/local_facts.py
// from Hugging Face): the job pages draw nothing a feed does not hold.
const picture = (id, provider, name, facts = {}) => ({
  id, provider, label: name, name, default: false, sizes: [], references: null, transparent: false, vector: false, price: null, open: false, retired: false, ...facts,
});
const BY_TOKEN = { unit: "token", usd: 0.00003, usd_max: null, reference_usd: null };
const JOB_CATALOGUE = {
  image_models: [
    picture("gemini-nano-banana-2.1", "google_genai", "Nano Banana 2.1", { default: true, sizes: ["1K", "2K", "4K"], references: { min: 0, max: 14 }, price: BY_TOKEN }),
    picture("gemini-3-pro-image", "google_genai", "Nano Banana Pro", { sizes: ["1K", "2K", "4K"], references: { min: 0, max: 14 }, price: BY_TOKEN }),
    picture("gemini-3.1-flash-lite-image", "google_genai", "Nano Banana 2 Lite", { sizes: ["1K"], references: { min: 0, max: 14 }, price: BY_TOKEN }),
    picture("gpt-image-2.5-flare", "openai", "GPT Image 2.5 Flare", { default: true, references: { min: 0, max: 16 }, transparent: true, price: BY_TOKEN }),
    picture("gpt-image-2.5-sunburst", "openai", "GPT Image 2.5 Sunburst", { references: { min: 0, max: 16 }, transparent: true, price: BY_TOKEN }),
    picture("gpt-image-2", "openai", "GPT Image 2", { references: { min: 0, max: 16 }, price: BY_TOKEN, retired: true }),
    picture("grok-imagine-image-2.0", "xai", "Grok Imagine Image 2.0", { default: true, sizes: ["1K", "2K"], references: { min: 0, max: 5 }, price: { unit: "image", usd: 0.04, usd_max: 0.08, reference_usd: null } }),
    picture("bytedance-seed/seedream-5-0-pro", "openrouter", "Seedream 5.0 Pro", { sizes: ["1K", "1.5K", "2K"], references: { min: 0, max: 14 }, transparent: true, price: { unit: "image", usd: 0.045, usd_max: 0.09, reference_usd: null } }),
    picture("black-forest-labs/flux.2-pro", "openrouter", "FLUX.2 Pro", { references: { min: 0, max: 8 }, price: { unit: "megapixel", usd: 0.03, usd_max: null, reference_usd: null } }),
    picture("recraft/recraft-v4-styles-vector", "openrouter", "Recraft V4 Styles Vector", { vector: true, references: { min: 1, max: 10 }, price: { unit: "image", usd: 0.05, usd_max: null, reference_usd: 0.005 } }),
  ],
  video_models: [
    { id: "gemini-omni-1.2-flash", label: "Gemini Omni 1.2 Flash", name: "Gemini Omni 1.2 Flash", provider: "google_genai", default: true, open: false, retired: false, price_unit: "second" },
    { id: "bytedance/seedance-2.0-mini", label: "Seedance 2.0 Mini", name: "Seedance 2.0 Mini", provider: "openrouter", default: true, open: false, retired: false, price_unit: "token" },
    { id: "bytedance/seedance-2.5", label: "Seedance 2.5", name: "Seedance 2.5", provider: "openrouter", open: false, retired: false, price_unit: "token" },
  ],
  speech_models: [
    { id: "nvidia/parakeet-tdt-0.6b-v3", provider: "openrouter", label: "OpenRouter", name: "Parakeet TDT 0.6B v3", usd_per_hour: 0.09, measured: true, open: true },
    { id: "gemini-transcribe-1", provider: "google_genai", label: "Google Gemini", name: "Gemini Transcribe 1", usd_per_hour: 0.19, measured: false, open: false },
    { id: "grok-voice-transcribe-2.0", provider: "xai", label: "xAI", name: "Grok Voice Transcribe 2.0", usd_per_hour: 0.1, measured: false, open: false },
  ],
  local_models: [
    { id: "parakeet-v3", job: "transcripts", name: "Parakeet v3", maker: "nvidia", maker_name: "NVIDIA", licence: "cc-by-4.0", open: true, language_count: 25, bytes: 660_162_990 },
  ],
};
// Which keys she has, as `/providers/status` rows: `media` is what a picture,
// a clip or a transcript would spend.
const key = (id, label, media) => ({ id, label, source: media === "none" ? "none" : media, media });
const JOB_KEYS = {
  none: { google_genai: key("google_genai", "Google Gemini", "none"), openai: { id: "openai", label: "OpenAI", source: "subscription", media: "none" }, xai: key("xai", "xAI", "none"), openrouter: key("openrouter", "OpenRouter", "none") },
  gemini: { google_genai: key("google_genai", "Google Gemini", "stored"), openai: { id: "openai", label: "OpenAI", source: "subscription", media: "none" }, xai: key("xai", "xAI", "none"), openrouter: key("openrouter", "OpenRouter", "none") },
  all: { google_genai: key("google_genai", "Google Gemini", "stored"), openai: key("openai", "OpenAI", "stored"), xai: key("xai", "xAI", "stored"), openrouter: key("openrouter", "OpenRouter", "stored") },
};
const JOB_STATUS = {
  none: { images: NO_RUN, videos: NO_RUN, speech: NO_RUN },
  gemini: {
    images: { provider: "google_genai", model: "gemini-nano-banana-2.1", source: "stored" },
    videos: { provider: "google_genai", model: "gemini-omni-1.2-flash", source: "stored" },
    speech: { provider: "google_genai", model: "gemini-transcribe-1", source: "stored" },
  },
};
JOB_STATUS.all = JOB_STATUS.gemini;
// This computer, as the desktop shell answers `local_models`: an 8 GB laptop,
// the size the fit bar has to be honest on.
const GIB = 1024 ** 3;
const EDGES_BYTES = 377_887_594;
// The model that finds each word's edges, as the shell lists it after the
// transcript model. `edges` is its `{ state, doneBytes, error, chained }`;
// left out, it is here when the transcript model is and absent when it is
// not, which is how one set-up leaves a computer.
const computer = (state, doneBytes = 0, error = null, edges = undefined) => ({
  supported: true,
  device: { name: "Maya’s MacBook Air", chip: "Apple M1", memoryBytes: 8 * GIB, freeBytes: 212 * GIB },
  models: [
    { id: "parakeet-v3", job: "transcripts", engine: "parakeet-onnx-int8", revision: "14bad59", bytes: 660_162_990, memoryBytes: 2_200_000_000, state, doneBytes, error, chained: false },
    {
      id: "wav2vec2-base-960h",
      job: "word_edges",
      engine: "wav2vec2-ctc-onnx",
      revision: "a19f851",
      bytes: EDGES_BYTES,
      memoryBytes: 1_500_000_000,
      state: state === "ready" ? "ready" : "absent",
      doneBytes: state === "ready" ? EDGES_BYTES : 0,
      error: null,
      chained: false,
      ...edges,
    },
  ],
});
// A computer set up before the second model existed: transcripts work, and the rest is one more download.
const SET_UP_BEFORE = { state: "absent", doneBytes: 0 };

// The shell's side of a model on this computer, played: a press starts a
// download that arrives at `speed` bytes a second and ends ready, so a scene
// can be walked from "not set up" to "ready" the way the app is. `plan` is
// what `speechPlan` would answer for the same computer (`key`: she also has a
// key that can transcribe), so the editor's card follows the download.
const FAKE_SPEED = 46_000_000;
function fakeComputer({ state = "absent", doneBytes = 0, error = null, edges = undefined, key = false, unsure = false, backup = false, reads = true, speed = FAKE_SPEED } = {}) {
  // The two rows, as the shell holds them: the transcript model, then the one it brings.
  let rows = computer(state, doneBytes, error, edges).models;
  let chose = state !== "absent";
  let timer = null;
  const hearers = new Set();
  const answer = () => ({ ...computer(state), models: rows });
  const tell = () => hearers.forEach((hear) => hear(answer()));
  const set = (at, change) => {
    rows = rows.map((row, index) => (index === at ? { ...row, ...change } : row));
  };
  // As the shell does it: one download at a time, and the transcript model brings the other when it is whole.
  const arrive = () => {
    const at = rows.findIndex((row) => row.state === "downloading");
    if (at < 0) return clearInterval(timer);
    const done = Math.min(rows[at].bytes, rows[at].doneBytes + speed);
    const whole = done >= rows[at].bytes;
    set(at, { doneBytes: done, state: whole ? "ready" : "downloading", chained: whole ? false : rows[at].chained });
    if (whole && at === 0 && rows[1].state !== "ready") set(1, { state: "downloading", error: null, chained: true });
    else if (whole) clearInterval(timer);
    tell();
  };
  return {
    watch: (hear) => {
      hearers.add(hear);
      hear(answer());
      return {
        refresh: () => hear(answer()),
        stop: () => {
          hearers.delete(hear);
          if (!hearers.size) clearInterval(timer);
        },
      };
    },
    // The presses as `setUpLocalModel` and `stopLocalModel` make them: the first part that is not here, whichever is arriving.
    start: async (model) => {
      const next = model?.parts?.find((part) => part.state !== "ready") || model || rows[0];
      const at = Math.max(0, rows.findIndex((row) => row.id === next.id));
      if (at === 0) chose = true;
      set(at, { state: "downloading", error: null, chained: false });
      clearInterval(timer);
      timer = setInterval(arrive, 1000);
      tell();
      return { ok: true };
    },
    halt: async () => {
      const at = rows.findIndex((row) => row.state === "downloading");
      if (at === 0) chose = false;
      clearInterval(timer);
      if (at >= 0) set(at, { state: "absent", chained: false });
      tell();
      return { ok: true };
    },
    plan: async () => {
      // `reads`: something of hers can read the words and mark the cuts (a ChatGPT plan, a key).
      const server = { ...(await (key ? editorHasKey() : editorNoKey())), cuts_ready: reads };
      // The same three questions `speechPlan` asks of the shell's answer.
      const here = answer();
      const [local, ready, placed] = [speechSetUp(here), readySpeechModel(here), readyEdgesModel(here)?.id || ""];
      if (unsure) return { ...server, provider: null, online: key, blocked: true, why: "unknown", canHere: true, local };
      if (ready) {
        return { ...server, online: key, provider: "this-computer", here: ready.id, local, edges: placed, fallback: backup && key, fallbackLabel: backup && key ? server.label : "", usd_per_minute: { ...server.usd_per_minute, transcribe: 0, cuts: reads ? 0.012 : null } };
      }
      if (chose) return { ...server, provider: null, online: key, blocked: true, why: "not_ready", canHere: true, local };
      return { ...server, online: key, canHere: true, local, edges: placed };
    },
  };
}
/** One fake computer for the life of a scene. */
function useFakeComputer(options) {
  return useState(() => fakeComputer(options))[0];
}

/** A job opened from Your AI, holding its own choices as the page does. */
function JobPlacesScene({ jobId, keys = "gemini", local: start = null, pick = "", use = "" }) {
  const fake = useFakeComputer(start ? { state: start.models[0].state, doneBytes: start.models[0].doneBytes, error: start.models[0].error, edges: start.models[1] } : {});
  const played = useLocalModels({ screen: "your-ai", enabled: Boolean(start), watch: fake.watch, start: fake.start, halt: fake.halt });
  const local = start ? played.local ?? start : null;
  const [picked, setPicked] = useState(pick);
  const [place, setPlace] = useState(use);
  const [fallback, setFallback] = useState(false);
  // A pick moves what the server would spend, as a reload of the status does on the page.
  const status = { ...JOB_STATUS[keys] };
  const field = { pictures: "images", video: "videos", transcripts: "speech" }[jobId];
  const list = JOB_CATALOGUE[{ pictures: "image_models", video: "video_models", transcripts: "speech_models" }[jobId]];
  const chosen = list.find((model) => model.id === picked);
  if (chosen && JOB_KEYS[keys][chosen.provider]?.media !== "none") status[field] = { provider: chosen.provider, model: chosen.id, source: "stored" };
  return (
    <JobPlaces
      jobId={jobId}
      catalogue={JOB_CATALOGUE}
      providersById={JOB_KEYS[keys]}
      status={status}
      pick={picked}
      local={local}
      use={place}
      fallback={fallback}
      onPick={setPicked}
      onUse={setPlace}
      onFallback={setFallback}
      onAddKey={() => {}}
      leftOf={played.leftOf}
      onSetUp={played.setUp}
      onStop={played.stop}
      onRemove={() => {}}
    />
  );
}

// Your AI's first tab, from the answers the server would give. `rows` are
// `/providers/status` rows; the rest is the same status's four picks.
const NO_PICK = NO_RUN;
const YOUR_AI_ROWS = {
  openai: { id: "openai", label: "OpenAI", source: "none", can: ["writing", "pictures"] },
  anthropic: { id: "anthropic", label: "Anthropic", source: "none", can: ["writing"] },
  google_genai: { id: "google_genai", label: "Google Gemini", source: "none", can: ["writing", "pictures", "video", "transcripts"] },
  openrouter: { id: "openrouter", label: "OpenRouter", source: "none", can: ["writing", "pictures", "video", "transcripts"] },
  xai: { id: "xai", label: "xAI", source: "none", can: ["writing", "pictures", "transcripts"] },
};
const tiersOn = (provider) => ({ tiers: ["heavy", "standard", "light"].map((id) => ({ id, provider, runnable: true })) });
const YOUR_AI_STATES = {
  // Signed in with ChatGPT and nothing else: the case the page exists for.
  plan: {
    rows: { openai: { source: "subscription", plan_type: "go" } },
    preview: tiersOn("openai"),
    status: { images: NO_PICK, videos: NO_PICK, speech: NO_PICK, scheduled: { ...NO_PICK, while_open: false } },
    // A Go plan serves one model, so all three modes say it once.
  },
  // The plan and one key kept in the desktop keychain: everything works, and
  // scheduled runs only while the app is open.
  all: {
    rows: { openai: { source: "subscription", plan_type: "go" }, google_genai: { source: "user" } },
    preview: tiersOn("openai"),
    status: {
      images: { provider: "google_genai", model: "gemini-nano-banana-2.1", source: "user" },
      videos: { provider: "google_genai", model: "gemini-omni-1.2-flash", source: "user" },
      speech: { provider: "google_genai", model: "gemini-transcribe-1", source: "user" },
      scheduled: { provider: "google_genai", model: "gemini-4-hydrogen", source: "user", while_open: true },
    },
  },
  // Nothing yet, in a desktop app that can offer the ChatGPT sign-in.
  none: {
    rows: {},
    preview: { tiers: ["heavy", "standard", "light"].map((id) => ({ id, provider: "google_genai", runnable: false, serves: null })) },
    status: { images: NO_PICK, videos: NO_PICK, speech: NO_PICK, scheduled: { ...NO_PICK, while_open: false } },
    canSignIn: true,
  },
  // Before either endpoint has answered.
  loading: { rows: null, preview: null, status: null },
};

function YourAiScene({ state, local: start = null }) {
  const fake = useFakeComputer(start ? { state: start.models[0].state, doneBytes: start.models[0].doneBytes, error: start.models[0].error, edges: start.models[1] } : {});
  const played = useLocalModels({ screen: "your-ai", enabled: Boolean(start), watch: fake.watch, start: fake.start, halt: fake.halt });
  const local = start ? played.local ?? start : null;
  const { rows, preview, status, canSignIn = false } = YOUR_AI_STATES[state];
  const providers = rows && Object.values(YOUR_AI_ROWS).map((row) => ({ ...row, ...(rows[row.id] || {}) }));
  const providersById = Object.fromEntries((providers ?? []).map((row) => [row.id, row]));
  const jobs = jobStates({
    preview,
    status,
    providerOfModel: (id) => MODEL_CATALOGUE.models.find((model) => model.id === id)?.provider || "",
    canSignIn,
    local,
  });
  const have = yourAiSources(providers, jobs);
  const first = Boolean(providers) && have.length === 0 && !local?.models?.some((model) => model.state === "ready");
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-6">
        {first && <Welcome />}
        <SourceCards
          sources={have}
          jobs={jobs}
          loading={!providers}
          accountsHref="#accounts"
          accountHref={(id) => `#accounts-${id}`}
          usageHref="#usage"
          local={local}
          planHref={canSignIn ? "#accounts-openai" : ""}
          jobHref={(id) => `#${id}`}
          leftOf={played.leftOf}
          onSetUp={played.setUp}
          onStop={played.stop}
        />
      </div>
      <JobList
        jobs={jobs}
        providersById={providersById}
        hrefFor={(id) => `#${id}`}
        fixHref={() => "#accounts"}
        onTurnOn={() => local && played.setUp(local.models[0])}
      />
    </div>
  );
}

// Three projects, so the Usage tab's picker has something to choose between.
const USAGE_PROJECTS = [
  { id: "p1", name: "Solo" },
  { id: "p2", name: "Lindqvist Studio, the photography side of the business" },
  { id: "p3", name: "Kestrel" },
];

// A video post's takes, newest first. The clip is the app's own mosaic art,
// panned, so the scenes play without a backend or a generated file.
// Absolute, because PostVideo resolves a relative path against the API
// origin (mediaUrl), and /preview runs with no API behind it.
const here = (path) => (typeof window === "undefined" ? path : new URL(path, window.location.origin).href);
const CLIP = "/art/preview-clip.mp4";
// Built after mount: the frame is rendered on the server first, where there is
// no origin to resolve against, and hydration keeps the server's attributes.
function DesignSlideScene() {
  const [index, setIndex] = useState(0);
  return (
    <div className="max-w-sm">
      <SlidesCarousel slides={DESIGN_SLIDES} headHtml={DESIGN_SLIDE_HEAD} index={index} onIndexChange={setIndex} />
    </div>
  );
}

// A post being made, in the viewport: the cover has an earlier version to
// step back to, and the last slide still owes a picture, so the agent waits
// on the person before making it. Then the same post with nothing owed.
const OWED_SLIDE = { slide_id: "slide-07", kind: "photo", headline: "Save this for your appointment", image_prompt: "a stylist's hands holding a printed brief" };
function previewPost(slides, versions = {}) {
  return {
    type: "post", id: "p-preview", project_id: "proj-preview", status: "draft", post_type: "slideshow",
    topic: "Blunt bob or face-framing layers?", slides, slide_count: slides.length,
    slides_html: DESIGN_SLIDE_HEAD, slide_versions: versions, platforms: ["tiktok"],
    caption: "Blunt bob or face-framing layers? The difference is where the cut removes length.",
    hashtags: ["#HaircutConsultation"],
  };
}
// A post as the agent stores it, every kind of slide the template draws,
// with the template's own sample pictures (written in, so nothing is fetched).
const pictureOf = (at, cell) => {
  const slide = SAMPLE_CAROUSEL.slides[at];
  return (cell == null ? slide.media : slide.cells[cell].media).uri;
};
const TEMPLATE_POST_SLIDES = [
  { slide_id: "slide-01", kind: "photo", caption_style: "hook", headline: "Your product photos are costing you sales", subtext: "3 fixes that take ten minutes", image_url: pictureOf(0) },
  { slide_id: "slide-02", kind: "before-after", items: [
    { label: "Indoor light turns it yellow", image_url: pictureOf(2, 0) },
    { label: "Daylight keeps the true color", marker: "do", image_url: pictureOf(2, 1) },
  ] },
  { slide_id: "slide-03", kind: "collage", headline: "Four angles people save", items: [0, 1, 2, 3].map((i) => ({ label: SAMPLE_CAROUSEL.slides[3].cells[i].label, image_url: pictureOf(3, i) })) },
  { slide_id: "slide-04", kind: "text", headline: "Lead with the photo\\npeople saved most", subtext: "Your customers already voted" },
  { slide_id: "slide-05", kind: "photo", caption_style: "cap-pill", headline: "Try one fix on your best seller this week", image_prompt: "The candle packed in its box on a kitchen table, morning light" },
];

function TemplatePostScene() {
  return (
    <div className="h-[64rem] max-w-xl overflow-hidden rounded-xl border border-border">
      <PostViewport
        payload={{ ...previewPost(TEMPLATE_POST_SLIDES), carousel_template: "duct/artifacts/carousel@^1" }}
        idle
        onSendMessage={() => {}}
        canPublish
        onPublish={() => {}}
      />
    </div>
  );
}

// The publish dialog over stubbed calls: `loading` never answers the reads,
// the rest answer at once; Post now then sends (and never answers when
// `sending`), so the sending and done states are one click away.
const PUBLISH_ACCOUNTS = [
  { id: 11, platform: "tiktok", username: "hairbyjo", display_name: "Jo Hair Studio", publisher: "zernio", publisher_label: "Zernio" },
  { id: 12, platform: "instagram", username: "hairbyjo", publisher: "zernio", publisher_label: "Zernio" },
];
function PublishDialogScene({ loading = false, sending = false, video = false }) {
  const post = {
    ...previewPost(DESIGN_SLIDES),
    // A clip a model made: a TikTok draft of it lands without its caption or
    // its AI-generated label, and the done state says so.
    ...(video ? { post_type: "video", slides: [], slide_count: 0, video: { model: "veo-3.1-lite", generated: true } } : {}),
    caption: "Blunt bob or face-framing layers? Here's what each cut actually changes.\n\nSlide 3 is the question to ask your stylist before the scissors come out. Save it for your next appointment.",
    hashtags: ["#HaircutConsultation", "#BluntBob", "#FaceFramingLayers"],
    thumbnail_url: here("/art/mosaic/salve.webp"),
  };
  const never = () => new Promise(() => {});
  const api = {
    listSocialAccounts: loading ? never : async () => PUBLISH_ACCOUNTS,
    listLinkedAccounts: async () => [PUBLISH_ACCOUNTS[0]],
    getPost: loading ? never : async () => ({ ...post, assessment: REVIEW_SCORED }),
    publishPost: sending ? never : async () => ({ ...post, status: "published", published_url: "https://www.tiktok.com/@hairbyjo" }),
  };
  return <PublishModal open onClose={() => {}} post={post} api={api} />;
}
function PostProgressScene({ ready }) {
  const slides = ready ? DESIGN_SLIDES : [...DESIGN_SLIDES, OWED_SLIDE];
  const versions = ready ? {} : { "slide-04": [{ slide: EARLIER_COVER, at: "2026-11-27T10:00:00Z", by: "agent" }] };
  return (
    <div className="h-[64rem] max-w-xl overflow-hidden rounded-xl border border-border">
      <PostViewport
        payload={previewPost(slides, versions)}
        idle
        onSendMessage={() => {}}
        canPublish
        onPublish={() => {}}
      />
    </div>
  );
}

function PostVideoScene() {
  const [takes, setTakes] = useState(null);
  useEffect(() => setTakes(videoTakes()), []);
  if (!takes) return null;
  return (
    <div style={{ display: "grid", gap: 24, gridTemplateColumns: "repeat(auto-fit, minmax(16rem, 1fr))" }}>
      <PostVideo postId="p0" video={null} takes={[]} />
      <PostVideo postId="p1" video={takes[0]} takes={[{ ...takes[0], is_cut: true }]} />
      <PostVideo postId="p3" video={takes[1]} takes={takes} />
      <PostVideo
        postId="p4"
        video={{ ...takes[0], duration_seconds: 3 }}
        takes={[{ ...takes[0], duration_seconds: 3, is_cut: true }]}
        words={{ hook: "Your product photos are costing you sales", close: "Save this for your next shoot" }}
      />
    </div>
  );
}

const videoTakes = () => [
  { asset_id: "t3", url: here(CLIP), first_frame_url: here("/art/mosaic/fons.webp"), duration_seconds: 8, aspect_ratio: "9:16", cost_usd: 0.4, is_cut: false },
  { asset_id: "t2", url: here(CLIP), first_frame_url: "", duration_seconds: 6, aspect_ratio: "9:16", cost_usd: 0.3, is_cut: true },
  { asset_id: "t1", url: here(CLIP), first_frame_url: here("/art/mosaic/salve.webp"), duration_seconds: 8, aspect_ratio: "9:16", cost_usd: 0.4, is_cut: false },
];

// Two change sets for the review card: one waiting on a person with a blocked
// row in it, one that auto-applied and can still be rolled back.
const SAMPLE_CHANGE_SET = {
  change_set_id: "cs_1",
  connector_type: "google_ads",
  account_name: "Sictec — Search",
  title: "Cut spend on three converting-nothing search terms",
  context: "Last 30 days: these three terms took 18% of spend and produced no conversions.",
  status: "proposed",
  source: "agent",
  applied_by: "",
  changes: [
    { id: "c1", op_type: "add_negative_keyword", diff: 'Add negative: "free crm template"', status: "pending" },
    { id: "c2", op_type: "pause_ad_group", diff: "Pause ad group “Brand — Exact”", status: "blocked", destructive: true,
      guardrail_violations: ["Never pause the Brand campaign — set on this account"] },
    { id: "c3", op_type: "add_negative_keyword", diff: 'Add negative: "duct tape"', status: "pending",
      warnings: ["Matches 41 historical queries, 2 of which converted"] },
  ],
};

const SAMPLE_CHANGE_SET_APPLIED = {
  ...SAMPLE_CHANGE_SET,
  change_set_id: "cs_2",
  title: "Mark checkout_complete as a key event",
  context: "",
  status: "applied",
  applied_by: "auto",
  changes: [
    { id: "c4", op_type: "mark_key_event", diff: "GA4: checkout_complete → key event", status: "applied" },
    { id: "c5", op_type: "mark_key_event", diff: "GA4: trial_start → key event", status: "rolled_back" },
  ],
};

// Approved, then someone raised the budget in Google Ads before apply ran: the
// budget row is held back rather than applied against a state nobody approved.
const SAMPLE_CHANGE_SET_DRIFTED = {
  ...SAMPLE_CHANGE_SET,
  change_set_id: "cs_3",
  title: "Shift budget from Display to Search",
  context: "",
  status: "applied",
  applied_by: "user",
  applied_at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  changes: [
    { id: "c6", op_type: "set_campaign_status", diff: "Campaign 1182 (Display — Prospecting): ENABLED → PAUSED", status: "applied" },
    { id: "c7", op_type: "set_campaign_budget", diff: "Campaign 2240 (Search — Core) daily budget: 50 → 60", status: "blocked", drifted: true },
  ],
};

// The person said no: the card keeps the proposal and says whose call it was.
const SAMPLE_CHANGE_SET_REJECTED = {
  ...SAMPLE_CHANGE_SET,
  change_set_id: "cs_4",
  status: "rejected",
  updated_at: new Date(Date.now() - 20 * 60 * 1000).toISOString(),
};

// Stored before the backend began handing a set like this back to the agent:
// proposed, and not one change a click could approve. The property id was
// left out, so every preview failed.
const SAMPLE_CHANGE_SET_DEAD = {
  change_set_id: "cs_5",
  connector_type: "ga4",
  account_name: "",
  title: "Mark two events as key events",
  context: "Checkout and trial start are counted as plain events, so no report shows them as conversions.",
  status: "proposed",
  source: "agent",
  applied_by: "",
  changes: [
    { id: "c8", op_type: "mark_key_event", summary: "Mark checkout_complete as a key event", status: "pending", preview_error: "property_id is required" },
    { id: "c9", op_type: "mark_key_event", summary: "Mark trial_start as a key event", status: "blocked",
      guardrail_violations: ["Key events are changed by the owner only — set on this account"] },
  ],
};

// Approved, then the apply never ran (the request failed between the two).
const SAMPLE_CHANGE_SET_APPROVED = {
  ...SAMPLE_CHANGE_SET,
  change_set_id: "cs_6",
  status: "approved",
  changes: [
    { id: "c10", op_type: "add_negative_keyword", diff: 'Add negative: "free crm template"', status: "approved" },
    { id: "c11", op_type: "add_negative_keyword", diff: 'Add negative: "duct tape"', status: "approved" },
  ],
};

// Two proposals to click on. Module-level like every card here: the card takes
// a new `changeSet` object as a new card and would drop what the click left.
const SAMPLE_CHANGE_SET_OFFLINE = { ...SAMPLE_CHANGE_SET, change_set_id: "cs_7" };
const SAMPLE_CHANGE_SET_DECIDED = {
  ...SAMPLE_CHANGE_SET,
  change_set_id: "cs_8",
  changes: SAMPLE_CHANGE_SET.changes.filter((c) => c.status === "pending"),
};

// The card's requests, failing. Module-level so each keeps its identity: the
// card reads the stored row again whenever its `api` changes.
function refuse(status) {
  return () => Promise.reject(Object.assign(new Error("preview"), { status }));
}
// Nothing answers: the click fails and so does the read after it.
const CHANGE_SET_API_OFFLINE = Object.freeze({
  get: refuse(0), approve: refuse(0), apply: refuse(0), reject: refuse(0), rollback: refuse(0),
});
// Somebody rejected it on /execute first: the click is refused, and the row
// the card reads back says where it stands. Until the click the read fails
// like any other in /preview, so the card mounts as the proposal it was sent.
const CHANGE_SET_DECIDED_ROW = {
  id: "cs_8",
  connector_type: "google_ads",
  account_name: "Sictec — Search",
  title: SAMPLE_CHANGE_SET.title,
  context: SAMPLE_CHANGE_SET.context,
  status: "rejected",
  applied_by: "",
  changes: [
    { id: "c1", op_type: "add_negative_keyword", status: "rejected", preview: { diff: 'Add negative: "free crm template"' } },
    { id: "c3", op_type: "add_negative_keyword", status: "rejected", preview: { diff: 'Add negative: "duct tape"' } },
  ],
};
let decidedElsewhere = false;
const CHANGE_SET_API_DECIDED = Object.freeze({
  ...CHANGE_SET_API_OFFLINE,
  approve: () => {
    decidedElsewhere = true;
    return refuse(409)();
  },
  get: () =>
    decidedElsewhere
      ? Promise.resolve({ ...CHANGE_SET_DECIDED_ROW, updated_at: new Date(Date.now() - 4 * 60 * 1000).toISOString() })
      : refuse(0)(),
});

// What a plan records from the account's history (#224). Evidence strings are
// the agent's own sentences, so they are shown as written.
const PLAN_STRATEGY = {
  exploit: "video",
  exploit_evidence: "Median completion 42% over 6 posts; slideshows reach 18% over 9.",
  explore: "image",
  explore_evidence: "No image posts yet.",
  lesson: "Question hooks out-completed curiosity gaps 51% to 33%, so four of the seven open with one.",
  best_times: "Tue and Thu around 18:00 UTC (7pm in Lisbon).",
};

const PLAN_STRATEGY_COLD = {
  exploit: "",
  exploit_evidence: "No published posts yet, so nothing is proven.",
  explore: "video",
  explore_evidence: "Spreading the month across all three types; next month's numbers decide.",
};

// A three-channel plan as the agent hands it over since #529: the agent's
// fields, plus the facts the plan stored from its channel mix, plus days
// spread the way that mix split them. The lesson keeps the snake_case hook
// names the history block uses, as a model copies them.
const PLAN_STRATEGY_DAYS = [
  ...Array.from({ length: 9 }, () => ({ post_type: "video", platforms: ["tiktok", "instagram"] })),
  ...Array.from({ length: 4 }, () => ({ post_type: "slideshow", platforms: ["tiktok"] })),
  ...Array.from({ length: 3 }, () => ({ post_type: "image", platforms: ["tiktok"] })),
  ...Array.from({ length: 4 }, () => ({ post_type: "slideshow", platforms: ["instagram"] })),
  ...Array.from({ length: 2 }, () => ({ post_type: "image", platforms: ["instagram"] })),
  ...Array.from({ length: 6 }, () => ({ post_type: "text", platforms: ["linkedin"] })),
];
const PLAN_STRATEGY_MIX = {
  ...PLAN_STRATEGY,
  lesson: "transformation_reveal hooks reached 6.5% completion against 1.9% for question_open_loop, so more reveals.",
  review_notes:
    "TikTok earned the most saves and shares per post, so it gets three more days; LinkedIn trails and gives one back, still more than a post a week. Instagram has no results yet and keeps its share.",
  experiment: "Three image posts on TikTok, judged on saves against the video median.",
  mix: {
    goal: "intent",
    channels: [
      { channel: "tiktok", last_days: 13, standing: "leads", scaling: "video", testing: ["image"] },
      { channel: "instagram", last_days: 6, standing: "untested", scaling: "", testing: [] },
      { channel: "linkedin", last_days: 7, standing: "trails", scaling: "text", testing: [] },
    ],
  },
};

const PLAN_STRATEGY_ALL_PROVEN = {
  exploit: "slideshow",
  exploit_evidence:
    "Median shares 54 over 11 posts, ahead of video at 31 over 8 and image at 12 over 5. Completion and saves were not recorded on these posts, so shares decided the ranking; logging saves on the next few would sharpen it considerably.",
  explore: "",
  explore_evidence: "Every type has at least three measured posts, so the test slot goes to identity_challenge hooks instead.",
};

// A whole month as the plan agent hands it over: thirty pending posts, the
// story's five topics cycled with the bets each slot makes. What the plan
// workspace's list shows the moment submit_plan runs.
const MONTH_OBJECTIVES = ["saves", "follows", "shares", "clicks", "saves"];
const PLAN_MONTH = {
  id: "plan_preview_month",
  name: "October content plan",
  start_date: "2026-10-01T00:00:00",
  days: Array.from({ length: 30 }, (_, i) => {
    const d = STORY_PLAN.days[i % STORY_PLAN.days.length];
    return { ...d, status: "pending", post_id: null, objective: MONTH_OBJECTIVES[i % MONTH_OBJECTIVES.length] };
  }),
};

// The brand context the first-run Plans tab reads back. A project that came
// through the audit usually has a voice and pillars and no linked account.
const PLAN_BRAND_READY = {
  description: "Budgeting for freelancers who invoice in euros.",
  content_brand: { tone: "Practical, warm, a little dry. Numbers over adjectives." },
  content_pillars: {
    items: [
      { id: "money_habits", name: "Money habits" },
      { id: "invoicing", name: "Invoicing" },
      { id: "tax_without_fear", name: "Tax without fear" },
      { id: "behind_the_app", name: "Behind the app" },
    ],
  },
};
const PLAN_BRAND_EMPTY = { description: "", content_brand: {}, content_pillars: {} };
const PLAN_ACCOUNTS = [
  { account_id: 1, platform: "tiktok", username: "solo.money" },
  { account_id: 2, platform: "instagram", username: "solomoney.app" },
];
// The Apify key a user brings, as GET /content/vendor-keys/apify answers; a
// scheduler is any of GET /content/publishers being connected.
const PLAN_VENDORS_MISSING = {
  apify: { connected: false, own_key: false, is_owner: true },
};
const PLAN_VENDORS_CONNECTED = {
  apify: { connected: true, own_key: true, is_owner: true },
};
const PLAN_VENDORS_COLLABORATOR = {
  apify: { connected: false, own_key: false, is_owner: false },
};
// The Accounts tab's three reads, as GET /content/publishers, /social-accounts
// and /linked-accounts answer them.
const SCHEDULERS_NONE = [
  { id: "post_bridge", label: "PostBridge", dashboard_url: "https://app.post-bridge.com", reports: ["facebook", "instagram", "tiktok", "youtube"], connected: false, own_key: false, is_owner: true },
  { id: "zernio", label: "Zernio", dashboard_url: "https://zernio.com/dashboard", reports: ["bluesky", "facebook", "google_business", "instagram", "linkedin", "pinterest", "threads", "tiktok", "twitter", "youtube"], connected: false, own_key: false, is_owner: true },
];
const SCHEDULERS_BOTH = SCHEDULERS_NONE.map((p) => ({ ...p, connected: true, own_key: true }));
const SCHEDULER_ACCOUNTS = [
  { id: "101", publisher: "post_bridge", publisher_label: "PostBridge", platform: "tiktok", username: "solomoney.app" },
  { id: "acc_li", publisher: "zernio", publisher_label: "Zernio", platform: "linkedin", username: "solomoney", display_name: "Solo Money" },
  { id: "acc_x", publisher: "zernio", publisher_label: "Zernio", platform: "twitter", username: "solomoneyhq", needs_reconnect: true },
];
// The guide the agent is given per channel, as GET /content/channels carries
// it (backend agents/brand/platform_guides.py), shortened to what a scene
// needs to show the shape: a cadence line, limit chips and three lists.
const GUIDE_CHECKED = "2026-11";
// The guides as the backend ships them (agents/brand/platform_guides.py,
// dumped by guide_payload), so the scene shows what the agent is told rather
// than a paraphrase that drifts. Regenerate when that table changes.
const CHANNEL_GUIDES = {
  tiktok: {"formats": ["Video 9:16, 15 s to 10 min uploads; 21 to 60 s finishes most often", "Photo carousel (photo mode), up to 35 photos, with a sound", "On-screen text for the sound-off viewer"], "limits": ["Caption 4,000 characters; the first 50 carry the search weight", "3 to 5 hashtags", "Links in the caption are not clickable"], "wins": ["Completion and rewatches first, then shares and saves", "A hook in the first second and a payoff that makes the loop", "Captions written as the search phrase a viewer would type; creators can set a video's search keywords", "A trending sound only when it fits the post"], "avoid": ["Watermarked reposts from other apps", "Twenty hashtags", "Undisclosed AI-made footage: it is labelled and viewers can turn it down"], "cadence": "Daily if the quality holds, three to five a week at least", "media": ["video", "slideshow", "image"], "opening": ["The first second and the on-screen text decide it, sound off: state the tension there, not a title card", "The caption's first line says the same thing as the phrase a viewer would search", "A carousel's slide 1 asks; slide 2 promises what the last slides pay"]},
  instagram: {"formats": ["Reels 9:16 up to 3 min; 15 to 90 s is the working range", "Carousel 4:5, up to 20 slides; slide 2 is shown to people who scrolled past slide 1", "Single image 4:5; Stories 9:16 for the daily touch"], "limits": ["Caption 2,200 characters, folded after about 125", "At most 5 hashtags", "No clickable link in a caption: bio or sticker"], "wins": ["Sends per reach, then watch time and saves", "Carousels with a sound also surface in Reels", "Keywords in the caption and on-screen text: Instagram search reads them", "Alt text on every image"], "avoid": ["Undisclosed AI-generated content: reach drops", "Hashtags as the first line", "Engagement bait"], "cadence": "Three to five posts a week, a Story most days", "media": ["video", "slideshow", "image"], "opening": ["Slide 1 or the Reel's first second, plus the caption's first ~125 characters before the fold", "Slide 2 is an opening too: Instagram shows it to people who scrolled past slide 1", "The caption opens on the reader's question, never on hashtags or a greeting"]},
  youtube: {"formats": ["Shorts 9:16 up to 3 min; 15 to 50 s is the sweet spot", "Long-form 16:9 with chapters when the topic needs more than a minute"], "limits": ["Title 100 characters, about 60 visible", "Description 5,000 characters; the first three hashtags show above the title", "More than 60 hashtags and none count"], "wins": ["Shorts: viewed vs swiped away, then rewatches and a loop that ends where it began", "Long-form: click-through and retention; the title carries the keyword", "Captions on, because many Shorts play muted"], "avoid": ["Mass-produced or repetitive uploads: YouTube calls it inauthentic content and demonetises it", "Realistic altered or synthetic footage without the AI disclosure", "A Short that restates a long video's title and nothing else"], "cadence": "Two or three Shorts a week; one long-form a week or fortnight", "media": ["video"], "opening": ["Shorts: the first second, on screen and spoken, and an end that loops back to it", "Long-form: the title and the first 15 seconds restate the promise that earned the click"]},
  facebook: {"formats": ["Reels (every video posts as one); keep it under 90 s", "Photo and carousel posts", "Text posts that ask something; link posts sparingly"], "limits": ["63,206 characters; about three lines show before 'See more'", "Hashtags optional, at most 2 or 3"], "wins": ["Watch time and shares, then comments worth reading", "Native video over links to video", "A question in the first line"], "avoid": ["A link in the post body: reach is cut, so it goes in the first comment", "Engagement bait ('tag a friend who…')", "Posting more than once a day"], "cadence": "Three to five posts a week", "media": ["video", "slideshow", "image", "text"], "opening": ["The first line of the three before 'See more', or the Reel's first second", "A question the reader can answer from their own life"]},
  twitter: {"formats": ["A post of 280 characters (Premium can write longer, but the feed shows the first lines)", "A thread: a hook post and five to eight that pay it off", "Native video up to 2 min 20 s on a free account; images 16:9 or 4:5"], "limits": ["280 characters per post, every link counts as 23", "0 or 1 hashtag"], "wins": ["Replies weigh far more than likes, so write the post that gets answered", "Native media and text; an outbound link belongs in the first reply", "The first line is the whole post for most readers"], "avoid": ["A link in the post itself: reach drops hard on a free account", "Hashtag strings", "Reposting the LinkedIn version unchanged"], "cadence": "One to three a day, replies included", "media": ["text", "image", "video"], "opening": ["The first line is the post for most readers: it stands alone and invites a reply", "In a thread, the first post makes the promise and the second starts paying it"]},
  linkedin: {"formats": ["Text post; the first 210 characters are what shows before 'see more'", "Document carousel (a PDF of 8 to 12 pages) for a how-to", "Vertical video of 1 to 2 min; polls; a newsletter for the long form"], "limits": ["3,000 characters", "0 to 3 hashtags", "No outbound link in the post body"], "wins": ["Comments and dwell time, especially in the first hour", "A specific story or a number in the first two lines", "Replying to every comment the same day"], "avoid": ["Template-shaped AI prose: it is down-ranked", "A link in the post: put it in a comment", "Tagging people who will not reply"], "cadence": "Three to five posts a week, weekday mornings", "media": ["text", "slideshow", "image", "video"], "opening": ["The first two lines, about 210 characters, before 'see more': a claim, a number or a tension", "Line two pays or deepens line one; never a greeting, a setup or 'I'm excited to share'"]},
  blog: {"formats": ["An article of 800 to 1,500 words, as long as the answer needs and no longer", "One H1, an H2 per question the reader has, 40 to 60 words of direct answer under each", "A short FAQ at the end, and a figure or table where a comparison is made"], "limits": ["Title under 60 characters with the keyword in it", "Meta description 120 to 155 characters", "One topic per article; a second topic is a second article"], "wins": ["The answer in the first paragraph: search and AI answers both quote it", "Named sources, dates and numbers, which is what gets cited", "Internal links to the two posts a reader would want next", "An author, a date, and an update when the facts change"], "avoid": ["Thin generated prose padded to a word count", "Keyword-stuffed headings", "Publishing without a canonical URL"], "cadence": "One or two a week, and a refresh of an old post a month", "media": ["article"], "opening": ["The title names the question; the first 40 to 60 words answer it directly", "The rest earns the scroll with the why and the how, one question per heading"]},
  wordpress: {"formats": ["An article of 800 to 1,500 words in blocks: heading, paragraph, list, image, table", "One H1 (the title), an H2 per question, 40 to 60 words of answer under each", "A featured image at 1200 by 675 with alt text"], "limits": ["Title under 60 characters; slug three to five words", "Excerpt and meta description 120 to 155 characters", "One category, three to five tags"], "wins": ["The answer in the first paragraph; FAQ and Article schema from the SEO plugin", "Internal links to related posts and a clear next step", "Scheduled publishing at a steady hour"], "avoid": ["Thin generated prose", "Uncategorised posts and empty alt text", "A second H1 inside the body"], "cadence": "One or two a week", "media": ["article"], "opening": ["The title names the question; the first 40 to 60 words answer it directly", "The featured image and excerpt carry the same promise as the title"]},
};
const CHANNEL_ORDER = ["tiktok", "instagram", "youtube", "facebook", "twitter", "linkedin", "blog", "wordpress"];
const CHANNEL_LABELS = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube", facebook: "Facebook", twitter: "Twitter / X", linkedin: "LinkedIn", blog: "Blog", wordpress: "WordPress" };
const EMPTY_CHANNEL_PROFILE = { enabled: false, username: "", display_name: "", bio: "", notes: "", target_media: [] };
// GET /content/channels for a project: every channel Duct offers, in its
// order, with the project's profile for each and the linked accounts on it.
const channelsFixture = ({ primary = "", profiles = {}, linked = [] } = {}) => ({
  primary_publisher: primary,
  chosen: Object.keys(profiles).length > 0,
  channels: CHANNEL_ORDER.map((id) => ({
    id,
    label: CHANNEL_LABELS[id],
    enabled: Boolean(profiles[id]?.enabled),
    supported: ["tiktok", "twitter", "linkedin"].includes(id),
    long_form: id === "blog" || id === "wordpress",
    profile: { ...EMPTY_CHANNEL_PROFILE, ...profiles[id] },
    guide: { platform: id, ...CHANNEL_GUIDES[id], checked: GUIDE_CHECKED },
    accounts: linked.filter((a) => a.platform === id),
  })),
});
const LINKED_LI = [{ account_id: "acc_li", publisher: "zernio", platform: "linkedin", username: "solomoney" }];
const loadsAccounts = (publishers, accounts = [], linked = [], channels = channelsFixture()) =>
  async () => ({ publishers, accounts, linked, channels });
// The preview never writes: a save resolves after a beat, so the optimistic
// state and the Saved flash can be seen without a backend.
const PREVIEW_SAVE = { linked: () => acceptKey(), channels: () => acceptKey() };
const ACCOUNTS_NONE = loadsAccounts(SCHEDULERS_NONE);
const ACCOUNTS_BOTH = loadsAccounts(
  SCHEDULERS_BOTH, SCHEDULER_ACCOUNTS, LINKED_LI,
  channelsFixture({ primary: "zernio", profiles: { linkedin: { enabled: true }, twitter: { enabled: true } }, linked: LINKED_LI }),
);
// Both connected and Primary never picked: the accounts exist, nothing can
// post through them yet, and the rows say so instead of "by hand".
const ACCOUNTS_NO_PRIMARY = loadsAccounts(
  SCHEDULERS_BOTH, SCHEDULER_ACCOUNTS, [],
  channelsFixture({ profiles: { linkedin: { enabled: true }, twitter: { enabled: true } } }),
);
const ACCOUNTS_COLLABORATOR = loadsAccounts(SCHEDULERS_NONE.map((p) => ({ ...p, is_owner: false })));
const ACCOUNTS_BY_HAND = loadsAccounts(SCHEDULERS_NONE, [], [], channelsFixture({
  profiles: {
    blog: { enabled: true, username: "", display_name: "Solo Money blog", notes: "Hugo site, published by hand on Tuesdays.", target_media: ["article"] },
    linkedin: { enabled: true, username: "solomoney" },
  },
}));
const ACCOUNTS_OTHER_SCHEDULER = loadsAccounts(
  SCHEDULERS_BOTH, SCHEDULER_ACCOUNTS, LINKED_LI,
  channelsFixture({ primary: "zernio", profiles: { tiktok: { enabled: true, username: "solomoney.app" }, linkedin: { enabled: true } }, linked: LINKED_LI }),
);
const ACCOUNTS_CHANNEL_OPEN = loadsAccounts(
  SCHEDULERS_BOTH, SCHEDULER_ACCOUNTS, LINKED_LI,
  channelsFixture({
    primary: "zernio",
    profiles: { linkedin: { enabled: true, username: "solomoney", display_name: "Solo Money", bio: "Money habits for people who freelance.", target_media: ["text", "slideshow"] }, twitter: { enabled: true } },
    linked: LINKED_LI,
  }),
);
const ACCOUNTS_GERMAN = loadsAccounts(
  SCHEDULERS_BOTH, SCHEDULER_ACCOUNTS, LINKED_LI,
  channelsFixture({
    primary: "zernio",
    profiles: {
      linkedin: {
        enabled: true,
        username: "solomoney",
        display_name: "Solo Money – Finanzwissen für Selbstständige und Freiberuflerinnen",
        bio: "Wir erklären Altersvorsorge, Steuervorauszahlungen und Liquiditätsplanung für Selbstständige in verständlicher Sprache, ohne Fachchinesisch und ohne Produktempfehlungen, die uns jemand bezahlt hat.",
        notes: "Beiträge erscheinen werktags zwischen 7 und 9 Uhr. Keine Hashtag-Ketten, keine Emojis am Zeilenanfang, Links grundsätzlich im ersten Kommentar. Zahlen immer mit Quelle, am liebsten Destatis oder die Deutsche Rentenversicherung.",
        target_media: ["text"],
      },
    },
    linked: LINKED_LI,
  }),
);
const NO_SCHEDULER = { connected: false };
const A_SCHEDULER = { connected: true };
// What the preview does with a pasted key: accept it after a beat, the way
// the real save waits for the vendor, or refuse it the way a wrong key is.
const acceptKey = () => new Promise((resolve) => setTimeout(resolve, 900));
const refuseKey = (vendor) => Promise.reject(new Error(vendor === "apify"
  ? "Apify didn't accept that key. Copy it again from your Apify account."
  : "PostBridge didn't accept that key. Copy it again from your PostBridge dashboard."));

// The period choices on fixed dates, so the scene reads the same any day:
// a new plan on Oct 7, planning ahead from Nov 1 with a week already planned
// from Nov 10, and a new plan on Oct 28, when the month rolls over.
const planOn = (start, n) => ({ start_date: start, days: Array.from({ length: n }, () => ({})) });
function PlanPeriodScene() {
  const rollover = useMemo(() => planPeriodOptions(new Date(2026, 9, 28)), []);
  const [length, setLength] = useState(rollover[0].length);
  return (
    <div className="flex flex-col gap-6 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <PlanPeriodMenu options={planPeriodOptions(new Date(2026, 10, 1), [planOn("2026-11-10", 7)])} onPick={() => {}} icon={CalendarPlus} variant="outline">
          Plan ahead
        </PlanPeriodMenu>
        <PlanPeriodMenu options={planPeriodOptions(new Date(2026, 9, 7))} onPick={() => {}} icon={Plus}>
          New plan
        </PlanPeriodMenu>
      </div>
      <PlanPeriodToggle options={rollover} value={length} onChange={setLength} />
    </div>
  );
}

// A posted post's numbers, as the metrics form receives them. The published
// one carries what a PostBridge sync writes plus a typed saves count; the
// other went out from the platform's own app, so nothing has synced.
const METRICS_SYNCED_POST = {
  ...STORY_POSTS.post_1,
  publisher: "post_bridge",
  publisher_post_id: "pb_story_1",
  perf: {
    view_count: 18400, like_count: 1120, comment_count: 86, share_count: 240,
    last_synced_at: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    saves: 610,
    manual_keys: ["saves"],
    manual_updated_at: new Date(Date.now() - 26 * 3600 * 1000).toISOString(),
  },
};
const METRICS_MANUAL_POST = { ...STORY_POSTS.post_2, publisher: "", publisher_post_id: "", perf: {} };

// Text posts (X, LinkedIn). `channel` is what the backend sends with every
// post (agents/brand/channels.channel_payload); the editor counts against it.
const X_CHANNEL = {
  id: "twitter", supported: true, playbook: "twitter", text_first: true, label: "Twitter / X",
  max_chars: 280, fold_chars: 0, publishable_replies: 1, requires_media: false, hashtags: false, synced_metrics: false,
};
const LINKEDIN_CHANNEL = {
  id: "linkedin", supported: true, playbook: "linkedin", text_first: true, label: "LinkedIn",
  max_chars: 3000, fold_chars: 210, publishable_replies: 0, requires_media: false, hashtags: false, synced_metrics: false,
};
const X_THREAD_POST = {
  id: "text-x-1", type: "post", post_type: "text", status: "draft", platforms: ["twitter"], channel: X_CHANNEL,
  topic: "Set aside tax money the day an invoice is paid",
  caption: "I kept 12% of every invoice for tax for two years.\n\nThe rate was never the problem. The day I moved it was: I waited for month end, and by month end it was rent.\n\nNow it moves the hour the invoice clears. Same 12%. No more April panic.",
  replies: [
    "The rule is directional on purpose: your rate depends on your country and bracket. The habit is the part that transfers.",
    "What changed the numbers: I stopped seeing the tax money at all. It lives in an account my card is not attached to.",
    "Next week: the one invoice clause that got me paid in 7 days instead of 45.",
  ],
};
const LINKEDIN_POST = {
  id: "text-li-1", type: "post", post_type: "text", status: "draft", platforms: ["linkedin"], channel: LINKEDIN_CHANNEL,
  topic: "Why the 12% rule failed until it was automatic",
  caption: "Two years of freelancing, and every April the same panic: the tax money had been spent.\n\nI already had a rule. 12% of every invoice, set aside. The rule was fine. The timing was not.\n\nI moved the money at month end, which meant it sat in my current account for up to four weeks, looking like spending money. By month end some of it was rent.\n\nThe fix was not a better rule. It was taking the decision away: the transfer now runs the hour an invoice is paid, into an account with no card attached.\n\nWhat is the one money habit you only kept once you stopped having to remember it?",
  replies: ["The account setup, step by step, is in the Kestrel guide: kestrel.example/tax-pot"],
};
const X_OVER_POST = {
  ...X_THREAD_POST, id: "text-x-2", replies: [],
  caption: "Most freelancers who ask me about tax want a better percentage. The percentage is almost never the problem. The problem is that the money sits in the same account as everything else for weeks, and money that looks spendable gets spent. Move it the hour the invoice clears, into an account with no card.",
};
const X_METRICS_POST = { ...X_THREAD_POST, id: "text-x-3", status: "posted", publisher: "post_bridge", publisher_post_id: "pb_story_x", perf: {} };

// The drafts queue (issue 266): three drafts nobody has answered, from a
// chat (X), a plan day (the carousel) and the LinkedIn writer, newest first.
const QUEUE_DRAFTS = [
  { ...X_THREAD_POST, id: "queue-x", created_at: "2026-10-30T18:00:00Z" },
  { ...STORY_POSTS.post_1, id: "queue-carousel", status: "draft", created_at: "2026-10-30T09:00:00Z" },
  { ...LINKEDIN_POST, id: "queue-li", created_at: "2026-10-29T16:00:00Z" },
];
// GET /content/best-slot per channel: X on its default, LinkedIn from the
// account's own history, TikTok on the weekday-morning fallback.
const QUEUE_SLOTS = {
  twitter: { at: "2026-11-02T08:00:00Z", reason: "default", posts: 0, hour: 9 },
  linkedin: { at: "2026-11-03T07:00:00Z", reason: "history", posts: 7, hour: 8 },
  tiktok: { at: "2026-11-02T08:00:00Z", reason: "default", posts: 2, hour: 9 },
};
const queueSlot = (_project, channel) => Promise.resolve(QUEUE_SLOTS[channel]);

// The Brand tab's voice (issue 271). VOICE_DEFAULTS is what GET /content/brand
// answers as voice_rules_default: the rules every project had as constants.
const VOICE_DEFAULTS = {
  banned_words: ["game-changer", "revolutionary", "excited to share", "dive in", "unpopular opinion",
    "hot take", "here's a thread", "a few thoughts on", "today I learned", "quick reminder", "let that sink in"],
  no_client_names: true,
  protect_the_edge: true,
};
const VOICE_BUILD_IN_PUBLIC = { banned_words: ["synergy", "game-changer"], no_client_names: false, protect_the_edge: false };

/** Both fields are controlled by the Brand tab's form; this is that form's state. */
function WritingSamplesScene({ initial }) {
  const [samples, setSamples] = useState(initial);
  return <div className="max-w-xl p-5"><WritingSamples samples={samples} onChange={setSamples} /></div>;
}

function VoiceRulesScene({ initial, customised: startCustomised }) {
  const [rules, setRules] = useState(initial);
  const [customised, setCustomised] = useState(startCustomised);
  return (
    <div className="max-w-xl p-5">
      <VoiceRulesFields
        rules={rules}
        customised={customised}
        onChange={(next) => { setRules(next); setCustomised(true); }}
        onReset={() => { setRules(VOICE_DEFAULTS); setCustomised(false); }}
      />
    </div>
  );
}

/** TextPostEditor is controlled by the post pane; this is that pane's state. */
function TextPostScene({ initial }) {
  const [post, setPost] = useState(initial);
  return (
    <div className="max-w-2xl p-5">
      <TextPostEditor post={post} patch={(field, value) => setPost((prev) => ({ ...prev, [field]: value }))} />
    </div>
  );
}

// Stands in for POST /metrics on one post: enough of the backend's merge to
// show the saved state, without its alias clean-up or manual_keys.
const previewSaveMetrics = (post) => async (_id, changes) => {
  const perf = { ...post.perf };
  for (const [name, value] of Object.entries(changes)) {
    if (value == null) delete perf[name];
    else perf[name] = value;
  }
  return { perf: { ...perf, manual_updated_at: new Date().toISOString() } };
};
const previewSaveFails = async () => { throw new Error("preview: save rejected"); };

// A Discover result set for the synthesis panel: a face-shape niche with both
// formats, tags that recur beyond the two searched for, one post with a big
// ratio on a tiny audience (it must not win a hook), and captions of every
// shape — tags first, a long opening line, no words at all.
const DISCOVER_POSTS = [
  ["d1", true, 182_000, 21_400, ["faceshape", "colorseason", "contour", "blushplacement"], "#faceshape\nStop contouring a round face like it's an oval"],
  ["d2", true, 96_000, 8_900, ["faceshape", "contour", "makeuptips"], "The blush placement that lifts a heart-shaped face in three seconds, no filler, no surgery, just where you put it"],
  ["d3", false, 410_000, 16_800, ["faceshape", "fyp", "makeuptips"], "POV: your stylist finally explains your face shape"],
  ["d4", false, 64_000, 1_900, ["colorseason", "blushplacement"], "#colorseason #fyp"],
  ["d5", true, 1_200, 700, ["faceshape", "contour"], "tiny account, huge ratio"],
  ["d6", false, 38_000, 900, ["faceshape"], "Day 4 of learning my colour season"],
].map(([id, slideshow, plays, acted, hashtags, text]) => ({
  id,
  text,
  hashtags,
  is_slideshow: slideshow,
  play_count: plays,
  digg_count: Math.round(acted * 0.7),
  comment_count: Math.round(acted * 0.05),
  share_count: Math.round(acted * 0.1),
  collect_count: Math.round(acted * 0.15),
  web_video_url: `https://www.tiktok.com/@kestrel/video/${id}`,
}));

// Every post a video, no tag on two posts, no caption with words: the panel
// must still read as a panel, not a set of holes.
const DISCOVER_POSTS_SPARSE = [
  { id: "s1", text: "#grwm", hashtags: ["grwm"], is_slideshow: false, play_count: 12_000, digg_count: 300 },
  { id: "s2", text: "", hashtags: ["outfit"], is_slideshow: false, play_count: 8_000, digg_count: 120 },
];


// ---------------------------------------------------------------------------
// Format library — the built-ins beside a project's own, and the editor that
// needs no Markdown. Specs are short stand-ins for the real recipes.
// ---------------------------------------------------------------------------

const FORMAT_SPEC = `# Educational Carousel — one idea per slide, built to be saved

**The format for teaching.** A carousel is the highest-engagement format on LinkedIn and Instagram because every swipe is a signal.

## Slide Structure (6–10 slides)

| Slide | Role | What it does | Caption style |
|-------|------|--------------|---------------|
| 1 | Hook | The promise or the pain, in under 10 words. | \`hook\` |
| 2 | Stakes | Why this matters now. Ends on a tension. | \`cap-stroke\` |
| 3 to N−2 | One idea each | One point per slide: headline ≤ 7 words, one line ≤ 20. | \`body-neutral\` |
| N | CTA | One ask, matched to the objective. | \`cap-stroke\` |

## Copy rules

- One idea per slide. If a slide needs "and", split it.
- Concrete over abstract: a number, a name, an example.
- No slide counters ("1/8").

> Treat slide 2 as a second hook: Instagram resurfaces a carousel from it.
`;

const FORMATS_FIXTURE = [
  {
    id: null, slug: "educational-carousel", name: "Educational Carousel", source: "builtin",
    description: "A swipe-through lesson, one idea per slide, that people save and send. Use when the post teaches, compares or lists; not for a personal story.",
    media: ["slideshow"], channels: ["linkedin", "instagram", "tiktok", "facebook"],
    data: { spec_markdown: FORMAT_SPEC },
  },
  {
    id: "f-1", slug: "ugc-carousel", name: "Our UGC carousel", source: "custom", overrides_builtin: true,
    description: "Seven iPhone photos of one narrator, bold text on every slide. Ours keeps the dark bridge slides but drops the CTA question.",
    media: ["slideshow"], channels: ["tiktok", "instagram"],
    data: { spec_markdown: "# UGC Carousel\n\nSeven slides, one person." },
    updated_at: new Date(Date.now() - 36e5 * 5).toISOString(),
  },
  {
    id: null, slug: "short-video-script", name: "Short Video Script", source: "builtin",
    description: "A 15 to 30 second vertical video with a three-second hook, one payoff and a reason to follow.",
    media: ["video"], channels: ["tiktok", "instagram", "youtube", "threads", "facebook"],
    data: { spec_markdown: "# Short Video Script\n\nHook in three seconds." },
  },
  {
    id: "f-2", slug: "founder-weekly-note-with-a-very-long-name-that-wraps", name: "Founder weekly note — what we learned shipping this week, in the founder's own words", source: "custom",
    description: "",
    media: [], channels: [],
    data: { spec_markdown: "" },
    updated_at: new Date(Date.now() - 864e5 * 40).toISOString(),
  },
];

function FormatGridScene() {
  return (
    <div className="@container p-5">
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @2xl:grid-cols-3">
        {FORMATS_FIXTURE.map((f) => (
          <FormatCard key={f.slug} format={f} onView={() => {}} onEdit={() => {}} onDelete={f.source === "builtin" ? null : () => {}} />
        ))}
      </div>
    </div>
  );
}

function FormatEditorScene({ initial }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="p-5">
      <Button size="sm" onClick={() => setOpen(true)}>Open editor</Button>
      <FormatEditorSheet
        open={open}
        onOpenChange={setOpen}
        projectId="preview"
        initial={initial}
        onSaved={() => setOpen(false)}
        save={async () => {}}
      />
    </div>
  );
}

// The /execute review sheet's change sets, as routes/execution.py serialises
// them: Solo's Performance Max week, each diff the line its executor writes.
const SHEET_OPS = Object.fromEntries(
  [
    ["google_ads.pause_campaign", "Pause campaign", true],
    ["google_ads.add_negative_keywords", "Add negative keywords", false],
    ["google_ads.set_campaign_budget", "Set campaign daily budget", true],
    ["ga4.create_key_event", "Register GA4 key event", false],
    ["ga4.create_audience", "Create GA4 audience", false],
  ].map(([op_type, label, destructive]) => [op_type, { op_type, label, destructive, supports_rollback: true }]),
);
const SHEET_NEGATIVES = ["free", "jobs", "login", "salary", "course", "template", "pdf", "reddit", "review", "vs", "alternative", "open source", "cheap", "discount"]
  .map((text) => ({ text, match_type: "PHRASE" }));
const SHEET_PAUSE = {
  id: "sc-1", op_type: "google_ads.pause_campaign", summary: "Pause PMax · Freelancers", status: "proposed",
  target: { customer_id: "1234567890", campaign_id: "1834" }, payload: {},
  current: { status: "ENABLED" }, preview: { diff: "Campaign 1834: ENABLED → PAUSED", warnings: [] },
};
const SHEET_NEG = {
  id: "sc-2", op_type: "google_ads.add_negative_keywords", summary: "Block 14 search terms on Brand search", status: "proposed",
  target: { customer_id: "1234567890", campaign_id: "2207" }, payload: { keywords: SHEET_NEGATIVES },
  current: { existing_negative_count: 31 },
  preview: { diff: "Add 14 negative keyword(s) to campaign 2207: " + SHEET_NEGATIVES.map((k) => `[PHRASE] ${k.text}`).join(", "), warnings: [] },
};
const SHEET_BUDGET_HELD = {
  id: "sc-3", op_type: "google_ads.set_campaign_budget", summary: "Raise Brand search’s budget", status: "blocked",
  target: { customer_id: "1234567890", campaign_id: "2207" }, payload: { daily_budget: 60 },
  guardrail_violations: ["Never raise a daily budget by more than 25% at once"],
  preview: { diff: "Campaign 2207 (Brand search) daily budget: 40 → 60", warnings: [] },
};
const SHEET_BASE = {
  id: "cs-sheet-1", connector_type: "google_ads", account_id: "1234567890", account_name: "Solo · EU",
  title: "Pause Performance Max, keep brand search",
  context: "PMax · Freelancers costs €19.40 a signup against your €12 target, and its Android signups leave within a week. Brand search costs €8.70, so it stays on.",
  source: "agent", applied_by: "", created_at: agoIso(12), updated_at: agoIso(12),
};
const SHEET_WAITING = { ...SHEET_BASE, status: "proposed", changes: [SHEET_PAUSE, SHEET_NEG] };
const SHEET_WAITING_HELD = { ...SHEET_BASE, status: "proposed", changes: [SHEET_PAUSE, SHEET_NEG, SHEET_BUDGET_HELD] };
const SHEET_REJECTED = {
  ...SHEET_BASE, status: "rejected", created_at: agoIso(60 * 26), updated_at: agoIso(12),
  // A reject moves the set and not its changes: the bug this sheet fixes.
  changes: [SHEET_PAUSE, SHEET_NEG, SHEET_BUDGET_HELD],
};
const SHEET_APPLIED = {
  id: "cs-sheet-2", connector_type: "ga4", account_id: "properties/31415", account_name: "Solo web + app",
  title: "Count bank links as a key event",
  context: "41% of people who link a bank subscribe within 30 days, against 6% who don’t. As a key event it shows in every acquisition report.",
  source: "agent", applied_by: "user", status: "applied", created_at: agoIso(60 * 30), applied_at: agoIso(60 * 29), updated_at: agoIso(60 * 29),
  changes: [{
    id: "sc-4", op_type: "ga4.create_key_event", summary: "Count connect_bank as a key event", status: "applied",
    target: { property_id: "31415" }, payload: { event_name: "connect_bank", counting_method: "ONCE_PER_EVENT" },
    preview: { diff: "Register 'connect_bank' as a key event (counting: ONCE_PER_EVENT) on property 31415", warnings: [] },
    result: { name: "properties/31415/keyEvents/88" },
  }],
};
const SHEET_PARTIAL = {
  ...SHEET_BASE, status: "partial", applied_by: "user", applied_at: agoIso(40), updated_at: agoIso(40),
  changes: [
    { ...SHEET_PAUSE, status: "applied", result: { resource_name: "customers/1234567890/campaigns/1834" } },
    { ...SHEET_NEG, status: "failed", result: { error: "RESOURCE_EXHAUSTED: Too many requests. Retry in 30 seconds." } },
  ],
};
const SHEET_STUCK = {
  id: "cs-sheet-3", connector_type: "ga4", account_id: "", account_name: "Solo web + app",
  title: "Create a “Bank linked” audience",
  context: "People who link a bank in their first week convert at seven times the rate of the rest. An audience lets your ads find more like them.",
  source: "agent", applied_by: "", status: "proposed", created_at: agoIso(120), updated_at: agoIso(120),
  changes: [{
    id: "sc-5", op_type: "ga4.create_audience", summary: "Create the audience “Bank linked in week 1”", status: "proposed",
    target: {}, payload: { display_name: "Bank linked in week 1" },
    preview: { error: "change.target.property_id is required for ga4.create_audience" },
  }],
};
const SHEET_LONG = {
  ...SHEET_WAITING,
  title: "Pause the Performance Max campaign for freelancers in Spain, Portugal and Italy while brand search keeps running at its current budget",
  context: Array(5).fill(SHEET_BASE.context).join(" "),
};

function ChangeSetSheetScene({ cs }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="p-5">
      <Button size="sm" onClick={() => setOpen(true)}>Open the change set</Button>
      {open && <ChangeSetSheet cs={cs} ops={SHEET_OPS} onClose={() => setOpen(false)} onAction={() => {}} />}
    </div>
  );
}

function FormatDetailScene({ format }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="p-5">
      <Button size="sm" onClick={() => setOpen(true)}>Open format</Button>
      <FormatDetailSheet format={format} open={open} onOpenChange={setOpen} onEdit={() => {}} onDelete={() => {}} />
    </div>
  );
}


// The Activity page's trail, shaped as routes/activity.py _serialize writes it,
// every summary the one its call site formats. Ages are relative to the
// moment the scene renders, so the day groups are the ones a person sees.
function agoIso(minutes) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}
const DAY = 24 * 60;
function activityRow(n, over) {
  return {
    id: `ac-${n}`, category: "artifact", action: "artifact.created", source: "agent", summary: "",
    agent_type: "insights", connector_type: "", account_id: "", target_type: "", target_id: "",
    conversation_id: null, data: {}, created_at: agoIso(n), ...over,
  };
}
function changeRow(minutes, cs, action, source, summary, data) {
  return activityRow(minutes, {
    id: `ac-${cs.id}-${action}`, category: "execution", action, source, summary, data,
    connector_type: cs.connector_type, target_type: "change_set", target_id: cs.id,
  });
}
const NEGATIVES = { id: "cs-negatives", connector_type: "google_ads", title: "Add negatives from last week's search terms" };
const BUDGETS = { id: "cs-budgets", connector_type: "meta_ads", title: "Move €300 from Advantage+ to the retargeting set" };
// The rows are built after mount: their ages come from this client's clock,
// and a server render a second earlier would disagree with every timestamp.
function ActivityTrailScene() {
  const [state, setState] = useState(null);
  useEffect(() => setState({ entries: toEntries(activityRows()), now: new Date() }), []);
  return state ? <ActivityDays entries={state.entries} now={state.now} /> : null;
}
const activityRows = () => [
  activityRow(5, {
    category: "project", action: "project.edited", agent_type: "mcp", target_type: "project", target_id: "solo",
    summary: "Edited pitch through “Claude Code (duct)”",
    data: {
      fields: ["pitch"],
      before: { pitch: "Budgeting for freelancers" },
      after: { pitch: "Budgeting for freelancers with irregular income: sets aside tax from every payment that lands." },
      token_id: "t1",
    },
  }),
  activityRow(17, { target_type: "artifact", target_id: "a1", summary: "Created artifact “Quarterly tax estimate guide · outline” (document)", data: { kind: "document", version: 1 } }),
  activityRow(42, { target_type: "artifact", target_id: "a2", summary: "Created artifact “Spend brief · 8–14 Sep 2026” (brief)", data: { kind: "brief", version: 1 } }),
  activityRow(60, { action: "artifact.version_added", target_type: "artifact", target_id: "a3", summary: "New version v2 of “Organic is up a fifth; paid is buying churn” — Version 2", data: { kind: "growth-report", version: 2 } }),
  activityRow(95, {
    category: "schedule", action: "run", source: "auto", target_type: "schedule", target_id: "s1",
    data: { outcome: "nothing_new", job: "content.plan_from_work" },
  }),
  activityRow(155, {
    category: "schedule", action: "run", source: "auto", target_type: "schedule", target_id: "s1",
    data: { outcome: "nothing_new", job: "content.plan_from_work" },
  }),
  changeRow(DAY + 30, STORY_PRODUCT_CHANGE_SET, "change_set.proposed", "agent",
    "Proposed “Track the permission dead end” — 2 change(s) on ga4 · eligible for auto-apply", { change_count: 2, blocked: 0 }),
  activityRow(DAY + 90, {
    category: "content", action: "content_post.failed", source: "auto", target_type: "content_post", target_id: "p1",
    summary: "Zernio didn't publish “Three envelopes, one paycheck” at its scheduled time.",
    data: { reason: "The LinkedIn token expired. Reconnect LinkedIn in Zernio and schedule it again." },
  }),
  changeRow(2 * DAY + 40, STORY_CHANGE_SET, "change_set.proposed", "agent",
    "Proposed “Pause Performance Max, keep brand search” — 3 change(s) on google_ads, 1 blocked by guardrails", { change_count: 3, blocked: 1 }),
  changeRow(3 * DAY, BUDGETS, "change_set.partially_applied", "user",
    "Applied “Move €300 from Advantage+ to the retargeting set” — 1 applied, 1 failed", { applied: 1, failed: 1, held: 0 }),
  changeRow(3 * DAY + 2, BUDGETS, "change_set.approved", "user", "Approved “Move €300 from Advantage+ to the retargeting set” — 2 change(s)", { approved: 2 }),
  changeRow(3 * DAY + 60, BUDGETS, "change_set.proposed", "agent",
    "Proposed “Move €300 from Advantage+ to the retargeting set” — 2 change(s) on meta_ads", { change_count: 2, blocked: 0 }),
  changeRow(8 * DAY, NEGATIVES, "change_set.applied", "user", "Applied “Add negatives from last week's search terms” — 1 applied, 0 failed", { applied: 1, failed: 0, held: 0 }),
  changeRow(8 * DAY + 1, NEGATIVES, "change_set.approved", "user", "Approved “Add negatives from last week's search terms” — 1 change(s)", { approved: 1 }),
  changeRow(8 * DAY + 90, NEGATIVES, "change_set.proposed", "agent",
    "Proposed “Add negatives from last week's search terms” — 1 change(s) on google_ads", { change_count: 1, blocked: 0 }),
  activityRow(9 * DAY, {
    category: "connector", action: "project_connector.bound", source: "user", connector_type: "clarity",
    target_type: "project_connector", target_id: "b1", summary: "Mapped clarity to Solo Android for this project",
  }),
  activityRow(10 * DAY, {
    category: "project", action: "project.edit_undone", source: "user", agent_type: "", target_type: "project", target_id: "solo",
    summary: "Undid an agent's edit to industry", data: { restored: ["industry"], skipped: [] },
  }),
  activityRow(40 * DAY, { target_type: "artifact", target_id: "a9", summary: "Created artifact “SEO audit — solobudget.app” (report)", data: { kind: "report", version: 1 } }),
];

// An audit with nothing urgent in it: the story's audit with its problems
// solved, no ranked priorities and no headline.
const HEALTHY_AUDIT = {
  ...STORY_AUDIT,
  overall_score: 93,
  score_band: "healthy",
  headline: "",
  key_signals: [],
  top_priorities: [],
  roadmap: [],
  strategic_narrative: "",
  categories: STORY_AUDIT.categories.map((c, i) => ({
    ...c,
    score: Math.max(c.score, 90),
    fail_count: 0,
    warn_count: i === 1 ? 2 : 0,
    opp_count: 0,
    findings: i === 1 ? c.findings.filter((f) => f.severity === "warn").slice(0, 2) : [],
  })),
};

// A run that breaks the site-health artifact's data schema.
const BROKEN_RUN = { site: "example.com", run: { at: "2026-11-02", pages_read: 12, pages_listed: 12 }, connected: [], score: { value: "93", band: "excellent", verdict: "" }, signals: [], areas: [], fixes: [], wins: [], story: "", crawl: null, plan: [] };

// The carousel template (src/artifacts/carousel) and runs to draw it from:
// its own sample, and the edges.
const CAROUSEL = ARTIFACTS["duct/artifacts/carousel"];
// The longest words the template takes, in a language with long ones.
const CAROUSEL_LONG_RUN = {
  lang: "de",
  slides: [
    {
      kind: "photo",
      headline: "Geschwindigkeitsbegrenzungen gelten auch für Lieferfahrräder, Lastenräder und Elektroroller in der Innenstadt",
      subtext: "A headline at the longest the template takes, in a language with long words, with a line under it that is long as well, so the words have to be set smaller to stay inside the safe box.",
    },
    { kind: "text", headline: "Geschwindigkeitsbegrenzungen gelten auch für Lieferfahrräder, Lastenräder und Elektroroller in der Innenstadt", subtext: "The same words on a plain ground." },
  ],
};
// A post being drafted: pictures described, not made yet.
const CAROUSEL_DRAFT_RUN = {
  lang: "en",
  slides: [
    { kind: "photo", caption: "whisper", headline: "the power of a bob", pending: "A woman with a chin-length bob laughing on a sunny street, shot on a phone" },
    { kind: "collage", headline: "Which one is you?", cells: [{ label: "Warm", pending: "Gold jewelry on a wrist" }, { label: "Cool", pending: "Silver jewelry on a wrist" }, { label: "Neutral" }, {}] },
    { kind: "editorial", headline: "Linen, again", subtext: "the shirt that goes with everything", pending: "A linen shirt on a hanger" },
  ],
};
// A brand's version of the template: a deep primary, a light secondary, serif headlines.
const BRAND_VALUES = brandValues({ ...SAMPLE_BRAND, headline: "serif" });

function CarouselLookScene() {
  const [on, setOn] = useState(true);
  const [headline, setHeadline] = useState("serif");
  return (
    <div className="@container mx-auto max-w-3xl p-5">
      <CarouselLook on={on} onOn={setOn} headline={headline} onHeadline={setHeadline} primary={SAMPLE_BRAND.primary} secondary={SAMPLE_BRAND.secondary} />
    </div>
  );
}

// A carousel template from a newer Duct: it runs along time, which this app cannot play yet.
const STEPPED = { ...CAROUSEL, manifest: { ...CAROUSEL.manifest, id: "duct/artifacts/tap-through", stage: { sizes: ["1080x1920"], along: "steps", length: { "@path": "/steps" } } } };

// The captioned-short template (src/artifacts/captioned-short), its sample
// words over the preview's own clip.
const SHORT = ARTIFACTS["duct/artifacts/captioned-short"];
const SHORT_CLIP = { type: "resource_link", uri: "duct://assets/preview-clip", name: "preview-clip", mimeType: "video/mp4" };
// The preview's clip is three seconds long, so the sample's nine are played at a third.
const SHORT_SECONDS = 3;
const scaled = (seconds) => Math.round((seconds * SHORT_SECONDS * 100) / SAMPLE_SHORT.duration) / 100;
const SHORT_RUN = {
  ...SAMPLE_SHORT,
  duration: SHORT_SECONDS,
  hook: { ...SAMPLE_SHORT.hook, until: scaled(SAMPLE_SHORT.hook.until) },
  captions: SAMPLE_SHORT.captions.map((cue) => ({ ...cue, from: scaled(cue.from), to: scaled(cue.to) })),
  shots: [{ from: 0, to: SHORT_SECONDS, media: SHORT_CLIP }],
};

function ShortScene({ run = SHORT_RUN }) {
  // The clip's url on this origin, known only in the browser.
  const [media, setMedia] = useState(null);
  useEffect(() => setMedia({ [SHORT_CLIP.uri]: here(CLIP) }), []);
  if (!media) return null;
  return (
    <div className="mx-auto max-w-md p-5">
      <StageView artifact={SHORT} run={run} media={media} />
    </div>
  );
}

/** The export, run on a button: the clip with its words, as one MP4. Preview only. */
function ShortExportScene() {
  const [state, setState] = useState({ step: "idle" });
  // What this browser records is known only in the browser.
  const [type, setType] = useState(undefined);
  useEffect(() => setType(recordType()), []);
  async function save() {
    setState({ step: "saving", done: 0, of: SHORT_SECONDS });
    try {
      const out = await exportClip({
        artifact: SHORT,
        run: SHORT_RUN,
        media: { [SHORT_CLIP.uri]: here(CLIP) },
        onProgress: (done, of) => setState({ step: "saving", done, of }),
      });
      setState({ step: "done", url: URL.createObjectURL(out.blob), type: out.type, bytes: out.blob.size, seconds: out.seconds });
    } catch (e) {
      setState({ step: "failed", why: `${e.code || "failed"}: ${e.detail || e.message}` });
    }
  }
  return (
    <div className="mx-auto flex max-w-md flex-col gap-4 p-5">
      {type !== undefined && (
        <p className="text-sm text-muted-foreground" data-record-type={type || "none"}>
          {type ? `This browser records ${type}.` : "This browser records no MP4, so the export says so and records nothing."}
        </p>
      )}
      <Button onClick={save} disabled={state.step === "saving"}>Save with the words on it</Button>
      {state.step === "saving" && <p className="text-sm tabular-nums">Recording {state.done.toFixed(1)} of {state.of.toFixed(1)} s</p>}
      {state.step === "failed" && <p role="alert" data-export="failed" className="text-sm text-destructive">{state.why}</p>}
      {state.step === "done" && (
        <div data-export="done" data-bytes={state.bytes} data-type={state.type} className="flex flex-col gap-2">
          <video src={state.url} controls playsInline className="w-56 rounded-lg border border-border" />
          <a href={state.url} download="captioned-short.mp4" className="text-sm underline">
            {state.type} · {(state.bytes / 1e6).toFixed(1)} MB · {state.seconds.toFixed(1)} s
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * What a stage would publish: every page drawn to a PNG at each of its
 * sizes, through the same seek the player uses. Preview only; the publish
 * flow takes these pictures from `captureStage` itself.
 */
function StageStills({ artifact, run, values }) {
  const [sets, setSets] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        // Every size in one framing of the template, as the agent's
        // render_slide draws a carousel slide.
        const out = await captureSizes({ artifact, run, values, sizes: artifact.manifest.stage.sizes });
        if (live) setSets(out);
      } catch (e) {
        if (live) setError(`${e.code || "failed"}: ${e.detail || e.message}`);
      }
    })();
    return () => {
      live = false;
    };
  }, [artifact, run, values]);
  if (error) return <p role="alert" className="p-5 text-sm text-destructive">{error}</p>;
  if (!sets) return <p className="p-5 text-sm text-muted-foreground">Drawing every slide at every size…</p>;
  return (
    <div className="flex flex-col gap-6 p-5">
      {sets.map(({ stage, frames }) => (
        <section key={stage.size} data-stills={stage.size} className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            {sizeRatio(stage.size)} <span className="text-muted-foreground">· {stage.size} · {frames.length} pictures</span>
          </h3>
          <div className="flex flex-wrap gap-3">
            {frames.map(({ at, png }) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={at} alt={`Slide ${at + 1} at ${stage.size}`} src={`data:image/png;base64,${png}`} className="w-40 rounded-lg border border-border" />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// Editor Studio (#599). The workspace takes its video and its steps as props,
// so a scene can hold a video in state and let the cut list be edited with no
// backend and no shell: a click on a cut really toggles it here.
const EDITOR_NOOP = { edit() {}, correct() {}, transcribe() {}, propose() {}, apply() {}, render() {}, cancel() {}, writeKit() {}, saveKit() {}, loadOutlets() {}, publish() {}, dismissProblem() {} };

// What the shell would answer when asked to play the recording: the drawn
// take, no player at all (a browser, an older app), or a file that went.
const editorPlays = async () => ({ media: EDITOR_TAKE_MEDIA });
const editorNoPlayer = async () => null;
const editorLost = async () => ({ code: JobCode.NOT_FOUND });
const editorUnplayable = async () => ({ code: JobCode.FAILED });
const SPEECH_WORKS_WITH = ["OpenRouter", "Google Gemini", "xAI"];
const editorHasKey = async () => ({ provider: "google_genai", label: "Google Gemini", works_with: SPEECH_WORKS_WITH, usd_per_minute: { transcribe: 0.19 / 60, cuts: 0.012 } });
const editorNoKey = async () => ({ provider: null, label: null, works_with: SPEECH_WORKS_WITH });
// No computer that runs a model: a browser, or a scene about something else.
const NO_COMPUTER = { watch: (hear) => (hear(null), { refresh: () => {}, stop: () => {} }) };

// The helper's two answers the live player needs, from the drawn take: its sound
// as samples, and the pieces a list leaves (the long pauses are still in them).
const editorListens = async () => {
  const bytes = await (await fetch(EDITOR_TAKE_MEDIA.video.url)).arrayBuffer();
  const rate = 24000;
  const heard = await new OfflineAudioContext(1, rate, rate).decodeAudioData(bytes);
  const pcm = Int16Array.from(heard.getChannelData(0), (v) => Math.max(-1, Math.min(1, v)) * 32767);
  return { source: { rate, read: async (offset, length) => new Uint8Array(pcm.buffer.slice(offset, offset + length)) } };
};
const editorCompiles = async (video) => {
  const ranges = keptByWords(video.cut, video.transcript.captions, video.probe.seconds);
  const cut = ranges.reduce((sum, range) => sum + range.end - range.start, 0);
  return { fps: 30, ranges, seconds: { source: video.probe.seconds, cut }, counts: {}, chapters: null, chapterProblem: null };
};
// A stand-in for a helper that kept a wait: the stretch where Maya pays the
// invoice plays as if the page took eight seconds to load, four times as fast.
const EDITOR_WAIT = { start: 27.5, end: 35.5, speed: 4, mute: true };
const editorCompilesAWait = async (video) => {
  const kept = await editorCompiles(video);
  const around = kept.ranges.flatMap((r) => [{ ...r, end: Math.min(r.end, EDITOR_WAIT.start) }, { ...r, start: Math.max(r.start, EDITOR_WAIT.end) }]);
  const ranges = [...around.filter((r) => r.end - r.start > 0.07), EDITOR_WAIT].sort((a, b) => a.start - b.start);
  const cut = ranges.reduce((sum, r) => sum + (r.end - r.start) / (r.speed || 1), 0);
  return { ...kept, ranges, seconds: { ...kept.seconds, cut }, counts: { wait: 1 } };
};
const editorCannotListen = async () => null;
// What the helper offers for a recording: a take's clicks and the zooms suggested from them, the looks
// it can be given, or nothing at all (any other recorder, on a desktop app from before looks).
const editorClicks = async () => EDITOR_TAKE_CLICKS;
const editorNoClicks = async () => null;
const editorMoments = async () => EDITOR_TAKE_MOMENTS;
// A helper that can draw captions on the video (issue 965): the styles it lists are what offers the switch,
// for words its font can write (issue 991). The real list is the font's own, about two hundred ranges;
// this stand-in has Latin with its accents and the common punctuation.
const editorCaptions = async () => ({ ...EDITOR_TAKE_MOMENTS, captionStyles: ["band"], captionLetters: [[32, 126], [160, 591], [8192, 8303]] });
// The looks come with their background as the helper sends it: a JPEG as base64url.
const editorLooks = async () => {
  const bytes = new Uint8Array(await (await fetch(EDITOR_SKY_URL)).arrayBuffer());
  const image = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return { ...EDITOR_TAKE_CLICKS, looks: EDITOR_TAKE_LOOKS.map((look) => ({ ...look, background: { image } })) };
};
const specOf = (cut) => cut && { cuts: cut.cuts.filter((c) => !c.off).map((c) => ({ words: c.words })) };
const EDITOR_EDITED_ID = "ed17ed17ed17ed17";

function DropScene({ busy = false }) {
  const [here, setHere] = useState(false);
  useEffect(() => setHere(true), []);
  return (
    <div className="app-main w-full bg-background p-6">
      <RecordingShelf recordings={EDITOR_RECORDINGS.slice(0, 2).map((path) => ({ grant: EDITOR_FOLDER, path }))} total={2} onEdit={() => {}} onBrowse={() => {}} drop />
      {here && <RecordingDrop over={!busy} busy={busy} />}
    </div>
  );
}

function EditorScene({ live = true, video: initial, canEdit = true, tab, phase = null, progress = null, problem = null, outlets = null, plays = editorPlays, hasKey = editorHasKey, offers = editorNoClicks, compiles = editorCompiles, computer: machine = null, fellBackTo = "" }) {
  // With a computer the plan is its own (`fakeComputer`), so the card follows a download started on it.
  const fake = useFakeComputer(machine || {});
  const [video, setVideo] = useState(() => ({ ...initial, spec: specOf(initial.cut) }));
  // As the backend does: a list that says what the applied one says is the applied one, and any other is a new list.
  const listId = (v, cut) => (v.applied && sameList(v.applied.cut, cut) ? v.applied.list_id : EDITOR_EDITED_ID);
  // As the backend does, nearly: a respelled word leaves the finished file of no list, so Render is offered again.
  // The backend asks that only for a word the video shows (`correct_words` in backend/service/editor.py).
  const correct = (fixes) => setVideo((v) => ({
    ...v,
    transcript: { ...v.transcript, captions: v.transcript.captions.map((w, n) => ({ ...w, text: fixes.find((f) => f.at === n)?.text ?? w.text })) },
    ...(v.render && { render: { ...v.render, list_id: null } }),
  }));
  const actions = { ...EDITOR_NOOP, correct, edit: (cut) => setVideo((v) => ({ ...v, cut, spec: specOf(cut), list_id: listId(v, cut) })), saveKit: (kit) => setVideo((v) => ({ ...v, kit })) };
  return (
    <div className="app-main w-full bg-background p-6">
      <EditorWorkspace video={video} canEdit={canEdit} phase={phase} progress={progress} startedAt={Date.now() - 95_000} problem={problem} outlets={outlets} canUpload glanceWith={EDITOR_GLANCE_WITH} stillsWith={editorStills} openWith={plays} listenWith={live ? editorListens : editorCannotListen} compileWith={compiles} offersWith={offers} askSpeech={machine ? fake.plan : hasKey} localWith={machine ? fake : NO_COMPUTER} fellBackTo={fellBackTo} onReveal={canEdit ? () => {} : undefined} actions={actions} initialTab={tab} />
    </div>
  );
}

// One state of the publish controls, named, as they sit under the video's picture and title.
// `stills`: the frames its thumbnail can be, where the row shows the strip.
function PublishStateRow({ name, video = EDITOR_RENDERED, outlets = EDITOR_OUTLETS, stills = null, canUpload = true, phase = null, progress = null }) {
  const [stillAt, setStillAt] = useState(0);
  return (
    <div className="flex flex-col gap-3 py-5 first:pt-0 last:pb-0">
      <p className="text-xs font-medium text-muted-foreground">{name}</p>
      <PublishControls video={video} outlets={outlets} stills={stills} stillAt={stillAt} onStill={setStillAt} phase={phase} progress={progress} startedAt={0} canPublish canUpload={canUpload}
        onLoad={EDITOR_NOOP.loadOutlets} onPublish={() => {}} onCancel={() => {}} />
    </div>
  );
}

// Stable across renders: the dialog lists the folder again whenever its
// loader changes, so an inline function here would list it for ever.
const EDITOR_RECORDED_HERE = [EDITOR_RECORDINGS[0]];
const editorListFiles = async () => ({ files: [...EDITOR_RECORDINGS], stats: editorStats(), recorded: EDITOR_RECORDED_HERE, truncated: false });
const editorListNames = async () => ({ files: [...EDITOR_RECORDINGS], stats: {}, truncated: false });
const editorProbe = async () => ({ seconds: 70.3 });
// The helper's look at the folder, a moment late so the tiles shimmer first as they do in the app.
const editorGlanceAll = (_grantId, items) =>
  new Promise((resolve) => setTimeout(() => resolve(Object.fromEntries(items.map((item) => [item.path, editorGlance(item.path)]))), 400));
const editorCanGlance = () => true;
// The Publish tab's picture, from the story, where the app would ask the helper.
const EDITOR_GLANCE_WITH = { glance: (grantId, items) => editorGlanceAll(grantId, items), can: () => true };
// The frames its thumbnail can be, a moment late like the helper's, so the strip shimmers first.
const editorStills = (_grantId, _path, at) => new Promise((resolve) => setTimeout(() => resolve(at.map((sec, n) => ({ sec, image: editorStill(n) }))), 400));
const EDITOR_STILLS = [10, 24.3, 72.9, 121.5, 170.1, 218.7].map((sec, n) => ({ sec, image: editorStill(n) }));
const EDITOR_STILLS_COMING = EDITOR_STILLS.map(({ sec }) => ({ sec }));
const editorCannotGlance = () => false;

// One file by itself, as the shell from 0.11.0 on a Mac offers it.
const EDITOR_ADDER = { canChoose: true, canDrop: true, busy: false, failed: false, choose() {}, drop() {} };
const EDITOR_CHOSEN = { grant: EDITOR_FOLDER, path: EDITOR_RECORDINGS[1] };

function NewVideoScene({ adder, chosen, pictures = true, folders = EDITOR_FOLDERS, speech = editorHasKey, record = true, computer: machine = null }) {
  const fake = useFakeComputer(machine || {});
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open New video</Button>
      <NewVideoDialog open={open} onOpenChange={setOpen} projectId="solo" folders={folders} onCreated={() => setOpen(false)} onRecord={record ? () => setOpen(false) : undefined} adder={adder} chosen={chosen}
        listFiles={pictures ? editorListFiles : editorListNames} glance={editorGlanceAll} canGlance={pictures ? editorCanGlance : editorCannotGlance}
        probe={editorProbe} askSpeech={machine ? fake.plan : speech} localWith={machine ? fake : NO_COMPUTER} />
    </>
  );
}

// The list page's three parts as the desktop app draws them: the video whose
// cuts wait, the recordings nobody has edited, and the rest.
// `pictures`: "seen" once the helper has looked, "looking" while it does, and
// "none" where the helper is from before it could (names only, no dates).
function EditorDeskScene({ adding = null, problem = null, pictures = "seen" }) {
  const rows = [EDITOR_NEW, EDITOR_PROPOSED, { ...EDITOR_RENDERED, id: "rendered", title: "Tax pot walkthrough · short cut" }].map(editorSummary);
  const stats = pictures === "none" ? {} : editorStats();
  const recordings = notEditedYet(EDITOR_RECORDINGS, rows, EDITOR_FOLDER.grant_id, stats).map((path) => ({ grant: EDITOR_FOLDER, path, modified: stats[path]?.modified, recorded: pictures !== "none" && EDITOR_RECORDED_HERE.includes(path) }));
  const seen = Object.fromEntries(EDITOR_RECORDINGS.map((path) => [glanceId(EDITOR_FOLDER.grant_id, path), editorGlance(path)]));
  const glances = { seen, looking: {}, none: null }[pictures];
  const glanceOf = (video) => glances?.[glanceId(video.folder.grant_id, video.path)];
  return (
    <div className="app-main flex w-full flex-col gap-10 bg-background p-6">
      <VideoHero video={rows[1]} thumb={Boolean(glances)} glance={glanceOf(rows[1])} />
      <RecordingShelf recordings={recordings} total={recordings.length} adding={adding} problem={problem} glances={glances} onEdit={() => {}} onBrowse={() => {}} onRecord={() => {}} drop={pictures !== "none"} />
      <div className="flex flex-col gap-3">
        {[rows[0], rows[2]].map((video) => <VideoCard key={video.id} video={video} thumb={Boolean(glances)} glance={glanceOf(video)} onDelete={() => {}} />)}
      </div>
    </div>
  );
}

const EDITOR_FOLDERS = { supported: true, grants: [{ ...EDITOR_FOLDER, available: true, last_used: 1 }], add: async () => null };
const EDITOR_NO_FOLDERS = { ...EDITOR_FOLDERS, grants: [] };

// The recorder's screens (#701) on the stand-in shell. The saved recording's
// picture is the tax pot's, where the helper would take a frame from the file.
const RECORDED = { grantId: EDITOR_FOLDER.grant_id, path: RECORDED_PATH, seconds: 768, tracks: [Track.SCREEN, Track.CAMERA, Track.MIC, Track.SOUND], modified: Date.now() };
const RECORDED_GLANCE = {
  glance: async (_grantId, items) => Object.fromEntries(items.map((item) => [item.path, { seconds: 768, image: editorFrame("takes/tax-pot-walkthrough.mov") }])),
  can: () => true,
};
const noop = () => {};

// One step of the dialog, held still: `recording` is what useRecorder would say.
function RecordStepScene({ access = ALL_ALLOWED, folder = EDITOR_FOLDER, recording = { phase: RecordPhase.IDLE } }) {
  const recorder = useMemo(() => standInRecorder({ access }), [access]);
  const [open, setOpen] = useState(true);
  const held = { start: async () => true, stop: noop, reset: noop, ...recording };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open Record</Button>
      <RecordDialog open={open} onOpenChange={setOpen} recorder={recorder} recording={held} folder={folder} onAttach={noop} onEdit={noop} glanceWith={RECORDED_GLANCE} />
    </>
  );
}

// The set-up with something already picked, held still. The dialog keeps the
// pick itself, so a still of it mounts the screen on its own, with the
// stand-in answering for macOS the way the dialog would read it.
function RecordSetupScene({ pick = RECORDER_PICKS[SourceKind.WINDOW], access = ALL_ALLOWED, folder = EDITOR_FOLDER }) {
  const recorder = useMemo(() => standInRecorder({ access, pick }), [access, pick]);
  const [open, setOpen] = useState(true);
  const [source, setSource] = useState(pick);
  const [granted, setGranted] = useState(access);
  // Asked of the stand-in as the dialog asks the shell, so the still has what
  // the shell adds to the answer (the keys it has).
  useEffect(() => {
    recorder.access().then(setGranted);
  }, [recorder]);
  const allow = useCallback(async (kind) => {
    await recorder.allow(kind);
    setGranted(await recorder.access());
  }, [recorder]);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open Record</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl gap-5">
          <RecordSetup recorder={recorder} access={granted} onAllow={allow} onClicks={noop} source={source} onSource={setSource} folder={folder}
            starting={false} onStart={noop} onAttach={noop} onCancel={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

// The way to switch clicks on, held still: in the app it opens from the Clicks pill.
function RecordClicksScene() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open the clicks screen</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl gap-5">
          <RecordClicksAccess onAllow={async () => {}} onBack={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  );
}

// The whole walk, as /editor draws it: Record, the set-up with its picker,
// Stop with its clock while it records, and the saved recording.
function RecordFlowScene() {
  const recorder = useMemo(() => standInRecorder({ access: FIRST_TIME }), []);
  const recording = useRecorder(recorder);
  const [open, setOpen] = useState(false);
  const busy = recording.phase === RecordPhase.RECORDING || recording.phase === RecordPhase.SAVING;
  useEffect(() => {
    if (recording.phase === RecordPhase.SAVED || recording.phase === RecordPhase.FAILED) setOpen(true);
  }, [recording.phase]);
  return (
    <div className="app-main flex w-full flex-col gap-4 bg-background p-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {busy ? (
          <Button variant="destructive" onClick={recording.stop} disabled={recording.phase === RecordPhase.SAVING}>
            <Square className="fill-current" aria-hidden="true" /> Stop <span className="tabular-nums">{clock(recording.seconds)}</span>
          </Button>
        ) : (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Circle className="fill-current text-destructive" aria-hidden="true" /> Record
          </Button>
        )}
        <Button variant={busy ? "outline" : "default"}>New video</Button>
      </div>
      <RecordDialog open={open} onOpenChange={setOpen} recorder={recorder} recording={recording} folder={EDITOR_FOLDER} onAttach={noop}
        onEdit={() => setOpen(false)} glanceWith={RECORDED_GLANCE} />
    </div>
  );
}

const FOLDER_IMPORTS = activitiesFromEvents([
  use("import_from_folder", "f1", { path: "/folders/Launch shoot/kettle-hero.jpg", slide_id: "s1" }),
  returned("import_from_folder", "f1", { status: "ok", kind: "picture", asset_id: "a1", attached_to: "s1" }),
  use("import_from_folder", "f2", { path: "/folders/Launch shoot/demo.mov" }),
  returned("import_from_folder", "f2", { status: "error", message: "demo.mov is not a file this can bring in." }),
]);

const PANE_ROWS = [
  { role: "user", text: "Why did signups drop last week?" },
  { role: "assistant", text: "Signups fell 18%, and all of it is the pricing page on organic search. Paid and direct are level." },
];

/** One agent's chat pane at a workspace's height, with no session behind it. */
function ChatPaneScene(props) {
  return (
    <div className="h-96 overflow-hidden rounded-xl border border-border">
      <AgentChat title="Insights" onSendMessage={() => {}} onStop={() => {}} inputPlaceholder="Ask about your growth data…" {...props} />
    </div>
  );
}

export const SCENES = [
  {
    id: "stage-carousel",
    group: "Artifacts",
    title: "A carousel, drawn on a stage",
    state: "the template's sample post: seven slides, every kind, two frame sizes",
    note:
      "The carousel template (src/artifacts/carousel) drawing its own sample. The slide is the template's page in a sandboxed frame at its true 1080 px width, scaled down to fit. What to check: the arrows, the dots, the arrow keys and a swipe all turn the page, and there is no arrow before the first slide or after the last; 9:16 and 4:5 redraw the same slide in the other frame, with the words still clear of the edges; on a photo slide the words sit over the darkened lower part of the picture; nothing here follows the app's theme, because a slide is the brand's.",
    render: () => (
      <div className="mx-auto max-w-md p-5">
        <StageView artifact={CAROUSEL} run={SAMPLE_CAROUSEL} />
      </div>
    ),
  },
  {
    id: "stage-carousel-long",
    group: "Artifacts",
    title: "A carousel whose words are too long for the slide",
    state: "edge: the longest headline and line the template takes, in German",
    note: "Words that do not fit the safe box are set smaller a step at a time and stop at 44 px, the smallest a slide may carry. Check both slides at both sizes: no word is cut off, none runs under where TikTok draws its buttons (the right and the bottom at 9:16), and the second slide, a photo slide with no photo yet, has a quiet ground and not a broken picture.",
    render: () => (
      <div className="mx-auto max-w-md p-5">
        <StageView artifact={CAROUSEL} run={CAROUSEL_LONG_RUN} />
      </div>
    ),
  },
  {
    id: "stage-carousel-drafting",
    group: "Artifacts",
    title: "A carousel whose pictures are not made yet",
    state: "drafting: each picture is still a description",
    note: "Before its pictures are generated, each slide shows what its picture will be, in its place. The collage's fourth cell has no description at all and is a quiet ground. Check that the words of the post (the whisper caption, the collage title and labels) are drawn as they will publish, and that nothing reads as broken.",
    render: () => (
      <div className="mx-auto max-w-md p-5">
        <StageView artifact={CAROUSEL} run={CAROUSEL_DRAFT_RUN} />
      </div>
    ),
  },
  {
    id: "stage-carousel-brand",
    group: "Artifacts",
    title: "A brand's version of the carousel",
    state: "the sample post in a brand's colors, serif headlines",
    note: "The same template and the same post, with a brand's values: its primary color is the ground of text slides, the collage and the before and after; its secondary sits behind pill captions (the last slide); headlines are set in the serif. The ink on each color is worked out, never chosen, so it always reads. Words over photos stay white. Check the text slide (5) and the pill slide (7) at both sizes.",
    render: () => (
      <>
        <div className="mx-auto max-w-md p-5">
          <StageView artifact={CAROUSEL} run={SAMPLE_CAROUSEL} values={BRAND_VALUES} />
        </div>
        <StageStills artifact={CAROUSEL} run={SAMPLE_CAROUSEL} values={BRAND_VALUES} />
      </>
    ),
  },
  {
    id: "carousel-look",
    group: "Brand",
    title: "The brand's carousel look, in the Brand tab",
    state: "switched on: a headline choice and the slides as they will look",
    note: "One switch and one choice under the brand's two colors. Switched off, only the switch and its sentence show. Switched on, the preview is the template itself drawn with the brand's values: change Headlines and the first slide's headline changes typeface; the second slide's pills take the secondary color.",
    render: () => <CarouselLookScene />,
  },
  {
    id: "brand-fonts",
    group: "Brand",
    title: "Custom brand fonts uploaded for heading and body copy",
    state: "heading font filled with Playfair Display specimen · body font empty slot",
    note: "Renders BrandFontsField with a real decoded WOFF2 font loaded via CSS Font Loading API and validated CSS family naming alongside the empty body font upload slot.",
    render: () => <BrandFontsScene />,
  },
  {
    id: "stage-carousel-stills",
    group: "Artifacts",
    title: "The pictures a carousel publishes",
    state: "every slide of the sample, every kind, at 9:16 and at 4:5",
    note: "Each picture was drawn by asking the template's page for that slide as a still and drawing the still in the app, which is the only way out of a sandboxed frame. What to check: there are seven pictures in each row; each matches the same slide in the player at that size; the photo slides carry their picture.",
    render: () => <StageStills artifact={CAROUSEL} run={SAMPLE_CAROUSEL} />,
  },
  {
    id: "stage-short",
    group: "Artifacts",
    title: "A short video with its words on screen",
    state: "the template's sample words over the preview's clip",
    note: "The captioned-short template (src/artifacts/captioned-short) on a stage along time. The clip is the app's own <video>; the words are the template's page in a sandboxed frame with a clear ground, laid over it. Press play: the hook stands for the first second, then three captions come and go with the clip (the preview's clip is three seconds long). Drag the slider: the clip and the words move together. What to check: the words are clear of the top, the bottom and the right, where TikTok draws its own; they follow no theme (look at it dark: the frame must not turn white).",
    render: () => <ShortScene />,
  },
  {
    id: "stage-short-long",
    group: "Artifacts",
    title: "A short video whose words are too long",
    state: "edge: the longest hook and caption, in German",
    note: "Words that do not fit are hyphenated, then set smaller, never under 44 px, and never out of their boxes: the hook keeps to the upper part of the frame and the caption to the lower.",
    render: () => <ShortScene run={{ ...SHORT_RUN, lang: "de", hook: { text: "Geschwindigkeitsbegrenzungen gelten auch für Lieferfahrräder, Lastenräder und Elektroroller in der ganzen Innenstadt", until: SHORT_SECONDS }, captions: [{ text: "Geschwindigkeitsbegrenzungen gelten auch für Lieferfahrräder und Elektroroller in der Innenstadt, sagt die Straßenverkehrsordnung", from: 0, to: SHORT_SECONDS }] }} />,
  },
  {
    id: "stage-short-export",
    group: "Artifacts",
    title: "A short video saved with its words on it",
    state: "one button: record the clip with the words over it",
    note: "The export: every frame is asked of the template as a still, each stretch where the words do not change becomes one picture on a clear ground, and the clip is played onto a canvas under the right picture and recorded with its own sound. It takes as long as the clip. What to check: the saved video is an MP4, as long as the clip, and its words come and go where the preview's do.",
    render: () => <ShortExportScene />,
  },
  {
    id: "stage-contract-failed",
    group: "Artifacts",
    title: "A carousel whose slides break the template's contract",
    state: "error: a slide of a kind the template has never heard of",
    note: "The run is held to the template's data schema before anything is framed. Nothing is drawn from one that fails: the person is told, in a sentence.",
    render: () => (
      <div className="mx-auto max-w-md p-5">
        <StageView artifact={CAROUSEL} run={{ slides: [{ kind: "video", headline: "Not a kind of slide" }] }} />
      </div>
    ),
  },
  {
    id: "stage-host-too-old",
    group: "Artifacts",
    title: "A template this app is too old to play",
    state: "error: a stage along steps, a way of moving this app has not learned",
    note: "A template from a newer Duct that moves in a way this app cannot drive (it turns pages and plays time). It is the app that is behind, not the template that is broken, so the person is told to update.",
    render: () => (
      <div className="mx-auto max-w-md p-5">
        <StageView artifact={STEPPED} run={{ steps: 4 }} />
      </div>
    ),
  },
  {
    id: "activity-page-trail",
    state: "every kind of line: an outside agent's edit with Undo, documents, folded scheduled runs, proposals, a failed post, a partial apply, applied changes with their trail, a linked tool, an undone edit, an older month",
    group: "Activity",
    title: "The Activity trail, by day",
    note: "One card per day, headed Today / Yesterday / weekday / Earlier in <month> / <month>. A change set's transitions are one line: the partial apply three days back and the negatives eight days back each carry Proposed · Approved · Applied as ticks, where the log holds three rows. The two scheduled runs fold into one line that says it ran twice. Check: the actor is the sentence's subject in bold (Duct, Claude Code (duct), or You), never a pill; the time column is relative today, a clock time this week, a date before that; the failed post's reason is the scheduler's own sentence, clamped to two lines; the pitch edit shows what it replaced, struck through, with Undo under it.",
    render: () => (
      <div style={{ maxWidth: 768, padding: 24 }}>
        <ActivityTrailScene />
      </div>
    ),
  },
  {
    id: "activity-page-waiting",
    state: "two proposals waiting: one with a change a guardrail held, one safe to apply on its own",
    group: "Activity",
    title: "What waits for your yes, above the trail",
    note: "The page's one hero card and its one primary button. It decides nothing: every row and the button go to the Changes page, where a change is approved. The held change is the warning ink with a shield beside it, so it reads without colour too.",
    render: () => (
      <div style={{ maxWidth: 768, padding: 24 }}>
        <WaitingChanges sets={[STORY_PRODUCT_CHANGE_SET, STORY_CHANGE_SET]} />
      </div>
    ),
  },
  {
    id: "activity-page-undo",
    state: "Undo: ready, undone with a field skipped, and failed",
    group: "Activity",
    title: "Undo on an outside agent's edit",
    note: "The button the consent page's \"every edit can be undone in Duct\" stands on. Click each: the first undoes cleanly, the second reports the field that changed again since and was left alone, the third shows the error beside the button.",
    render: () => (
      <div style={{ display: "grid", gap: 16, padding: 24 }}>
        <UndoEdit row={{ id: "e1", target_id: "solo", data: {} }} undo={async () => ({ restored: ["pitch"], skipped: [] })} />
        <UndoEdit row={{ id: "e2", target_id: "solo", data: {} }} undo={async () => ({ restored: ["pitch"], skipped: ["name"] })} />
        <UndoEdit row={{ id: "e3", target_id: "solo", data: {} }} undo={async () => { throw new Error("The project changed while this was open. Reload and try again."); }} />
      </div>
    ),
  },
  {
    id: "discover-synthesis",
    state: "mixed formats, recurring tags, three hooks",
    group: "SynthesisPanel",
    title: "What's working, above Discover's results",
    note: "Computed from the result set in the browser (lib/discoverSynthesis.js). What to check: the searched tags (faceshape, colorseason) and the generic fyp never appear under Recurring hashtags; the 1.2k-view post with a 58% ratio does not win a hook; the long caption is clipped to one opening line; the leading format's engagement is the bold one. Drag through @2xl (42rem): the two top blocks go from stacked to side by side.",
    render: () => (
      <div style={{ maxWidth: 880, padding: 24 }}>
        <SynthesisPanel posts={DISCOVER_POSTS} searchedTags={["faceshape", "colorseason"]} />
      </div>
    ),
  },
  {
    id: "discover-synthesis-sparse",
    state: "one format, nothing recurring, no hook with words",
    group: "SynthesisPanel",
    title: "What's working, from a thin result set",
    note: "Two videos from a trend feed. No leader is named when only one format is present, the hashtags block says so in a line instead of leaving a gap, and the hooks block is absent rather than empty.",
    render: () => (
      <div style={{ maxWidth: 880, padding: 24 }}>
        <SynthesisPanel posts={DISCOVER_POSTS_SPARSE} />
      </div>
    ),
  },
  {
    id: "front-door",
    state: "default — signed out, nothing typed",
    group: "FrontDoor",
    title: "The signed-out front door",
    note: "The same two columns as `/start`: the story on the left, the stage on the right. Check three things. One filled button on the page, the offer's; Google's button is its light one so it does not outweigh it. Drag the frame under 64rem: the story column goes and the stage is the page, with no dry aqueduct above the headline. And dark: every colour here is a token, the story column on `--start-ground`.",
    render: () => <FrontDoorScene />,
  },
  {
    id: "front-door-error",
    state: "submitted empty — the error takes the slot under the field",
    group: "FrontDoor",
    title: "The signed-out front door",
    note: "The slot under the field is the error's alone: it appears with `role=\"alert\"` and the input's `aria-describedby` moves to it from the eyebrow. \"Free · No account\" is above the headline, so it stays on screen while the error shows. Check that the card below moves down by one line and nothing else moves.",
    render: () => <FrontDoorScene error="Enter your website address." />,
  },
  {
    id: "front-door-expired",
    state: "an ended session — sign-in leads",
    group: "FrontDoor",
    title: "The signed-out front door",
    note: "Someone bounced here by an expired session came back for one thing, so the card is first, in the DOM as well as on screen, and its line says why they are here. The offer stays under it: the page is still the front door for anyone else on that machine.",
    render: () => <FrontDoorScene expired />,
  },
  ...[
    ["signed-out", "signed out: one press signs in and joins", { state: InviteState.SIGNED_OUT }],
    ["ready", "signed in as the person invited", { state: InviteState.READY }],
    ["wrong", "signed in as someone else: your bird faces the wrong way", { state: InviteState.WRONG_ACCOUNT, viewerEmail: "jonas.personal@example.com" }],
    ["joined", "accepted: the birds shake wings and light runs down the channel", { state: InviteState.JOINED }],
    ["loading", "opening", { state: InviteState.LOADING, invitation: null }],
    ["gone", "expired or used", { state: InviteState.GONE, invitation: null }],
    ["long", "the extremes: only an address for a name, and a long project", { state: InviteState.SIGNED_OUT, invitation: { project_name: "Northside Pilates and Movement Studios: spring membership campaign", invited_email: "a.very.long.address.for.a.freelancer@northside-pilates-studios.example.com", inviter_email: "dana.okonkwo-whitfield@northside-pilates-studios.example.com" } }],
  ].map(([id, state, props]) => ({
    id: `invitation-${id}`,
    group: "Front door",
    title: "An invitation",
    state,
    note: "Whoever invited you waits on the bridge and your bird hops in. Hover or focus the button: it steps closer and theirs holds out a wing. They stop a wing's length apart, because beak to beak read as a kiss. The panel stays whole in every state (a torn one read as a bug), and it is hidden from a screen reader, since the heading says the same in words. Check it at 390, in dark, and with motion reduced.",
    render: () => (
      <div className="invite-page">
        <Invitation invitation={INVITATION} onJoin={() => {}} onSwitchAccount={() => {}} {...props} />
      </div>
    ),
  })),
  {
    id: "front-door-guest",
    group: "Front door",
    title: "The front door",
    state: "a guest with a project, here to keep it",
    note: "Reached from the guest menu's Sign in to keep this. The card names what they would keep and leads; a front door that opened on Start with your website read as starting over.",
    render: () => <FrontDoorScene guestWork="Solo" />,
  },
  {
    id: "front-door-notice",
    state: "the one notice slot, filled",
    group: "FrontDoor",
    title: "The signed-out front door",
    note: "One slot under the checkbox, never a stack. Here it holds the longest notice the page has. The legal line stays last and the button does not move.",
    render: () => (
      <FrontDoorScene
        notice={
          <p className="front-signin-note">
            Google will also ask to share Search Console and Analytics with Duct: read-only, and either box can be left unticked.
          </p>
        }
      />
    ),
  },
  {
    id: "document-picker",
    state: "empty — the offer on the \"Found it\" card, nothing added",
    group: "DocumentPicker",
    title: "Documents beside the site",
    note: "An offer, not a step: dashed, quiet, below the site card and above the project decision. Drop a file on it to see the drop hint, which only appears for a drag that carries files.",
    render: () => <DocumentPickerScene />,
  },
  {
    id: "document-picker-full",
    state: "five files: read, reading, read in part with a name long enough to clip, a scan, a locked PDF",
    group: "DocumentPicker",
    title: "Documents beside the site",
    note: "Five is the cap, so the add row is gone until one is removed. Check the long name clips and the status beside it never wraps, at 28rem and below; a failure reason may wrap, and its ink is foreground with only the icon in amber, because amber text on --muted fails contrast.",
    render: () => <DocumentPickerScene initial={DOCUMENTS_MIXED} />,
  },
  {
    id: "agent-access",
    state: "first visit: nothing connected, no tokens",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "The why comes before the how: a quiet card drawing repo → the picked agent → the Duct project, the one sentence on what that profile is for, and the can / can never lists the consent page shows too (one component, AgentAbilities). Change the picked tile and the middle node follows; at 36rem the drawing turns from a column into a row. The agent is picked by its own logo, because every step after names it. Five tiles, three to a row below 28rem and one row above; arrow keys move between them (they are radios). Step 1 is the current step until something in it is copied; Cursor and VS Code lead with a one-click install and fold the paste route under it. No snippet carries a secret. Step 2 draws the consent page in miniature with Allow ringed. Below 28rem the rail between markers goes, since the bodies sit under the numbers. The token section sits below a rule, plainly the second way in.",
    render: () => <AgentAccessScene />,
  },
  {
    id: "agent-access-live",
    state: "copy step 1 and an agent signs in three seconds later",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "Copy step 1: its marker fills and checks, the rail below it turns orange, and step 2 says it is waiting with a spinner. Three seconds on, Claude Code appears in Connected agents with its logo, step 2 checks off with its name, and the Claude Code tile gains a green check. Copy the prompt and step 3 checks too. On the page the wait is a poll every 4 s while the tab is visible, for at most ten minutes; past that the line offers Check again.",
    render: () => <AgentAccessScene signInAfterMs={3000} />,
  },
  {
    id: "agent-access-desktop",
    state: "inside the desktop shell: no one-click installs",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "Pick Cursor or VS Code: the shell opens only http(s) links outside itself, so the install button would do nothing; the paste route stands on its own, unfolded.",
    render: () => <AgentAccessScene deepLinks={false} />,
  },
  {
    id: "agent-access-minted",
    state: "two agents signed in (one never used, its name long enough to clip), a token just made, a second token",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "Connected agents carry their agent's logo when the name they gave themselves matches one (Claude Code, Visual Studio Code), and the matching picker tiles show a green check; tokens show a key. Agents show when they connected and last called, with no hint (their token changes hourly); tokens show their last four and expiry. The new token sits under its form with the Claude Code command and the bare header, both carrying it. Disconnect and Revoke both ask first, in the destructive tint, and say the projects stay as they are.",
    render: () => <AgentAccessScene initial={AGENT_TOKENS} mintedFirst />,
  },
  {
    id: "agent-access-sidecar",
    state: "the desktop app's own backend: no browser sign-in, tokens only",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "The why card stays, with a generic agent in the middle node since nothing is picked. The steps and the Connected agents list are gone, replaced by one boxed sentence saying why. The token section heading drops its 'No browser?' and becomes the way in.",
    render: () => <AgentAccessScene initial={AGENT_TOKENS.filter((row) => row.kind === "token")} signInAvailable={false} />,
  },
  {
    id: "agent-access-token-grant",
    state: "a new token for one project, working on its behalf",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "The token form offers the consent page's two choices: Help set up my projects by default, or Work alongside me with what is included and Customise. Here: data and briefs on Kestrel only, so the project line reads 1 project you picked. Every row in the lists says what that connection may do and where, on its second line (Project setup · Data, Memory, Briefs · 2 projects).",
    render: () => (
      <AgentAccessScene
        initial={AGENT_TOKENS}
        defaultGrant={{ work: true, scopes: ["data", "reports"], projectIds: ["p-kestrel"] }}
      />
    ),
  },
  {
    id: "agent-access-limit",
    state: "the server refused a new token: ten already exist",
    group: "AgentAccess",
    title: "Connect your AI agent",
    note: "The server's own sentence, under the form, in the destructive ink. The form stays usable so the person can revoke one below and try again.",
    render: () => (
      <AgentAccessScene
        initial={AGENT_TOKENS}
        error="You have 10 tokens already. Revoke one you no longer use first."
      />
    ),
  },
  {
    id: "agent-consent",
    state: "signed in, a local agent asking",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "An invitation, not a form: the two marks joined by a short channel with water running in it (still under reduced motion), a warm headline, then two choices. The agent asked for setup alone, so \"Help set up my projects\" is picked and nothing else is open. Projects read as one line with Change. One reassurance row in muted ink with a shield replaces the old X list. Not now and Allow stay one row down to 20rem, and the line under them says where the browser goes next and to allow only if you just added Duct.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{ client_name: "Claude Code (duct)", destination: "device", destination_name: "127.0.0.1" }}
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-web",
    state: "signed in, a hosted client with a long self-chosen name",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "A website destination is named in bold in the line under the buttons, so a page calling itself Claude that sends you to an unknown host is visible. The long name wraps in the heading and in that line without breaking the card.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{ client_name: "Claude for the Kestrel rebrand workspace", destination: "web", destination_name: "claude.ai" }}
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-work",
    state: "the agent asked to work alongside: that choice is picked, Customise closed",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "Claude Code asked for data, briefs and proposed changes. \"Work alongside me\" is picked and tagged \"Asked for by Claude Code\"; under it, what is included as three icon words (Data, Memory, Briefs), one line saying it also asked for Proposed changes (off until turned on in Customise) and a quiet Customise. Projects still one line. Pick the first choice and Allow is project setup alone.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{
          client_name: "Claude Code (duct)", destination: "device", destination_name: "127.0.0.1",
          requested_scopes: ["projects", "data", "reports", "changes"],
        }}
        projects={AGENT_PROJECTS}
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-customise",
    state: "the agent also asked for an extra, and the person opened Customise",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "Claude Code asked for data, briefs and proposed changes. Closed, one line under the included icons says it also asked for Proposed changes and where to turn it on. This scene opens Customise: Included (Data, Memory, Briefs, ticked) and Extras, off until you turn them on (Proposed changes, Content, Images, each with the clause that is its reassurance). Proposed changes is not ticked, whatever was asked, and its line says Claude Code asked for it, in brand ink rather than a warning pill.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{
          client_name: "Claude Code (duct)", destination: "device", destination_name: "127.0.0.1",
          requested_scopes: ["projects", "data", "reports", "changes"],
        }}
        projects={AGENT_PROJECTS}
        defaultCustomise
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-projects",
    state: "working on two picked projects only",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "The project line reads \"On: 2 projects you picked\" and is open (Done closes it): All, or only the ones I pick, with two of three ticked. The long project name truncates on one line inside the card at 20rem; the list scrolls past twelve rem rather than pushing the buttons off the page.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{ client_name: "Codex", destination: "device", destination_name: "127.0.0.1", requested_scopes: ["projects"] }}
        projects={AGENT_PROJECTS}
        defaultGrant={{ work: true, scopes: ["data", "memory", "reports", "content"], projectIds: ["p-kestrel", "p-wren"] }}
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-no-projects",
    state: "only some projects, none picked: Allow waits",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "Only the ones I pick with nothing ticked: the line under the list says what is missing, in the destructive ink, and Allow waits until a project is ticked or All is chosen again.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{ client_name: "Claude Code", destination: "device", destination_name: "127.0.0.1" }}
        projects={AGENT_PROJECTS}
        defaultGrant={{ work: true, scopes: ["data", "memory", "reports"], projectIds: [] }}
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-refused",
    state: "the server refused the choice (a project the person no longer has)",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "The server's own sentence above the buttons, under the reassurance row. The request is still open, so the person changes the selection and presses Allow again.",
    render: () => (
      <AgentConsent
        state={CONSENT_ASK}
        request={{ client_name: "Claude Code", destination: "device", destination_name: "127.0.0.1" }}
        projects={AGENT_PROJECTS}
        defaultGrant={{ work: true, scopes: ["data", "memory", "reports"], projectIds: ["p-moor"] }}
        error="One of those projects is not yours to share. Pick from your projects."
        viewerEmail="ana@kestrel.studio"
      />
    ),
  },
  {
    id: "agent-consent-sign-in",
    state: "signed out: who is asking, then sign-in",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "The same warm headline before any sign-in, so the person knows who is asking and that they will choose. One line, then the Google button.",
    render: () => (
      <AgentConsent
        state={CONSENT_SIGN_IN}
        request={{ client_name: "Codex", destination: "device", destination_name: "127.0.0.1" }}
      />
    ),
  },
  {
    id: "agent-consent-expired",
    state: "the request is older than ten minutes",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "No button: nothing on this page can fix it. The way forward is in the agent, so the two commands that restart it are named.",
    render: () => <AgentConsent state={CONSENT_EXPIRED} />,
  },
  {
    id: "agent-consent-allowed",
    state: "allowed; the browser is on its way back to the agent",
    group: "AgentConsent",
    title: "Allow an agent",
    note: "Shown for the moment before the agent's own page loads, and left in place for a website or app that takes the hand-off without replacing this tab.",
    render: () => <AgentConsent state={CONSENT_ALLOWED} request={{ client_name: "Claude Code" }} />,
  },
  {
    id: "desk-composer",
    state: "default — a project with a favicon, no thread yet",
    group: "DeskComposer",
    title: "The insights composer",
    note: "Left: the posture, folded to the current choice; the other two unfold on hover, keyboard focus, or a tap of the visible one (touch has no hover), and the unfold is a width transition, not a pop. Right: the model tier as quiet text — its popover holds the tier list and, under it, thinking as a stepped slider with the stop's name beside the title, a dot per step on the track and one line saying what the stop buys — then the context ring with no label (percent, tokens and cost are on hover), then Send. Check that the folded pill's text sits centred, that the tier trigger adds the thinking rung only when one is set, that Tab walks tier choices then the slider thumb, and that the send button's loading spinner and the amber \"no provider connected\" notice (type something, then use the browser's devtools to force a 401 on /api/providers/status) do not clear the draft.",
    render: () => (
      <DeskComposerScene
        project={{ id: "p1", name: "Sictec Infotech, Inc.", company: { name: "Sictec Infotech, Inc.", website_url: "https://sictec.example" } }}
        placeholder="Ask about &ldquo;Next growth milestone&rdquo; — or anything else"
      />
    ),
  },
  {
    id: "session-composer-connecting",
    state: "the session opening, or its stream re-attaching",
    group: "DeskComposer",
    title: "The session composer while it connects",
    note: "Every agent's composer while its session is opened or its stream re-attached (AgentChat passes `connecting`): no Stop, because there is no turn to stop yet and a Stop here used to cancel the connection, and Esc does nothing. The spinner and the word stand where Stop goes. Send stays off until the session is attached.",
    render: () => (
      <div className="max-w-[720px] space-y-4">
        <ChatInput onSend={() => {}} disabled isStreaming onStop={() => {}} connecting="Connecting…" />
        <ChatInput onSend={() => {}} disabled isStreaming onStop={() => {}} connecting="Reconnecting…" />
      </div>
    ),
  },
  {
    id: "session-composer",
    state: "inside a running session — dials deferred, ring beside Send",
    group: "DeskComposer",
    title: "The session composer",
    note: "The same card as the desk composer, in the chat shell: attach and the folded posture on the left; the tier, the context ring and Send on the right. `deferred` makes the tier panel name the model the next message runs on, and the posture tooltips say next message. Pick another tier and check that line changes with it (Max, offered because the key reaches Fable, says it answers the next message only and the dial then goes back to Auto), that hovering the ring shows the token figures and the cost, and that the controls wrap under the text at phone width rather than pushing Send off the card. Type something and reload the frame: it is still there (`draftKey`). With the box focused the footer names Shift+Enter and Esc; Esc calls `onStop`.",
    render: () => (
      <div className="max-w-[720px]">
        <ChatInput
          onSend={() => {}}
          isStreaming
          onStop={() => {}}
          draftKey="preview:session-composer"
          placeholder="Ask about your growth data…"
          tools={<DialsScene />}
          status={
            <>
              <TierDial deferred load={loadTierModel} />
              <ContextRing
                used={0.34}
                details={{
                  last: { input: 61_000, output: 7_200, cached: 48_000, window: 200_000, cost: 0.21, model: "claude-sonnet-5-5" },
                  total: { input: 210_000, output: 19_000, cached: 150_000, calls: 4, cost: 0.74 },
                }}
              />
            </>
          }
        />
      </div>
    ),
  },
  {
    id: "composer-attachments",
    state: "three tiles on the card · the drop hint",
    group: "DeskComposer",
    title: "Files on the composer",
    note: "What the card looks like with things attached: an image is its own thumbnail, a PDF and a pasted block of CSV are small cards with the name and a badge. The strip scrolls sideways rather than wrapping so four screenshots never push the text box off the card; each tile's remove button sits on its corner. A large paste (over 25 lines or 3,000 characters) becomes one of these tiles rather than a wall of text in the box, named for what it looks like — pasted-1.csv here. Below it, the hint the whole card shows while a file is held over it: the card is the drop target, not the paperclip.",
    render: () => (
      <div className="max-w-[720px] space-y-6">
        <ChatInput
          onSend={() => {}}
          placeholder="Ask about your growth data…"
          initialAttachments={[
            { name: "landing-page.webp", mediaType: "image/webp", kind: "image", preview: "/art/mosaic/fons.webp" },
            { name: "Q3-board-deck-final-v2.pdf", mediaType: "application/pdf", kind: "pdf" },
            { name: "pasted-1.csv", mediaType: "text/csv", kind: "text", text: "date,sessions\n2026-09-01,120" },
            { name: "web-performance-analysis-v2.html", mediaType: "text/html", kind: "text", text: "<html/>" },
          ]}
          status={<ContextRing used={0} label="New thread" />}
        />
        <div className="relative h-24 rounded-xl border bg-card">
          <DropHint />
        </div>
      </div>
    ),
  },
  {
    id: "composer-folders",
    state: "desktop with a folder not on this computer · the browser · too many",
    group: "DeskComposer",
    title: "Folders on the composer",
    note: "Folders attached to a chat (issue 603) sit above the text box as chips, beside the file tiles and never mixed with them: a file is read once, a folder is where the agent works. Top: the desktop app, where the paperclip is a menu (Files, Folder, Recent folders) and each chip has its ×. The second chip's folder is not on this computer (another machine, or moved), so it is dashed and says so instead of letting the agent's reads fail without warning. Middle: the same chat reopened in a browser, where there is nothing to remove and one line says where the folders can be reached. Bottom: the warning when a ninth folder is attempted. Open the paperclip on the top composer to see the menu. Check that a long folder name truncates inside its chip, and the chips wrap rather than scroll.",
    render: () => {
      const desktop = {
        supported: true,
        canAttach: true,
        canRemove: true,
        busy: false,
        error: "",
        attached: [
          { grant_id: "g1", name: "Q3 exports" },
          { grant_id: "g2", name: "Board decks and recordings from the offsite" },
        ],
        grants: [
          { grant_id: "g1", name: "Q3 exports", available: true, last_used: 1764400000 },
          { grant_id: "g3", name: "Campaign images", available: true, last_used: 1764300000 },
          { grant_id: "g4", name: "Downloads", available: true, last_used: 1764200000 },
        ],
        attach: () => {},
        pick: () => {},
        remove: () => {},
        refreshGrants: () => {},
      };
      return (
        <div className="max-w-[720px] space-y-6">
          <ChatInput onSend={() => {}} placeholder="Ask about your growth data…" folders={desktop} />
          <ChatInput
            onSend={() => {}}
            placeholder="Ask about your growth data…"
            folders={{ ...desktop, supported: false, canAttach: false, canRemove: false, grants: null }}
          />
          <ChatInput
            onSend={() => {}}
            placeholder="Ask about your growth data…"
            folders={{ ...desktop, attached: desktop.attached.slice(0, 1), error: "too_many" }}
          />
        </div>
      );
    },
  },
  {
    id: "project-drafted-notice",
    state: "an audit added to a project that already existed",
    group: "AuditWorkspace",
    title: "Duct changed a project you already had",
    note: "Onboarding writes what the crawl learned into a project, and when that project is one the user already had, the write happens in the background while they read the report. This is the only thing telling them. Check that the copy leads with reassurance rather than alarm — nothing has gone wrong, and the merge rules mean nothing they typed was touched — and that a long project name still leaves the title on two lines at most.",
    render: () => (
      <CornerNotice
        icon={FolderOpen}
        title="Added to your Northwind Trading — EMEA marketing site project"
        onDismiss={() => {}}
        dismissLabel="Dismiss project update"
        actions={
          <Button size="sm" variant="outline">Review what changed</Button>
        }
      >
        <p className="mt-0.5 text-xs text-muted-foreground">
          Duct filled in what it learned from your site. Anything you had entered yourself was left
          alone, and every drafted field is marked.
        </p>
      </CornerNotice>
    ),
  },
  {
    id: "reload-notice",
    state: "new build available",
    group: "ReloadToast",
    title: "A new web build is ready",
    note: "ReloadToast mounts itself off a version poll, so it is unreachable in dev (no baked build id) — this is its body in the real primitive. Check that the copy names what a reload costs: this app holds long agent runs and unsent input, so 'refresh for the latest' would be true and would still lose someone's work. The `notification` surface positions it; here it is inline so the text can be measured.",
    render: () => (
      <CornerNotice
        icon={RefreshCw}
        title="A new version of Duct is ready"
        onDismiss={() => {}}
        actions={
          <>
            <Button size="sm">Reload</Button>
            <Button size="sm" variant="ghost">Later</Button>
          </>
        }
      >
        <p className="mt-0.5 text-xs text-muted-foreground">
          This tab is running an older build. Reloading picks up the new one — finish anything
          you have in progress first, it will not wait for you.
        </p>
      </CornerNotice>
    ),
  },
  {
    id: "update-notice",
    state: "a release this Mac might be too old to open",
    group: "UpdateToast",
    title: "An update that needs a newer macOS",
    note: "UpdateToast asks the desktop shell, so it never appears in a browser. This is the prompt on a shell from before 0.10.0, on a Mac that cannot show it runs macOS 13: the update would replace a working app with one that does not open, so the button is the person's answer, not Restart to update. Check that the sentence is read before the button, and that the button still fits beside Later.",
    render: () => <UpdateNotice update={{ version: "0.10.0", currentVersion: "0.8.1" }} askMacos={13} onInstall={() => {}} onDismiss={() => {}} />,
  },
  {
    id: "star-ask",
    state: "asking: after three good runs, never on day one, never mid-run",
    group: "StarAsk",
    title: "Is Duct earning its keep?",
    note: "The GitHub star ask, iOS's rating prompt in the corner: it appears 8 s after a run that made something ends, at most twice ever, 60 days apart, and never again after a star or a second no. Check that Star on GitHub is the one heavy thing, that Not now sits at the same height beside it, and that \"Something missing? Tell us\" is quiet but on every showing: the star and the feedback link are offered to everyone together, so nobody unhappy is routed away from either. No star count, no reward. Click Star to see the thank-you. The two actions share the row at equal width while both fit and stack at full width when they do not (German, Japanese), the way iOS lays out an alert's actions; open it with ?lang=de to see the stack.",
    render: () => <StarAskScene />,
  },
  {
    id: "star-ask-thanks",
    state: "after Star: the thank-you, then gone",
    group: "StarAsk",
    title: "Thank you",
    note: "What the card turns into on Star. It counts down four seconds only while this window has focus, because the star opened GitHub in front of it and a thank-you that expired behind the browser was said to nobody. The star fills in the brand orange with one zoom (stripped under reduced motion), the only celebration. It thanks the gesture rather than claiming a star was given: nothing checks.",
    render: () => <StarAskScene start={StarAskView.THANKS} />,
  },
  {
    id: "context-compression",
    state: "on (default) — toggle for off",
    group: "ContextCompressionCard",
    title: "Context compression",
    note: "Both descriptions have to read as a real choice, so click the switch: off must say what the user loses, not just that a feature is off. Watch the card height across the two — the off copy is a line longer, and a card that jumps as you toggle it reads as a glitch. It is the only card in its section, so it takes the content width rather than a conn-grid track — a lone 288px card on a wide page reads as a leftover.",
    render: () => <ContextCompressionCard />,
  },
  {
    id: "cookie-consent",
    state: "asking",
    group: "CookieConsent",
    title: "The consent question",
    note: "Decline and Accept are the same control at the same size — a Decline styled as a text link is the specific thing the AEPD treats as no consent at all. Check the mobile width: the two buttons stay side by side and equal, they do not stack with Accept on top. On a narrow or short window the copy is two lines with Show more beside the title, so the question takes about a quarter of a phone rather than half; open it and the rest, with the policy link, is all there.",
    render: () => <CookieConsent onAccept={() => {}} onDecline={() => {}} />,
  },
  {
    id: "load-error",
    state: "failed",
    group: "LoadError",
    title: "A panel whose data did not arrive",
    note: "The state that used to be a red string where the empty state's invitation belongs. Retryable and not: the second has no way back because its caller reloads on its own.",
    render: () => (
      <div style={{ display: "grid", gap: 4 }}>
        <LoadError
          what="the execution queue"
          detail="User not found"
          onRetry={() => {}}
        />
        <LoadError what="your artifacts" detail="" />
      </div>
    ),
  },
  {
    id: "tile-states",
    state: "all states",
    group: "ConnectorTile",
    title: "Every state",
    note: "Connected, partial grant, not-yours, session-only, not connected, and disabled. Amber and blue are different claims: partial means degraded, info means it works but the key is Duct's or the machine's, not one the reader added. Connected tiles are cards with the state dot on the mark's corner and a problem in amber words at the right (cut short, the whole of it is the hover title); a tile still to add is quiet, no border, and disabled is quieter still. Where a key is stored is said in the dialog, not on the tile.",
    render: () => (
      <div className="conn-grid">
        <ConnectorTile
          logo={LOGO}
          title="Google Search Console"
          description="Organic search queries, clicks, impressions, and average position data for SEO reporting."
          tone="on"
          status="Connected"
          storage={STORAGE_CLOUD}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGO}
          title="Google Ads"
          description="Campaign spend, conversions and search terms."
          tone="partial"
          status="Some permissions declined"
          storage={STORAGE_SESSION}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGO}
          title="OpenAI"
          description="GPT models, and image generation for slides and posts."
          tone="info"
          status="Duct's key"
          storage={STORAGE_CLOUD}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGO}
          title="Stripe"
          description="Settled revenue, subscriptions, refunds and payment outcomes."
          tone="off"
          status="Not connected"
          storage={STORAGE_NONE}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGO}
          title="Microsoft Clarity — behavioural analytics for the whole account"
          description="A description long enough to reach the two-line clamp and prove the clamp is doing something."
          tone="on"
          status="Connected — a very long account name that has to truncate somewhere"
          storage={STORAGE_LOCAL}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGO}
          title="Product Intelligence"
          description="Not available yet."
          tone="off"
          status="Coming soon"
          disabled
        />
      </div>
    ),
  },
  {
    id: "tile-vendor-keys",
    state: "Zernio connected, PostBridge's key rejected, Apify not connected",
    group: "ConnectorTile",
    title: "Schedulers and Apify in the Toolbox",
    note: "Vendors Content Studio works through on the owner's own key are connected here like every other tool: schedulers on the Publishing shelf, Apify on Research. Content Studio only links here, and keeps the choices that are its own (Accounts picks which scheduler posts go out through). The Toolbox asks each vendor whether the saved key still works: PostBridge here answers 401, so its tile says \"Key rejected\" and its dialog asks for a new key, where it used to say Connected while every call failed. Open Apify for the key field, Zernio for the platforms it reports and Disconnect. Each tile carries the vendor's own app icon, as its site serves it.",
    render: () => (
      <div className="conn-grid">
        {[SCHEDULERS_NONE[1], SCHEDULERS_NONE[0]].map((p, i) => (
          <VendorKeyConnectorCard
            key={p.id}
            vendor={i === 0 ? { ...p, connected: true, own_key: true, key_status: "ok" } : { ...p, connected: true, own_key: true, key_status: "rejected" }}
            logo={LOGOS[p.id]}
            description="Publishes approved posts to your social accounts, on schedule."
            usage="Pick it as the scheduler a project posts through in Content Studio, under Accounts."
            forget="Duct forgets your API key and stops publishing through this account."
            onConnect={() => acceptKey()}
            onDisconnect={() => acceptKey()}
          />
        ))}
        <VendorKeyConnectorCard
          vendor={{ id: "apify", label: "Apify", dashboard_url: "https://console.apify.com", connected: false, own_key: false, is_owner: true }}
          logo={LOGOS.apify}
          description="Searches TikTok by hashtag or a region's trending feed, on your own Apify account."
          usage="Search TikTok in Content Studio, under Discover."
          forget="Duct forgets your Apify token."
          onConnect={() => refuseKey("apify")}
          onDisconnect={() => acceptKey()}
        />
      </div>
    ),
  },
  {
    id: "tile-monochrome-marks",
    state: "one-colour marks, connected and not",
    group: "ConnectorTile",
    title: "Marks drawn in currentColor",
    note: "GitHub and OpenAI Ads ship no logo file: each mark is one colour, and an <img> of it would sit black on the dark tile. Open this dark and check both follow the tile's ink at the same weight as the file logos beside them.",
    render: () => (
      <div className="conn-grid">
        <ConnectorTile
          logo={LOGOS.github}
          title="GitHub"
          description="Merged pull requests, releases, closed issues and doc changes, by date."
          tone="on"
          status="Connected — acme/app"
          storage={STORAGE_CLOUD}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGOS.openai_ads}
          title="OpenAI Ads"
          description="Impressions, clicks and spend. Conversions stay in Ads Manager."
          tone="off"
          status="Not connected"
          storage={STORAGE_NONE}
          onClick={() => {}}
        />
        <ConnectorTile
          logo={LOGOS.stripe}
          title="Stripe"
          description="Settled revenue, subscriptions, refunds and payment outcomes."
          tone="off"
          status="Not connected"
          storage={STORAGE_NONE}
          onClick={() => {}}
        />
      </div>
    ),
  },
  {
    id: "oauth-card-google",
    state: "not connected, and connected with a partial grant",
    group: "OAuthConnectorCard",
    title: "A Google sign-in connector",
    note: "Open each tile. What the card shows is the stored row and nothing else: there is no \u201cthis session only\u201d state any more, because the token never reaches the browser. Not connected, the dialog offers Sign in with Google; press it and the preview answers the way the desktop hand-off does, so the waiting line with Open it again appears. Connected, the storage glyph says where the row lives, the permissions list shows the scope that was declined, and the footer carries Disconnect (which asks first) and Reconnect.",
    render: () => <OAuthCardScene />,
  },
  {
    id: "manual-card-one-click",
    state: "GitHub App available, not connected and connected",
    group: "ManualConnectorCard",
    title: "A sign-in above the token form",
    note: "Open each tile. With a GitHub App on the server the dialog leads with Connect GitHub and folds the token form behind \u201cUse a token instead\u201d. Connected, the dialog reads like every other connector: the owner and how many repositories, the App\u2019s four read permissions, one Repository picker for the project (each stored row is a repository, so there is no Account picker above it), and Disconnect. More repositories come from GitHub\u2019s own page, not a second token. Press Connect: the preview answers the way the desktop hand-off does, so the waiting line appears under the button.",
    render: () => <OneClickCardScene />,
  },
  {
    id: "provider-key-dialog",
    state: "openai, no key",
    group: "ProviderCard",
    title: "The key dialog",
    note: "Click the tile. Check: the eye sits inside the field and the field keeps its full width; label/input are tighter than input/notes; the checkbox is a control, not small print. The ChatGPT plan section is the browser variant here \u2014 steps plus the download; in the desktop shell it is the Continue with ChatGPT button itself (with Cancel beside it while it waits), then the signed-in account row carrying Disconnect and Reconnect \u2014 the same pair, in the same variants, as every OAuth connector. Type into the field to see the prefix warning replace the storage line.",
    render: () => (
      <div className="conn-grid">
        <ProviderCard
          provider={PROVIDERS.find((p) => p.id === "openai")}
          logo={LOGO}
          status={{ id: "openai", source: "none", reachable: false, stored: false }}
        />
      </div>
    ),
  },
  {
    id: "provider-key-loading",
    state: "nothing answered yet",
    group: "ProviderCard",
    title: "Before anything is known",
    note: "The card asks three things on mount \u2014 the server's status, the keychain, and the ChatGPT sign-in \u2014 and every one of them defaults to \"nothing here\". Rendered as-is that reads \"Not set\", a verdict delivered before the question was asked. Held here with `loading`: the dot pulses, the foot says Checking, and the storage glyph is absent because where a key lives is also a claim. Open it: the key field and the plan section say the same thing rather than offering a sign-in you may already have done.",
    render: () => (
      <div className="conn-grid">
        <ProviderCard
          provider={PROVIDERS.find((p) => p.id === "openai")}
          logo={LOGO}
          status={undefined}
          loading
        />
      </div>
    ),
  },
  {
    id: "provider-key-unreadable",
    state: "keychain refused the read",
    group: "ProviderCard",
    title: "Saved, but the keychain said no",
    note: "The desktop keychain holds a key and would not hand it over, which is not the same as no key: the tile says Can't read your key rather than No key set. Open it: on a Mac the alert says to choose Try again and pick Always Allow when macOS asks, the one moment that advice is worth reading, since a signed release never asks at all. Elsewhere it quotes the shell's own sentence. Try again re-reads (this stub refuses every time), Remove key is offered, and pasting the key again repairs the item. The Remember checkbox is the browser variant showing through: only the desktop app has a keychain to refuse, and it never offers that choice.",
    render: () => (
      <div className="conn-grid">
        <ProviderCard
          provider={PROVIDERS.find((p) => p.id === "anthropic")}
          logo={LOGO}
          status={{ id: "anthropic", source: "none", reachable: false, stored: false }}
          readKey={REFUSING_KEYCHAIN}
        />
      </div>
    ),
  },
  {
    id: "provider-key-mismatch",
    state: "stale value in the slot",
    group: "ProviderCard",
    title: "Not a key we can use",
    note: "What a leftover credential looks like — a JWT that was never an Anthropic key. The server refused it, so the dot is grey and the source reads none, not \"Your key\". Open it: the alert is in the field notes and Remove key is in the footer, which is the whole point of the state. It asks before it drops anything, and the confirm names where the key lives.",
    render: () => (
      <div className="conn-grid">
        <ProviderCard
          provider={PROVIDERS.find((p) => p.id === "anthropic")}
          logo={LOGO}
          status={{ id: "anthropic", source: "none", reachable: false, stored: false, key_mismatch: true }}
        />
      </div>
    ),
  },
  {
    id: "instance-provider",
    state: "ready, and not answering",
    group: "InstanceProviderCard",
    title: "Local models: Ollama offered by the server, no key",
    note: "Two tiles for one provider in its two states. Ready reads On this server in the info tone, not green: green is for a key the reader put there. Open the grey one: the two steps name the two ways it fails, and Check again asks the server which (in the preview there is no backend, so it answers with the request's own error). Neither dialog has a key field or a Remove button; nothing here is the reader's to store.",
    render: () => (
      <div className="conn-grid">
        <InstanceProviderCard
          provider={INSTANCE_PROVIDERS[0]}
          logo={LOGOS.ollama}
          status={{ id: "ollama", source: "instance", reachable: true, configured: true, keyless: true }}
        />
        <InstanceProviderCard
          provider={INSTANCE_PROVIDERS[0]}
          logo={LOGOS.ollama}
          status={{ id: "ollama", source: "none", reachable: false, configured: true, keyless: true }}
        />
      </div>
    ),
  },
  {
    id: "endpoint-provider",
    state: "not connected, connected, self-hosted",
    group: "EndpointProviderCard",
    title: "Bring your own provider: an address, its models, a tool call",
    note: "Three tiles. The first is a hosted Duct with nothing connected: open it, pick Together, and Find models lists a host's catalogue with a filter; type localhost instead and the field says why a hosted server cannot reach it before any request. Picking base-model and testing shows the no-tools failure with Connect anyway; any other model passes the check (saving then fails here, since the preview has no backend to remember it on). The second is connected and remembered: the host is the tile's tag, the dialog lists the chosen models with their context and offers Check again, Change and Disconnect. The third is a self-hosted Duct, which offers LM Studio, vLLM and llama.cpp as well.",
    render: () => {
      const listing = [
        { id: "Qwen/Qwen3-235B-A22B", context_length: 262144 },
        { id: "Qwen/Qwen3-32B", context_length: 40960 },
        { id: "base-model", context_length: 0 },
        { id: "deepseek-ai/DeepSeek-V4", context_length: 131072 },
        { id: "meta-llama/Llama-4-Maverick-17B-128E-Instruct", context_length: 1048576 },
        { id: "meta-llama/Llama-4-Scout", context_length: 131072 },
        { id: "mistralai/Mistral-Small-4", context_length: 131072 },
        { id: "moonshotai/Kimi-K2.5", context_length: 262144 },
        { id: "openai/gpt-oss-120b", context_length: 131072 },
        { id: "zai-org/GLM-5", context_length: 202752 },
      ];
      const probe = async ({ baseUrl, model }) => {
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (/localhost|127\.0/.test(baseUrl)) {
          return { ok: false, code: "refused", detail: "That address is on a private network, which Duct's servers can't reach." };
        }
        const base = baseUrl.replace(/\/+$/, "");
        const answer = { ok: true, base_url: base, models: listing };
        if (model) {
          answer.check =
            model === "base-model"
              ? { ok: false, code: "no_tools", model, detail: "It answered in words instead of calling the tool it was given." }
              : { ok: true, model, latency_ms: 1380 };
        }
        return answer;
      };
      const readKey = async () => ({ key: "" });
      const check = async () => ({ ok: true, model: "Qwen/Qwen3-32B", latency_ms: 1210 });
      const connected = {
        id: "openai_compatible",
        source: "stored",
        reachable: true,
        stored: true,
        private_ok: false,
        endpoint: {
          base_url: "https://api.together.xyz/v1",
          host: "api.together.xyz",
          has_key: true,
          models: [
            { id: "Qwen/Qwen3-32B", context_length: 40960 },
            { id: "meta-llama/Llama-4-Scout", context_length: 131072 },
          ],
        },
      };
      return (
        <div className="conn-grid">
          <EndpointProviderCard
            provider={ENDPOINT_PROVIDER}
            logo={LOGOS.compatible}
            status={{ id: "openai_compatible", source: "none", reachable: false, stored: false, private_ok: false, endpoint: null }}
            readKey={readKey}
            probe={probe}
            check={check}
          />
          <EndpointProviderCard
            provider={ENDPOINT_PROVIDER}
            logo={LOGOS.compatible}
            status={connected}
            readKey={readKey}
            probe={probe}
            check={check}
            onOpenTiers={() => {}}
          />
          <EndpointProviderCard
            provider={ENDPOINT_PROVIDER}
            logo={LOGOS.compatible}
            status={{ id: "openai_compatible", source: "none", reachable: false, stored: false, private_ok: true, endpoint: null }}
            readKey={readKey}
            probe={probe}
            check={check}
          />
        </div>
      );
    },
  },
  {
    id: "storage-badge",
    state: "all states",
    group: "StorageBadge",
    title: "All four answers",
    note: "Hover or focus each: the tooltip stacks label over sentence. The session one is the only one that takes a colour.",
    render: () => (
      <Row>
        {[STORAGE_CLOUD, STORAGE_LOCAL, STORAGE_KEYCHAIN, STORAGE_SESSION, STORAGE_NONE].map((s) => (
          <span key={s} className="flex items-center gap-2 text-xs text-muted-foreground">
            <StorageBadge storage={s} />
            {s}
          </span>
        ))}
      </Row>
    ),
  },
  {
    id: "permissions",
    state: "success + partial + unknown",
    group: "ConnectorPermissions",
    title: "Complete, partial, unknown",
    note: "Grouped by access, so read and write never depend on a pill to be told apart. Only the exceptions are marked.",
    render: () => (
      <div className="flex flex-col gap-6">
        <ConnectorPermissions scopes={GSC_SCOPES} scopeStatus="complete" />
        <ConnectorPermissions scopes={GTM_SCOPES} scopeStatus="partial" />
        <ConnectorPermissions scopes={GSC_SCOPES} scopeStatus="unknown" />
      </div>
    ),
  },
  {
    id: "entity-avatar",
    state: "success + fallback",
    group: "EntityAvatar",
    title: "Favicon, and what happens without one",
    note: "A real origin, an origin with no favicon (falls back to the monogram), no URL at all, and a non-web id.",
    render: () => (
      <Row>
        <EntityAvatar url="https://github.com" name="github.com" />
        <EntityAvatar url="https://example.invalid" name="example.invalid" />
        <EntityAvatar name="Acme Holdings" />
        <EntityAvatar url="sc-domain:daspire.com" name="daspire.com" />
      </Row>
    ),
  },
  {
    id: "entity-picker-populated",
    state: "success",
    group: "ProjectEntitySelect",
    title: "Populated",
    note: "Open it. Rows carry a favicon, a disambiguating line and short fact chips — the long ad-account name is there to push the truncation.",
    render: () => (
      <ProjectEntitySelect
        projectName="DesignSense AI"
        credentialId="preview"
        noun="property"
        nounPlural="properties"
        binding={{ entity_id: "https://designsense.ai/", entity_name: "designsense.ai" }}
        onChange={() => {}}
        loadEntities={stubLoader({ entities: GSC_ENTITIES, supported: true, ...NOUNS })}
      />
    ),
  },
  {
    id: "entity-picker-edges",
    state: "loading + empty + error",
    group: "ProjectEntitySelect",
    title: "Loading, empty, unsupported, failed",
    note: "The four states a live API produces and a happy-path screenshot never shows.",
    render: () => (
      <div className="flex flex-col gap-5">
        <ProjectEntitySelect
          projectName="Slow"
          credentialId="p1"
          noun="property"
          nounPlural="properties"
          onChange={() => {}}
          loadEntities={stubLoader({ entities: GSC_ENTITIES, supported: true, ...NOUNS }, { delayMs: 30000 })}
        />
        <ProjectEntitySelect
          projectName="Empty"
          credentialId="p2"
          noun="property"
          nounPlural="properties"
          onChange={() => {}}
          loadEntities={stubLoader({ entities: [], supported: true, ...NOUNS })}
        />
        <ProjectEntitySelect
          projectName="Unsupported"
          credentialId="p3"
          noun="account"
          nounPlural="accounts"
          onChange={() => {}}
          loadEntities={stubLoader({ entities: [], supported: false })}
        />
        <ProjectEntitySelect
          projectName="Failed"
          credentialId="p4"
          noun="property"
          nounPlural="properties"
          onChange={() => {}}
          loadEntities={stubLoader(null, { fail: "Failed to decrypt credentials" })}
        />
      </div>
    ),
  },
  {
    id: "mcp-servers",
    state: "nothing connected yet",
    group: "McpConnectors",
    title: "MCP connectors, before the first connect",
    note: "The MCP tiles join the native ones in the Toolbox's one grid, two native tiles ahead of them here. Every tile says its kind and publisher under its name: Native · by Duct, or MCP · by the company that runs the server. A tile per preset plus one for any server by address, each opening the connect dialog. Open OpenSEO and press Connect: this stub answers the way a sign-in does on the desktop shell, so the dialog waits on your browser. Open Notion's dialog: no key path, because Notion issues none. Open Railway's: it asks before every call, read-only or not, because its reads return secrets. Open HubSpot's: it asks before every call too, because a View-only sign-in still lists its tools that write. The two notes at the dialog's foot are the facts worth knowing before connecting one.",
    render: () => <McpScene servers={MCP_NONE} answer="authorize" />,
  },
  {
    id: "mcp-servers-connected",
    state: "three connected: an API key, a lapsed sign-in, a long name with no sign-in",
    group: "McpConnectors",
    title: "MCP connectors, connected",
    note: "OpenSEO is connected with a key. Notion's sign-in lapsed: its tile goes amber and says Needs reconnecting, and its dialog opens on Reconnect. The third is a server added by address, now a tile of its own: MCP with no publisher (Duct can't know who runs it), its host underneath, and a name long enough to wrap. Disconnect, in the dialog, asks first, then the tile goes.",
    render: () => <McpScene servers={MCP_SERVERS} answer="needs_key" />,
  },
  {
    id: "mcp-servers-attention",
    state: "one server per reason it needs attention",
    group: "McpConnectors",
    title: "MCP connectors that need attention",
    note: "Every reason the server records, on its tile as Needs attention · <reason> in amber: a refused key, an expired sign-in, a sign-in Duct can no longer read, a server not answering, one that now asks for a sign-in, one returning errors, and Railway, from an older Duct that sends a status and no reason (it reads as an expired sign-in). Open any: the dialog says the whole reason and what fixes it. Check connection on PostHog or Acme answers Working with a tool count and the tile goes green; on the others it says the reason again, because only reconnecting fixes a sign-in. OpenSEO opens with its key field showing.",
    render: () => <McpScene servers={MCP_ATTENTION} answer="needs_key" />,
  },
  {
    id: "mcp-servers-needs-key",
    state: "the server asks for a key",
    group: "McpConnectors",
    title: "When a server has no one-click sign-in",
    note: "Open either dialog: each starts where a connect lands when the server answers needs_key. The key field appears in place with the reason above it, and OpenSEO's links to where OpenSEO issues keys. In the section above, any tile's Connect gets the same answer; paste anything and press Connect again to see it save.",
    render: () => <McpKeyScene />,
  },
  {
    id: "mcp-servers-edges",
    state: "signed out · loading · failed to load",
    group: "McpConnectors",
    title: "MCP connectors, before there is anything to show",
    note: "Signed out there is no list to fetch, so one disabled tile says what would be here. Loading holds tile shapes in the grid. A failed load is one amber tile with the server's sentence; opening it tries again.",
    render: () => <McpEdgesScene />,
  },
  {
    id: "tool-approval",
    state: "a tool its server doesn't mark read-only",
    group: "ToolApproval",
    title: "The agent asks before running a connected tool",
    note: "Drawn through PauseCard, the way the chat draws it. Whose tool and which, the agent's reason in its own words, and what will be sent folded under one click. Approve and Skip are both real buttons: a skip is an answer the agent carries on from.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={TOOL_APPROVAL} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "tool-approval-reads",
    state: "a read through PostHog's one tool · after allowing reads",
    group: "ToolApproval",
    title: "A read can be allowed for the whole project",
    note: "PostHog serves its API as one tool, `exec`, that also writes, so every call asked, a project lookup included. A call Duct can read as a look-up or a query offers “Allow all reads in this project”: later reads there run unasked; anything that changes data still asks, and the PostHog dialog in the Toolbox has “Ask first again”.",
    render: () => (
      <div className="max-w-xl space-y-3">
        <PauseCard pause={TOOL_APPROVAL_READ} onAnswer={() => {}} />
        <PauseCard pause={TOOL_APPROVAL_READ} answer={{ approved: true, allow_reads: true }} />
      </div>
    ),
  },
  {
    id: "account-select-long",
    state: "long names and twins",
    group: "AccountSelect",
    title: "Accounts with long names stay on one line",
    note: "Each chip is one line, cut with an ellipsis, the whole on hover. The id shows only when it adds something: a domain property is its domain, a creator profile its address, and two chips with one name (a domain and a URL property) keep their ids apart.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={ACCOUNT_REQUEST_LONG} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "account-select-many",
    state: "39 accounts · one in use · search",
    group: "AccountSelect",
    title: "Many accounts: search, then pick",
    note: "Past five accounts the chips become a list with a search box: an agency's Ads login lists dozens of clients, and a wall of chips hid the one they wanted. The list holds 15rem and scrolls; any word of a name or an id finds it (\"bakery\", \"2000\"). When the person is switching, the account read now is first and says \"in use\". Once decided, the card keeps only the chosen account.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={ACCOUNT_REQUEST_MANY} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "tool-approval-edges",
    state: "added by address, no title, no reason, a long name, long arguments · disabled while an answer is sending",
    group: "ToolApproval",
    title: "The approval card at its edges",
    note: "A server added by address with a long name and a tool with no title: the heading wraps rather than clipping, and the footer says Duct asks before every call to a server added by address. Open the arguments: they arrive whole and the fold scrolls. The second card is disabled, as it is while an answer is on its way.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={TOOL_APPROVAL_LONG} onAnswer={() => {}} />
        <PauseCard pause={TOOL_APPROVAL} onAnswer={() => {}} disabled />
      </div>
    ),
  },
  {
    id: "tool-approval-publish",
    state: "the agent asks before a post goes out",
    group: "ToolApproval",
    title: "Every publish waits for a yes",
    note: "The card a connected tool uses, worded for a publish: the post's own topic under the heading and what goes out, where and when, open from the start because those are the decision. Skip and nothing is sent.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={PUBLISH_APPROVAL} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "tool-approval-tiktok",
    state: "a TikTok search that spends Apify credits",
    group: "ToolApproval",
    title: "The content agent asks before searching TikTok",
    note: "The same card a connected tool uses, worded for a search: whose credits it spends, the agent's reason, and the exact input Discover's policy built, folded. Skip and the agent carries on from the saved references.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={TIKTOK_APPROVAL} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "tool-approval-folder",
    state: "moving a file to the Trash · changing a file Duct did not make",
    group: "ToolApproval",
    title: "Duct asks before it touches your files",
    note: "The same card, for a folder attached to the chat. A folder mark where a server's logo goes, the file named inside its folder, never by a path. The Trash card says the file can be put back; the edit card opens on the change itself, because that is the decision. Keep it is a real answer: the agent leaves the file and carries on.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={FOLDER_TRASH_APPROVAL} onAnswer={() => {}} />
        <PauseCard pause={FOLDER_EDIT_APPROVAL} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "questions-direction",
    state: "one question · four options with descriptions · a disabled copy",
    group: "QuestionsCard",
    title: "The agent asks for a direction",
    note: "Drawn through PauseCard, the way the chat draws it. The question is the heaviest line; each option is a row with its label on its own line and the clause that tells it apart under it, a radio mark carrying the picked state without colour. Other is the last row and opens its field inside the row. Continue stays off until something is picked; Let Duct decide is the quiet way out. The second card is disabled, as it is while an answer is on its way.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={QUESTIONS_DIRECTION} onAnswer={() => {}} />
        <PauseCard pause={{ ...QUESTIONS_DIRECTION, interrupt_id: "preview-questions-disabled" }} onAnswer={() => {}} disabled />
      </div>
    ),
  },
  {
    id: "questions-quick",
    state: "two questions · short options · one multiple choice",
    group: "QuestionsCard",
    title: "Short options, as chips",
    note: "Options of a word or three with no description are chips, the yes/no shape. The second question is a multiple choice: picked chips carry a tick as well as the fill, and the answer travels as one comma-joined string. Continue needs every question answered.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={QUESTIONS_QUICK} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "questions-edges",
    state: "German-length labels · a single option · three questions · a multiple choice with descriptions",
    group: "QuestionsCard",
    title: "The question card at its edges",
    note: "A label that wraps keeps the mark on its first line and the description under the whole label; a question with one option still gets Other; three questions stack with one Continue. Pick Other in the German question to see the field open inside the row on a phone.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={QUESTIONS_EDGES} onAnswer={() => {}} />
      </div>
    ),
  },
  {
    id: "questions-answered",
    state: "a row picked · chips, one of them a multiple choice · an answer typed under Other · left to Duct · as a transcript row",
    group: "QuestionsCard",
    title: "The question card after its answer",
    note: "The same card as a record, which is what the transcript keeps where the question was asked, live and on a reopened thread. The tint is gone, so nothing on it asks for anything; the pick keeps its mark and fill, every other option is dimmed and off, there are no buttons, and the strip at the foot says the answer was theirs. Typed under Other, the answer is text on the card, not a field. Left to Duct, nothing is marked and the strip says so. The last one is drawn through TranscriptRow, the way the chat draws it. Before 2026-12-09 the card vanished on its answer, and a reopened thread showed the question as a line of text with the answer as a bubble under it.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={QUESTIONS_DIRECTION} answer={ANSWER_DIRECTION} />
        <PauseCard pause={QUESTIONS_QUICK} answer={ANSWER_QUICK} />
        <PauseCard pause={QUESTIONS_DIRECTION} answer={ANSWER_DIRECTION_OTHER} />
        <PauseCard pause={QUESTIONS_QUICK} answer={ANSWER_QUICK_LEFT} />
        <TranscriptRow msg={{ role: ChatRow.PAUSE_ANSWER, pause: QUESTIONS_QUICK, answers: ANSWER_QUICK }} questionsTitle="Before I draft the week" />
      </div>
    ),
  },
  {
    id: "pause-wrote-instead",
    state: "a question, an offer to connect, an account pick and an approval, each written past",
    group: "QuestionsCard",
    title: "A card the person wrote past",
    note: "Typing while a card waits answers it with the message: the backend passes on every card and Duct reads the message next (PASSED_ON, routes/agents._pass_on_pauses). Each card becomes the same record: what it asked, and a strip saying the person wrote instead. Before 2026-12-14 only an offer to connect gave way, and a comment sat queued behind a question that only a click could end.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={QUESTIONS_DIRECTION} answer={PASSED_ON} />
        <PauseCard pause={CONNECTION_REQUEST} answer={PASSED_ON} />
        <PauseCard pause={ACCOUNT_REQUEST} answer={PASSED_ON} />
        <PauseCard pause={TOOL_APPROVAL} answer={PASSED_ON} />
      </div>
    ),
  },
  {
    id: "tool-approval-answered",
    state: "approved · skipped, a publish",
    group: "ToolApproval",
    title: "The approval card after the yes or the skip",
    note: "What was asked stays readable and what the person was shown stays one click away, folded; the buttons and the footnote are gone and the strip says which it was. A publish folds once it is decided, because where and when are no longer the decision.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={TOOL_APPROVAL} answer={{ approved: true }} />
        <PauseCard pause={PUBLISH_APPROVAL} answer={{ approved: false }} />
      </div>
    ),
  },
  {
    id: "connection-request",
    state: "waiting · connected · skipped · connected, on a reopened thread",
    group: "ConnectionRequest",
    title: "The agent asks for a source, and the card after the answer",
    note: "Waiting, the card wears its tint and its buttons, and Skip is a real choice. Answered, it is a plain card with the question, the agent's reason and one line: you connected it, or you skipped it and Duct carried on. The last card is what a reopened thread can rebuild: the stored call names the connector and the reason, never the label, so the name comes from the connector's own.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={CONNECTION_REQUEST} onAnswer={() => {}} />
        <PauseCard pause={CONNECTION_REQUEST} answer={{ connected: true }} />
        <PauseCard pause={CONNECTION_REQUEST} answer={{ skipped: true }} />
        <PauseCard pause={CONNECTION_REQUEST_REPLAYED} answer={{ connected: true }} />
      </div>
    ),
  },
  {
    id: "connection-request-reconnect",
    state: "waiting · signed in again · signed in again, on a reopened thread",
    group: "ConnectionRequest",
    title: "The source is connected but its sign-in was refused",
    note: "Google answered the stored sign-in with invalid_grant (expired or revoked). Before, the account lookup read that as an empty list, and the agent sent the person hunting for a Search Console property. Now the agent gets the same card, asking to sign in again, and the Toolbox keeps its setup. A reopened thread draws it the same: the answer row keeps that the card asked again (CARD_FACTS).",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={RECONNECT_REQUEST} onAnswer={() => {}} />
        <PauseCard pause={RECONNECT_REQUEST} answer={{ connected: true }} />
        <PauseCard pause={{ ...CONNECTION_REQUEST_REPLAYED, reconnect: true }} answer={{ connected: true }} />
      </div>
    ),
  },
  {
    id: "account-select",
    state: "waiting · chosen · skipped · chosen, on a reopened thread",
    group: "AccountSelect",
    title: "The agent asks which account, and the card after the pick",
    note: "Waiting, pick a chip and Use this account comes on. Chosen, that chip keeps its fill, the others are dimmed and off, and the strip names the account and says it is saved to the project. Skipped, every chip is dimmed. A reopened thread stored only the account that was chosen, so that is the one chip it draws.",
    render: () => (
      <div className="max-w-xl">
        <PauseCard pause={ACCOUNT_REQUEST} onAnswer={() => {}} />
        <PauseCard pause={ACCOUNT_REQUEST} answer={ACCOUNT_ANSWER} />
        <PauseCard pause={ACCOUNT_REQUEST} answer={{}} />
        <PauseCard pause={ACCOUNT_REQUEST_REPLAYED} answer={ACCOUNT_ANSWER} />
      </div>
    ),
  },
  {
    id: "activity-connected-tools",
    state: "checked · used · skipped · needs approval · too long to show · signed out · unreachable · the server's error · unknown tool · running",
    group: "AgentChat",
    title: "Tools on connected servers, in the transcript",
    note: "Built by lib/toolActivity from recorded traffic, the path a reopened thread takes. A skip is the person's choice and is not painted red, and neither is a call held back because it was too long to show first. A protocol or tool error carries no text of the server's: the row says the server returned an error, in our words. Signed out links to the Toolbox; unreachable and an unknown tool keep Duct's own sentence behind the chevron.",
    render: () => (
      <div className="max-w-xl space-y-6">
        <ActivityGroup activities={MCP_ACTIVITIES} />
        <div className="space-y-1">
          {MCP_ACTIVITIES.map((a) => (
            <ActivityRow key={a.id} activity={a} defaultOpen />
          ))}
        </div>
      </div>
    ),
  },
  {
    id: "dialog",
    state: "success",
    group: "ConnectorDialog",
    title: "Connected, with footer actions",
    note: "Checks the thing that was wrong: no dead space under the description, and the actions sit at the bottom with the primary rightmost.",
    render: () => (
      <DialogScene
        label="Open connected dialog"
        logo={LOGO}
        title="Google Search Console"
        description="Organic search queries, clicks, impressions, and average position data for SEO reporting."
        status={
          <span className="conn-state">
            <span className="conn-state-glyph">
              <span className="conn-dot conn-dot--on" role="img" aria-label="Connected" />
            </span>
            <StorageBadge storage={STORAGE_CLOUD} />
          </span>
        }
        footer={
          <>
            <Button size="sm" variant="destructive">
              Disconnect
            </Button>
            <Button size="sm" variant="secondary">
              Reconnect
            </Button>
          </>
        }
      >
        <ConnectorPermissions scopes={GSC_SCOPES} scopeStatus="complete" />
        <div className="conn-dialog-section">
          <h4 className="conn-dialog-heading">Use for DesignSense AI</h4>
          <ProjectEntitySelect
            projectName="DesignSense AI"
            credentialId="preview"
            noun="property"
            nounPlural="properties"
            onChange={() => {}}
            loadEntities={stubLoader({ entities: GSC_ENTITIES, supported: true, ...NOUNS })}
          />
        </div>
      </DialogScene>
    ),
  },
  // The desk in every situation it has to survive, generated from
  // lib/__fixtures__/deskScenarios.mjs: the same payloads the unit tests hold
  // the arrangement to. Each note is what the scenario holds the page to.
  // Home's report row (#619), from lib/__fixtures__/homeReports.mjs.
  ...HOME_SCENARIOS.map((scenario) => ({
    id: `home-reports-${scenario.id}`,
    state: scenario.title,
    group: "Home reports",
    title: `Home — ${scenario.title}`,
    note: `${scenario.expect} Pick a goal: the two reports beside the audit change. The composer's hint cycles through the three reports' questions (still under reduced motion).`,
    render: () => <HomeReportsScenario id={scenario.id} />,
  })),
  ...DESK_SCENARIOS.map((scenario) => ({
    id: `desk-scenario-${scenario.id}`,
    state: scenario.title,
    group: "Desk scenarios",
    title: `Desk — ${scenario.title}`,
    note: `${scenario.expect} Content is generated at render time, relative to now; sweep the frame from phone to wide and check the page keeps its shape.`,
    render: () => <DeskScenario id={scenario.id} />,
  })),
  // The content plan board in every situation it has to survive, generated
  // from lib/__fixtures__/planScenarios.mjs relative to today: the same plans
  // the schedule tests hold the agenda to. The list is the default view; the
  // Kanban scenes show the same plan by status.
  ...PLAN_SCENARIOS.map((scenario) => ({
    id: `plan-scenario-${scenario.id}`,
    state: scenario.title,
    group: "Plan scenarios",
    title: `Plan — ${scenario.title}`,
    note: `${scenario.expect} Switch to Kanban and Calendar from the toolbar; sweep the frame from phone to wide.`,
    render: () => <PlanScenario id={scenario.id} />,
  })),
  // The plan session's quick actions over its composer, from the board's
  // scenarios: chosen from the plan's days in code, never by the model.
  ...[
    ["mid-month", "a running plan with missed days", "Both chips: revise what is left, and catch up on the missed count."],
    ["planned-ahead", "a plan that has not started", "Only the revision: nothing can have been missed yet."],
    ["ended-done", "an ended plan", "No chips at all, so the composer stands alone."],
  ].map(([scenario, state, expect]) => ({
    id: `plan-quick-actions-${scenario}`,
    state,
    group: "PlanQuickActions",
    title: `Plan session quick actions — ${state}`,
    note: `${expect} A chip sends its request as the person's own message (shown under the composer here). The session hides them while a turn runs or a proposal waits on Accept, Modify or Reject; at phone width they wrap rather than scroll.`,
    render: () => <PlanQuickActionsScene scenario={scenario} />,
  })),
  // The board's plan picker: every plan as a rich row, from
  // lib/__fixtures__/planScenarios.mjs relative to today. Opens on mount.
  ...PLAN_PICKER_SCENARIOS.map((scenario) => ({
    id: `plan-picker-${scenario.id}`,
    state: scenario.title,
    group: "PlanPicker",
    title: `Plan picker — ${scenario.title}`,
    note: `${scenario.expect} Arrow keys move between plans and Enter picks one; sweep the frame to phone width, where the menu keeps a 16px margin.`,
    render: () => <PlanPickerScenario id={scenario.id} />,
  })),
  // The Toolbox catalogue at every size it has to hold, from
  // lib/__fixtures__/connectorCatalogs.mjs, the sets the catalogue tests
  // arrange. Type, pick a chip, open the two menus: all of it is live.
  ...CATALOG_SCENARIOS.map((scenario) => ({
    id: `catalog-${scenario.id}`,
    state: scenario.title,
    group: "Toolbox catalogue",
    title: `Toolbox — ${scenario.title}`,
    note: `${scenario.expect} Press / to search.`,
    render: () => <CatalogScenario id={scenario.id} />,
  })),
  {
    id: "catalog-loading",
    state: "reading the person's sources",
    group: "Toolbox catalogue",
    title: "Toolbox — loading",
    note: "What the Toolbox draws until the stored rows, the MCP servers, the vendor keys and the folders have all answered: the hero, the search, the chips and two rows of cards as shapes. Never a card that says Not connected, never Start with these. Compare it with Toolbox — today: the shapes sit where the real parts land, so nothing jumps when they do.",
    render: () => <ConnectorBrowser entries={[]} filters={NO_FILTERS} onFiltersChange={() => {}} loading />,
  },
  {
    id: "catalog-with-folders",
    state: "desktop app, two folders and one moved",
    group: "Toolbox catalogue",
    title: "Toolbox — yours, with folders",
    note: "The desktop app (0.8.0 and later): the folders this computer has granted sit among the connected sources, the same card, Folder · this computer under the name. Old campaign was moved since it was attached, so its dot is amber and it says Not found; open it for Revoke. The hero carries both ways in, Bring any tool and Work in a folder, in one card. Check that a long folder name truncates in its card and the amber words never push the name off.",
    render: () => <CatalogScenario id="today" folders={SCENE_FOLDERS} desktop />,
  },
  {
    id: "bring-any-tool",
    state: "with names to try · search turned off",
    group: "Toolbox catalogue",
    title: "Bring any tool",
    note: "The Toolbox's hero, alone. The tiles are the picture and the controls: a name runs that search and each returned its vendor's own server when written, Yours opens the add dialog, and pointing at one lights its channel. A Duct that turned the registry off keeps the picture but its names stop being buttons, since they would find nothing. Sweep the width: the drawing sits beside the words from @2xl, under them below that, and gives way to wrapped tiles below @xs.",
    render: () => (
      <div className="flex flex-col gap-6">
        <BringAnyTool onAdd={() => {}} onSearch={() => {}} />
        <BringAnyTool onAdd={() => {}} />
      </div>
    ),
  },
  {
    id: "toolbox-hero",
    state: "nothing connected: the carousel · something connected: both ways in · in a browser",
    group: "Toolbox catalogue",
    title: "The Toolbox hero",
    note: "Top: nothing connected yet, so the hero welcomes with a carousel of the two ways in, Bring any tool and Work in a folder. It never turns on its own; the next slide shows at the edge, and the arrows and dots move it (reduced motion jumps instead of sliding). Middle: once anything is connected, one card with both ways side by side, so the page has one hero. Bottom: the same in a browser, where Work in a folder asks for the desktop app. Sweep the width: the two ways stack under @5xl.",
    render: () => (
      <div className="flex flex-col gap-8">
        <ToolboxHero anyConnected={false} onAddServer={() => {}} onSearch={() => {}} folders={{ supported: true }} onAddFolder={() => {}} />
        <ToolboxHero anyConnected onAddServer={() => {}} onSearch={() => {}} folders={{ supported: true }} onAddFolder={() => {}} />
        <ToolboxHero anyConnected onAddServer={() => {}} onSearch={() => {}} folders={{ supported: false }} onAddFolder={() => {}} />
      </div>
    ),
  },
  {
    id: "catalog-search",
    state: "searching \"ads\"",
    group: "Toolbox catalogue",
    title: "Toolbox — a search",
    note: "Results ranked: titles that start with the words first, then a word of the title, the vendor and keywords, then the description. The category name counts, so \"advertising\" lists the ads. Chips keep their counts for this search.",
    render: () => <CatalogScenario id="hundreds" initialFilters={{ query: "ads" }} />,
  },
  {
    id: "mcp-registry-results",
    state: "searching \"stripe\"",
    group: "MCP Registry",
    title: "Toolbox — a search that reaches the MCP Registry",
    note: "The catalogue's own Stripe first, then From the MCP Registry: Stripe's own server tagged Official, then the servers whose publishers run their address, each badge naming the site it runs at. Two gateways wait behind Show 2 more from other publishers. Open Stripe Reports: the registry says it takes a key, so the key field is open with the publisher's line about it and a link to its site. Open Stripe and Connect: it saves, and moves up into the catalogue's results as Added by you. Open a gateway after Show more: an amber note says nobody has shown they run that address.",
    render: () => <RegistryScenario query="stripe" />,
  },
  {
    id: "mcp-registry-figma",
    state: "nothing local, Figma's own server in the registry",
    group: "MCP Registry",
    title: "Toolbox — the registry finds what the catalogue doesn't",
    note: "Nothing in the catalogue matches figma, so the registry's section comes straight after with Figma's own server, Official, and the way in by address waits at the end. Connect waits on the browser the way a desktop sign-in does.",
    render: () => <RegistryScenario query="figma" />,
  },
  {
    id: "mcp-registry-edges",
    state: "only gateways · searching · failed · unreachable · nothing found",
    group: "MCP Registry",
    title: "The registry's section, when it has little to say",
    note: "Only gateways: a line says nothing run by its publisher matched, and the button reveals them. Searching holds three tile shapes. A failed search says so with Try again, and never blocks the catalogue's results above it. One that never reached the server gets the same row in Duct's words, never the browser's Load failed. Nothing found says so in one line. A Duct with the search turned off shows no section at all (not drawn here).",
    render: () => (
      <div className="flex flex-col gap-16">
        <RegistryScenario query="stripe" answer="gateways" />
        <RegistryScenario query="google ads" answer="slow" />
        <RegistryScenario query="hubspot" answer="failed" />
        <RegistryScenario query="hubspot" answer="unreachable" />
        <RegistryScenario query="hubspot" />
      </div>
    ),
  },
  {
    id: "catalog-nothing-found",
    state: "no match",
    group: "Toolbox catalogue",
    title: "Toolbox — nothing matches",
    note: "Says what was searched, offers to clear, and the way in for anything unlisted: any MCP server by its address.",
    render: () => <CatalogScenario id="today" initialFilters={{ query: "hubspot" }} />,
  },
  ...KANBAN_SCENARIO_IDS.map((id) => ({
    id: `plan-scenario-${id}-kanban`,
    state: "Kanban",
    group: "Plan scenarios",
    title: `Plan by status — ${PLAN_SCENARIOS.find((s) => s.id === id).title}`,
    note: "Every lane is one width, at most 24rem, even beside empty ones; an empty lane is a header and nothing else; a planned post with no media is its words, not a grey 16:9 box.",
    render: () => <PlanScenario id={id} view={PlanView.KANBAN} />,
  })),
  {
    id: "desk-connect-first",
    state: "nothing connected",
    group: "Desk",
    title: "Connect your first source",
    note: "The Desk's one hero while nothing is connected: four logos, one line, one button. Below @2xl it stacks; check the button sits at the left edge, not stretched.",
    render: () => <DeskConnectFirst />,
  },
  {
    id: "connections-first-source",
    state: "the first source just connected",
    group: "Toolbox",
    title: "First source celebration",
    note: "Shown once per browser, only while exactly one source is connected. Clear localStorage key duct_first_source_celebrated to see it again; the tesserae burst once and are skipped under reduced motion.",
    render: () => <FirstSourceCelebration connectedTypes={["gsc"]} ready />,
  },
  {
    id: "desk-background-refresh",
    state: "a working thread, then a focus refresh",
    group: "Desk",
    title: "Desk stays put while it re-reads",
    note: "Wait for the desk to load, then dispatch a visible `visibilitychange` event. The five-hundred-millisecond stub mimics the refresh: the existing desk must remain on screen rather than returning to its loading skeleton.",
    render: () => <Desk projectIdOverride="preview" loadDeskFn={loadPreviewDesk} />,
  },
  {
    id: "desk-stale-answer-dropped",
    state: "two loads in flight, the older one answering last",
    group: "Desk",
    title: "Desk drops an answer it has outrun",
    note: "Nothing to click — watch the first two seconds. The scene issues a background refresh 300ms in, while the first load is still out, and that refresh answers ten times faster: the desk paints from the newer answer, and the skeleton comes down with it even though the load that raised it is still pending. Then keep watching. The older answer lands at a second and a half carrying a desk marked stale, and must change nothing on screen. If “Stale answer” ever appears, ordering has stopped being enforced and the desk can be overwritten by whatever it was told a moment ago. React's dev double-mount replays the race, so the first paint can beat the 300ms mark — the ending is what this is for.",
    render: () => <DeskRaceScene />,
  },
  {
    id: "insights-panes-empty",
    state: "empty · empty with a CTA",
    group: "InsightsWorkspace",
    title: "Artifact and Data, with nothing in them",
    note: "Both right-pane tabs of an insights thread before anything lands. They were bare muted sentences until now, which is the shape ui/empty-state exists to replace. Only Data gets a button: its usual cause is that nothing is connected, which is fixable from here, while no artifact yet is just a young thread.",
    render: () => (
      <div className="grid gap-6 @3xl:grid-cols-2">
        <div className="h-[20rem] overflow-hidden rounded-xl border border-border">
          <BriefPane empty />
        </div>
        <div className="h-[20rem] overflow-hidden rounded-xl border border-border">
          <DataPane fetched={[]} />
        </div>
      </div>
    ),
  },
  {
    id: "data-pane-reopened",
    state: "two connectors, one expired grant",
    group: "InsightsWorkspace",
    title: "The Data tab, rolled up",
    note: "Every source the thread read, grouped by connector, built from the same activity rows the transcript shows — so the tab and the chat cannot disagree about what the agent read, which they did while one filled from step events and the other from stored tool traffic. The rows are the transcript's own control, not a second list: click the failed pull.",
    render: () => (
      <div className="h-[24rem] max-w-xl overflow-hidden rounded-xl border border-border">
        <DataPane sources={dataSourceRollup(ACTIVITIES)} />
      </div>
    ),
  },
  {
    id: "reasoning-rows",
    state: "thinking · thought for 6s · from history",
    group: "AgentChat",
    title: "The reasoning fold, with its clock",
    note: "Three states of one row, as the reply draws it when nothing came before it. Thinking, with the seconds ticking on this client's clock from the first reasoning token; done, saying how long it took before the first word of prose (measured, not a token estimate the client would have to make up); and rebuilt from history, where there is no clock and the row just says Reasoning. The text stays behind the chevron in every state: reasoning is there to be checked, not read by default. When the agent also read something, a finished reasoning is the last line of that burst instead (scene work-burst), so there is one place to look for how the answer was reached.",
    render: () => (
      <div className="max-w-xl space-y-4">
        <TranscriptRow msg={{ role: "assistant", text: "", thinking: "The window is 30 days; compare like with like before saying anything about the drop.", streaming: true, thinkingStartedAt: Date.now() - 4000 }} />
        <TranscriptRow msg={{ role: "assistant", text: "Sessions are flat; the mix moved.", thinking: "The window is 30 days; compare like with like before saying anything about the drop.", thinkingStartedAt: 1000, thinkingEndedAt: 7000 }} />
        <TranscriptRow msg={{ role: "assistant", text: "Sessions are flat; the mix moved.", thinking: "The window is 30 days; compare like with like before saying anything about the drop." }} />
      </div>
    ),
  },
  {
    id: "working-indicator",
    state: "generic · on a step · past three seconds, with the clock",
    group: "AgentChat",
    title: "The wait, in words",
    note: "What sits at the bottom of the transcript while the agent works, in place of three bouncing dots that only ever said \"something, eventually\". With no better information the phrase rotates through a few generic verbs every couple of seconds (held still under reduced motion); when a step is running its own label takes the slot, and a compaction or a retry says so. The clock joins after three seconds, so a quick reply never shows one. The words are deliberately generic where the run's state is unknown — a verb naming a step the run is not on is a lie the reader can catch.",
    render: () => (
      <div className="max-w-xl space-y-3">
        <WorkingIndicator />
        <WorkingIndicator label="Collecting source data" />
        <WorkingIndicator label="Compacting context" elapsed={72} />
      </div>
    ),
  },
  {
    id: "chat-pane",
    state: "ready · working · reconnecting · with notices",
    group: "AgentChat",
    title: "The chat pane, whole",
    note: "The pane has no header. It had one naming the page, the mode (the composer's dial says it) and the state, which read \"Ready\" whenever nothing was happening. Now the state shows where it matters and only while it does: the working line under the last row with its clock, the strip when the link drops, the card when it waits on the person. Idle shows nothing. A screen reader still hears each change from a live region. What used to sit at the header's right edge is above the composer, and only when it is true: a tier that is rate limited, a run that is not remembered.",
    render: () => (
      <div className="grid gap-4 @3xl:grid-cols-2">
        <ChatPaneScene phase="ready" messages={PANE_ROWS} />
        <ChatPaneScene phase="chatting" isStreaming messages={[...PANE_ROWS, { role: "user", text: "And on mobile?" }]} />
        <ChatPaneScene phase="chatting" reconnecting messages={PANE_ROWS} />
        <ChatPaneScene
          phase="ready"
          messages={PANE_ROWS}
          remembering={false}
          tierStepDown={{ ran: "standard", requested: "heavy", detail: "The heavy tier's provider is out of quota", until: Date.now() + 600000 }}
          onStartFresh={() => {}}
          canStartFresh
        />
      </div>
    ),
  },
  {
    id: "content-chat",
    state: "a folder attached · a picture brought in · a clip that could not be",
    group: "AgentChat",
    title: "Content Studio's chat, with a folder",
    note: "Content's composer carries what Insights' does: the folder chips with the paperclip's Folder item, and the tier and thinking dial on the right (Medium until someone moves it). There is no autonomy dial on the left, because nothing this agent does is staged for approval. A file brought out of a folder is a row naming the file, never its path, and one that could not be brought in says so rather than claiming it came.",
    render: () => (
      <div className="h-[32rem] max-w-xl overflow-hidden rounded-xl border border-border">
        <AgentChat
          title="Drafting post"
          phase="ready"
          onSendMessage={() => {}}
          onStop={() => {}}
          inputPlaceholder="Ask Duct to refine the plan or post…"
          composerAside={<TierDial agent="tiktok_studio" deferred load={loadTierModel} />}
          composerFolders={{
            ...SCENE_FOLDERS, canAttach: true, canRemove: true, busy: false, error: "",
            attached: [{ grant_id: "g1", name: "Launch shoot" }],
            attach: () => {}, pick: () => {}, remove: () => {}, refreshGrants: () => {},
          }}
          messages={[
            { role: "user", text: "Put the kettle photo on the first slide and use my demo clip." },
            ...FOLDER_IMPORTS.map((activity) => ({ role: "activity", activity })),
            { role: "assistant", text: "The kettle photo is on slide 1. Your demo is a MOV file; export it as MP4 and I'll bring it in." },
          ]}
        />
      </div>
    ),
  },
  {
    id: "transcript-dividers",
    state: "compacted (unknown) · compacted (freed) · switched model · plan's model · plain notice",
    group: "AgentChat",
    title: "Lines across the transcript",
    note: "A compaction and a model switch are facts about everything after them, so they are drawn as a rule across the transcript rather than a message in it. The compaction says what it freed once the next call on the thread has reported its size — before that it only says it happened. When the backend sends the summary the thread now opens with, the rule folds it behind a chevron (click the second one), set in italic so it never reads as something the agent said to the person. The model divider carries the name a person knows the model by, sent by the backend on every run start; a resumed thread that comes back on a different model gets one from its stored context rows too. When a ChatGPT plan answers on a smaller model than the one picked (Go reaches GPT-6 Luna alone), the thread says so once, with what would change it.",
    render: () => (
      <div className="max-w-xl">
        <TranscriptRow msg={{ role: "assistant", text: "Let me look at the last thirty days." }} />
        <TranscriptRow msg={{ role: "notice", kind: "compacted", before: 180000, after: null }} />
        <TranscriptRow msg={{ role: "notice", kind: "compacted", before: 180000, after: 42000, summary: "**Where this started.** Sessions fell 12% after the September pricing change; the drop is entirely mobile organic.\n\n**What was checked.** GA4 landing pages for the last thirty days, Search Console queries for the pricing page, and the Ads campaign that was paused on the 4th.\n\n**Open.** Whether the mobile drop is a tracking change rather than a demand change — the tag was redeployed the same week." }} />
        <TranscriptRow msg={{ role: "notice", kind: "model", label: "GPT-6.1 Sol", model: "gpt-6.1-sol" }} />
        <TranscriptRow msg={{ role: "notice", kind: "plan", label: "GPT-6 Luna", requested: "GPT-6.1 Sol", plan: "go" }} />
        <TranscriptRow msg={{ role: "notice", text: "Stopped here — the turn was interrupted." }} />
      </div>
    ),
  },
  {
    id: "transcript-turn-notes",
    state: "two runs of work cut by a compaction · a memory · reasoning · a model switch · interrupted",
    group: "AgentChat",
    title: "A turn's housekeeping, kept with its work",
    note: "The turn from the 2026-12-14 review, which drew as seven full-width rows: two step lines split by a compaction rule, a Remembered row, a Reasoning row, a stop sentence and a model-switch rule. Now the work is one line: the steps counted once across the compaction, each act named once and a connected tool by its server (OpenSEO, PostHog, never \"Used exec\"), \"remembered 1 thing\" on the line and its Undo one click in, the model at the right edge. Open it for the rows, the compaction and the reasoning. The stop is a status with Continue, offered on the thread's last row only. A note with no work beside it (a model switch before a plain reply) is still its own rule.",
    render: () => (
      <div className="max-w-xl">
        <TranscriptRows messages={TURN_NOTES} onContinue={() => {}} />
      </div>
    ),
  },
  {
    id: "transcript-reopened",
    state: "a finished thread, reopened · then asked again",
    group: "AgentChat",
    title: "Reopening a thread is not news",
    note: "Opening a thread picks the model the composer is set to, and it may not be the one the thread last ran on. Nothing has run on it yet, so nothing is said: the thread ends on its answer (above). The switch is drawn once something is asked of the new model (below). Until 2026-12-15 each reload drew it under a finished answer.",
    render: () => (
      <div className="grid max-w-xl gap-10">
        <TranscriptRows messages={REOPENED} />
        <TranscriptRows messages={[...REOPENED, { role: ChatRow.USER, text: "And after that?" }, { role: ChatRow.ASSISTANT, text: "The invoice template can wait: it holds its place." }]} />
      </div>
    ),
  },
  {
    id: "message-rows",
    state: "a user message with files · a long one folded · a reply on the page",
    group: "AgentChat",
    title: "The two registers",
    note: "The person's message is the one bubble in the transcript: it came from outside the run and the shape says so. Files it carried sit above it as the same tiles the composer showed. A message past a screen's worth (twelve lines or 1,200 characters) folds behind Show more so a pasted page of context never buries the reply under it. The reply is prose on the page, no box — hover either row for when it was sent (the full date and time is behind it), and hover the reply for the copy button. Both are always visible where there is no hover.",
    render: () => (
      <div className="max-w-xl">
        <TranscriptRow
          msg={{
            role: "user",
            text: "These are the pages that lost traffic — does the deck explain it?",
            at: Date.now() - 5 * 60_000,
            attachments: [
              { name: "landing-page.webp", mediaType: "image/webp", kind: "image", preview: "/art/mosaic/fons.webp" },
              { name: "Q3-board-deck-final-v2.pdf", mediaType: "application/pdf", kind: "pdf" },
            ],
          }}
        />
        <TranscriptRow
          msg={{
            role: "user",
            at: Date.now() - 4 * 60_000,
            text: Array.from({ length: 22 }, (_, i) => `Line ${i + 1}: the pricing page lost ${120 - i * 3} sessions against the same week last month, all mobile.`).join("\n"),
          }}
        />
        <TranscriptRow
          msg={{
            role: "assistant",
            at: Date.now() - 3 * 60_000,
            text: "Sessions are flat; the mix moved.\n\nMobile organic to the pricing page is down **12%** since the 4th, and that is the whole of the drop. Desktop is up slightly. The tag was redeployed the same week, so before calling it demand I would check the mobile hit count in the raw events.",
          }}
        />
      </div>
    ),
  },
  {
    id: "memory-recall-freshness",
    state: "a state seen this week · a state past its shelf life · a target",
    group: "AgentChat",
    title: "What a turn remembered, and how old it is",
    note: "The recall row, opened. A state outside Duct (a campaign's status, a budget) says when it was last seen; past its shelf life it adds \"may have changed\", in words and not in colour alone, because the agent was told the same thing and must re-read it before calling it current. A target carries no date: it cannot drift under us. What to check: the date never wraps away from its entry, the caveat reads as a caveat and not an error, and the short id stays last before Forget.",
    render: () => (
      <div className="max-w-xl">
        <MemoryRecall
          open
          memories={[
            { id: "m_1a2b3c4d", memory_id: "preview-1", kind: "status", title: "Brand max CPC is $2.10", seen_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), freshness: "current" },
            { id: "m_5e6f7a8b", memory_id: "preview-2", kind: "status", title: "Brand campaign is enabled", seen_at: new Date(Date.now() - 44 * 86_400_000).toISOString(), freshness: "verify" },
            { id: "m_9c0d1e2f", memory_id: "preview-3", kind: "goal", title: "Target CPA $45" },
          ]}
        />
      </div>
    ),
  },
  {
    id: "chat-reply",
    state: "the question · what was read, folded · an answered question · what was kept · the answer · a change to approve",
    group: "AgentChat",
    title: "A reply, whole",
    note: "One reply drawn the way the chat draws a thread (TranscriptRows), which is the thing to judge rather than any one row. One text edge: the reply, the reasoning, both cards and every line's label start at the same x, 1.5rem in, with icons in the gutter. One gap, 1rem, between every block. Sentences and cards stop at 28rem, about 68 characters. Two sizes, 14 and 12. Seven rows of work are one line once the answer is in: the logos, Read 4 sources, the dates once, what the check found; click it for the rows, where the first Analytics try that stopped for an account is folded into the pull that followed and the reply's reasoning is the last line. What to check: `__preview.aligned` on the labels and the prose, no line of prose over 75 characters, and nothing smaller than 12px.",
    render: () => (
      <div className="max-w-xl">
        <TranscriptRows messages={CHAT_REPLY} />
      </div>
    ),
  },
  {
    id: "chat-long-reply",
    state: "a long answer as the agent writes it today · the same findings in the reply rules' shape · a table in chat",
    group: "AgentChat",
    title: "A long answer, and the shape it should take",
    note: "The renderer's hardest case: a reply of run-in labels, nested lists and a numbered close, the shape stored answers already have. Space does the grouping: a label sits close to its list and far from the section above, so the eye finds the sections before it reads a word. A paragraph that is only bold is a label and gets a heading's space. The second is the same findings written to the reply rules (answer first in bold, one idea a section, under 150 words); the third is a table, where a chat draws one: one rounded box with a header band, rules between rows, a column aligned right (`---:`) in the numeric face, and a key name in amber. The scene sits on the chat's own surface (`.chat-surface`), lifted grey in dark. What to check: the gap above a label is at least twice the gap below it, no prose line runs past 75 characters, the figures line up on the right, and nothing is under 12px.",
    render: () => (
      <div className="chat-surface grid max-w-xl gap-10 rounded-xl p-4">
        <TranscriptRow msg={{ role: "assistant", text: LONG_REPLY_TODAY, at: Date.now() - 3 * 60_000 }} />
        <TranscriptRow msg={{ role: "assistant", text: LONG_REPLY_TARGET, at: Date.now() - 60_000 }} />
        <TranscriptRow msg={{ role: "assistant", text: REPLY_TABLE, at: Date.now() - 30_000 }} />
      </div>
    ),
  },
  {
    id: "work-burst",
    state: "live · settled, folded · opened · a burst that read no source · one with a failure · a single row",
    group: "AgentChat",
    title: "A burst of work: rows while it happens, one line after",
    note: "The same six rows three ways. Live, every row shows with its own window, because that is what is happening. Settled, they are one line. Opened, the rows come back without their dates (the line above said them once) and the reasoning joins them. A burst that read no connector (a content run reading the brand, the topic bank, the web) leads with how many steps and names the first three. A failure stays on the folded line as a count, so folding never hides that something went wrong. One row is never folded: it is already one line.",
    render: () => (
      <div className="max-w-xl">
        <WorkBurst entries={REPLY_PULLS.filter((a) => a.id !== "cr-ga-wait")} settled={false} />
        <WorkBurst entries={REPLY_PULLS.filter((a) => a.id !== "cr-ga-wait")} settled />
        <WorkBurst
          entries={REPLY_PULLS.filter((a) => a.id !== "cr-ga-wait")}
          settled
          defaultOpen
          reasoning={{ text: REASONING, startedAt: 1000, endedAt: 7000 }}
        />
        <WorkBurst entries={CONTENT_BURST} settled />
        <WorkBurst entries={FAILED_BURST} settled />
        <WorkBurst entries={[REPLY_PULLS[0]]} settled />
      </div>
    ),
  },
  {
    id: "brief-writing",
    state: "an HTML brief part-way through · before its first heading has closed",
    group: "InsightsWorkspace",
    title: "The brief, being written",
    note: "An HTML brief while it streams. The pane used to print the markup as it arrived, a screen of `<div class=…>` where the document was about to be. It now says what is readable: the brief's own title once its heading has closed, the section the agent is on, and the page's shape in skeleton, so the finished brief swaps texture for words. Only closed headings count: the second one has none yet, and shows a skeleton line where the title will be rather than half a sentence. A markdown brief still streams as itself.",
    render: () => (
      <div className="grid max-w-xl gap-6">
        <div className="bg-card"><BriefWriting html={BRIEF_SO_FAR} className="px-6 py-5" /></div>
        <div className="bg-card"><BriefWriting html={'<!doctype html><html><head><style>.kpi{display:grid}</style></head><body><h1>Signups are do'} className="px-6 py-5" /></div>
      </div>
    ),
  },
  {
    id: "activity-rows",
    state: "the context notice · pulls · a search · a page · a sub-agent · memory · sources · a document · a site read · a TikTok search, and one skipped · a publish declined · a publish",
    group: "AgentChat",
    title: "What the agent did, in the transcript",
    note: "One row per tool call, where it happened, each a TranscriptLine: the mark in the gutter, the label on the text edge, one line until you click. This is the plain list; in a chat the rows show while the agent works and fold to one line once the answer is in (scene work-burst). A run used to show none of this, so the reader got ninety seconds of Working and then a brief citing a source they never saw it open. Every row here is built by lib/toolActivity from recorded tool traffic, the same path a reopened thread takes.",
    render: () => (
      <div className="max-w-xl">
        <ActivityGroup activities={ACTIVITIES} />
      </div>
    ),
  },
  {
    id: "activity-rows-open",
    state: "expanded, including a failure with its way out",
    group: "AgentChat",
    title: "An activity row, opened",
    note: "What each kind has behind the chevron: the window and the row count for a pull, the sources as favicon chips for a search, the URL for a page, the brief and the answer for a sub-agent. A failed pull carries the provider's own sentence — not the model's paraphrase — and, when reconnecting is what fixes it, the link there.",
    render: () => (
      <div className="max-w-xl space-y-1">
        {ACTIVITIES.map((a) => (
          <ActivityRow key={a.id} activity={a} defaultOpen />
        ))}
      </div>
    ),
  },
  {
    id: "activity-running",
    state: "mid-call",
    group: "AgentChat",
    title: "A tool call in flight",
    note: "The running half of a card. The backend emits one event when a tool starts and another when it returns, both under the same id, and the row updates in place — so a slow pull says which source it is waiting on rather than leaving the working line to say \"Working\".",
    render: () => (
      <div className="max-w-xl">
        <ActivityGroup
          activities={[
            { id: "r1", kind: "data", status: "running", title: "ga4_landing_pages", source: "ga4", meta: { date_from: "2026-08-20", date_to: "2026-09-17" } },
            { id: "r2", kind: "web_search", status: "running", title: "duct competitors pricing 2026", meta: {} },
          ]}
        />
      </div>
    ),
  },
  {
    id: "activity-helpers",
    state: "two helpers reading side by side",
    group: "AgentChat",
    title: "Helpers the agent brought in",
    note: "Spawn: the agent names a helper, writes its task and picks what it may read. Each helper is one row; its own tool calls sit under it, indented, while it works. One is still reading, the other has reported back with a short summary.",
    render: () => (
      <div className="max-w-xl">
        <ActivityGroup
          activities={[
            {
              id: "s1", kind: "subagent", tool: "Spawn", status: "running", title: "Google Ads reader",
              meta: { brief: "Read Google Ads spend and trials for November, by campaign.", capabilities: ["read_data"] },
              children: [
                { id: "s1a", kind: "data", status: "success", title: "google_ads_campaigns", source: "google_ads", meta: { date_from: "2026-11-01", date_to: "2026-11-30" } },
                { id: "s1b", kind: "data", status: "running", title: "google_ads_search_terms", source: "google_ads", meta: { date_from: "2026-11-01", date_to: "2026-11-30" } },
              ],
            },
            {
              id: "s2", kind: "subagent", tool: "Spawn", status: "success", title: "Search Console reader",
              meta: { summary: "Brand queries held at 2,140 clicks; non-brand fell 12% after Nov 14." },
              children: [
                { id: "s2a", kind: "data", status: "success", title: "gsc_queries", source: "gsc", meta: { date_from: "2026-11-01", date_to: "2026-11-30" } },
              ],
            },
          ]}
        />
      </div>
    ),
  },
  {
    id: "activity-images",
    state: "two images the agent drew",
    group: "AgentChat",
    title: "An image the agent made",
    note: "The content agent draws images and renders slides; both come back through the same allowlist as a picture rather than a sentence about a picture, and clicking one opens the app's lightbox. The pictures here are the app's own mosaics, so the scene needs no backend and no generated asset in the repository.",
    render: () => (
      <div className="max-w-xl">
        <ActivityGroup
          defaultOpen
          activities={[
            { id: "i1", kind: "image", status: "success", title: "A kestrel over a harvested field, low sun", meta: { images: ["/art/mosaic/fons.webp", "/art/mosaic/otium.webp"], model: "gemini-image" } },
            { id: "i2", kind: "slide", status: "success", title: "slide-3", meta: { images: ["/art/mosaic/salve.webp"], note: "Hook slide, 1080×1920" } },
          ]}
        />
      </div>
    ),
  },
  {
    id: "activity-video",
    state: "making · made · refused",
    group: "AgentChat",
    title: "A clip the agent made",
    note: "A clip takes from ten seconds to several minutes, so the running row says it is still making it rather than borrowing the image row's past tense. Done, the row carries what it cost at the right edge — a clip is dollars, not tokens — and the chevron opens the clip itself with its length and model. Refused, the provider's own sentence sits under it, the same as any other tool.",
    render: () => (
      <div className="max-w-xl">
        <ActivityGroup
          defaultOpen
          activities={[
            { id: "v1", kind: "video", status: "running", title: "A kettle comes to the boil on a stone counter, slow push-in, morning light", meta: {} },
            { id: "v2", kind: "video", status: "success", title: "Steam curls off a mug held in two hands, handheld, eye level", meta: { videos: [CLIP], model: "gemini-omni-1.2-flash", duration_seconds: 8, cost_usd: 0.4 } },
            { id: "v3", kind: "video", status: "error", title: "A founder speaks to camera in a sunlit studio", meta: {}, error: "This model won't animate a first frame that shows a realistic person." },
          ]}
        />
      </div>
    ),
  },
  {
    id: "slide-design",
    state: "a designed cover · a text card · a designed brief",
    group: "PostViewport",
    title: "Design slides beside a template slide",
    note: "kind \"design\" is the agent's own HTML and CSS on the 1080×1920 canvas, with a designer's freedom: SVG gradients, grain and shapes, a dozen display and text fonts, any layout, kept to the safe zone and phone-legible type. Cleaned when stored, its ids and styles scoped to its own slide, drawn in a frame that runs no scripts, and rendered for the agent to look at before it shows you. The middle slide is a template card, with a typed \\n now read as the line break it meant.",
    render: () => <DesignSlideScene />,
  },
  {
    id: "post-before-the-draft",
    state: "waiting on the topic question · drafting",
    group: "PostViewport",
    title: "The pane before any draft",
    note: "A new post nobody named opens on one question in the chat. Until it is answered nothing is being written, so the pane says what it waits on; once the writing starts the same box shows the spinner and its hints, and nothing moves.",
    render: () => (
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="h-96 overflow-hidden rounded-xl border border-border"><PostViewport payload={null} channel="linkedin" asking /></div>
        <div className="h-96 overflow-hidden rounded-xl border border-border"><PostViewport payload={null} channel="linkedin" /></div>
      </div>
    ),
  },
  {
    id: "post-progress",
    state: "mid-build, an earlier cover version · every slide ready",
    group: "PostViewport",
    title: "Where a post stands, and its earlier versions",
    note: "Under the slides: how many are ready and which needs a picture next, or, once none does, that the post is ready, with Publish beside it. A slide with earlier versions steps back through them in the carousel; nothing changes until Use this version, and the version it replaces is kept. Looks good appears only while the agent waits on that slide before making the next. The Review tab beside Post holds the review, its score on the tab; Review first opens it and says the review is under way until the score lands.",
    render: () => (
      <div className="grid gap-6 lg:grid-cols-2">
        <PostProgressScene />
        <PostProgressScene ready />
      </div>
    ),
  },
  {
    id: "post-template",
    state: "every kind of slide, the last one's picture not made yet",
    group: "PostViewport",
    title: "A carousel post drawn by its template",
    note: "A post made since carousels moved onto the template is drawn by it, in the stage player: 9:16 for TikTok and most platforms, 4:5 for Instagram, switched in the slide header. A post made before keeps the old engine's carousel (scene post-progress). Page through: a hook caption, a before and after with its marks, a collage, a statement whose typed \\n is a line break, and a pill caption whose picture is not made yet, which shows what it will be. No word is under 44 px or in the bottom band TikTok covers.",
    render: () => <TemplatePostScene />,
  },
  {
    id: "post-video",
    state: "no clip · one take · three takes, an older one publishing · a take the post has words for",
    group: "PostViewport",
    title: "A video post's clip and its takes",
    note: "What a video post shows where a slideshow shows its slides. Before the first clip, an empty state that says what to do. With takes, the player shows one and the strip under it switches between them; watching a take and choosing it are two separate acts, so comparing never changes what publishes. The tick marks the take that goes out. The last is a post with a hook and a save line: Text on screen shows the take with them over it, and Save with the words on it records the two as one video and makes it the take that publishes (it needs a backend, so here it fails with a sentence).",
    render: () => <PostVideoScene />,
  },
  {
    id: "brief-loading",
    state: "a document on its way in",
    group: "InsightsWorkspace",
    title: "The brief, loading",
    note: "A reopened thread while its document list or the brief's versions are still in flight. Used to flash \"Nothing written yet\" for the half-second before the brief arrived; now it holds the pane's own shape in the shimmer every wait shares (ui/skeleton, styles/skeleton.css). Reduced motion keeps the blocks and drops the sweep.",
    render: () => (
      <div className="h-[26rem] max-w-3xl overflow-hidden rounded-xl border border-border">
        <BriefPane loading />
      </div>
    ),
  },
  {
    id: "brief-designed-report",
    state: "a report the agent built · pins live",
    group: "InsightsWorkspace",
    title: "A report the agent built for one question",
    note: "Priya asked when to stop Google Ads; no shipped report answers that, so the agent named four sections of Duct's own blocks and filled them (BuildReport). Duct built the layout and the schema; the data is the backend's fixture (lib/__fixtures__/designed-report.json), the same file both validators are tested on. Check: the verdict leads, the Change column is worked out by the app from cost and previous, and Comment drops a pin on any section that goes to the agent with the report's id, so it can revise this report.",
    render: () => <DesignedReportScene />,
  },
  {
    id: "brief-designed-report-scheduled",
    state: "a report the agent built · refreshing weekly",
    group: "InsightsWorkspace",
    title: "The same report, set to refresh every Monday",
    note: "After Refresh weekly: the bar says when the next numbers come, in the reader's language, and Manage goes to the Scheduled page, the one place a schedule is paused or deleted. Each Monday the agent fills the same four sections (the bar before it is set says only “Fresh numbers every Monday”: the sections staying put is what the reader assumes, and the longer line wrapped at 390px) for a window as long as this one and stores version 2, 3 and on; a run that does not fit stores nothing. Check: the bar is one line at 390px and never pushes the verdict below the fold.",
    render: () => <DesignedReportScene schedule={{ id: "s6", job: "insights.refresh_report", weekday: 0, at_time: "09:00", enabled: true }} topModel="" />,
  },
  {
    id: "brief-designed-report-best-model",
    state: "refreshing weekly · written by the best model",
    group: "InsightsWorkspace",
    title: "The weekly refresh, written by the best model",
    note: "Issue 811. Once the refresh is set and a key reaches a vendor's top model, the bar offers Best model: each Monday's analysis on Claude Fable 5.2 instead of Heavy, at a higher price, which the tooltip says. While it is on, the line names the model, so the cost is never a surprise. With no such key (an xAI key alone) the switch is not there. Flip it: here the save fails without a backend and the switch goes back, which is what a failed save does in the app. Check: at 390px the switch and Manage wrap under the line, never over the verdict.",
    render: () => (
      <DesignedReportScene
        schedule={{ id: "s7", job: "insights.refresh_report", weekday: 0, at_time: "09:00", enabled: true, config: { report: "g1", best_model: true } }}
        topModel="Claude Fable 5.2"
      />
    ),
  },
  {
    id: "designed-report-story",
    state: "a report of sections · story shape",
    group: "InsightsWorkspace",
    title: "A designed report in the story shape",
    note: "The floor a model that cannot write a good page uses (issue 791): the verdict of 12 words set as the headline, a line whose event is marked and whose stretch after it is the one orange part, a ranking with one bar highlighted, findings and steps folded after three behind “See N more”, and what could not be checked folded behind its count. Signal tags are a word, a colour and a shape, the word in ink. Check: the fold button is 44pt tall below 56rem, and the old fixture above still draws every item (no fold in its layout).",
    render: () => <StoredReportScene row={STORY_ROW} />,
  },
  {
    id: "designed-report-extended-blocks",
    state: "multi-series chart · funnel · comparison · category bar · 45-day tracker",
    group: "InsightsWorkspace",
    title: "Extended report blocks: Multi-series Chart, Funnel, Comparison, CategoryBar & Tracker",
    note: "Covers every analytical block added on feat/genui-report-hardening rendered through StoredArtifactRun and ArtifactView: multi-series Chart with event mark and dash patterns, Funnel with long stage name and highlight, Comparison cards/rows, CategoryBar with muted non-highlighted segments, and a 45-day Tracker (the schema max) checked at 390px.",
    render: () => <StoredReportScene row={EXTENDED_BLOCKS_ROW} />,
  },
  {
    id: "pins-on-a-page",
    state: "a designed page in its sealed frame",
    group: "Comment pins",
    title: "Comment pins on a page the agent wrote",
    note: "Press Comment, then click a spot or drag over an area of the page. The page is in a sealed frame, so the comment carries where it was dropped and not the words; on a built-in report (Comment pins) an area also carries the words under it, shown in the popover.",
    render: () => <PinnedPageScene />,
  },
  {
    id: "designed-report-page",
    state: "a report written as a page",
    group: "InsightsWorkspace",
    title: "A report the agent wrote as a page",
    note: "A report the person asked to have designed (issue 791); any other is Duct's own blocks. A static artifact the agent wrote with the report and ui-ux skills, drawn in the own-block sandbox at the height the page reports, its colours from the host so it follows light and dark. Every figure on it comes from the run (Data tab), so a weekly refresh redraws the same page. Check: no inner scrollbar, no white canvas in dark, and a page that fails shows its verdict and one line instead of a blank box.",
    render: () => <StoredReportScene row={PAGE_ROW} />,
  },
  {
    id: "designed-report-app",
    state: "an app the agent built",
    group: "InsightsWorkspace",
    title: "An app the agent built: a keyword explorer",
    note: "When the person will explore rather than read one answer (issue 795): the agent wrote React source (App.jsx and Bars.jsx) and a run of Solo's 30 search terms; the app compiles it here with Sucrase and runs it in the own-block sandbox with the React runtime written into the page, so it loads nothing. Its state is its own: the band filter, the search box and the sort change the table and the chart together. Every figure is the run's (Data tab), so a weekly refresh redraws the same app. Check: DM Sans in the frame, light and dark from the host, 44pt controls, the table scrolls in its own box at 390, and a build that fails shows the verdict and one line.",
    render: () => <StoredReportScene row={APP_ROW} />,
  },
  {
    id: "designed-report-app-combobox",
    state: "interactive Combobox (multi + single), CategoryBar and Tracker in duct/ui",
    group: "InsightsWorkspace",
    title: "A React app using Combobox, CategoryBar and Tracker",
    note: "Exercises Combobox (single & multi-select, filter search, clear control) from duct/ui and CategoryBar + Tracker from duct/blocks inside the sandboxed React app iframe compiled via Sucrase.",
    render: () => <StoredReportScene row={COMBOBOX_APP_ROW} />,
  },
  {
    id: "designed-report-app-media",
    state: "useAsset + Diagram + BrandFontsContext in sandboxed React app",
    group: "InsightsWorkspace",
    title: "React app with useAsset, Diagram, and custom brand fonts",
    note: "Verifies binary ArrayBuffer hydration into same-origin blob: URLs via duct/host useAsset, host-rendered Mermaid Diagram blocks, and Playfair Display heading typography injected via frameFont.",
    render: () => <MediaAppScene />,
  },
  {
    id: "designed-report-app-host",
    state: "an app that calls its host: live numbers and saved scenarios",
    group: "InsightsWorkspace",
    title: "An app that reads live numbers and keeps its scenarios",
    note: "A budget planner the agent could build: it declares fetch_data (campaign_performance) and storage in its manifest, listed with its reasons under Access, and it asks Duct for both through duct/host (MCP Apps tools/call over postMessage, held to the manifest and the limits by lib/appHost.js). Here the host is faked: this month's spend arrives after a moment, and two saved scenarios load from storage. Change a budget, name it and save: the list keeps it while the scene is open. Check: Access, the live line filling in, Load and Delete with names, 44pt controls, 390 and dark.",
    render: () => <AppHostScene />,
  },
  {
    id: "designed-report-app-consent",
    state: "an app asks to use the person's own MCP server",
    group: "InsightsWorkspace",
    title: "An app asks to use your own connection",
    note: "An app that declares mcp/openseo/keyword_volume: its first call is refused with needs_consent, and the host (host/AppAccess.jsx), not the app, asks with the app’s reason in a card at the bottom of the window. Allow sends the call again and the frame fills in. Access lists everything it uses, with a switch for each read; changes say they ask every time. The answers are this person’s, for this app and tool (GET and PUT /api/user/apps/{id}/grants); here they live in memory. Check: the card is outside the frame and under the app that asks, the frame waits rather than failing, and Don’t allow is not asked again.",
    render: () => <AppConsentScene />,
  },
  {
    id: "share-sheet",
    state: "sample numbers, ready to publish",
    group: "Share",
    title: "Share a report by a public link",
    note: "The sheet a frame's Share button opens on the canvas (components/share/ShareSheet.jsx, issue 838). It opens by making the sample: one model call on the sharer's key, a moment here. Left: the exact copy the link will show, drawn by the component the public page uses, and the card it unfurls into. Right: sample numbers (the default) or real ones, then Publish. Choose real numbers and Publish asks a second time. Publish shows the address, Copy and the counts; Turn off asks first. Check: one filled button, the preview scrolls on its own, 390 stacks the preview over the choice, dark.",
    render: () => <ShareSheetScene />,
  },
  {
    id: "share-sheet-blocked",
    state: "a real name is still in the sample",
    group: "Share",
    title: "Share · a real name is left",
    note: "The backend's check found a name the model did not swap and a figure typed into the page (service/shares.py `check`). Publish is off until both are settled. “Change it to …” replaces the name everywhere in the copy and checks again; a figure may only happen to match, so the sharer can say it is not theirs. Either press clears both here: the fake answers with a clean draft. Check: each warning names the word and where it is, and settling it is one press.",
    render: () => <ShareSheetScene leaks={SHARE_LEAKS} />,
  },
  {
    id: "share-sheet-live",
    state: "the link is on, a week later",
    group: "Share",
    title: "Share · your link is on",
    note: "Opening Share on a report that already has a link: the address, Copy, how many opened it and how many pressed “Run this with your project” (counts only, never who), See the page, and Turn off, which asks first because the address never comes back. No preview: the page is one click away.",
    render: () => <ShareSheetScene current={SHARE_LIVE} />,
  },
  {
    id: "shared-report",
    state: "a public link, signed out",
    group: "Share",
    title: "A shared report, opened by a stranger",
    note: "The page behind /r/<token> (components/share/SharedReport.jsx): no account, no app shell. The report is the designed-report fixture, drawn by StoredArtifactRun from a row with no id, so an app in it has nothing to call. “Sample numbers” is said once, above the report. One action, twice: Run this with your project, which never says sign up. The footer names the tools it reads, Made with Duct, and Report this page (a note to the operator; the page stays up). Check: the header button stays in reach while scrolling, 390, dark.",
    render: () => <SharedReportScene />,
  },
  {
    id: "shared-report-gone",
    state: "the link is off, or never existed",
    group: "Share",
    title: "A shared link that is gone",
    note: "One screen for a link turned off, taken down or mistyped: the address says nothing about what it used to hold. The way on is the free site check.",
    render: () => <SharedReportScene gone />,
  },
  {
    id: "qa-artifact",
    state: "the row the QA agent hands in · the designed-report fixture by hand",
    group: "InsightsWorkspace",
    title: "One document from a QA run, whole",
    note: "What the QA agent photographs after a conversation (make qa, scripts/shots/board.mjs): each report and brief the run left, drawn by the pane's own header and BriefPane, so a report goes through StoredArtifactRun and ArtifactView, an HTML brief through the sealed frame and Markdown through MarkdownView. The camera sets window.__qaArtifact to the stored row and shoots 390, 820 and 1440 wide, and 1440 dark; here it shows the designed-report fixture. Unlike the pane in the app it has no height of its own: the document runs to its end so one picture holds it. No comment pins, which need a live session.",
    render: () => <QaArtifactScene />,
  },
  {
    id: "canvas-desk",
    state: "five frames of four kinds, on the desk",
    group: "Canvas",
    title: "The canvas desk: pan, zoom and arrange a session's frames",
    note: "The right pane of /canvas on a computer or tablet (issue 794). Every frame the session made sits on one desk, packed in the order it made them (the plan first) into a block the shape of the desk, and a new one lands in free space beside the last. The title bar shrinks with the zoom to a readable floor, holds a Comment button, and shows a cut title whole on hover. Drag the empty desk or scroll to move; pinch, Ctrl or ⌘ and scroll, the toolbar or the keys (+, −, 0, 1) to zoom; the hand tool or a held Space pans over frames. A frame moves by its title bar, and its place is kept for this conversation, in the browser and on the conversation for other devices (see canvas-desk-elsewhere): move one, reload, it is still there. Double-click a title bar, or pick it under Frames, to zoom to it; its corner button opens it alone with “Back to desk”. Comment pins on the report land on the part they name at any zoom. A pan stops with 40% of the box still showing frames, and once they are left behind (zoomed far out, or mostly off screen) “Back to your frames” appears above the toolbar. A frame that holds a page (a report, an app, a PDF) hands the wheel and a pinch to the desk until it is clicked; clicked, it is ringed and takes the pointer until the empty desk is clicked or Escape. Below 768px of window the board is the phone's column instead. Check: a pin dropped at 50% sits on its block at 100%, and the toolbar is whole at 820.",
    render: () => <CanvasDeskScene />,
  },
  {
    id: "canvas-desk-elsewhere",
    state: "opened on another device",
    group: "Canvas",
    title: "The same arrangement on every device",
    note: "Where the frames sit is kept on the conversation as well as in the browser (issue 812), so a second computer opens the board as it was arranged. Positions only: the zoom and pan stay with the screen they were set on. The browser's copy draws the first paint; the conversation's replaces it when it was arranged later, and a fresh device sends nothing until it has read the conversation's, so its automatic pack never overwrites a real arrangement. Check: move frames in the canvas-desk scene, open this one, and they sit the same way.",
    render: () => <CanvasDeskElsewhereScene />,
  },
  {
    id: "canvas-board",
    state: "a report and a brief",
    group: "Canvas",
    title: "The canvas board: everything a session wrote",
    note: "The board with a report and a brief. On the desk a report is drawn at its full height under comment pins: press Comment in the toolbar, click a part, and the reply lands on the pin (canned here). A Markdown brief is clipped to one screen with “Read all of it”, which opens it alone over the desk. The clock control opens the workspace’s own document view: versions, download, the weekly refresh. At 390 this is the phone's column: newest first, with a row of chips to jump between frames. Check: no frame scrolls inside except an HTML brief, and a pin’s popover is not cut by the frame’s edge.",
    render: () => <CanvasBoardScene />,
  },
  {
    id: "canvas-comments",
    state: "a board of six · one thread on two frames",
    group: "Canvas",
    title: "Comment anywhere on the canvas",
    note: "Press Comment in the toolbar (or C), then point: a frame, an empty spot, or a drag over several. While the comment is being written, a press on another frame adds it, and each can be left out again. Frames picked first with Shift on their title bars are commented on together, and a frame’s own Comment button opens on that frame. On one part of a report it is the report’s own pin, with the words it landed on. Duct is told which frames it is on and which are nearest on each side. What a comment on an empty spot asks for lands on that spot. Escape closes the card, then the tool. The answers here are canned. Check: the card is whole at every edge of the desk, and reads at the same size at any zoom.",
    render: () => <CanvasCommentsScene />,
  },
  {
    id: "canvas-frame-links",
    state: "a reply that names two frames · a board of six",
    group: "Canvas",
    title: "From a word in the chat to its frame",
    note: "Asked where a figure came from, Duct links the frame it was decided in. Press the name and the board moves there, the frame in front, its top at a size it reads at, ringed for a moment. A folded board unfolds and on a phone the canvas tab opens. The link holds the frame's id, so it still works after a revision. The same thread with no board beside it (Insights) shows the name alone, and copying the reply copies the title. Check: press the first link, then the second, then drag away and press the second again.",
    render: () => <CanvasFrameLinksScene />,
  },
  {
    id: "canvas-board-family",
    state: "a job’s frames, each beside the one it builds on",
    group: "Canvas",
    title: "A board that shows what came from what",
    note: "Issue 812. BuildReport names the frames a report rests on (builds_on), and the list gives each frame its own (GET /api/user/artifacts with a conversation). A frame lands beside the first one it builds on, the automatic arrangement keeps a family together, and one thin line runs from each to what came of it, with a dot at the newer end. The line is under the frames, as thin at 20% as at 100%, and follows a frame while it is dragged. A screen reader hears “Builds on …” on the frame. Press the button: the budget lands beside the report it rests on, with two lines into it. Check: “Is the invoice template worth more work?” has no line, and no line crosses the two frames it joins.",
    render: () => <CanvasFamilyScene />,
  },
  {
    id: "canvas-board-writing",
    state: "a brief arriving",
    group: "Canvas",
    title: "The canvas while a brief is being written",
    note: "The live brief is a frame marked “being written”, beside the documents already stored (above them in the phone column). When its closing tag lands it becomes a stored frame in the same place.",
    render: () => <CanvasBoardScene docs={CANVAS_DOCS.slice(0, 1)} writing={"---\ntitle: Why trials fell in November\n---\n" + BRIEF_MARKDOWN.slice(0, 600)} />,
  },
  {
    id: "canvas-board-pieces",
    state: "a landing page, a deck and a phone screen beside a report",
    group: "Canvas",
    title: "Designed pieces, each at the size it was designed for",
    note: "A page the agent designed rather than an analysis (meta.artboard, lib/artboards.js): the landing page is 1280 wide, each slide 1280 by 720, the phone screen 390, and a report keeps its column. Edge to edge, with no report margin and no verdict. Check: no scrollbar inside a frame, no empty band under a piece, and in the phone's column and the focused view each is whole and scaled down, never reflowed.",
    render: () => <CanvasBoardScene docs={PIECE_DOCS} loadFrame={loadPiece} conversationId="preview-pieces" tall />,
  },
  {
    id: "designed-piece",
    state: "a landing page the agent designed, outside the board",
    group: "InsightsWorkspace",
    title: "A designed piece in a pane",
    note: "The same landing page where there is less room than its 1280: drawn whole and scaled, as the library and a card show it.",
    render: () => <StoredReportScene row={DESIGNED_PIECE.row} />,
  },
  {
    id: "doc-editor",
    state: "beside its chat, with a comment",
    group: "InsightsWorkspace",
    title: "A document edited where it is read",
    note: "Click and type: no edit mode, no Save. It saves itself after a pause and the strip says so; saves in one sitting are one version. The bar adds things where the cursor is (at the end if it was never in the text). Picking words shows bold, italic, link and Comment; a comment goes to Duct with the words, and its mark follows them. Check: opening the page saves nothing, the diagram is drawn, the bar stays in view while the document scrolls, and at 390px its labels go and it fits.",
    render: () => <DocEditorScene />,
  },
  {
    id: "doc-editor-newer",
    state: "Duct wrote a version while you typed",
    group: "InsightsWorkspace",
    title: "Two people on one document",
    note: "Type, then wait: the first save meets a newer version. Nothing is overwritten; the person keeps theirs on top or takes the newer one.",
    render: () => <DocEditorScene beaten />,
  },
  {
    id: "doc-editor-documents",
    state: "opened from Documents · text the editor cannot show",
    group: "InsightsWorkspace",
    title: "A document in Documents",
    note: "No chat beside it, so no comments: Ask Duct starts one with the document open, and picked words can be remembered. Below, markup the editor would lose is read as it is and edited as text.",
    render: () => (
      <div className="flex flex-col gap-6">
        <DocEditorScene documents />
        <DocEditorScene broken />
      </div>
    ),
  },
  {
    id: "designed-piece-deck",
    state: "a deck the agent designed, in a pane",
    group: "InsightsWorkspace",
    title: "A deck, and what it leaves as",
    note: "The download menu on a deck: a web page as one file, and print or PDF, where each slide is a sheet of its own size (1280 by 720).",
    render: () => <StoredReportScene row={PIECE_ROWS.find((row) => row.meta.artboard === "slides")} />,
  },
  ...Object.entries({
    page: "a landing page, cut into slices of its own size",
    deck: "a deck, as contact sheets",
    phone: "a phone's screens",
    app: "an app, on its opening screen, with its charts drawn",
    hard: "a page that arrives late and runs past one look",
    broken: "a page whose script fails",
  }).map(([piece, state]) => ({
    id: `designed-piece-look-${piece}`,
    state,
    group: "InsightsWorkspace",
    title: "What the agent sees of a piece it designed",
    note: "Once a designed piece is stored, this browser photographs it and the agent is handed these pictures before it says it is done (lib/pieceCamera.js). Nobody else sees them. Check: everything that fades in or waits for a scroll is there, the type is the piece’s own, and a page that failed says why.",
    render: () => <PieceLookScene piece={piece} />,
  })),
  {
    id: "designed-report-tables",
    state: "a report with a table",
    group: "InsightsWorkspace",
    title: "A report’s tables, as CSV",
    note: "The download menu on a report with a table: each table is a CSV with the numbers the run holds, not the rounded ones on screen, and a cell that would be a formula in a spreadsheet is kept as text.",
    render: () => <StoredReportScene row={{ ...DESIGNED_ROW, version: 2 }} />,
  },
  {
    id: "canvas-board-draft-page",
    state: "a report being written as a page",
    group: "Canvas",
    title: "The canvas while a report is written",
    note: "BuildReport's arguments as they stream (lib/reportDraft.js): the frame lands once the title and verdict exist, the verdict in the report's headline style, then the page as far as it is written, static (no script runs until it is stored), in a frame that allows none. Check: the frame is a run's width, nothing in it moves while the page grows, and the status line is one line.",
    render: () => <CanvasBoardScene docs={CANVAS_DOCS.slice(1)} draft={draftAt(4)} conversationId="preview-draft-page" />,
  },
  {
    id: "canvas-board-draft-app",
    state: "an app being built, its figures arrived",
    group: "Canvas",
    title: "The canvas while an app is built",
    note: "An app's frame shows the figures its run holds so far (a number at the top or one level in, a list's row count) over the shape of its first screen. Its source is compiled once stored, never half-written. Check: the figures wrap to two columns in a narrow frame, and the skeleton keeps the stored app's opening height.",
    render: () => <CanvasBoardScene docs={CANVAS_DOCS.slice(1)} draft={APP_DRAFT} conversationId="preview-draft-app" />,
  },
  {
    id: "canvas-board-draft-fixing",
    state: "a report refused, being fixed",
    group: "Canvas",
    title: "The canvas while a refused report is fixed",
    note: "BuildReport refused the page: the frame keeps what it showed and says, in one line, how many lines the agent is fixing. The repair's edits are applied to the same frame once they are whole.",
    render: () => <CanvasBoardScene docs={CANVAS_DOCS.slice(1)} draft={draftAt(7)} conversationId="preview-draft-fixing" />,
  },
  {
    id: "canvas-board-draft-stream",
    state: "a report streamed, refused, repaired and stored, on a loop",
    group: "Canvas",
    title: "A report forming on the canvas, start to finish",
    note: "The fixture stream replayed, a frame every 1.4 s: the frame lands at its verdict, the page grows, it is refused (Fixing 2 lines), repaired, and the stored report takes its place on the desk. Check: the stored report lands where the draft stood.",
    render: () => <CanvasDraftStreamScene />,
  },
  {
    id: "canvas-board-plan",
    state: "a plan waiting for an answer, above a report and a brief",
    group: "Canvas",
    title: "The canvas with a content plan on it",
    note: "The content planner skill's plan, in Content Studio's own plan pane: Accept, Modify and Reject sit under its name, and nothing is saved until Accept. It is first whatever else the session wrote, because it waits on the person, and the desk brings it into view when it lands. Accept and Reject fail here (no backend), which shows the error line. Check: the bar is whole at 390px, the days scroll inside the frame, and the next frame is reachable under it.",
    render: () => <CanvasBoardScene planStatus="proposed" />,
  },
  {
    id: "canvas-board-posts",
    state: "a LinkedIn post and a carousel mid-build, above a report",
    group: "Canvas",
    title: "The canvas with posts on it",
    note: "What the post writer and visuals skills put up, in Content Studio's own post pane: Save keeps the draft, Publish opens the same dialog, and the words are edited in place. On the desk they follow the plan in the order they were written; in the phone column, newest first under it. Check: the header's buttons are whole at 390px, the post scrolls inside its frame, and the next frame is reachable under it.",
    render: () => (
      <CanvasBoardScene
        docs={CANVAS_DOCS.slice(0, 1)}
        posts={[{ ...LINKEDIN_POST, status: "pending" }, { ...previewPost([...DESIGN_SLIDES, OWED_SLIDE]), id: "canvas-carousel", status: "pending" }]}
      />
    ),
  },
  {
    id: "canvas-board-media",
    state: "a picture and a clip, then both inside a report, then one in a brief",
    group: "Canvas",
    title: "The canvas with pictures and clips on it",
    note: "What the visuals skill makes for no post: each stands on the desk under its name (two side by side in the phone column). Below, the same two in a report (the Media section) and one in a Markdown brief. Everything names a picture by its id, so a deleted one says so and a picture at an outside address is a link, never drawn. Check: a tall clip stops at a screen's height, the download control is reachable at 390px, and a picture opens full screen from the board and the report.",
    render: () => <CanvasMediaScene />,
  },
  {
    id: "canvas-media-hydration",
    state: "animated GIF + poster, uploaded SVG in <img>, audio, video, Mermaid fence & Diagram block, custom Brand Fonts in SealedHtmlFrame",
    group: "Canvas",
    title: "Canvas full media, SVG, Diagram, and custom Brand Font hydration",
    note: "Exercises MarkdownView, SealedHtmlFrame, and Diagram report block end-to-end with animated GIFs (reduced-motion poster toggle), SVG in <img>, WAV audio, MP4 video, host-rendered Mermaid, and custom WOFF2 brand fonts.",
    render: () => <CanvasHydrationScene />,
  },
  {
    id: "canvas-offline-recovery",
    state: "one frame cached, one failed while offline with Retry recovery",
    group: "Canvas",
    title: "Canvas offline failure card and Retry recovery",
    note: "Second frame fails on initial fetch (as when backend stops before preload finishes), showing the Retry button cleanly without crashing; clicking Retry once recovers the Markdown frame in place.",
    render: () => <CanvasOfflineRecoveryScene />,
  },
  {
    id: "canvas-frame-missing",
    state: "a frame whose file can't be found · a server fault",
    group: "Canvas",
    title: "A frame that could not be drawn says why",
    note: "The second frame fails. Its file was kept by another copy of Duct (a 404): the frame says so in everyday words and offers no Try again, because trying again cannot work. The next scene is the Retry case. Never a status code, a path or the server's own message (lib/loadError.js).",
    render: () => <CanvasBoardScene loadFrame={frameFails(FILE_MISSING)} />,
  },
  {
    id: "canvas-frame-server-fault",
    state: "a frame the server could not open just now",
    group: "Canvas",
    title: "A frame that failed for a moment offers Try again",
    note: "The second frame meets a server fault (a 5xx): it says Duct couldn't open it just now and offers Try again, which a moment later can work.",
    render: () => <CanvasBoardScene loadFrame={frameFails(SERVER_FAULT)} />,
  },
  {
    id: "canvas-board-videos",
    state: "a short cut on this computer, and cuts waiting for a yes",
    group: "Canvas",
    title: "The canvas with the person's own videos on it",
    note: "What the video editor skill made. The first is a file in the attached folder, played from there by Editor Studio's own player; nothing was uploaded. The second is a cut list Duct proposed: one line, and the way to Editor Studio, where Apply is. Check: the tall video stops at a screen's height, the button stays whole at 390px, and the line under the player says which folder the file is in.",
    render: () => <CanvasBoardScene docs={[]} videos={CANVAS_VIDEOS} openVideo={playHere} />,
  },
  {
    id: "canvas-board-videos-browser",
    state: "the same, in a browser",
    group: "Canvas",
    title: "A video on the canvas where there is no desktop app",
    note: "A browser cannot open a file in someone's folder, so the frame says where the video is and what plays it. The cut list still has its button.",
    render: () => <CanvasBoardScene docs={[]} videos={CANVAS_VIDEOS} openVideo={noPlayer} />,
  },
  {
    id: "canvas-board-files",
    state: "a CSV, a PDF, a picture, JSON and a spreadsheet nothing draws",
    group: "Canvas",
    title: "The canvas with files on it, each shown as itself",
    note: "A file the person attaches to a canvas message, or a table or picture the agent writes, is a frame of its own (kind file, lib/filePreview.js), with no report around it. A CSV is a table: the header stays put, a column of numbers is right-aligned and sorts by value, a quoted comma stays in its cell, and the first 1,000 of 2,400 rows are drawn with the count said. A PDF is the browser’s own viewer from a blob (a card where the window has none). A picture is an <img>, JSON folds, and a spreadsheet is a card with its size and a download. Comment pins land on a row of the table or on a file as a whole; the title bar downloads it. Check: the header row stays on top while the table scrolls, numbers line up on the right at 390, and the PDF shows in WebKit.",
    render: () => <CanvasBoardScene docs={FILE_DOCS} loadFrame={loadFileFrame} conversationId="preview-files" tall />,
  },
  {
    id: "canvas-board-audit",
    state: "the SEO audit as a frame, beside a brief",
    group: "Canvas",
    title: "The canvas with a site audit on it",
    note: "Issue 950. The site-audit skill stores the audit's own report for the chat, and the board draws it with the report the SEO Audit screen draws (SiteHealthReport), at a report's width and under a report's pins. Press Draft the fix on a card: that one fix goes to the canvas chat in the words the audit screen sends (the line above the board shows them), and every Draft the fix waits while the agent works. It has no Versions button: the workspace's document view cannot draw it yet. Check: the first screen of the frame is the score, the verdict and the fix cards; nothing in it scrolls sideways at 390px; and the brief beside it is still there.",
    render: () => <CanvasAuditScene />,
  },
  {
    id: "canvas-board-empty",
    state: "nothing written yet",
    group: "Canvas",
    title: "The canvas before the session writes anything",
    note: "No button, on purpose: what fills the desk is the agent making something, and the composer that asks for it is beside it. The copy, from the desk design, says what to tell Duct, what will land here and the one thing to do with it.",
    render: () => <CanvasBoardScene docs={[]} />,
  },
  {
    id: "canvas-tabs",
    state: "four sessions: working, needs you, started, blank",
    group: "Canvas",
    title: "The canvas's open sessions",
    note: "One tab per session. The active one reports itself (a spinner while it works); the others are read from the conversation list. “Needs you” is an orange dot with the words for a screen reader, on a session parked on a question or stopped on a failure. A tab not yet stored is named by the question that started it; a blank one says “New session”. Closing a tab never stops its run. Check: titles truncate, the row scrolls sideways at 390px, and the plus stays reachable.",
    render: () => <CanvasTabsScene />,
  },
  {
    id: "canvas-tabs-one",
    state: "one blank session",
    group: "Canvas",
    title: "The canvas's open sessions — just one",
    note: "A lone tab has no close button: closing it would only open a blank one in its place. The tab on screen opens onto the session below it, no rule between them.",
    render: () => <CanvasTabsScene initial={{ tabs: [{ key: "t1", conversationId: "", prompt: "" }], active: "t1" }} />,
  },
  {
    id: "canvas-start",
    state: "a blank tab · the first time",
    group: "Canvas",
    title: "A blank canvas tab: the question, what Duct could make, and your earlier canvases",
    note: "Nothing is created until Start: a tab opened and closed costs nothing on the person’s key. An example puts its question in the box. The placeholder types itself through six questions and stops for good once something is typed, or stands still under reduced motion. An earlier canvas is a picture of the kinds of thing on it, never of their content. Check: under 70rem the examples are a row below the box and nothing overlaps the headline; at 390px the box is whole.",
    render: () => (
      <div className="flex flex-col gap-6">
        <div className="@container h-[52rem] overflow-hidden rounded-xl border border-border">
          <CanvasStart recent={CANVAS_CONVERSATIONS} art={CANVAS_ART} onStart={() => {}} onOpen={() => {}} />
        </div>
        <div className="@container h-[44rem] overflow-hidden rounded-xl border border-border">
          <CanvasStart onStart={() => {}} onOpen={() => {}} />
        </div>
      </div>
    ),
  },
  {
    id: "canvas-from-content-studio",
    state: "New post pressed · a draft opened",
    group: "Canvas",
    title: "The canvas, opened from Content Studio",
    note: "New plan, New post, a day of the plan and a draft all open here (lib/canvasLinks.js). The request is typed with the cursor at its end and nothing runs until Start. A draft is on the board before anything is asked, so it can be read, edited by hand and published without a session. Check: the post's buttons are whole, and on a phone the two panes are one tap apart.",
    render: () => (
      <div className="flex flex-col gap-6">
        <div className="h-[26rem] overflow-hidden rounded-xl border border-border">
          <CanvasWorkspace projectId="preview-new" loadConversations={noConversations} loadDocuments={noDocuments} request={{ ask: "Write a LinkedIn post about " }} />
        </div>
        <div className="h-[44rem] overflow-hidden rounded-xl border border-border">
          <CanvasWorkspace projectId="preview-post" loadConversations={noConversations} loadDocuments={noDocuments} loadPost={loadPreviewPost} request={{ postId: LINKEDIN_POST.id }} />
        </div>
      </div>
    ),
  },
  {
    id: "brief-markdown",
    state: "a written markdown brief",
    group: "InsightsWorkspace",
    title: "A markdown brief, typeset",
    note: "The Artifact pane with a brief the agent wrote in markdown. Twelve components asked for `prose` for months while the typography plugin was never installed, so every one of these rendered as unstyled text and looked broken. This scene is the proof the plugin is loaded: headings step down, lists get bullets, tables get rules, and dark mode inverts.",
    render: () => (
      <div className="h-[30rem] max-w-3xl overflow-hidden rounded-xl border border-border">
        <BriefPane
          brief={{
            title: "Organic growth, week of 8 Sept",
            version: 2,
            label: "Update 2",
            format: "markdown",
            content: BRIEF_MARKDOWN,
          }}
        />
      </div>
    ),
  },
  {
    id: "artifact-pane",
    state: "an HTML brief · tabs and shelf live",
    group: "InsightsWorkspace",
    title: "The artifact pane, whole",
    note: "The download control is a menu of what this document can leave Duct as (ExportMenu.jsx, lib/artifactExport.js): Markdown, a web page as one file, print or PDF, and each table of a report as CSV; an app offers nothing, and the desktop shell prints only what is not in a frame. The right pane as the thread shows it: one chrome strip, then the document, floor to ceiling. It used to be a strip of tabs, a second strip restating the version the picker already named, and the document in a card inside a 1rem margin, capped at 74vh so it scrolled inside a pane that scrolled too. Click the tabs and the shelf button — both work here.",
    render: () => <ArtifactPaneScene />,
  },
  {
    id: "artifact-pane-markdown",
    state: "a markdown brief, one document in the thread",
    group: "InsightsWorkspace",
    title: "The artifact pane, markdown",
    note: "The same pane with a markdown brief. The text sits on a page centred in the pane rather than hugging its left edge, because `card` and `background` are the same white in the light theme and the page is what tells a document from the chat beside it. Drag the frame wide to see the desk appear either side; drag it narrow and the page takes the whole width.",
    render: () => <ArtifactPaneScene format="markdown" docCount={1} />,
  },
  {
    id: "artifact-focus",
    state: "the document over the whole window",
    group: "InsightsWorkspace",
    title: "Reading a brief full screen",
    note: "What the expand control in the pane header opens: the same BriefPane on the app's dialog, so Escape closes it and focus is trapped while it is open. The strip keeps what a reader needs — what this is, a way to keep it, a way out — and drops the tabs and the version picker, which are for working with documents rather than reading one.",
    render: () => <DocumentFocusScene />,
  },
  {
    id: "artifact-gallery",
    state: "three documents · one still loading",
    group: "InsightsWorkspace",
    title: "A thread with several documents",
    note: "What the Artifact pane shows when a reopened thread has written more than one brief: portrait cards with the top of the real document drawn small inside, then title, version and age. Clicking one opens it in the pane. A thread with exactly one brief skips this and shows it directly. Reopening by thread id alone used to show nothing at all, whatever the thread had written.",
    render: () => (
      <div className="@container max-w-3xl">
        <ArtifactGallery
          docs={GALLERY_DOCS}
          onOpen={() => {}}
          loadContent={(id) =>
            id === "never" ? new Promise(() => {}) : Promise.resolve(GALLERY_CONTENT[id])
          }
        />
      </div>
    ),
  },
  {
    id: "artifact-gallery-designed",
    state: "sections · a page · an app · a picture · a clip",
    group: "InsightsWorkspace",
    title: "Reports Duct designed, as cards",
    note: "A report, dashboard or app Duct designed is a run with its own view, not a document's bytes, so its card read nothing and showed an icon. Now it reads the stored row once it is near the screen and draws the top of it with the same view the canvas frames it with, scaled and inert: no clicks, no focus, nothing read aloud. A page or an app keeps its own ground; a report of sections fades into the card. The pill is the type the library filters by. A picture or clip Duct made is its own thumbnail and opens full screen in place.",
    render: () => (
      <div className="@container max-w-3xl">
        <ArtifactGallery
          docs={[...DESIGNED_GALLERY, ...LIBRARY_MEDIA()]}
          onOpen={() => {}}
          loadRow={(id) => Promise.resolve(DESIGNED_GALLERY_ROWS[id])}
          labelFor={(doc) => (doc.asset?.mime_type?.startsWith("video/") ? "clip" : doc.asset ? "picture" : doc.type)}
        />
      </div>
    ),
  },
  {
    id: "app-card",
    state: "pinned (both of Duct's own) · not pinned · not pinned with every pin taken",
    group: "Apps",
    title: "An app's card",
    note: "A look inside, then the app's mark, its name, Pin, one line and who can open it. The look inside is the app itself drawn small and inert, with no host (RunThumbnail takes the row's id off), so nothing in it can call a tool or ask for access from a thumbnail: Daily brief, Planner and SEO audit, the three apps Duct ships, declare tools and each shows its cover. The whole card opens the app; Pin sits above that link and is its own tab stop. Pinned is the brand tint with a filled pin. With every pin taken, a card that is not pinned stops offering it, and the page's count says why. Project of one: every card reads Only you.",
    render: () => (
      <div className="@container max-w-6xl">
        <TileGrid cols={3}>
          <AppCard app={SOLO_APP["Daily brief"]} pinned members={1} onTogglePin={() => {}} loadRow={loadAppRow} />
          <AppCard app={SOLO_APP["SEO audit"]} pinned members={1} onTogglePin={() => {}} loadRow={loadAppRow} />
          <AppCard app={SOLO_APP["Late-fee calculator"]} members={1} onTogglePin={() => {}} loadRow={loadAppRow} />
          <AppCard app={SOLO_APP["Weekly numbers"]} full members={1} onTogglePin={() => {}} loadRow={loadAppRow} />
        </TileGrid>
      </div>
    ),
  },
  {
    id: "app-card-hard",
    state: "a long name and line · German · no line, no known icon, look inside refused · still loading",
    group: "Apps",
    title: "An app's card, with what people actually write",
    note: "The name and the line are whatever the person or the agent wrote. Both stop at two lines, the line keeps the height of two when it is short or missing, and the last line of every card in a row sits on one baseline. The full line is a tooltip on the card's link. An icon name this build does not know draws the default mark, and an app whose row cannot be read shows its mark where the look inside would be. In a project of several the last line reads Everyone in this project.",
    render: () => (
      <div className="@container max-w-6xl">
        <TileGrid cols={3}>
          {HARD_APPS.map((app, i) => (
            <AppCard key={app.app_id} app={app} pinned={i === 1} members={4} onTogglePin={() => {}} loadRow={loadAppRow} />
          ))}
        </TileGrid>
      </div>
    ),
  },
  {
    id: "apps-page",
    state: "nine apps · 3 of 5 pinned · a project of one",
    group: "Apps",
    title: "The Apps page",
    note: "Every app listed in the project, Duct's own first. The count beside the title is the page's one piece of state; pin and unpin here to move it. Cards hold to about 24rem: three columns at a laptop, two at the desktop app's width, one on a phone.",
    render: () => <AppsPageScene pinned={3} />,
  },
  {
    id: "apps-page-full",
    state: "5 of 5 pinned · the other four cannot be",
    group: "Apps",
    title: "The Apps page with every pin taken",
    note: "The count says what to do about it, and the four cards that are not pinned stop offering Pin. Unpin any of the five and it comes back.",
    render: () => <AppsPageScene pinned={5} members={3} />,
  },
  {
    id: "apps-page-refused",
    state: "a pin the server refused",
    group: "Apps",
    title: "The Apps page after a pin that did not stick",
    note: "Pin anything here: the write is refused the way it is when a second tab took the last place first. The card goes back to Pin and one line above the grid says why and what to do. The same line has a sentence for an app that was unlisted meanwhile and for a write that never got an answer.",
    render: () => <AppsPageScene pinned={4} refuse={PinRefusal.TOO_MANY} />,
  },
  {
    id: "apps-page-day-one",
    state: "no apps listed · the page is the invitation",
    group: "Apps",
    title: "The Apps page with nothing on it yet: an invitation onto Canvas",
    note: "Three requests she could make, each drawn as the thing she would get, in the canvas start's own pictures. A card opens Canvas with its sentence already typed and starts nothing; the line under the cards says so. Nothing here asks her to make or build anything, and nothing promises that what she asks for shows up on this page, because it does not until it can be published. The headline reads first; the filled button is the only one. The papers lie a little askew, straighten and lift under the pointer and under keyboard focus, and stand still under reduced motion. Look at it in dark (the drawings stay on paper), at phone width (one column) and in the stretched pseudo-locale.",
    render: () => <AppsPageFrame><AppsView apps={[]} pins={[]} maxPins={FIXTURE_MAX_PINS} members={1} /></AppsPageFrame>,
  },
  {
    id: "apps-page-duct-only",
    state: "only the four apps Duct made · the invitation follows the grid",
    group: "Apps",
    title: "The Apps page with only Duct's own apps on it",
    note: "She has something to open and has still never asked for one of her own, so the same three requests follow the grid as a section, with no headline of its own and no second button: the header's is the filled one here, and the only one. Once one app is hers the section goes and that button is an outline again (the apps-page scene).",
    render: () => <AppsPageScene apps={DUCT_ONLY} />,
  },
  {
    id: "apps-page-loading",
    state: "the first read is out",
    group: "Apps",
    title: "The Apps page, loading",
    note: "Three cards' worth of shape, so the swap to the real cards changes texture and not geometry.",
    render: () => <AppsPageFrame><AppsView loading /></AppsPageFrame>,
  },
  {
    id: "apps-page-error",
    state: "the list did not arrive",
    group: "Apps",
    title: "The Apps page when its list could not be read",
    note: "Never the empty state: a page that did not hear back does not know that it is empty. It says so and offers to try again.",
    render: () => <AppsPageFrame><AppsView error="Server error 503" onRetry={() => {}} /></AppsPageFrame>,
  },
  {
    id: "daily-brief",
    state: "today's first idea of three",
    group: "Apps",
    title: "Daily brief: an idea worth posting",
    note: "The app Duct ships (src/shipped-apps/daily-brief), on its own page, with a faked host. Who it is for, then the idea as the heaviest thing on the screen, why (up to three facts, each with where it came from, in words and never a link), a line to post with Copy, what to check first when there is something, then one filled button and one quiet one. Draft this types a request into Canvas and sends nothing: here the request shows under the app. Not this one moves to the next idea and keeps the place; the third leads to the end. Access lists what it reads (a switch) and what it does (no switch). Check: 390, 1100, 1440, dark, the idea reads first, one filled button, Copy answers.",
    render: () => <DailyBriefScene />,
  },
  {
    id: "daily-brief-long",
    state: "German, one fact, a 60-character word",
    group: "Apps",
    title: "Daily brief with what a model actually writes",
    note: "Every word of an idea is written at run time. This one is German (about a third longer), has a single fact, a word of 60 characters with nowhere to break, and an address in the line to post. Nothing may push the page wider than its frame: each part wraps anywhere, Copy drops under the line, and the two buttons stack. With one idea the count reads Today's one idea.",
    render: () => <DailyBriefScene answer={DAILY_BRIEF.long} />,
  },
  {
    id: "daily-brief-done",
    state: "all three passed on",
    group: "Apps",
    title: "Daily brief after the last idea",
    note: "She said Not this one to all three. The app says so, says when it looks again, and offers the way back to the first. No filled button: nothing here needs doing. The place is kept under a key with the day in it, so it survives a reload and starts again tomorrow.",
    render: () => <DailyBriefScene passed={ALL_PASSED} />,
  },
  {
    id: "daily-brief-quiet",
    state: "connected, and nothing new",
    group: "Apps",
    title: "Daily brief on a quiet day",
    note: "Something is connected and nothing new is worth a post. It says so kindly, says that looking cost nothing (no model was called), and lists what Duct read with how each source fared. No button: there is nothing to press.",
    render: () => <DailyBriefScene answer={DAILY_BRIEF.quiet} />,
  },
  {
    id: "daily-brief-empty",
    state: "nothing connected",
    group: "Apps",
    title: "Daily brief with nothing to read",
    note: "No source is connected and Duct has no record yet. It says what to connect and where, in words: an app opens nothing by itself, so there is no link and no button.",
    render: () => <DailyBriefScene answer={DAILY_BRIEF.empty} />,
  },
  {
    id: "daily-brief-loading",
    state: "the day's answer is on its way",
    group: "Apps",
    title: "Daily brief, reading the week",
    note: "The idea's own shape as a placeholder under a line that says what Duct is doing; after eight seconds the line says it is writing and may take a minute. Here the host never answers: after its 90 second limit for this tool the app shows that today's idea did not arrive.",
    render: () => <DailyBriefScene never />,
  },
  {
    id: "daily-brief-no-key",
    state: "no AI key to write the idea with",
    group: "Apps",
    title: "Daily brief with no AI key",
    note: "The idea is written on the person's own key and there is none. One line on where to add it, in words, and Try again.",
    render: () => <DailyBriefScene refusal={DAILY_BRIEF_REFUSALS.noKey} />,
  },
  {
    id: "daily-brief-turned-off",
    state: "what it reads is switched off under Access",
    group: "Apps",
    title: "Daily brief, switched off",
    note: "She turned off what the app reads. It says so and where to turn it back on: Access is the host's button above the app, which the app cannot press for her.",
    render: () => <DailyBriefScene refusal={DAILY_BRIEF_REFUSALS.turnedOff} />,
  },
  {
    id: "daily-brief-failed",
    state: "the idea did not arrive",
    group: "Apps",
    title: "Daily brief when today's idea didn't arrive",
    note: "Any other refusal: the headline owns the failure, one line says why (Duct's own sentence when it is short, the app's when it is not), and Try again asks once more. The filled button is the only one.",
    render: () => <DailyBriefScene refusal={DAILY_BRIEF_REFUSALS.failed} />,
  },
  {
    id: "daily-brief-cover",
    state: "no host: a share link, a card's look inside",
    group: "Apps",
    title: "Daily brief with no host",
    note: "Drawn from a row with no id, as a public share link draws it and as a card on the Apps page does (see app-card): every call is refused no_host, and the app shows its mark, its name and what it is for. No error words, no Access button. Before the host-less caller (lib/appHost.js createHostlessCaller) the first call was answered Method not found and the whole app was replaced by a failure card.",
    render: () => <DailyBriefCoverScene />,
  },
  {
    id: "seo-audit",
    state: "first open: the homepage check, seven of twelve",
    group: "Apps",
    title: "SEO audit: the homepage check",
    note: "The second app Duct ships (src/shipped-apps/seo-audit), on its own page, with a faked host. Twelve free checks of the homepage, with no AI: a ring that says how many pass (a count, never a score out of 100), one sentence chosen the way the SEO Audit page chooses it, the count line, and a bar for each of the four questions. Then up to three to fix first, failures before warnings, each marked Fix now or Worth a look, and the full-audit card with the screen's one filled button. Every button that hands work on types a request into Canvas and sends nothing: here the request shows under the app. It holds her site's host and the app's own words, never a word read from the page. All 12 checks opens the twelve under the four questions. Check: 390, 1100, 1440, dark, one filled button, the fold opens, Check a competitor opens a field that says which sites it takes.",
    render: () => <SeoAuditScene />,
  },
  {
    id: "seo-audit-previous",
    state: "a later day: what changed since the last visit",
    group: "Apps",
    title: "SEO audit with an earlier day to compare with",
    note: "Three chips under the count line: how many checks were fixed and how many are new problems since that day, the first check that now passes, and the first new problem in her own words. Duct sends which checks changed and not how many passed that day, so the first chip counts those two lists and never claims a difference in passes. Check that the chips wrap and stay left of the ring's edge at 390.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.sevenLater} />,
  },
  {
    id: "seo-audit-unchanged",
    state: "a later day, and nothing moved",
    group: "Apps",
    title: "SEO audit when nothing changed since the last visit",
    note: "Both lists came back empty: one chip says so, with the day.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.unchanged} />,
  },
  {
    id: "seo-audit-audited",
    state: "a full audit is stored: its score, its fixes, how it has moved",
    group: "Apps",
    title: "SEO audit once a full audit is stored",
    note: "The app leads with the stored audit: its score out of 100 with its band, its own headline, findings across areas, what changed since the audit before as chips, and the four weakest areas. Do these next holds up to five fixes, the first large with the screen's one filled button. Draft the fix names a fix by its number and the report's reference, never by its title: the audit's sentences were written by a model from a crawled site and stay out of anything typed. Today's homepage check folds under it, and the scores of this audit and the ones before close the page. Check: one filled button, the fix cards line up, a fix with no page count says nothing about pages.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.audited} />,
  },
  {
    id: "seo-audit-audited-long",
    state: "a stored audit whose every sentence runs to its limit",
    group: "Apps",
    title: "SEO audit with what an audit actually writes",
    note: "The headline at 240 characters, every fix title at 160 with a word of 70 and nowhere to break, a long address, an area with a long name, a score that fell, page counts in the thousands. Nothing may push the page wider than its frame: each part wraps anywhere and every button keeps its label on the page.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.auditedLong} />,
  },
  {
    id: "seo-audit-competitor",
    state: "a competitor's homepage, two checks still unread",
    group: "Apps",
    title: "SEO audit on a competitor's site",
    note: "The same check for a site the project names, said to be a competitor's in the top line and beside Homepage check, with the way back to her own site. It is not hers to fix: no Draft the fix, no full-audit card, and what fell short is named by the check and what was found. Two checks did not answer in time: they are said as that in the count line and in the fold, never as failures. Here the scene opens straight on the competitor; from any other scene, Check a competitor and any address gets this answer.",
    render: () => <SeoAuditScene opensOn={SEO_AUDIT.competitor} />,
  },
  {
    id: "seo-audit-not-named",
    state: "an address the project does not name",
    group: "Apps",
    title: "SEO audit when a typed site is not one of the project's",
    note: "Press Check a competitor, type any address and check it: Duct refuses a site the project does not name. The field stays open with what she typed still in it and says what to do, and her own result stays underneath. Cancel lets go of it.",
    render: () => <SeoAuditScene competitor={null} />,
  },
  {
    id: "seo-audit-long",
    state: "a long address, a title with no place to break, a sitemap in the thousands",
    group: "Apps",
    title: "SEO audit with long words",
    note: "A 60-character host, a 142-character title holding one word of 70, one failure and seven warnings, two new problems since the last visit, 1,248 pages. The headline, the top line, the chips and the fold's quoted title each wrap anywhere; nothing scrolls sideways at 390 or at 150% text.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.long} />,
  },
  {
    id: "seo-audit-reading",
    state: "the first answer is on its way",
    group: "Apps",
    title: "SEO audit, reading the site",
    note: "The score card's own shape, empty: the ring's track, twelve stones, and a line that says what is happening and that no AI is used. On first open the app does not know the site's name yet, so it reads your homepage; a fresh read of a known site names it. After eight seconds the line says a slow site can take half a minute. Here the host never answers: after its 30 second limit the app shows that the check did not finish.",
    render: () => <SeoAuditScene never />,
  },
  {
    id: "seo-audit-no-site",
    state: "the project has no website",
    group: "Apps",
    title: "SEO audit with no site to check",
    note: "What the check answers, as the four questions, and where to add a website, in words: an app opens nothing by itself, so there is no link, and no button because nothing changes until she adds one.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.noSite} />,
  },
  {
    id: "seo-audit-blocked",
    state: "the site turned Duct's reader away",
    group: "Apps",
    title: "SEO audit when the site answers with a wall",
    note: "A bot wall or a sign-in page answered, so there is nothing fair to score, and for her own site that is itself worth saying: a search engine may be meeting the same wall. The filled button types the full audit's request into Canvas; Check again reads the site now.",
    render: () => <SeoAuditScene answer={SEO_AUDIT.blocked} />,
  },
  {
    id: "seo-audit-failed",
    state: "too many checks in a row: try again in 24 minutes",
    group: "Apps",
    title: "SEO audit when the check didn't finish",
    note: "Any refusal with no earlier result to fall back on: the headline owns the failure, one line says why in the app's own words (here the wait, in minutes), and Try again asks once more without forcing a fresh read. A refusal that trying cannot change (signed out, an address that is not public) has no button.",
    render: () => <SeoAuditScene refusal={SEO_AUDIT_REFUSALS.rateLimited} />,
  },
  {
    id: "seo-audit-unreachable",
    state: "the site gave no answer at all",
    group: "Apps",
    title: "SEO audit when the site could not be reached",
    note: "On first open the app does not know the site's name, so the line says your site.",
    render: () => <SeoAuditScene refusal={SEO_AUDIT_REFUSALS.fetchFailed} />,
  },
  {
    id: "seo-audit-turned-off",
    state: "the web is switched off under Access",
    group: "Apps",
    title: "SEO audit, switched off",
    note: "She turned off what the app reads. It says so and where to turn it back on: Access is the host's button above the app, which the app cannot press for her.",
    render: () => <SeoAuditScene refusal={SEO_AUDIT_REFUSALS.turnedOff} />,
  },
  {
    id: "seo-audit-cover",
    state: "no host: a share link, a card's look inside",
    group: "Apps",
    title: "SEO audit with no host",
    note: "Drawn from a row with no id: every call is refused no_host, and the app shows its mark, its name and what it is for. No error words, no Access button.",
    render: () => <SeoAuditCoverScene />,
  },
  {
    id: "planner",
    state: "this week: one post to write next, one left from last week",
    group: "Apps",
    title: "Planner: the week, and the next post to write",
    note: "The third app Duct ships (src/shipped-apps/planner), on its own page, with a faked host. A ring counts what went out, one sentence says how the plan is going and which day is next, and a bar for each channel narrows the rows when pressed. Then what last week left, this week with the screen's one filled button on the next post to write, and where the plan ends. Every post has one button: Open the post, Draft this post or Fit it back in. The last two type a request into Canvas and send nothing, and here it shows under the app: the app's own words, a date and a channel, never a word read from the plan. Two folds: Why this plan, and The whole plan. Check: 390, 1100, 1440, dark, one filled button, a pressed bar narrows every group, the plan's name opens a menu of three plans.",
    render: () => <PlannerScene />,
  },
  {
    id: "planner-every-day",
    state: "a post for every date: one refused, one with no word back, one skipped",
    group: "Apps",
    title: "Planner with a post for every date",
    note: "How the planner agent writes a plan: no day is left out, so every week holds seven rows. Friday's post was approved and the channel would not take it, so its button opens it. This morning's was due at 9:00 and nobody has said whether it went, so it reads Was due and never goes out. One drafted post from last week still waits for a yes, and stays above this week. A skipped post has no button. The plan's name is a menu, and picking Launch week loads it.",
    render: () => <PlannerScene answer={PLANNER.everyDay} picked={PLANNER.picked} />,
  },
  {
    id: "planner-upcoming",
    state: "a plan that has not started, with nothing kept about why",
    group: "Apps",
    title: "Planner on a plan that is still ahead",
    note: "Picked from the menu while another plan is on. Its own first week is shown, nothing in it is filled because none of it is due this week, and there is no Why fold: the plan kept no reasons.",
    render: () => <PlannerScene answer={PLANNER.picked} picked={PLANNER.everyDay} />,
  },
  {
    id: "planner-pick-failed",
    state: "another plan was picked and did not arrive",
    group: "Apps",
    title: "Planner when the plan she picked did not load",
    note: "Open the plan's name and pick another: the plan on screen stays, and a line above it says the other did not load. A plan that was deleted meanwhile is not a failure: the app opens the current one.",
    render: () => <PlannerScene pickRefusal={PLANNER_REFUSALS.failed} />,
  },
  {
    id: "planner-done",
    state: "everything this week is written",
    group: "Apps",
    title: "Planner when this week is written",
    note: "Nothing to write today, and the next post by its day. No filled button: nothing needs doing now. Next week's posts have quiet buttons, for a person who wants to get ahead. One plan, so its name is not a menu.",
    render: () => <PlannerScene answer={PLANNER.done} />,
  },
  {
    id: "planner-ended",
    state: "the plan ran out yesterday",
    group: "Apps",
    title: "Planner after the plan ended",
    note: "How the plan did, and the way on: the filled button types a request for the next two weeks. The bars are not buttons, because there are no rows to narrow. Revise and New plan are gone from the top line.",
    render: () => <PlannerScene answer={PLANNER.ended} />,
  },
  {
    id: "planner-no-plan",
    state: "no plan yet, two of three things ready",
    group: "Apps",
    title: "Planner with no plan yet",
    note: "What a first plan is made from, each Ready or Missing and where to add what is missing, in words. The button works with any of them missing. Beside it an example week, said to be one: dashed, quiet, nothing in it can be pressed.",
    render: () => <PlannerScene answer={PLANNER.noPlan} />,
  },
  {
    id: "planner-no-plan-bare",
    state: "no plan yet, and nothing set up",
    group: "Apps",
    title: "Planner with nothing to plan from",
    note: "None of the three is there. Each line says where to add it in Content Studio.",
    render: () => <PlannerScene answer={PLANNER.noPlanBare} />,
  },
  {
    id: "planner-long",
    state: "thirty days, six channels, a topic of three lines, a German word of 41 letters",
    group: "Apps",
    title: "Planner with long words",
    note: "A plan's name of 101 characters, a topic of 195, a hashtag of 67 with nowhere to break, two channels on one post, five posts that did not go out with two of them counted and not listed. Topics stop at three lines. Nothing scrolls sideways at 390 or at 150% text. Open both folds: six channels of reasons, and a calendar of five weeks where a day holds two posts and counts the rest.",
    render: () => <PlannerScene answer={PLANNER.long} />,
  },
  {
    id: "planner-reading",
    state: "the plan is on its way",
    group: "Apps",
    title: "Planner, reading the plan",
    note: "The card's own shape and three rows, empty. Here the host never answers: after its 30 second limit the app shows that the plan did not load.",
    render: () => <PlannerScene never />,
  },
  {
    id: "planner-failed",
    state: "the plan did not load",
    group: "Apps",
    title: "Planner when the plan didn't load",
    note: "The headline owns the failure, the line says her plan and posts are safe and whose side it was on, and Try again asks once more.",
    render: () => <PlannerScene refusal={PLANNER_REFUSALS.failed} />,
  },
  {
    id: "planner-turned-off",
    state: "what it reads is switched off under Access",
    group: "Apps",
    title: "Planner, switched off",
    note: "She turned off what the app reads. It says so and where to turn it back on: Access is the host's button above the app, which the app cannot press for her.",
    render: () => <PlannerScene refusal={PLANNER_REFUSALS.turnedOff} />,
  },
  {
    id: "planner-cover",
    state: "no host: a share link, a card's look inside",
    group: "Apps",
    title: "Planner with no host",
    note: "Drawn from a row with no id: every call is refused no_host, and the app shows its mark, its name and what it is for. No error words, no Access button.",
    render: () => <PlannerCoverScene />,
  },
  {
    id: "post-studio",
    state: "three drafts waiting, two going out, fourteen posted",
    group: "Apps",
    title: "Post studio: the draft that has waited longest",
    note: "The app as it opens. The lead is the oldest draft, with every slide a press away, its words whole, the hour it would go out and why that one. Every press works: Approve and schedule opens Duct's real publish dialog on that hour over a stub scheduler, Skip and Take it back raise the page's own question once, and what a press did outside the app is printed under it. What to check: one filled button, no account named under Going out, and nothing in the app that can publish.",
    render: () => <PostStudioScene />,
  },
  {
    id: "post-studio-window",
    state: "on its own page: the top bar is the header, the app scrolls inside its frame",
    group: "Apps",
    title: "Post studio as its page draws it, a window",
    note: "The top bar is this page's header: the way back, the app's name, its line of state, Access and Pin, and the app starts right under it. Narrow the bar: the line of state goes first (it is then the first line of Access's list), then the buttons' words, then the word on the way back; the name is last and truncates. The app's own page gives the app the rest of the window, and the app scrolls inside its frame. Narrow this until the draft is one column: its three answers become a bar that stays at the bottom while the draft is on screen, with the time above them, rests at the card's foot, and leaves with the card when the lists come up. Wider, the answers sit under the words and nothing is pinned. In a window too short for a usable app, the page itself scrolls and the frame keeps its floor. Every other Post studio scene is the app at its full height, as a board on Canvas or a share link holds it: there the bar rests at the card's foot.",
    render: () => <PostStudioScene fill />,
  },
  {
    id: "post-studio-text",
    state: "a post with no picture leads with its words",
    group: "Apps",
    title: "Post studio leading with a text post",
    note: "No picture and no empty box where one would be: the words start at the card's edge. They fold at six lines, and Show the rest opens all of them, because nobody should approve what they did not read.",
    render: () => <PostStudioScene posts={POSTS.text} />,
  },
  {
    id: "post-studio-video",
    state: "a short video leads, on its still",
    group: "Apps",
    title: "Post studio leading with a video",
    note: "The still it opens on, a play mark and its length. Playing it asks for the clip then, and not before. The hour is a default here, and the line says until when.",
    render: () => <PostStudioScene posts={POSTS.video} />,
  },
  {
    id: "post-studio-pictures",
    state: "slides with no finished picture, a post with replies, one whose words were cut",
    group: "Apps",
    title: "Post studio with posts that are not finished pictures",
    note: "Page through the lead: a bare photo with its words over it, four pictures on one slide, a slide that is only words, a finished slide taller than the card shown whole, and one with nothing on it yet. Then the thread, which has no title and no scheduler, and the video nobody has made yet.",
    render: () => <PostStudioScene posts={POSTS.mixed} />,
  },
  {
    id: "post-studio-clear",
    state: "nothing waiting",
    group: "Apps",
    title: "Post studio with nothing waiting",
    note: "One line in place of the lead, then what is going out and what went out. No filled button: nothing needs her.",
    render: () => <PostStudioScene posts={POSTS.clear} />,
  },
  {
    id: "post-studio-none",
    state: "no posts at all",
    group: "Apps",
    title: "Post studio with no posts yet",
    note: "An example said to be one, a button that types a request into Canvas, and the way to Planner for a person who has a plan already.",
    render: () => <PostStudioScene posts={POSTS.none} />,
  },
  {
    id: "post-studio-not-out",
    state: "a post the scheduler refused leads",
    group: "Apps",
    title: "Post studio when a post didn't go out",
    note: "It leads over older drafts, with what the scheduler said in its own words and when it was set for. The filled button is Try again, which opens the publish dialog as Approve does.",
    render: () => <PostStudioScene posts={POSTS.notOut} />,
  },
  {
    id: "post-studio-awaiting",
    state: "two whose time passed, one asked about a moment ago, one with no hour",
    group: "Apps",
    title: "Post studio with posts nobody has heard back about",
    note: "Their time has passed and no answer came, so no row says it goes out or that it went out: each says it should be out by now, and why nobody knows.",
    render: () => <PostStudioScene posts={POSTS.late} />,
  },
  {
    id: "post-studio-long",
    state: "a caption of 2,000 characters, five channels, a German word of 31 letters, millions of views",
    group: "Apps",
    title: "Post studio with long words",
    note: "Titles stop at two or three lines, a link with nowhere to break wraps, a scheduler's sentence with an id in it is shown whole. The second row in Going out was refused and is said to be. Nothing scrolls sideways at 390 or at 150% text.",
    render: () => <PostStudioScene posts={POSTS.long} />,
  },
  {
    id: "post-studio-reading",
    state: "the posts are on their way",
    group: "Apps",
    title: "Post studio, reading the posts",
    note: "The lead card's own shape and two rows, empty. Here the host never answers: after its 30 second limit the app shows that the posts could not be read.",
    render: () => <PostStudioScene never />,
  },
  {
    id: "post-studio-failed",
    state: "the posts could not be read",
    group: "Apps",
    title: "Post studio when the posts couldn't be read",
    note: "The headline owns the failure, the line says nothing is lost and what is scheduled still goes out, and Try again asks once more. Not \"No posts yet\", which is what the Posts tab says today.",
    render: () => <PostStudioScene refusal={POST_REFUSALS.failed} />,
  },
  {
    id: "post-studio-later-failed",
    state: "a later reading did not arrive",
    group: "Apps",
    title: "Post studio when reading again failed",
    note: "Skip a draft here: it goes, and the reading after it is refused. The posts already on screen stay, with one line that says they are from a moment ago.",
    render: () => <PostStudioScene later={POST_REFUSALS.failed} />,
  },
  {
    id: "post-studio-turned-off",
    state: "what it reads is switched off under Access",
    group: "Apps",
    title: "Post studio, switched off",
    note: "She turned off what the app reads. It says so, that scheduled posts still go out, and where to turn it back on.",
    render: () => <PostStudioScene refusal={POST_REFUSALS.turnedOff} />,
  },
  {
    id: "post-studio-press-refused",
    state: "skipping is switched off, and the scheduler would not cancel",
    group: "Apps",
    title: "Post studio when a press did nothing",
    note: "Skip and Take it back are both refused here, one because she said no to it and one because the scheduler did not cancel. Each line appears where she pressed, says what is still true and what to do.",
    render: () => <PostStudioScene skips={POST_REFUSALS.turnedOff} takes={POST_REFUSALS.schedulerFailed} />,
  },
  {
    id: "app-chat-closed",
    state: "Ask Duct in the top bar, the chat closed",
    group: "Apps",
    title: "An app’s page, with Duct a press away",
    note: "The page as it opens the first time: the app where it always was, and Ask Duct in the top bar. Press it and the chat opens on the left at half the width; press it again and the app has the page back, and nothing in the app was reloaded. The app’s own New post hands its request over: the chat opens with it typed, not sent. Narrow the frame under 36rem: Ask Duct stays an icon in the bar, and the chat and the app are one at a time, switched under the bar.",
    render: () => <PostStudioScene chat="closed" />,
  },
  {
    id: "app-chat-open",
    state: "an empty chat: what Duct reads here, what a message costs, three things to ask",
    group: "Apps",
    title: "Duct’s chat beside an app, before the first message",
    note: "Opening it ran nothing. The first lines say what Duct reads on this page, that each message runs on her own AI account and where its cost shows, then three requests. One pressed is typed into the box for her to send. Send one: the lead draft says Duct is working on it, with Stop, and a few seconds later its words are shorter, it says Changed by Duct with Undo, and the app has read again by itself. The conversation is played here; in Duct it is the Canvas agent.",
    render: () => <PostStudioScene chat="open" />,
  },
  {
    id: "app-chat-working",
    state: "Duct is working on the lead draft",
    group: "Apps",
    title: "The draft Duct is working on says so",
    note: "While a job runs in the chat, the draft it has open says so and its answers wait, so nobody approves words that are about to change. Stop there stops the job, the same as Stop in the chat. On a phone the split’s tab for the app carries the working dot while she reads the chat.",
    render: () => <PostStudioScene chat="working" />,
  },
  {
    id: "app-chat-changed",
    state: "Duct changed the lead draft’s words from the chat",
    group: "Apps",
    title: "What Duct changed, with the way back",
    note: "The draft carries one quiet line, Changed by Duct, from your chat, and Undo. Undo asks once for its own yes (Putting a draft’s words back), then the earlier words return and the line goes. If the words were changed again since, they stay and it says so.",
    render: () => <PostStudioScene posts={POSTS.changed} chat="changed" />,
  },
  {
    id: "app-chat-no-ai",
    state: "no AI account connected",
    group: "Apps",
    title: "Duct’s chat with no AI to run on",
    note: "The chat says what is missing and that the app works as before without it, with one button to connect an AI. The box waits.",
    render: () => <PostStudioScene chat="no-ai" />,
  },
  {
    id: "app-change-card",
    state: "she asked for the page to work differently: the card, before anything changes",
    group: "Apps",
    title: "Duct asks before it changes an app",
    note: "What will change is in two lines of the agent’s own. Under them, in Duct’s words: only this page changes, it is for her alone, and what it costs, worked out from the app’s size and her model’s price. Change the page starts it; Not now leaves the app as it is. Nothing is rewritten without the yes.",
    render: () => <PostStudioScene chat="change-card" />,
  },
  {
    id: "app-change-making",
    state: "Duct is rewriting the app; the page still works as before",
    group: "Apps",
    title: "An app while Duct changes it",
    note: "One line above the app says Duct is changing how the page works and that it works as before until that is done. Every button in the app still does what it did. When Duct finishes, the line becomes what changed, with Undo.",
    render: () => <PostStudioScene chat="change-making" />,
  },
  {
    id: "app-change-done",
    state: "changed for her alone, in the same place, with Undo",
    group: "Apps",
    title: "An app changed for one person",
    note: "The line says when she asked and what changed, in the words of the card she said yes to, with Undo the change. The top bar says Only you and changed for you. Undo gives the app back as Duct made it, and says her change is kept.",
    render: () => <PostStudioScene chat="change-done" own="on" />,
  },
  {
    id: "app-change-waiting",
    state: "her change uses something the app did not: it waits for her yes",
    group: "Apps",
    title: "A changed app that wants to use more",
    note: "She still sees the app as it was. The line says what the new version would use and holds Allow and Don’t allow. No is a full answer: the app stays as it is.",
    render: () => <PostStudioScene chat="closed" own="waiting" />,
  },
  {
    id: "app-change-newer",
    state: "Duct improved the app after she changed it",
    group: "Apps",
    title: "Duct’s newer version, and hers",
    note: "She keeps seeing hers and is told once that Duct’s has moved on. See Duct’s gives her the app as Duct makes it now; Keep mine keeps hers and does not ask again until there is a newer one still.",
    render: () => <PostStudioScene chat="closed" own="newer" />,
  },
  {
    id: "app-change-broken",
    state: "Her change failed as drawn, and the app is back as it was",
    group: "Apps",
    title: "A change that didn’t work",
    note: "Her version built, then failed when her page drew it. The page put the app as made in its place at once, made sure that one draws, and told Duct. Ask Duct to fix it types her own request into the chat, with what the page reported, for her to send. Leave it says nothing more.",
    render: () => <PostStudioScene chat="closed" own="broken" />,
  },
  {
    id: "post-studio-cover",
    state: "no host: a share link, a card's look inside",
    group: "Apps",
    title: "Post studio with no host",
    note: "Drawn from a row with no id: every call is refused no_host, and the app shows its mark, its name and what it is for. No error words, no Access button.",
    render: () => <PostStudioCoverScene />,
  },
  {
    id: "split-workspace-collapse",
    state: "open · right pane folded",
    group: "SplitWorkspace",
    title: "Folding the viewport away",
    note: "The chevron on the divider folds the right pane so the chat takes the whole width, and it returns in the same place. Desktop only and stored per storageKey, so a thread you always read as chat stays that way. Drag this frame below 48rem and the mobile segmented control takes over instead — collapsing there would leave that control pointing at nothing, which is why it is hidden.",
    render: () => (
      <div className="h-[26rem] overflow-hidden rounded-xl border border-border">
        <SplitWorkspace
          storageKey="preview_split_collapse"
          leftLabel="Chat"
          rightLabel="Artifact"
          left={
            <div className="p-4 text-sm text-muted-foreground">
              The chat pane, which widens to the whole frame when the viewport folds away.
            </div>
          }
          right={<BriefPane empty />}
        />
      </div>
    ),
  },
  {
    id: "split-workspace-arrives",
    state: "chat alone · then a document arrives",
    group: "SplitWorkspace",
    title: "The viewport opens when there is something in it",
    note: "Until a document exists the chat takes the whole width: a lookup that only pulled data answers in chat, and an empty \"Nothing written yet\" pane beside it was the emptiest thing on the screen. When one arrives the pane slides in over 200 ms and the chat eases to its width; the fold button gets the same motion. Off under reduced motion, and never while the divider is being dragged.",
    render: () => <SplitArrives />,
  },
  {
    id: "context-ring-tones",
    state: "neutral · amber · destructive, each with usage details",
    group: "ContextRing",
    title: "Context ring, the three tones",
    note: "The gauge in every agent workspace's composer. Tab or hover each ring for the tooltip's per-call and per-session usage and cost — the third ring's last call is on a model with no price and says so with a dash. The ring is a gauge, not a button: nothing happens on click. This is also where a stray local TooltipProvider used to show up as a delay that didn't match the rest of the app.",
    render: () => (
      <Row>
        {[
          { used: 0.32, tag: "neutral", cached: 41000, cost: 0.34 },
          { used: 0.79, tag: "amber", cached: 9000, cost: 0.008 },
          { used: 0.95, tag: "destructive", cached: 0, cost: null },
        ].map(({ used, tag, cached, cost }) => (
          <ContextRing
            key={tag}
            used={used}
            details={{
              last: { window: 200000, input: Math.round(used * 200000 * 0.8), output: Math.round(used * 200000 * 0.2), cached, cost, model: "claude-sonnet-5-5" },
              total: { input: 512000, output: 48000, cached: 180000, calls: 14, cost: 1.86 },
            }}
          />
        ))}
      </Row>
    ),
  },
  {
    id: "context-ring-stale",
    state: "just compacted — no live figure yet",
    group: "ContextRing",
    title: "Context ring, right after a compaction",
    note: "The last reading describes context that no longer exists. The ring reads empty and says so rather than showing a stale percentage; it fills again once the next call on the thread reports a real size.",
    render: () => (
      <Row>
        <ContextRing
          used={0.87}
          details={{ last: { window: 200000, input: 174000, output: 8200, stale: true, model: "claude-sonnet-5-5" }, total: { input: 512000, output: 48000, calls: 14 } }}
        />
        <span className="text-xs text-muted-foreground">No details prop — decorative only, as on a thread that hasn&rsquo;t started</span>
        <ContextRing used={0} />
      </Row>
    ),
  },
  {
    id: "nav-tags",
    state: "the Work section, with every mark a row can carry",
    group: "AppSidebar",
    title: "The sidebar's places, with New and Beta",
    note: "A tag sits against the name; what is happening there (a run working, proposals waiting, sources connected) sits at the far edge, so Canvas shows both here. New is tinted, Beta is an outline: one is news, the other a caveat. Check that no row wraps in German or Japanese.",
    render: () => (
      <SidebarProvider className="min-h-0">
        <div className="w-64 rounded-xl border border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
          <SidebarMenu>
            {NAV_SECTIONS[0].items.map((item) => (
              <NavRow
                key={item.key}
                item={item}
                active={item.key === "editor"}
                working={item.key === "canvas"}
                waiting={item.badge === "scheduled" ? 2 : 0}
                count={item.badge === "connections" ? 8 : 0}
              />
            ))}
          </SidebarMenu>
        </div>
      </SidebarProvider>
    ),
  },
  {
    id: "nav-apps",
    state: "open on the Apps page · an app open · closed · five pins · an audit running · none pinned",
    group: "AppSidebar",
    title: "Apps in the sidebar, with the pinned apps under it",
    note: "Apps sits right after Canvas, and only once the project has an app. Under it are the apps this person pinned, in the order they pinned them, each with its own mark; the chevron opens and closes the list and the choice is remembered. One row is marked at a time: with a pinned app open that is the app's row, and Apps itself only when that row is not showing (the list is closed, or the app is not pinned). An audit still running is marked the same way: on the SEO audit app's row, which took the place of the SEO Audit row (issue 950), or on Apps when that row is not showing. With nothing pinned there is no chevron. Check that the pinned marks share an edge, that the names start on one line with each other, and that a long name ends in an ellipsis, never a second line.",
    render: () => (
      <SidebarProvider className="min-h-0">
        <div className="flex flex-wrap items-start gap-6">
          <AppsNavScene label="Open, on the Apps page" />
          <AppsNavScene label="A pinned app open" at={`/apps/${SOLO_APPS[1].app_id}`} />
          <AppsNavScene label="Closed, the same app open" at={`/apps/${SOLO_APPS[1].app_id}`} startOpen={false} />
          <AppsNavScene label="Five pinned, the most there can be" pinned={5} at="/canvas" />
          <AppsNavScene label="An audit running, its app pinned" at="/canvas" auditWorking />
          <AppsNavScene label="An audit running, the list closed" at="/canvas" startOpen={false} auditWorking />
          <AppsNavScene label="Nothing pinned" pinned={0} />
        </div>
      </SidebarProvider>
    ),
  },
  {
    id: "notification-row",
    state: "all four permission states",
    group: "AppSidebar",
    title: "The notification row, in every state it has",
    note: "Lives in the preferences group of the account menu. Two of these are unreachable from a browser — \"System\" only happens inside the desktop shell, and \"Blocked\" needs a site permission you have to deny by hand — so this is the only place they get looked at. Every state but the first is \"Notifications\" with its value in muted text on the right, the shape Language and Appearance use. Clickability is the thing to check: \"Turn on notifications\" asks the browser, and the \"System\" row with an arrow opens the OS pane, while \"On\" and \"Blocked\" are statements and are dimmed to say so. The last row is a desktop shell too old to have `open_notification_settings`, or Linux, where there is no single page to open.",
    render: () => (
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">Open the account menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <NotificationRow permission="default" onAct={() => {}} />
          <NotificationRow permission="granted" />
          <NotificationRow permission="denied" />
          <NotificationRow permission="system" hasSettingsPage onAct={() => {}} />
          <NotificationRow permission="system" />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    id: "language-menu-item",
    state: "sub-menu open on the current language",
    group: "AppSidebar",
    title: "The language row in the account menu",
    note: "Opens the preferences group of the account menu. The trigger shows the current language's own name; the sub-menu lists all five as a radio group, each in its own script, so someone who landed in the wrong language can still find theirs. Picking one switches this whole preview, the same way it switches the app: cookie, profile when signed in, then a refresh in place.",
    render: () => (
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">Open the account menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <LanguageMenuItem />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    id: "account-menu",
    state: "signed in, open",
    group: "AppSidebar",
    title: "The account menu, whole",
    note: "Five groups in the order people look: you (Profile, Your memory), what runs your work (models, usage, your own agent), how the app looks and talks to you (language, appearance, notifications, cookies), feedback (a bug, an idea, a star on GitHub), then Log out alone. The star row is the permanent home of the corner ask, which is why that ask can be rare: a star from here counts, and the corner never asks again. Check that every setting shows its current value the same way, muted on the right, and that no row wraps at this width in German. Manage projects is in the project switcher now, beside the projects.",
    render: () => (
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">Open the account menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <AccountMenuItems onSignOut={() => {}} />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    id: "account-menu-guest",
    state: "guest, open",
    group: "AppSidebar",
    title: "The account menu for a guest",
    note: "The same menu with one row in front of it: sign in to keep what the audit made. It is the only thing a guest is missing, so it comes first and stands alone.",
    render: () => (
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">Open the account menu</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <AccountMenuItems guest onSignOut={() => {}} />
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  },
  {
    id: "model-modes",
    state: "one provider, all three can run",
    group: "Your AI",
    title: "Thinking and writing, opened: three modes, one row each",
    note: "What the Thinking and writing row on Your AI opens. A mode is its name, one line and its model, and nothing else: no summary above it, no raw model id, no chip for whose key pays, no drawn chain. Count the kinds of thing on the screen: it should be one. The line under each name is the mode's own tagline until something needs saying.",
    render: () => <ModeListScene picks={MODEL_PICKS} previewByTier={MODEL_PREVIEW_OK} />,
  },
  {
    id: "model-modes-plan",
    state: "a ChatGPT Go plan, which serves one model",
    group: "Your AI",
    title: "A plan that runs one model says so on the rows it overrides",
    note: "Go reaches GPT-6 Luna only, so a mode set to another OpenAI model runs Luna whatever is picked. The row says that in its one line, in place of the tagline, and only on the rows where the pick and the run differ.",
    render: () => (
      <ModeListScene
        picks={MODEL_PICKS_OPENAI}
        previewByTier={MODEL_PREVIEW_OPENAI}
        providersById={{ ...MODEL_PROVIDERS, openai: { ...MODEL_PROVIDERS.openai, source: "subscription", reachable: true, plan_type: "go", plan_only_model: "gpt-6-luna" } }}
      />
    ),
  },
  {
    id: "model-modes-blocked",
    state: "Heavy has no key",
    group: "Your AI",
    title: "A mode that cannot run says what runs instead",
    note: "The fall-through rule used to be a drawn chain and a sentence under it, on every visit. It is said now only where it applies: Heavy is set to a model with no key, so its line turns amber and names the model that does the work. The words carry it; amber is the second channel.",
    render: () => (
      <ModeListScene picks={{ ...MODEL_PICKS, heavy: "claude-opus-5-5" }} previewByTier={MODEL_PREVIEW_BLOCKED} />
    ),
  },
  {
    id: "model-advanced",
    state: "closed — open it",
    group: "AdvancedSettings",
    title: "The fold the page's second half went into",
    note: "The two switches left after the image row moved up into the setup card. Closed is the state to check first: the summary line has to say what is inside, because both are things somebody arrives looking for by name. Opening it toggles real preferences, so expect the fallback card to report itself unsaved when signed out — that is the state, not a bug.",
    render: () => (
      <AdvancedSettings ladder={TIERS.map((tier) => tier.label.message)} />
    ),
  },
  {
    id: "voice-sample",
    state: "each preset, and a language with no sample of its own",
    group: "VoiceSample",
    title: "What the writing preset actually means",
    note: "The profile page's one piece of evidence: the same finding in all three voices, so \"Practitioner\" is a thing you can read rather than a word you have to trust. Canned strings, no model call. Check the three read as genuinely different lengths and registers — if two look alike, the preset behind them is not worth offering — and that the untranslated-language notice says the preview is the limitation, not the agent.",
    render: () => (
      <div style={{ display: "grid", gap: 12, maxWidth: 640 }}>
        <VoiceSample preset="executive" />
        <VoiceSample preset="practitioner" />
        <VoiceSample preset="technical" />
        <VoiceSample preset="practitioner" language="Japanese" />
      </div>
    ),
  },
  {
    id: "change-set-card",
    state: "waiting, one change left out · applied automatically · applied by the person, one change left out for drift · rejected",
    group: "ChangeSetCard",
    title: "The human review gate",
    note: "The card an agent's proposed changes arrive inside, and the only place a change is approved, rejected or rolled back, so what it must always show is non-negotiable: which change always asks, every guardrail breach and preview error in full, and whether a set arrived without a click. Two shapes. Waiting: the title, where, why in one sentence, only the changes a click will make, and a button that says what it does. The change a rule stopped is not struck out in the list; it is one Left out line under the buttons with the rule in full. Decided: one block, a mark and what happened, with the changes behind Show changes and Roll back beside it. The third card's approval went stale (the budget moved in Google Ads between approve and apply), so that change was left out and the strip says why. Before 2026-12-09 the waiting card had thirteen things to read for one decision and a decided card stayed at full height to say one.",
    render: () => (
      <div style={{ display: "grid", gap: 16 }}>
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_APPLIED} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_DRIFTED} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_REJECTED} />
      </div>
    ),
  },
  {
    id: "change-set-sheet-waiting",
    state: "waiting · two changes",
    group: "ChangeSetSheet",
    title: "The review sheet, waiting",
    note: "Title first, one line of where and when, then the changes, each with its fact as a picture (now → after, or the first blocked terms and +11 more). No status badge: while a set waits the buttons are the status. Why Duct suggests it is set apart in grey, because its figures are the model's and the chips are read from the account. One Technical details for the whole sheet. What to check: the whole row toggles its checkbox and is at least 44px tall; on a phone the two buttons share the width at 44px.",
    render: () => <ChangeSetSheetScene cs={SHEET_WAITING} />,
  },
  {
    id: "change-set-sheet-held",
    state: "waiting · one change stopped by a guardrail",
    group: "ChangeSetSheet",
    title: "What Approve leaves out",
    note: "The budget raise breaks the account's 25% guardrail, so it is under Not included with the rule in the person's own words, and Approve counts only what it will make. Untick a change and the button says Approve 1 change.",
    render: () => <ChangeSetSheetScene cs={SHEET_WAITING_HELD} />,
  },
  {
    id: "change-set-sheet-rejected",
    state: "rejected",
    group: "ChangeSetSheet",
    title: "Rejected: one line says so",
    note: "Before 2026-12-09 this sheet said Rejected in its title and Awaiting review on every change, because a reject moves the set's status and not its changes'. Now there is one status, a muted line, and each change reads as a record. No footer: nothing is left to do.",
    render: () => <ChangeSetSheetScene cs={SHEET_REJECTED} />,
  },
  {
    id: "change-set-sheet-applied",
    state: "applied",
    group: "ChangeSetSheet",
    title: "Applied, then Roll back",
    note: "A green line with when, the change with its mark, and Roll back with what it does beside it.",
    render: () => <ChangeSetSheetScene cs={SHEET_APPLIED} />,
  },
  {
    id: "change-set-sheet-partial",
    state: "partly applied · one change failed",
    group: "ChangeSetSheet",
    title: "Partly applied",
    note: "The amber line says how many landed; the change that did not says so in words, and its raw error is under Technical details.",
    render: () => <ChangeSetSheetScene cs={SHEET_PARTIAL} />,
  },
  {
    id: "change-set-sheet-stuck",
    state: "nothing in it can be applied",
    group: "ChangeSetSheet",
    title: "Can’t be applied",
    note: "Every preview failed, so there is no Approve: the line says what to do (ask Duct again) and Dismiss clears it. The executor's error is under Technical details, not in the reading path.",
    render: () => <ChangeSetSheetScene cs={SHEET_STUCK} />,
  },
  {
    id: "change-set-sheet-long",
    state: "a long title and a long reason",
    group: "ChangeSetSheet",
    title: "Content it was not drawn for",
    note: "The title wraps under the close button's column and the reason scrolls with the list; the footer stays pinned.",
    render: () => <ChangeSetSheetScene cs={SHEET_LONG} />,
  },
  {
    id: "change-set-card-stuck",
    state: "nothing in it can be applied · approved, not applied yet · a click that will not go through · a click on a set decided elsewhere",
    group: "ChangeSetCard",
    title: "When a decision cannot land",
    note: "The first card is a set stored with nothing a click could approve: it says it can't be applied in one line, Show changes opens each change with its reason, and there is no Approve, only Dismiss to clear it. On 2026-12-08 this card read Waiting for you with a live Approve that answered Nothing approvable and left the card as it was; the backend now hands such a proposal back to the agent instead of storing it. The second was approved and the apply never ran: its line says so and the one button is Apply 2 changes. Press Approve on the third: nothing answers, so a strip stays on the card and the button reads Try again. Press it on the fourth: someone rejected the set elsewhere, so the card says so in the quiet voice (nothing is left to retry) and redraws from the stored row, as rejected, with no buttons.",
    render: () => (
      <div style={{ display: "grid", gap: 16 }}>
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_DEAD} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_APPROVED} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_OFFLINE} api={CHANGE_SET_API_OFFLINE} />
        <ChangeSetCard changeSet={SAMPLE_CHANGE_SET_DECIDED} api={CHANGE_SET_API_DECIDED} />
      </div>
    ),
  },
  {
    id: "telemetry-card",
    state: "on-by-default build · off-by-default build",
    group: "TelemetryCard",
    title: "The one data switch",
    note: "Renders `null` in every build without a DSN, which is why the panel is exported separately from the card that asks the shell — this scene passes the two answers the shell can give. What to check: the Sends / Never-sends columns stack rather than crush at phone width, the check is `text-success` and the exclusions are muted (a promise, not a warning), and that the two-line intro above them does not reflow into a third line in either state. The paragraph this replaced was seventy-two words.",
    render: () => (
      <div style={{ display: "grid", gap: 16, maxWidth: 520 }}>
        <TelemetryPanel enabled defaultOn onToggle={() => {}} />
        <TelemetryPanel enabled={false} defaultOn={false} onToggle={() => {}} />
      </div>
    ),
  },
  {
    id: "folder-tiles",
    state: "found and used · found, never used · moved since",
    group: "Toolbox catalogue",
    title: "Folder tiles",
    note: "A folder this computer has granted (issue 603), as the Toolbox draws it among the connected sources. Click one: the panel says what Duct does there and holds Revoke, which asks first and then takes the folder from every chat at once. A folder that was moved says Not found in amber, and its panel says to revoke it and add it again from its new place.",
    render: () => (
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(22rem, 100%), 1fr))" }}>
        <FolderTile grant={SCENE_FOLDERS.grants[0]} onRevoke={async () => true} />
        <FolderTile grant={{ grant_id: "g4", name: "Campaign images", available: true, last_used: 0 }} onRevoke={async () => true} />
        <FolderTile grant={SCENE_FOLDERS.grants[2]} onRevoke={async () => true} />
      </div>
    ),
  },
  {
    id: "skill-tiles",
    state: "the skills Duct ships",
    group: "Toolbox catalogue",
    title: "Skill tiles",
    note: "A skill is a job Duct knows how to do, so there is nothing to connect: the tile is the quiet one, its kind line says Skill and who publishes it, and the panel holds one sentence to ask for and what waits for the person. The only button that does anything opens the canvas.",
    render: () => (
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(22rem, 100%), 1fr))" }}>
        {SKILLS.map((skill) => <SkillTile key={skill.name} skill={skill} />)}
      </div>
    ),
  },
  {
    id: "job-transcripts",
    state: "this computer in use · its model downloading · not set up, a key in use · a download that failed · in a browser",
    group: "Your AI",
    title: "Transcripts, opened: this computer or online",
    note: "The two cards are the two places a transcript can be made, each standing for the model it would use. Pressing a card makes it the one in use and lists its models under it. The open card carries the warm band. Check the fit bar on the computer's list (hover it for the numbers), that a download shows how far along it is and can be stopped, and that the switch under the list only appears while the computer is in use and a key could take over.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <JobPlacesScene jobId="transcripts" local={computer("ready")} />
        <JobPlacesScene jobId="transcripts" keys="none" local={computer("downloading", 281_000_000)} />
        <JobPlacesScene jobId="transcripts" local={computer("absent")} />
        <JobPlacesScene jobId="transcripts" keys="none" local={computer("failed", 120_000_000, "offline")} />
        <JobPlacesScene jobId="transcripts" keys="all" />
      </div>
    ),
  },
  {
    id: "job-pictures",
    state: "one key in use · every key, cheapest first to try · nothing can make one",
    group: "Your AI",
    title: "Pictures, opened: every model, with what the feed says about it",
    note: "One place, online, so one card: the model in use. Under it every model Duct offers, the ready ones first. The line under a name and the price are the catalogue's (sizes, reference pictures, see-through backgrounds, the maker's price). Google and OpenAI bill by tokens, so they say By size and carry no number. Try the search (vector, grok) and Cheapest first with every key. The last is a ChatGPT plan alone: the card offers the key worth adding.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <JobPlacesScene jobId="pictures" />
        <JobPlacesScene jobId="pictures" keys="all" pick="gpt-image-2.5-sunburst" />
        <JobPlacesScene jobId="pictures" keys="none" />
      </div>
    ),
  },
  {
    id: "job-video",
    state: "one key in use · nothing can make one",
    group: "Your AI",
    title: "Video, opened: the same page",
    note: "The same component. No feed has a price per clip, so no row shows one, and with three models there is no search box to look broken over them.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <JobPlacesScene jobId="video" />
        <JobPlacesScene jobId="video" keys="none" />
      </div>
    ),
  },
  {
    id: "your-ai-plan",
    state: "a ChatGPT plan and nothing else",
    group: "Your AI",
    title: "What you have, and what Duct can do with it",
    note: "The first tab of Your AI for someone who signed in with ChatGPT. One card, one job set up, and four rows that each say which key would set them up. Check that nothing here names a model or a tier, that the plan is called by its own name, and that its cost reads Included in your plan, never $0.",
    render: () => <YourAiScene state="plan" />,
  },
  {
    id: "your-ai-all",
    state: "a plan and one key in the keychain: everything set up",
    group: "Your AI",
    title: "Every job set up, each saying where it runs",
    note: "The plan thinks and writes; the key does the rest. Scheduled runs say while Duct is open, because a key kept on this computer is lent only while the app runs, and promising a run on a closed laptop would be false.",
    render: () => <YourAiScene state="all" />,
  },
  {
    id: "your-ai-none",
    state: "nothing connected, in the desktop app",
    group: "Your AI",
    title: "The first visit: nothing set up yet",
    note: "A welcome panel says what the screen is for and the three things worth knowing, in the app's first-run shape. Then the ways in: ChatGPT first with the one filled button, because this app can run the sign-in, and the card that adds a key. The panel goes once one thing is set up. Each job row still says which step would turn it on.",
    render: () => <YourAiScene state="none" />,
  },
  {
    id: "your-ai-computer",
    state: "a plan, and this computer: off · getting ready · on",
    group: "Your AI",
    title: "This computer, as one more thing she has",
    note: "Only in the desktop app, on a computer that can run a model. Not set up, the card's Set up this Mac is the page's one filled button and the Transcripts row offers the same step; pressing either starts the download on the card, with how much has arrived, how long is left and Stop. On, transcripts are set up with no key, and the row says This Mac.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <YourAiScene state="plan" local={computer("absent")} />
        <YourAiScene state="plan" local={computer("downloading", 281_000_000)} />
        <YourAiScene state="plan" local={computer("ready")} />
      </div>
    ),
  },
  {
    id: "your-ai-computer-cleaner",
    state: "this computer set up before it could place words: offered · arriving · stopped",
    group: "Your AI",
    title: "This computer, with one more download to get",
    note: "Marketer persona. She set this Mac up when it could only write transcripts. The card still says what it does and that her recordings stay on it; under that, one outline button gets the model that finds where each word starts and stops, with why in five words and the size. What to check: it is never the page's filled button, because nothing of hers is broken; pressing it shows the bar and Stop where the button was, and the Transcripts row stays set up throughout; once it is here the card says so in its one line and offers nothing.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <YourAiScene state="plan" local={computer("ready", 660_162_990, null, SET_UP_BEFORE)} />
        <YourAiScene state="plan" local={computer("ready", 660_162_990, null, { state: "downloading", doneBytes: 120_000_000 })} />
        <YourAiScene state="plan" local={computer("ready", 660_162_990, null, { state: "failed", doneBytes: 120_000_000, error: "offline" })} />
      </div>
    ),
  },
  {
    id: "your-ai-first-computer",
    state: "nothing connected, on a computer that can run a model",
    group: "Your AI",
    title: "The first visit, with this computer offered",
    note: "The welcome panel, then three ways in. ChatGPT leads and holds the one filled button, because it is the one step that turns on thinking and writing; this computer and a key are one press away.",
    render: () => <YourAiScene state="none" local={computer("absent")} />,
  },
  {
    id: "your-ai-loading",
    state: "before the server answers",
    group: "Your AI",
    title: "Loading claims nothing",
    note: "A row that said Add a key for the half second before the status arrived would be a wrong instruction shown to exactly the people who have a key. Each row waits instead.",
    render: () => <YourAiScene state="loading" />,
  },
  {
    id: "usage-projects",
    state: "three projects · one chosen",
    group: "UsagePanel",
    title: "Usage, narrowed to one project",
    note: "The project picker shows only to someone with more than one project: a filter with one option does nothing. The second name is long on purpose; the trigger keeps one line and the window switch wraps under it on a phone.",
    render: () => (
      <UsagePanel
        isSignedIn={() => true}
        loadProjects={async () => USAGE_PROJECTS}
        loadUsage={async ({ windowDays }) => ({ ...USAGE_WITH_PLAN, window_days: windowDays })}
      />
    ),
  },
  {
    id: "usage-chatgpt-plan",
    state: "some calls on a key · some on the ChatGPT plan",
    group: "UsagePanel",
    title: "Usage when part of it ran on a ChatGPT plan",
    note: "Money first: one figure, then where it went and what it paid for. Calls on the ChatGPT plan are usage, never spend: the line under the figure says how many ran on the plan, and a row served wholly on the plan reads Included where the dollar figure goes. Open Tokens and models: the by-model list still says how many of a mixed row's calls the plan covered.",
    render: () => <UsageReport usage={USAGE_WITH_PLAN} modelName={(key) => key} />,
  },

  // ------------------------------------------------------------------ Shots
  // One customer's week, the same in every frame: these four scenes are what
  // scripts/shots captures for the README, from the story in
  // lib/__fixtures__/solo-story.mjs. They double as the richest examples of
  // each component, so they stay here even between screenshot runs.
  {
    id: "shot-change-set",
    state: "proposed — one destructive, one blocked by a guardrail",
    group: "ChangeSetCard",
    title: "The review card, from the story",
    note: "The change the insights agent proposes in Solo's week: a pause (destructive, so it asks), two negatives, and a budget raise the account's 25% guardrail blocks. Same object the session emits. What to check: one colour per row at most, the approve button is the plain primary even with a pause in the set, and the footer line says how many changes wait on a person.",
    render: () => (
      <div data-shot style={{ maxWidth: 680 }}>
        <ChangeSetCard changeSet={STORY_CHANGE_SET} />
      </div>
    ),
  },
  {
    id: "shot-chatgpt-card",
    state: "openai, signed in with a ChatGPT plan",
    group: "ProviderCard",
    title: "Continue with ChatGPT, signed in",
    note: "The desktop variant needs the shell: scripts/shots installs a `window.__TAURI__` stub that answers get_shell_info and chatgpt_status before the page loads. In a plain browser this renders the web variant (steps plus the download). Click the tile to open the dialog.",
    render: () => (
      <div className="conn-grid">
        <ProviderCard
          provider={PROVIDERS.find((p) => p.id === "openai")}
          logo={LOGOS.openai}
          status={{ id: "openai", source: "subscription", reachable: true, stored: false }}
        />
      </div>
    ),
  },
  {
    id: "shot-memory-timeline",
    state: "current facts: one replaced a target, one pinned, one to review",
    group: "MemoryTimeline",
    title: "What Duct remembers about Solo",
    note: "The project tab. The weekly signups goal was raised from 700 to 900, so the current row says what it replaced (the old row appears under ⋯ › Show replaced and dismissed); the CPA target is pinned; the watch the agent wrote this week waits for Keep or Dismiss on the row. What to check: icons centred on the two-line text, Keep/Dismiss on one line at 390px, the date menu's presets. Every write here is a no-op.",
    render: () => <StoryMemoryScene />,
  },
  {
    id: "memory-timeline-private",
    state: "your memory: three rules, one to review",
    group: "MemoryTimeline",
    title: "Only you",
    note: "The private tab: the person's own rules, grouped About you / Style / Methods / Corrections. One holds only on Solo (a private rule bound to one project); open a row for “Only on Solo” / “Use on every project”, and Remember asks where it applies. The agent's proposal came from a project run and landed here, not on the project, because it describes the person. Every write here is a no-op.",
    render: () => <StoryMemoryScene items={PRIVATE_MEMORIES} groups={USER_KIND_GROUPS} binding={{ projectId: "solo", projectName: "Solo" }} />,
  },
  {
    id: "shot-connectors",
    state: "five connected, four waiting",
    group: "ConnectorTile",
    title: "Solo's connections",
    note: "The stack behind the story week: the five sources the insights agent pulls, connected and saved to the account, beside four it has not needed yet. Real logos, the page's own descriptions. What to check: three tiles per row at 1040px, connected and not-connected read as different at a glance without the dot doing all the work.",
    render: () => (
      <div className="conn-grid" data-shot style={{ padding: 24 }}>
        {STORY_CONNECTORS.map((c) => (
          <ConnectorTile
            key={c.id}
            logo={LOGOS[c.id]}
            title={c.title}
            description={c.description}
            tone={c.connected ? "on" : "off"}
            status={c.connected ? "Connected" : "Not connected"}
            storage={c.connected ? STORAGE_CLOUD : STORAGE_NONE}
            onClick={() => {}}
          />
        ))}
      </div>
    ),
  },
  {
    id: "shot-plan-board",
    state: "one week: two posted, one drafted, two planned",
    group: "PlanKanban",
    title: "The story week on the board",
    note: "The plan the content agent writes in the story, with the posts it links to. Covers come from the shots mock (MEDIA_DIR); in a plain dev server the two posted cards and the draft show the no-image state instead. The empty Discarded lane is not rendered.",
    render: () => (
      <div style={{ height: 640, display: "flex" }}>
        <PlanKanban plan={STORY_PLAN} postsById={STORY_POSTS} />
      </div>
    ),
  },
  {
    id: "publish-review-scored",
    state: "scored 56, needs work · one hard and one soft failure · fixes under every marker",
    group: "PublishReviewPanel",
    title: "Pre-publish review, in the post pane",
    note: "The post pane's Review tab once the agent has scored the post, built to be scanned: the score as a ring, the two fixes worth doing first (Fix this sends one instruction to the agent and goes back to the post), the failed checks as chips, and the six markers as tiles that open to their verdict and fix. The score is the server's: the six markers at its own weights, less a penalty per failed check. Check that hard failures (red) come before soft ones (amber), that a tile opens to its fix, and that the buttons are there only because a session is open.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_SCORED} onReview={() => {}} onFix={() => {}} />
      </div>
    ),
  },
  {
    id: "publish-review-personas",
    state: "scored · three audience personas react · one would scroll past",
    group: "PublishReviewPanel",
    title: "How the audience reacts",
    note: "The reviewer role-plays each persona saved in Brand settings beside someone matching none of them. The openings show their votes as dots, the audience's pick marked and one tap from slide 1. Once the panel has beaten a coin on the brand's past posts, a grid shows who would stop, comment, save, share and visit the profile, a dot each. Each persona is a face and a name; their reaction, why they'd scroll past and what would win them open on a tap. Check that the pick stands out, that an empty dot reads as quiet rather than an error, and that a long name truncates.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_WITH_PERSONAS} onReview={() => {}} onFix={() => {}} />
      </div>
    ),
  },
  {
    id: "publish-review-panel-untested",
    state: "scored · panel not tested on past posts · personas react like anyone",
    group: "PublishReviewPanel",
    title: "An audience panel with nothing to test it on",
    note: "A brand with fewer than five measured posts: the panel is words only, no yes/maybe/no chips, and the heading says to read it as a guess. These personas also react exactly as Anyone scrolling does, so the warning asks for lines the audience really said. Check that the warning reads as advice, not an error.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_PANEL_UNTESTED} onReview={() => {}} />
      </div>
    ),
  },
  {
    id: "publish-review-stale",
    state: "scored, then the post was edited · every check passes",
    group: "PublishReviewPanel",
    title: "A score from before the last edit",
    note: "The checks are recomputed on every read, so they are current; the reviewer's judgement is not, and the amber line says so. The read-only detail page has no session, so there is no Review again button.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_STALE} />
      </div>
    ),
  },
  {
    id: "publish-dialog",
    state: "form · what goes out, the review's cut, accounts, when",
    group: "PublishModal",
    title: "Publish a post",
    note: "Opens on what goes out: the cover, the caption as it will read (folded at four lines with a way to read it all), the hashtags and the slide count. Then the review's cut, the accounts as rows with their platform and scheduler, and when. Post now sends and shows the sending state; it never closes itself.",
    render: () => <PublishDialogScene />,
  },
  {
    id: "publish-dialog-loading",
    state: "loading · accounts and the fresh post",
    group: "PublishModal",
    title: "While the accounts load",
    note: "The form's shape as skeletons: the cover and caption, an account row, the when choices. A grey sentence used to stand in for all of it.",
    render: () => <PublishDialogScene loading />,
  },
  {
    id: "publish-dialog-sending",
    state: "sending · click Post now",
    group: "PublishModal",
    title: "While it sends",
    note: "Press Post now: the cover under a spinner, who it is going to, and what is being sent. The dialog cannot be dismissed until the scheduler answers. The done state is the publish-dialog scene after the same click: where it went, a link once live, and Done.",
    render: () => <PublishDialogScene sending />,
  },
  {
    id: "publish-dialog-tiktok-draft",
    state: "done · a generated clip saved as a TikTok draft",
    group: "PublishModal",
    title: "After a TikTok draft",
    note: "Pick Save as a TikTok draft, then send. TikTok drops every post setting from a draft, so the done state says to paste the caption, with a button that copies it, and to turn on the AI-generated label for a clip a model made.",
    render: () => <PublishDialogScene video />,
  },
  {
    id: "publish-review-dialog",
    state: "compact cut · score and checks",
    group: "PublishReviewPanel",
    title: "In the publish dialog",
    note: "The last look before posting: the score and the failed checks. The fixes live on the Review tab; in the dialog they buried the Post button. Nothing here disables publishing, and the subtitle says so.",
    render: () => (
      <div style={{ maxWidth: 512, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_SCORED} compact />
      </div>
    ),
  },
  {
    id: "publish-review-unscored",
    state: "never reviewed · checks only · no session",
    group: "PublishReviewPanel",
    title: "Checks without a score",
    note: "What the publish dialog shows for a post the agent never reviewed: the server's checks, and how to get a score. In a live session the post pane shows a Review before publishing button instead, once every slide has its image.",
    render: () => (
      <div style={{ maxWidth: 512, padding: 20 }}>
        <PublishReviewPanel assessment={REVIEW_UNSCORED} compact />
      </div>
    ),
  },
  {
    id: "text-post-x-thread",
    state: "X · a post near the limit and three replies · one publishes, two by hand",
    group: "TextPostEditor",
    title: "An X post, edited where it will be read",
    note: "The post and its replies as the feed threads them, each with its count against X's 280 (amber past 90%, red over) and a copy button. Only the first reply publishes — PostBridge posts it as the first reply — so the other two say so in amber: the author posts them. Type into any part; the counter follows. Add a reply, remove one, and check the thread line joins exactly the parts that follow each other.",
    render: () => <TextPostScene initial={X_THREAD_POST} />,
  },
  {
    id: "text-post-linkedin-fold",
    state: "LinkedIn · past the fold · a first comment that does not publish",
    group: "TextPostEditor",
    title: "A LinkedIn post and what the feed shows before “see more”",
    note: "LinkedIn cuts a post at about 210 characters behind “see more”, so the dashed box shows the reader's first screen: the hook has to work there alone. The first comment is for the author to paste once the post is live, and says so. Shorten the post under 210 and the box disappears.",
    render: () => <TextPostScene initial={LINKEDIN_POST} />,
  },
  {
    id: "text-post-over-limit",
    state: "X · over 280 · no replies",
    group: "TextPostEditor",
    title: "Over the platform's limit",
    note: "The counter turns red and the review marks it a hard failure: X refuses the post, so this is not a style note. The agent's writer refuses the same draft before saving it.",
    render: () => <TextPostScene initial={X_OVER_POST} />,
  },
  {
    id: "post-card-text",
    state: "a text post on the Posts tab · no picture",
    group: "PostCard",
    title: "A text post's card",
    note: "A text post has no thumbnail, so the card shows its opening words, faded at the bottom, where a carousel shows its cover. The status pill and the platform badge sit on a plain card here, with no dark gradient behind them.",
    render: () => (
      <div className="grid max-w-md grid-cols-2 gap-4 p-5">
        <PostCard post={X_THREAD_POST} />
        <PostCard post={LINKEDIN_POST} />
      </div>
    ),
  },
  {
    id: "drafts-queue",
    state: "three drafts waiting · one slot from history",
    group: "DraftsQueue",
    title: "The drafts queue on the Posts tab",
    note: "The Posts tab opens on its Waiting chip while any draft is unanswered (issue 266): plan-day drafts and chat drafts alike, any channel, newest first. Each card says when it would go out and why: the account's own best hour once five posts on that channel have numbers, else the channel's default. Approve opens the publish dialog on that time; Edit in chat opens the post's workspace; Skip asks one of five reasons and turns it into a feedback memory the content agent's next draft reads. A long LinkedIn post folds behind Show all. What to check: Approve is the heaviest thing on each card, and Skip sits right, out of the way.",
    render: () => (
      <div className="p-5">
        <DraftsQueue
          posts={QUEUE_DRAFTS}
          projectId="p"
          loadSlot={queueSlot}
          skip={(id) => new Promise((resolve) => setTimeout(() => resolve({ id, status: "discarded" }), 400))}
          aside={<ReminderSetting surface="shell" />}
        />
      </div>
    ),
  },
  {
    id: "drafts-queue-empty",
    state: "the last draft answered",
    group: "DraftsQueue",
    title: "Nothing waiting",
    note: "What the Waiting view says once the last draft is answered. The chip stays while it is the one selected, so the view never loses its label; on the next visit the tab opens on All instead.",
    render: () => (
      <div className="p-5">
        <DraftsQueue posts={[]} projectId="p" loadSlot={queueSlot} aside={<ReminderSetting surface="browser" />} />
      </div>
    ),
  },
  {
    id: "reminder-setting",
    state: "the daily notice's time",
    group: "ReminderSetting",
    title: "When the daily notice arrives",
    note: "One notice a day, \"3 drafts ready\", through the desktop shell or a browser tab that granted notifications, and only while the app is not being looked at. Per device, beside the queue. Hidden where nothing can notify, because a setting for a notice that can never arrive is a promise the page breaks.",
    render: () => (
      <div className="p-5">
        <ReminderSetting surface="shell" />
      </div>
    ),
  },
  {
    id: "writing-samples",
    state: "two posts pasted",
    group: "WritingSamples",
    title: "Writing samples on the Brand tab",
    note: "Posts the brand already wrote (issue 271). The text writer reads them before every X or LinkedIn draft, and a carousel caption hears them too, so a draft starts in a real voice. Up to five, 1,500 characters each, counted under each field. What to check: the counter sits right under its own field, and Add a post disables at five.",
    render: () => <WritingSamplesScene initial={[X_THREAD_POST.caption, LINKEDIN_POST.caption]} />,
  },
  {
    id: "writing-samples-empty",
    state: "nothing pasted yet",
    group: "WritingSamples",
    title: "Before the first sample",
    note: "One empty field rather than an empty list: the placeholder says what goes in it.",
    render: () => <WritingSamplesScene initial={[]} />,
  },
  {
    id: "voice-rules-default",
    state: "Duct's defaults",
    group: "VoiceRulesFields",
    title: "Voice rules, never touched",
    note: "The rules every project had as constants until issue 271, shown as settings: the banned list as chips, the two switches on. Change anything and Back to Duct's defaults appears. The writer refuses an X or LinkedIn draft with a banned word and says which, so the list is a promise, not a hint.",
    render: () => <VoiceRulesScene initial={VOICE_DEFAULTS} customised={false} />,
  },
  {
    id: "voice-rules-custom",
    state: "a build-in-public founder's rules",
    group: "VoiceRulesFields",
    title: "Voice rules, customised",
    note: "Clients may be named and the mechanism may be shown; each switch's line says what it means in its current position, not in the other one.",
    render: () => <VoiceRulesScene initial={VOICE_BUILD_IN_PUBLIC} customised />,
  },
  {
    id: "post-card-failed",
    state: "a scheduled post PostBridge failed · with and without a reason",
    group: "PostCard",
    title: "A post that didn't go out",
    note: "The board asks PostBridge about a scheduled post once its time has passed (issue 311). A failure gets the Failed chip and PostBridge's own sentence under the title; when PostBridge gave none, the card says so in its own words. Publishing again is the way out.",
    render: () => (
      <div className="grid max-w-md grid-cols-2 gap-4 p-5">
        <PostCard post={{ ...X_THREAD_POST, id: "failed-1", status: "failed", publish_error: "The X account needs reconnecting." }} />
        <PostCard post={{ ...LINKEDIN_POST, id: "failed-2", status: "failed", publish_error: "" }} />
      </div>
    ),
  },
  {
    id: "post-metrics-x",
    state: "X post published through PostBridge · nothing syncs",
    group: "PostMetricsForm",
    title: "An X post's numbers",
    note: "PostBridge published it but does not report X numbers, so every metric is an input, as for a post made outside Duct. Compare A posted post's numbers, where four counts sync.",
    render: () => (
      <div className="max-w-2xl p-5">
        <PostMetricsForm post={X_METRICS_POST} save={previewSaveMetrics(X_METRICS_POST)} />
      </div>
    ),
  },
  {
    id: "post-metrics-synced",
    state: "published through PostBridge · four counts synced, saves typed in",
    group: "PostMetricsForm",
    title: "A posted post's numbers",
    note: "The four counts PostBridge syncs sit above the form as read-only figures; the inputs are only what it cannot pull. Change a value and Save lights up; save it and \"Updated\" moves to now while the inputs keep what was typed. Drag the frame through 36rem: the two rows of two become one row of four, and the inputs must stay bottom-aligned when a label wraps.",
    render: () => (
      <div className="max-w-2xl p-5">
        <PostMetricsForm post={METRICS_SYNCED_POST} save={previewSaveMetrics(METRICS_SYNCED_POST)} />
      </div>
    ),
  },
  {
    id: "post-metrics-manual",
    state: "posted from the platform's own app · nothing synced, nothing entered",
    group: "PostMetricsForm",
    title: "A posted post's numbers",
    note: "No PostBridge link, so all eight metrics are inputs and there is no synced row and no \"Updated\" line. The hint changes with it: nothing here updates on its own.",
    render: () => (
      <div className="max-w-2xl p-5">
        <PostMetricsForm post={METRICS_MANUAL_POST} save={previewSaveMetrics(METRICS_MANUAL_POST)} />
      </div>
    ),
  },
  {
    id: "post-metrics-error",
    state: "save rejected · the inputs keep what was typed",
    group: "PostMetricsForm",
    title: "A posted post's numbers",
    note: "Type a number and press Enter: the form submits, the save fails, and the alert says so under the hint without clearing anything the person typed.",
    render: () => (
      <div className="max-w-2xl p-5">
        <PostMetricsForm post={METRICS_SYNCED_POST} save={previewSaveFails} />
      </div>
    ),
  },
  {
    id: "vendor-key-postbridge",
    state: "owner · PostBridge not connected yet",
    group: "VendorKeyForm",
    title: "Connecting a vendor account",
    note: "The Accounts tab before a PostBridge key is saved; Discover shows the same card for Apify. The field is a password input and Connect stays off until something is typed. Paste anything and press Enter: the preview accepts the key after a beat, the way the real save waits for the vendor to answer. In a narrow pane the button drops under the field.",
    render: () => (
      <div className="p-5">
        <VendorKeyForm
          vendor="PostBridge"
          homeUrl="https://app.post-bridge.com"
          description="Duct posts through PostBridge, using your own account. Log in to PostBridge, copy your API key, and paste it here."
          onConnect={() => new Promise((resolve) => setTimeout(resolve, 900))}
        />
      </div>
    ),
  },
  {
    id: "vendor-key-refused",
    state: "owner · Apify refused the key",
    group: "VendorKeyForm",
    title: "Connecting a vendor account",
    note: "Submit any key: the save fails the way a wrong key does, and the server's sentence appears under the field, announced, with the field marked invalid and what was typed kept.",
    render: () => (
      <div className="p-5">
        <VendorKeyForm
          vendor="Apify"
          homeUrl="https://console.apify.com"
          description="Discover searches TikTok through Apify, on your own account, so the scraping is billed to you. Log in to Apify, copy your API token, and paste it here."
          onConnect={() => Promise.reject(new Error("Apify didn't accept that key. Copy it again from your Apify account."))}
        />
      </div>
    ),
  },
  {
    id: "vendor-key-inline",
    state: "inline · Apify refused the key",
    group: "VendorKeyForm",
    title: "The key field inside a row",
    note: "The same field with no card around it, for a row that already says what the vendor is for (the Plans tab's checklist). Submit any key: the refusal appears under the field the same way it does in the card.",
    render: () => (
      <div className="max-w-sm p-5">
        <VendorKeyForm layout="inline" vendor="Apify" homeUrl="https://console.apify.com" onConnect={() => refuseKey("apify")} />
      </div>
    ),
  },
  {
    id: "vendor-key-collaborator",
    state: "collaborator · the owner hasn't connected PostBridge",
    group: "VendorKeyForm",
    title: "Connecting a vendor account",
    note: "A project uses its owner's key, so a collaborator gets no form, only who to ask.",
    render: () => (
      <div className="p-5">
        <VendorKeyForm vendor="PostBridge" homeUrl="https://app.post-bridge.com" isOwner={false} onConnect={() => Promise.resolve()} />
      </div>
    ),
  },
  {
    id: "plan-board-channel",
    state: "mid-month · one channel picked · list",
    group: "PlanBoardView",
    title: "The board on one channel",
    note: "The channel chips in the header filter the list, the Kanban and the calendar alike, and the progress line under the plan's name counts what is shown: pick TikTok and the bar is TikTok's. The line itself is a period, a bar and words; posted, missed and to-go each have a word, so it reads in greyscale.",
    render: () => <PlanScenario id="mid-month" channel="tiktok" />,
  },
  {
    id: "plan-board-empty",
    state: "voice and pillars set, no connector yet",
    group: "PlanDayOne",
    title: "The Plans tab, before the first plan",
    note: "The first screen of Content Studio for a new project, and the usual case after the audit: the voice and pillars it drafted, neither connector's key saved. It used to be a dashed \"No plan yet\" box. Now it says what a plan is, reads back what Duct will plan from, takes the PostBridge and Apify keys right in their rows, asks how far ahead to plan (the month in progress, or 1 week, 2 weeks, 30 days, each naming its dates), and shows a sample week in the same list the plan workspace uses. Paste anything into a key field and press Enter: the preview refuses it the way a wrong key is refused. What to check: the button is the heaviest thing on the screen; the checklist sits beside the sample from @3xl and above it below that; the sample is dimmed, labelled and cannot be tabbed into.",
    render: () => (
      <div className="p-5">
        <PlanDayOne brand={PLAN_BRAND_READY} accounts={[]} scheduler={NO_SCHEDULER} vendors={PLAN_VENDORS_MISSING} onStart={() => {}} onOpenTab={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-day-one-fresh",
    state: "nothing set yet",
    group: "PlanDayOne",
    title: "A project with no brand context",
    note: "Every source missing. Voice and pillars say what Duct does about them (it asks) and offer the tab that fixes them; the scheduler and Apify rows link to the Toolbox shelf that connects them. The button still works: the agent asks for what is missing before it plans.",
    render: () => (
      <div className="p-5">
        <PlanDayOne brand={PLAN_BRAND_EMPTY} accounts={[]} scheduler={NO_SCHEDULER} vendors={PLAN_VENDORS_MISSING} onStart={() => {}} onOpenTab={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-day-one-ready",
    state: "everything set",
    group: "PlanDayOne",
    title: "All four sources ready",
    note: "Voice, four pillars, two linked accounts and Apify connected. The plan learns from those accounts' own results, which is what the strategy band on a finished plan reports; the research row points at Discover, because only posts saved there reach the plan.",
    render: () => (
      <div className="p-5">
        <PlanDayOne brand={PLAN_BRAND_READY} accounts={PLAN_ACCOUNTS} scheduler={A_SCHEDULER} vendors={PLAN_VENDORS_CONNECTED} onStart={() => {}} onOpenTab={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-day-one-collaborator",
    state: "a collaborator, owner hasn't connected either key",
    group: "PlanDayOne",
    title: "When the keys are someone else's",
    note: "A project spends its owner's PostBridge and Apify keys, so a collaborator gets no field, only who to ask.",
    render: () => (
      <div className="p-5">
        <PlanDayOne brand={PLAN_BRAND_READY} accounts={[]} scheduler={NO_SCHEDULER} vendors={PLAN_VENDORS_COLLABORATOR} onStart={() => {}} onOpenTab={() => {}} />
      </div>
    ),
  },
  {
    id: "analytics-no-scheduler",
    state: "no scheduler connected",
    group: "ConnectorGate",
    title: "Analytics, before any scheduler",
    note: "What the tab does, what unlocks it, and the stat row it fills in, drawn by the real cards over invented numbers. Its one button opens the Toolbox on Publishing, where schedulers are connected.",
    render: () => (
      <div className="p-5"><AnalyticsGate publishers={SCHEDULERS_NONE} /></div>
    ),
  },
  {
    id: "analytics-linked-empty",
    state: "a scheduler connected · one account linked · nothing reported yet",
    group: "AnalyticsView",
    title: "Analytics with an account and no posts",
    note: "Linked and empty is not the same zero as unlinked and empty: the first asks for a post, the second for a link. This one names the linked account and its scheduler and sends the person to the plan board; it never says Link an account.",
    render: () => (
      <div className="p-5">
        <AnalyticsView
          projectId="preview"
          onLinkAccounts={() => {}}
          reads={{
            publishers: async () => SCHEDULERS_BOTH,
            linked: async () => [{ account_id: "acc_li", publisher: "zernio", platform: "linkedin", username: "kestrel" }],
            // With an account linked at Zernio only Zernio is asked, so a stale
            // key at the other scheduler raises no notice here.
            analytics: async () => ({ rows: [], notices: [] }),
          }}
        />
      </div>
    ),
  },
  {
    id: "discover-no-apify",
    state: "Apify not connected",
    group: "ConnectorGate",
    title: "Discover, before Apify",
    note: "One button, to the Toolbox's Research shelf where Apify is connected; who pays for the scraping is said under it. The example is two real result cards over invented posts.",
    render: () => (
      <div className="p-5"><DiscoverGate isOwner /></div>
    ),
  },
  {
    id: "discover-no-apify-collaborator",
    state: "a collaborator, owner hasn't connected Apify",
    group: "ConnectorGate",
    title: "Discover, when the key is the owner's",
    note: "No Toolbox button: the project spends its owner's key, so anyone else is told who connects it.",
    render: () => (
      <div className="p-5"><DiscoverGate isOwner={false} /></div>
    ),
  },
  {
    id: "accounts-no-scheduler",
    state: "nothing connected, every channel off",
    group: "AccountsTab",
    title: "Accounts, before any scheduler",
    note: "The schedulers section opens on its pitch: what the tab does once one is connected, and the accounts list it fills in. Its one button opens the Toolbox on Publishing, where schedulers are connected. The channels list stays usable under it, because a channel can be on with no scheduler at all.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_NONE} save={PREVIEW_SAVE} /></div>
    ),
  },
  {
    id: "accounts-two-schedulers",
    state: "both connected, Zernio primary, one account linked",
    group: "AccountsTab",
    title: "Accounts at two schedulers",
    note: "Two schedulers can be connected (in the Toolbox); the picker says which one posts go out through, and the linked count counts only its accounts. Each channel row says in one line how it is posted: via the primary scheduler, by hand, or off. X is on with one account at Zernio and none linked, so the tab links it as it opens (a channel switched on is \"post here\"): watch its row turn from \"In Zernio, not linked yet\" to \"1 account via Zernio\".",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_BOTH} save={PREVIEW_SAVE} /></div>
    ),
  },
  {
    id: "accounts-no-primary",
    state: "both connected, no Primary picked, nothing linked",
    group: "AccountsTab",
    title: "Accounts waiting on a Primary",
    note: "LinkedIn and X are on and the schedulers hold accounts for both, but no Primary is picked, so nothing can post through them yet. The rows name the scheduler holding the account and the header says what to do; \"by hand\" is kept for a channel with no account anywhere.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_NO_PRIMARY} save={PREVIEW_SAVE} /></div>
    ),
  },
  {
    id: "accounts-scheduler-collaborator",
    state: "a collaborator, owner hasn't connected one",
    group: "AccountsTab",
    title: "When the scheduler is the owner's to connect",
    note: "A project publishes through its owner's scheduler, so the gate tells anyone else who sets it up rather than sending them to a Toolbox shelf whose key would never be used here.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_COLLABORATOR} save={PREVIEW_SAVE} /></div>
    ),
  },
  {
    id: "accounts-by-hand",
    state: "no scheduler, Blog and LinkedIn on by hand, Blog open",
    group: "AccountsTab",
    title: "Channels with no scheduler",
    note: "A channel that is on with no account behind it is posted by hand, and the plan still covers it. Blog is open on its profile: the person's words about the channel ride into the agent's opening turn, and an article channel offers only Article as its media.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_BY_HAND} save={PREVIEW_SAVE} defaultOpen={["blog"]} /></div>
    ),
  },
  {
    id: "accounts-other-scheduler",
    state: "Zernio primary, PostBridge holds the TikTok account",
    group: "AccountsTab",
    title: "An account at the scheduler that is not primary",
    note: "Only the primary scheduler's accounts can be linked, because that is the one a post goes out through. An account held at the other scheduler is shown muted with where it is, so switching Primary is the fix and the row is not a dead end.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_OTHER_SCHEDULER} save={PREVIEW_SAVE} defaultOpen={["tiktok"]} /></div>
    ),
  },
  {
    id: "accounts-channel-open",
    state: "LinkedIn open: guide popover, accounts, profile",
    group: "AccountsTab",
    title: "A channel opened",
    note: "What the agent is told, at a glance: the cadence in one line, the limits as chips, and Make / Wins / Avoid behind the \"?\" (the card's chevron is the only expander). Under it the accounts at the primary scheduler with Link, and the profile form. Link does the whole job: the channel goes on, the fields fill from the account, every media kind is on. Media chips commit on click, fields on blur or Save; all chips on is the stored empty list.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_CHANNEL_OPEN} save={PREVIEW_SAVE} defaultOpen={["linkedin"]} defaultGuideOpen={["linkedin"]} /></div>
    ),
  },
  {
    id: "accounts-german",
    state: "a German-length display name, bio and notes",
    group: "AccountsTab",
    title: "A channel profile at German length",
    note: "The fields grow with what is typed and the display name truncates nowhere: a long profile must not widen the row or push the switch off its line.",
    render: () => (
      <div className="p-5"><AccountsTab projectId="preview" load={ACCOUNTS_GERMAN} save={PREVIEW_SAVE} defaultOpen={["linkedin"]} /></div>
    ),
  },
  {
    id: "plan-day-one-unknown",
    state: "brand context failed to load",
    group: "PlanDayOne",
    title: "When the sources cannot be read",
    note: "The checklist is left out rather than reporting every source as missing: a failed read and an empty brand are different facts. The same goes for one connector whose status could not be read: its row and its share of the count drop out.",
    render: () => (
      <div className="p-5">
        <PlanDayOne brand={null} accounts={null} vendors={{}} onStart={() => {}} onOpenTab={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-period-picker",
    state: "Oct 7, Nov 1 with a plan from Nov 10, and Oct 28",
    group: "PlanPeriodPicker",
    title: "How far ahead a new plan looks",
    note: "The Plans tab's \"Plan ahead\" and \"New plan\" menus, and the toggles the first-run screen uses for the same choice. Every option names the dates it will plan, by the run's own rules: the month in progress, or 1 week, 2 weeks, 30 days, never more than 30. What to check: \"Plan ahead\" starts on Nov 1 and stops the day before the plan already made from Nov 10, so the month is offered as \"9 days\" and the longer lengths, which come to the same dates, are not offered twice; the toggles are for Oct 28, so the month is November, not the four days left of October.",
    render: () => <PlanPeriodScene />,
  },
  {
    id: "feed-plan-dialog",
    state: "GitHub connected, the defaults",
    group: "FeedPlanDialog",
    title: "Plan from your work: the setup sheet",
    note: "Opened from the plan board's \"From your work\" button (the first-run screen says the same). The defaults are the answer, so the sheet is the sources as rows and one Options line that says what the rest is set to. Source code is one row whatever hosts the code; the host is named in its line, and a picker appears only once a second host exists. What to check: Find stories is the heaviest thing; the GitHub mark shows on its pale stone in both themes and in WebKit; every row is one target; unticking everything disables Find stories and says why.",
    render: () => <FeedDialogScene />,
  },
  {
    id: "feed-plan-dialog-options",
    state: "Options open, 30 days back, 2 weeks ahead, 4 posts",
    group: "FeedPlanDialog",
    title: "The setup sheet with its options open",
    note: "The four tuning questions behind Options, each a segmented row. The private-code row only shows while source code is ticked, and its hint changes with the pick. What to check: every row stays on one line at phone width; the summary line truncates rather than wraps.",
    render: () => <FeedDialogScene showOptions initial={{ ...DEFAULT_FEED, lookBack: 30, horizon: 14, maxDays: 4, disclosure: "releases" }} />,
  },
  {
    id: "feed-plan-dialog-linear-notion",
    state: "Linear and Notion connected, Notion ticked without a database",
    group: "FeedPlanDialog",
    title: "The setup sheet with Linear and Notion",
    note: "Linear and Notion appear as rows only when the person has them connected. Ticking Notion asks for the one database to read, and Find stories waits until there is one. What to check: the database field sits under the rows, with its guidance under it.",
    render: () => <FeedDialogScene connected={["linear", "notion"]}
      initial={{ ...DEFAULT_FEED, sources: ["github", "linear", "notion"] }} />,
  },
  {
    id: "feed-plan-dialog-no-github",
    state: "no repository connected",
    group: "FeedPlanDialog",
    title: "The setup sheet without source code",
    note: "Source code has no checkbox and its line is the way to the Toolbox; Duct's own record stays ticked, so the sheet still starts. The private-code option is not offered.",
    render: () => <FeedDialogScene githubConnected={false} />,
  },
  {
    id: "feed-summary-strip",
    state: "five sources, 23 left out",
    group: "FeedSummary",
    title: "What a plan from shipped work read",
    note: "The strip above the plan pane while the stories are found and after: the window, the sources as chips that open the PR, release or brief, and one folded line for what was left out. What to check: the chips wrap rather than widen the pane; opening the line lists each reason with its count.",
    render: () => (
      <div className="w-full max-w-xl bg-background">
        <FeedSummary payload={FEED_READ} />
      </div>
    ),
  },
  {
    id: "feed-summary-nothing-new",
    state: "a quiet fortnight: chores and bumps only",
    group: "FeedSummary",
    title: "Nothing new worth a post",
    note: "The whole pane when the read found nothing a reader would notice: the run ended with no model call, and the card says so, with the two ways on.",
    render: () => (
      <div style={{ height: 420, display: "flex" }} className="bg-background">
        <FeedSummary payload={FEED_QUIET} onLookFurther={() => {}} onPlanFromGoals={() => {}} />
      </div>
    ),
  },
  {
    id: "feed-summary-empty",
    state: "nothing came back at all",
    group: "FeedSummary",
    title: "An empty read",
    note: "No items and nothing left out usually means no repository is bound; the card points at the Toolbox.",
    render: () => (
      <div style={{ height: 420, display: "flex" }} className="bg-background">
        <FeedSummary payload={{ ...FEED_QUIET, items: [], left_out: {} }} onPlanFromGoals={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-list-feed-days",
    state: "two days planned from shipped work",
    group: "PlanList",
    title: "Feed days in the agenda",
    note: "A day from shipped work carries the idea it teaches and its sources under its title, at most two chips and +N. The other days are unchanged.",
    render: () => (
      <div style={{ height: 520, display: "flex" }} className="bg-background">
        <PlanList plan={PLAN_WITH_FEED_DAYS} onReviseDay={() => {}} />
      </div>
    ),
  },
  {
    id: "schedule-card-states",
    state: "waiting on you, running, needs you, on release, a report refresh, paused",
    group: "ScheduleCard",
    title: "Scheduled: one card per schedule",
    note: "The Scheduled page. What runs and when, the host it runs on, the state it is in, the last run with its cost and a way into the conversation it left, and the history behind a fold. What to check: the badge never wraps under the name; Needs you says what to do and links there; a paused card shows no next run.",
    render: () => (
      <div className="flex w-full max-w-2xl flex-col gap-3 bg-background p-4">
        {SCHEDULES.map((s) => (
          <ScheduleCard key={s.id} schedule={s} onRunNow={() => {}} onToggle={() => {}} onDelete={() => {}}
            loadHistory={async () => SCHEDULE_HISTORY} />
        ))}
      </div>
    ),
  },
  {
    id: "editor-review",
    state: "cuts proposed, one switched off, nothing applied",
    group: "Editor Studio",
    title: "Reviewing a cut list on the transcript",
    note: "The screen /editor/:id opens on once Duct has proposed cuts. The recording plays on the left and the words follow it; each kind of cut has one colour, on the player's bar, in the list and around the struck words. Play it: Cut is the edited video before anything is cut or rendered, Original the recording with every cut marked, and going between them keeps the moment. Struck words in a dashed box go; a dotted underline is a suggestion switched off. Click a time to play from there, a cut to keep it, two kept words to cut between them, or a kind's switch to keep all of it. What to check: the one filled button is Apply cuts; the counts and the bar follow every click; pointing at a kind fades the others on the bar; the player and the list stay in view while the words scroll; below 52rem they sit above the words.",
    render: () => <EditorScene video={EDITOR_PROPOSED} />,
  },
  {
    id: "editor-review-moments",
    state: "cuts proposed, for a take with three moments marked while it was recorded",
    group: "Editor Studio",
    title: "The moments you marked while recording",
    note: "Pressing the flag on the recorder's bar (or its key) marks a moment and changes nothing else. Here it is again: a flag over the player's bar and one in the words, before the word that was being said. The one on the bar plays from there. The one in the words opens what a mark is for (issue 968): play from here, start a chapter here (named from the words that follow, and then it says a chapter starts here), and from the second flag on, cut back to the last mark, which strikes the words between as your own cut and turns into Bring it back. Under the words the chapters can be renamed (click a name; Enter keeps it, Esc does not) and removed, and one started from a flag wears it. What to check: three flags on the bar in Original and in Cut (one marked inside a cut phrase sits where the cut joins); the flag in the words sits before the struck phrase, not inside it; a flag's menu stays inside the column at every width and closes on Esc and when a word is clicked; nothing else on the screen moved against editor-review but twelve pixels over the bar and the taller hint.",
    render: () => <EditorScene video={EDITOR_PROPOSED} offers={editorMoments} />,
  },
  {
    id: "editor-review-captions",
    state: "cuts proposed, where the helper can draw captions on the video",
    group: "Editor Studio",
    title: "Captions on the video",
    note: "Where the desktop app's helper can draw text (issue 965), a card under the cuts has one switch, on to begin with, and the player shows the captions the render will draw: the words that are kept, two lines at most, white on a dark band with square corners, low in the picture. What to check: press Play and the caption follows the words, with none while a cut phrase would have been said; switch a cut off and its words join the caption; switch Captions off and the band goes, the line under the switch says the caption file is still saved, and the button at the top says Apply captions once a list is applied; Original shows no captions while cuts are on; the band keeps inside the picture at every width and in full screen. The words are drawn in the app's font here and in Inter in the file, so a line's width differs a little. Without such a helper the card is not there and nothing else moves (editor-review-moments). The same holds for a recording with a letter the helper's font cannot write (Japanese, Hindi, Arabic): it would be drawn as an empty box, so no card and no captions on the video (issue 991).",
    render: () => <EditorScene video={EDITOR_PROPOSED} offers={editorCaptions} />,
  },
  {
    id: "editor-review-wait",
    state: "cuts proposed, one wait kept and sped up",
    group: "Editor Studio",
    title: "A wait that plays fast instead of being cut",
    note: "Five seconds or more with nobody talking is usually the screen at work (a page loading, an agent answering), so the helper keeps it, silent, at four to sixteen times the speed, and the viewer sees it happen. Here a stand-in helper takes 0:27 to 0:35 as one. What to check: the Cut card says how many waits and how long they now play, beside the same sign the player shows; play from 0:25: the picture runs fast with no sound, the mark sits in the top right corner clear of the camera, and it goes when the wait ends.",
    render: () => <EditorScene video={EDITOR_PROPOSED} compiles={editorCompilesAWait} />,
  },
  {
    id: "editor-review-old-app",
    state: "cuts proposed, in the Mac app before 0.11.0",
    group: "Editor Studio",
    title: "Reviewing a cut list with the earlier player",
    note: "The same screen where the desktop app cannot hand over the recording's sound. The player plays the recording and can skip the cuts, with a short gap at each. What to check: nothing moves against editor-review but the player's one switch.",
    render: () => <EditorScene video={EDITOR_PROPOSED} live={false} />,
  },
  {
    id: "editor-review-no-player",
    state: "cuts proposed, in an app from before the player",
    group: "Editor Studio",
    title: "Reviewing a cut list with no player",
    note: "The same screen where the shell cannot play a recording: the desktop app on Windows and Linux, and a Mac app from before 0.10.0. What to check: the words are wide and the list narrow beside them; no time is a button; nothing mentions a player.",
    render: () => <EditorScene video={EDITOR_PROPOSED} plays={editorNoPlayer} />,
  },
  {
    id: "editor-zooms",
    state: "a take from Duct's recorder: six zooms suggested from its clicks, one kept, one skipped",
    group: "Editor Studio",
    title: "Zooms suggested from where you clicked",
    note: "The Zooms tab, there only for a recording made in Duct with clicks on. Each run of clicks is one suggestion that eases in just before the first click, follows the clicks and eases out after. A row keeps or skips it and picks how far it goes in; picking a depth keeps it. Under the player the recording is laid out in lanes: the zooms (dashed until decided, orange once kept, faded when skipped), the video with the cut pieces taken out, and a tick per click. Play it: the picture zooms as the render will, and on the Cut tab only the kept ones play. What to check: the tab says how many; the header's Apply stays the screen's one filled button; a row's Keep and Skip undo themselves on a second press; the header's button reads Apply zooms when only zooms changed since the cut was applied.",
    render: () => <EditorScene video={EDITOR_ZOOMING} tab="zooms" offers={editorClicks} />,
  },
  {
    id: "editor-look",
    state: "applied and rendered, then Sky card picked and not applied yet",
    group: "Editor Studio",
    title: "Picking a look for the video",
    note: "The Look tab, there only when the helper on this computer lists a look for the recording (a landscape video, an up-to-date desktop app); every other Editor Studio scene stands for an app that lists none, and has no such tab. Plain is the screen as recorded. Sky card puts it on a rounded card over a soft sky, sized to the recording so nothing is cropped, and turns a take's camera into a rounded square in the corner. Each card is a small drawing made from the numbers the helper sent, and the player draws the chosen look from the same numbers, so what plays is the frame the render will have. Play it: the picture plays inside the card, the zoom kept at 0:28 of the original stays inside it, and the camera sits where the drawing shows. What to check: the header's button is the screen's one filled button and reads Apply look, with no scissors, because only the look changed since the cut was applied; picking Plain puts the player back as it was and the button goes, since the file on record was rendered from that list; the line under the cards is there only while the look on screen is not the one applied; below 52rem the cards sit under the player.",
    render: () => <EditorScene video={EDITOR_LOOKING} tab="look" outlets={EDITOR_OUTLETS} offers={editorLooks} />,
  },
  {
    id: "editor-publish",
    state: "applied and rendered, kit written",
    group: "Editor Studio",
    title: "The render and the publishing kit",
    note: "The Publish tab after Apply. The file's place inside the attached folder (never a path on the disk), then three titles, a description and tags written from the words that are left, then the card that sends the file out. Every field is editable and has a Copy; the description copies with the chapter lines under it. What to check: under the file's name is the caption file the same render wrote; Publish is the screen's one filled button once the render matches the list; the card shows the title that goes out and it follows Or use; Private is chosen until the person picks otherwise; picking another thumbnail frame changes the picture at the top, because that is what goes out.",
    render: () => <EditorScene video={EDITOR_RENDERED} tab="publish" outlets={EDITOR_OUTLETS} />,
  },
  {
    id: "editor-publish-card",
    state: "one channel, a thumbnail to pick, frames on their way, two accounts, no place for captions, too long, no scheduler, no channel, an older app, sending at 41%, going up, published with its views, refused",
    group: "Editor Studio",
    title: "Sending the finished video out",
    note: "Every state of the publish controls, as they sit under the video's picture and title on the Publish tab. The scheduler here is invented (Relay): the page names whichever one the backend says can carry the file. The file goes from this computer to the scheduler, never through Duct. What to check: each state is one decision and one button; an empty state says the one thing to do and links to it; a video too long for the account says both lengths and the button is off; a refusal is in the scheduler's own words; only a published video has a link. The thumbnail strip starts on the frame the video's picture shows and one frame is always picked; it shows only for an account whose scheduler sets a thumbnail, and frames still on their way hold their size. A published video says its views and when they were read, and nothing while they are unknown. The caption language is asked only where the render wrote a caption file and the account's scheduler passes one on; one language is always picked (the last one used, else the app's own), and a published video says which language went.",
    render: () => (
      <div className="@container flex w-full max-w-xl flex-col divide-y bg-background p-4">
        <PublishStateRow name="One channel" />
        <PublishStateRow name="A thumbnail to pick" stills={EDITOR_STILLS} />
        <PublishStateRow name="Thumbnail frames on their way" stills={EDITOR_STILLS_COMING} />
        <PublishStateRow name="Two accounts" outlets={EDITOR_OUTLETS_TWO} />
        <PublishStateRow name="A scheduler that passes on no caption file" outlets={EDITOR_OUTLETS_NO_CAPTIONS} />
        <PublishStateRow name="Too long for the account" outlets={EDITOR_OUTLETS_SHORT} />
        <PublishStateRow name="No scheduler connected" outlets={EDITOR_NO_SCHEDULER} />
        <PublishStateRow name="No channel that takes a long video" outlets={EDITOR_NO_CHANNEL} />
        <PublishStateRow name="An older desktop app" canUpload={false} />
        <PublishStateRow name="Sending" phase={EditorPhase.UPLOADING} progress={{ stage: "upload", done: 25_174_000, total: 61_400_000 }} />
        <PublishStateRow name="Going up" video={EDITOR_GOING_UP} />
        <PublishStateRow name="Published" video={EDITOR_PUBLISHED} />
        <PublishStateRow name="Refused by the scheduler" video={EDITOR_PUBLISH_FAILED} />
      </div>
    ),
  },
  {
    id: "editor-publish-tab",
    state: "applied and not rendered, rendering at 62%, rendered with no kit, published, a browser",
    group: "Editor Studio",
    title: "The Publish tab, step by step",
    note: "The whole tab at each step, top to bottom. It leads with a frame of the video and never with a paragraph. What to check: exactly one filled button at every step (Render in the header, then Write the kit, then Publish, then Open on YouTube); before a render the picture is the recording's with the length the cut will have; with no kit the page's heading is the only title; a browser has no frame (it never leaves the computer) and no button.",
    render: () => (
      <div className="flex w-full flex-col gap-10">
        <EditorScene video={{ ...EDITOR_RENDERED, render: null, kit: null }} tab="publish" />
        <EditorScene video={{ ...EDITOR_RENDERED, render: null }} tab="publish" phase={EditorPhase.RENDERING} progress={{ stage: "video", done: 1302, total: 2100 }} />
        <EditorScene video={{ ...EDITOR_RENDERED, kit: null }} tab="publish" outlets={EDITOR_OUTLETS} />
        <EditorScene video={EDITOR_PUBLISHED} tab="publish" outlets={EDITOR_OUTLETS} />
        <EditorScene video={EDITOR_RENDERED} tab="publish" canEdit={false} />
      </div>
    ),
  },
  {
    id: "editor-start",
    state: "added, not transcribed",
    group: "Editor Studio",
    title: "A video before anything is heard",
    note: "What opens from a recording nobody has transcribed: the recording, ready to play, and one card that says what Duct does next. A take with no name of its own is called by when it was made. What to check: it plays, seeks and mutes before anything is asked of the person; the one filled button is the card's; the card says nothing is cut until Apply.",
    render: () => <EditorScene video={EDITOR_TAKE} />,
  },
  {
    id: "editor-start-key",
    state: "added, and this computer has no key to transcribe with",
    group: "Editor Studio",
    title: "A video before anything is heard, with no key",
    note: "Transcribing runs on the person's own OpenRouter key. Where there is none the card says so before anything is pressed, and its button is the way to add one. What to check: the recording still plays; the need is said once, with no banner over the page.",
    render: () => <EditorScene video={EDITOR_TAKE} hasKey={editorNoKey} problem={{ step: "transcribe", code: JobCode.NO_KEY }} />,
  },
  {
    id: "editor-start-setup",
    state: "no key, and this Mac can transcribe after one download: press Set up this Mac",
    group: "Editor Studio",
    title: "A video before anything is heard: this Mac is set up in place",
    note: "Solo persona. She came to cut a recording and nothing of hers can find the words yet. The card sets this Mac up right here, in one short line and one button: press it and the download runs in the card, with how much has arrived and how long is left, then the card turns into the one button that starts the cut. She never leaves her recording. What to check: every state is one line and one thing to press, never a paragraph; how hard to cut is only asked once the card can run; the download is named as one, with its size; Stop is there while it runs; when it ends the card says the Mac is ready and the button is Transcribe and propose cuts.",
    render: () => <EditorScene video={EDITOR_TAKE} computer={{}} />,
  },
  {
    id: "editor-start-setup-states",
    state: "offered, downloading, stopped by a lost connection, files unreachable, could not check, a key too, ready with a key standing by, and after a key finished the job",
    group: "Editor Studio",
    title: "Setting this Mac up from a recording, every state",
    note: "Solo persona. The same card in each state the set-up can be in. A download that stops says why in words that are true: a lost connection says check your connection; files the host will not serve say her connection is fine. Where Duct cannot check what this Mac holds it says nothing was sent anywhere and offers to check again, never a key. With a key of hers that could transcribe, the normal button leads and the Mac is offered quietly under it. Ready with going online allowed, the card says who would finish and that the sound would then go online. After a run a key had to finish, it says so once. Last: this Mac is ready and nothing of hers can read the words, so the card says what the cut still needs before she presses.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <EditorScene video={EDITOR_TAKE} computer={{}} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "downloading", doneBytes: 281_000_000 }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "failed", doneBytes: 120_000_000, error: "offline" }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "failed", doneBytes: 0, error: "unavailable" }} />
        <EditorScene video={EDITOR_TAKE} computer={{ unsure: true, key: true }} />
        <EditorScene video={EDITOR_TAKE} computer={{ key: true }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, key: true, backup: true }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, key: true, backup: true }} fellBackTo="Google Gemini" />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, reads: false }} />
      </div>
    ),
  },
  {
    id: "editor-cleaner-cuts",
    state: "one set-up in two parts: its second half arriving · set up before, offered · arriving while she works · stopped · she has a key too",
    group: "Editor Studio",
    title: "Cleaner cuts come with the same set-up",
    note: "Marketer persona. Setting this Mac up brings two downloads as one: the card shows one bar and one size until both are here, and only then says ready. Someone who set it up before the second existed keeps a card that works, and under its button one line says what is wrong today (a cut can clip a word) with one outline button and the size of one more download. What to check: the filled button is always the one that starts her cut; pressing the small one puts the bar and Stop in its place and the line says when it starts to count; a download that stops says why and offers Try again; with a key and no set-up at all, the quiet offer is still the whole set-up.",
    render: () => (
      <div className="grid grid-cols-1 gap-12">
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, edges: { state: "downloading", doneBytes: 100_000_000, chained: true } }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, edges: SET_UP_BEFORE }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, edges: { state: "downloading", doneBytes: 120_000_000 } }} />
        <EditorScene video={EDITOR_TAKE} computer={{ state: "ready", doneBytes: 660_162_990, edges: { state: "failed", doneBytes: 120_000_000, error: "offline" } }} />
        <EditorScene video={EDITOR_TAKE} computer={{ key: true }} />
      </div>
    ),
  },
  {
    id: "editor-start-waits-edges",
    state: "on a computer that places the words: writing them down, finding where each starts and stops, reading them for cuts",
    group: "Editor Studio",
    title: "A video while Duct works on it, with the words placed",
    note: "The same wait on a computer that has the second model: one more step, after the words and before the cuts, in the list from the start so the card never grows a row while she watches. What to check: the card is one row taller than without and keeps that height through all four steps; Cancel is offered until the last step.",
    render: () => (
      <div className="flex w-full flex-col gap-10">
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.TRANSCRIBING} progress={{ stage: "transcribe", done: 3, total: 8, edges: true }} />
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.TRANSCRIBING} progress={{ stage: "edges", done: 5, total: 8, edges: true }} />
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.PROPOSING} progress={{ edges: true }} />
      </div>
    ),
  },
  {
    id: "editor-start-waits",
    state: "getting the audio, writing the words, reading them for cuts",
    group: "Editor Studio",
    title: "A video while Duct works on it",
    note: "The three waits between pressing the button and seeing the cuts, beside the recording. What to check, at the desktop app's own width too: the card keeps one width and one height through all three, the title is never squeezed by the line about time, and the recording does not move.",
    render: () => (
      <div className="flex w-full flex-col gap-10">
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.TRANSCRIBING} progress={{ stage: "audio", done: 0, total: 1 }} />
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.TRANSCRIBING} progress={{ stage: "transcribe", done: 3, total: 8 }} />
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.PROPOSING} />
      </div>
    ),
  },
  {
    id: "editor-nothing-to-cut",
    state: "a clean, short recording: no cuts, no chapters",
    group: "Editor Studio",
    title: "A recording with nothing to cut",
    note: "Good news, so it reads like it. There is nothing to approve, so the button asks for the video and does both steps. What to check: no zero is counted anywhere; the button is Render the video, never Apply cuts; chapters are left out under thirty seconds, because YouTube would take none. Click a word: it can be cut or its spelling fixed.",
    render: () => <EditorScene video={{ ...EDITOR_PROPOSED, probe: { ...EDITOR_PROPOSED.probe, seconds: 11 }, cut: { ...EDITOR_PROPOSED.cut, cuts: [] } }} />,
  },
  {
    id: "editor-start-states",
    state: "transcribing, the file gone, a file that will not play, no player",
    group: "Editor Studio",
    title: "A video before its cuts, when something is different",
    note: "Four pages, top to bottom. What to check: while it transcribes the card gives way to the progress and the recording still plays; a recording that was moved says so where the picture would be, with nothing to show in Finder; one that will not play can still be cut; with no player the card stands alone.",
    render: () => (
      <div className="flex w-full flex-col gap-10">
        <EditorScene video={EDITOR_TAKE} phase={EditorPhase.TRANSCRIBING} progress={{ stage: "transcribe", done: 3, total: 8 }} />
        <EditorScene video={EDITOR_NEW} plays={editorLost} />
        <EditorScene video={EDITOR_NEW} plays={editorUnplayable} />
        <EditorScene video={EDITOR_NEW} plays={editorNoPlayer} />
      </div>
    ),
  },
  {
    id: "editor-browser",
    state: "a browser: read-only",
    group: "Editor Studio",
    title: "The same video where there is no editor",
    note: "A browser can read the words and the list (they are the backend's) and cannot touch the recording. What to check: no Apply, no Render, no switches that work; one sentence says where to go.",
    render: () => <EditorScene video={EDITOR_PROPOSED} canEdit={false} />,
  },
  {
    id: "editor-steps",
    state: "audio, transcribing, proposing, applying, rendering at 62%",
    group: "Editor Studio",
    title: "A step in progress",
    note: "One card for every wait. The helper's steps carry a share and a Cancel; the model's carry neither, and say how long they take. Time left appears only once there is a pace to guess from. What to check: the title never wraps under the detail; Cancel render is the only button that names what it stops.",
    render: () => (
      <div className="flex w-full max-w-xl flex-col gap-3 bg-background p-4">
        <JobProgress phase={EditorPhase.TRANSCRIBING} progress={{ stage: "audio", done: 2, total: 8 }} onCancel={() => {}} />
        <JobProgress phase={EditorPhase.TRANSCRIBING} progress={{ stage: "transcribe", done: 3, total: 8 }} onCancel={() => {}} />
        <JobProgress phase={EditorPhase.PROPOSING} />
        <JobProgress phase={EditorPhase.APPLYING} onCancel={() => {}} />
        <JobProgress phase={EditorPhase.RENDERING} progress={{ stage: "video", done: 1302, total: 2100 }} startedAt={0} now={290_000} onCancel={() => {}} />
      </div>
    ),
  },
  {
    id: "editor-problems",
    state: "no key, out of credit, recording moved, list changed, model failed, a send declined, the scheduler out of reach, a post refused",
    group: "Editor Studio",
    title: "A step that did not finish",
    note: "The helper and the backend answer with a code; these are the sentences. A problem a key fixes links to the keys; one that trying again can fix offers that; the model's own words, when there are any, sit under ours in mono. What to check: every sentence says what to do next.",
    render: () => (
      <div className="flex w-full max-w-xl flex-col gap-3 bg-background p-4">
        <EditorProblemNotice problem={{ step: "transcribe", code: JobCode.NO_KEY }} />
        <EditorProblemNotice problem={{ step: "transcribe", code: JobCode.NO_CREDIT }} onRetry={() => {}} />
        <EditorProblemNotice problem={{ step: "cut", code: JobCode.NOT_FOUND }} onRetry={() => {}} />
        <EditorProblemNotice problem={{ step: "cut", code: "stale" }} onRetry={() => {}} />
        <EditorProblemNotice problem={{ step: "propose", code: EditorProblem.MODEL_FAILED, message: "The provider is busy. Try again in a moment." }} onRetry={() => {}} />
        <EditorProblemNotice problem={{ step: "publish", code: JobCode.DECLINED }} />
        <EditorProblemNotice problem={{ step: "publish", code: EditorProblem.UPLOAD_OFFLINE }} />
        <EditorProblemNotice problem={{ step: "publish", code: EditorProblem.SCHEDULER_REFUSED, message: "Daily upload limit reached for this channel." }} />
      </div>
    ),
  },
  {
    id: "editor-desk",
    state: "cuts waiting, three recordings not edited, two other videos",
    group: "Editor Studio",
    title: "Editor Studio in the desktop app",
    note: "The list page's parts. The hero is the video whose cuts wait: a frame of it, what Duct proposed in a few numbers, and the screen's one filled button. Before Apply only the talking that goes is known, so the bar says about, and the pauses are named beside it. The shelf is the recordings in this project's folders that are not a video yet, newest first, each with a frame, its length and when it was made; the frames are taken on this computer and never leave it. What to check: the hero's picture sits beside its words from 48rem and over them below; a voiceover has an icon, not an empty box; a shelf tile's Edit buttons share one line whatever the names' lengths; the last tile opens New video.",
    render: () => <EditorDeskScene />,
  },
  {
    id: "editor-desk-looking",
    state: "the pictures are on their way",
    group: "Editor Studio",
    title: "Editor Studio while the helper looks at the recordings",
    note: "The page draws at once from names and dates; the helper takes about a second a recording the first time and keeps what it made. What to check: every picture's box is already its final size, so nothing moves when the frames arrive; the length is missing only where no video row knows it.",
    render: () => <EditorDeskScene pictures="looking" />,
  },
  {
    id: "editor-desk-names",
    state: "a helper from before pictures: names only",
    group: "Editor Studio",
    title: "Editor Studio with a helper that cannot look",
    note: "An older helper has no thumbnail job and an older app lists no dates. The page then draws no picture boxes at all, rather than boxes that never fill. What to check: the hero's figures sit beside its title from 48rem and under it below; a shelf tile is a name, where it is, and Edit.",
    render: () => <EditorDeskScene pictures="none" />,
  },
  {
    id: "recording-thumb",
    state: "looking, a frame, a tall recording, a voiceover, a frame that would not decode",
    group: "Editor Studio",
    title: "A recording's picture",
    note: "The box is 16:9 whatever the recording is, so a row of tiles lines up, and a tall recording is shown whole inside it. What to check: the length sits in the corner on every state that knows it, readable over a light or a dark frame; an icon says video or sound where there is no frame.",
    render: () => (
      <div className="grid w-full grid-cols-2 gap-4 bg-background p-6 @2xl:grid-cols-5">
        <RecordingThumb path="takes/onboarding-retake.mov" glance={undefined} />
        <RecordingThumb path="takes/tax-pot-walkthrough.mov" glance={editorGlance("takes/tax-pot-walkthrough.mov")} />
        <RecordingThumb path="shorts/tax-pot.mov" glance={{ seconds: 42, width: 1080, height: 1920, image: EDITOR_TALL_FRAME }} />
        <RecordingThumb path="voiceover/pricing-page.m4a" glance={editorGlance("voiceover/pricing-page.m4a")} />
        <RecordingThumb path="takes/damaged.mov" glance={{ seconds: 12.4, width: 1920, height: 1080, image: null }} />
      </div>
    ),
  },
  {
    id: "editor-new-take",
    state: "a take that landed since the last look; a long name; while it is measured; no picture yet",
    group: "Editor Studio",
    title: "A new recording, offered",
    note: "Whatever recorded it, a file written to an attached folder after the person last looked is offered here, one press from a proposed cut. The folder is read again when the window comes to the front, never on a timer. What to check: the button stays on the row from 28rem and goes under the picture below; a long name is cut to one line, never pushes the button; the close button never sits on the words.",
    render: () => {
      const take = (path) => ({ grant: EDITOR_FOLDER, path, modified: Date.now() });
      return (
        <div className="app-main flex w-full max-w-3xl flex-col gap-4 bg-background p-6">
          <NewTakeNotice take={take("takes/tax-pot-walkthrough.mov")} glance={editorGlance("takes/tax-pot-walkthrough.mov")} onEdit={() => {}} onDismiss={() => {}} />
          <NewTakeNotice take={take("Screen Recording 2026-12-09 at 14.02.11 with the client call about the September changelog.mov")} glance={{ image: null }} onEdit={() => {}} onDismiss={() => {}} />
          <NewTakeNotice take={take("takes/pricing-page-tour.mov")} glance={editorGlance("takes/pricing-page-tour.mov")} adding onEdit={() => {}} onDismiss={() => {}} />
          <NewTakeNotice take={take("phone/IMG_0042.MOV")} glance={undefined} onEdit={() => {}} onDismiss={() => {}} />
        </div>
      );
    },
  },
  {
    id: "editor-record-flow",
    state: "interactive: Record, choose what to record, clicks, recording with Stop, saved",
    group: "Editor Studio",
    title: "Record in Duct, the whole walk",
    note: "The stand-in shell answers like the desktop app will, on a Mac where Duct has never recorded: the mic and then the camera come on a moment after the set-up opens (as if macOS asked and the person said yes), Choose what to record hands back a Safari window half a second later (as if picked in Apple's picker), the Clicks pill leads to its screen and Turn on there allows at once, Start closes the dialog and the header's Record becomes Stop with a clock, and Stop saves after a moment and opens the saved recording. Nothing records. What to check: one filled button at every step; the pick survives the trip to the clicks screen and back; the clock never jumps width as it counts; the dialog comes back on its own when the recording is saved.",
    render: () => <RecordFlowScene />,
  },
  {
    id: "editor-record-setup",
    state: "just opened: nothing picked yet, every permission allowed",
    group: "Editor Studio",
    title: "Record · set up, before choosing",
    note: "What to record is chosen in Apple's own picker, so the set-up shows the three things a person can record and one filled button that opens it. Start recording is there but off and outlined, so the filled button is the only one. What to check: Choose is focused, so Record then Enter opens the picker; a press shows a spinner on it while the picker is up; the four pills sit on one row from 36rem and wrap below.",
    render: () => <RecordStepScene />,
  },
  {
    id: "editor-record-picked",
    state: "a Safari window picked: its picture, Just the page, and whose sound",
    group: "Editor Studio",
    title: "Record · set up, ready to start",
    note: "The pick as the shell names it, with Change beside it, and Start recording now the filled button and focused. A browser window offers Just the page. A window or an app carries only its own sound, which is how Apple's capture works, so one line says so while Computer sound is on; a screen carries everything and shows no line. Each pill turns its track on or off; Camera and Mic have a caret for the device, Mic a live level. What to check: a pill that is on carries a tick (the mic its level) and one switched off a crossed-out icon, so neither state is said by colour alone; the tracks are remembered when the dialog opens again; the sound line goes when Computer sound is switched off.",
    render: () => <RecordSetupScene />,
  },
  {
    id: "editor-record-picked-edges",
    state: "edge: a long window title with no picture; the mic refused once; clicks never switched on",
    group: "Editor Studio",
    title: "Record · set up, with a mic macOS blocks",
    note: "A pill shows what will really record, so a mic the person once refused reads as off however it was left, and so do clicks nobody has switched on. A take with no voice is the mistake found too late, so a line under the pills says the voice will not be recorded, and why. Pressing Mic allows it here (in the app it opens the pane in System Settings, since macOS will not ask twice). A pick with no picture shows its kind's mark, small, and a long title is cut to one line and never pushes Change off the row. What to check: Start recording is still on, since nothing here stops a recording; the voice line goes the moment Mic is on.",
    render: () => <RecordSetupScene pick={RECORDER_PICKS.long} access={MIC_DENIED} />,
  },
  {
    id: "editor-record-screen",
    state: "a whole screen picked: every sound the Mac plays, so no line about sound",
    group: "Editor Studio",
    title: "Record · set up, a whole screen",
    note: "A screen has no tabs to hide and carries all the sound, so neither Just the page nor the sound line shows. What to check: the dialog is the same height class as with a window picked, less those two lines.",
    render: () => <RecordSetupScene pick={RECORDER_PICKS[SourceKind.SCREEN]} />,
  },
  {
    id: "editor-record-screen-unnamed",
    state: "edge: a screen as the desktop app hands it back, with no name and no picture",
    group: "Editor Studio",
    title: "Record · set up, a screen with no name",
    note: "The desktop app holds no words of its own, so a screen arrives with its size and no name. The card says Screen in the reader's language, with the size under it, and never an empty line.",
    render: () => <RecordSetupScene pick={RECORDER_PICKS.unnamed} />,
  },
  {
    id: "editor-record-clicks",
    state: "from the Clicks pill: the way to the switch in System Settings",
    group: "Editor Studio",
    title: "Record · let Duct see where you click",
    note: "Clicks are the one permission macOS will not give from a prompt: the switch is in System Settings, under a name that mentions the keyboard, and macOS may restart Duct once it is on. So this is never shown unasked. The drawing is the pane the person lands in, with every other app's row blank; the last line says what Duct listens to. What to check: Turn on is the one filled button and focused; Record without clicks goes back to the set-up with the pick kept.",
    render: () => <RecordClicksScene />,
  },
  {
    id: "editor-record-no-folder",
    state: "edge: something picked, no folder attached yet",
    group: "Editor Studio",
    title: "Record · set up with nowhere to save",
    note: "A recording goes into a folder the person attached, never anywhere else. With none, Start recording waits and the dialog offers to attach one. What to check: the reason sits above the footer, and Start is off, not hidden.",
    render: () => <RecordSetupScene folder={null} />,
  },
  {
    id: "editor-record-saved",
    state: "stopped: four tracks saved, with its picture and length",
    group: "Editor Studio",
    title: "Record · recording saved",
    note: "Where the recording went, and the one thing to do next: Edit in Editor Studio, which opens it with its cuts on the way. What to check: the picture is the screen's own frame at 16:9; a long name is cut to one line and never pushes Show in Finder; Record again sits apart, on the left.",
    render: () => <RecordStepScene recording={{ phase: RecordPhase.SAVED, file: RECORDED }} />,
  },
  {
    id: "editor-record-failed",
    state: "edge: the Mac ran out of space before Start",
    group: "Editor Studio",
    title: "Record · when it does not start",
    note: "A recording that could not start says why and what to do, in one line, in Duct's words: no code or English from the shell reaches the screen. What to check: Record again leads back to the set-up, with nothing picked.",
    render: () => <RecordStepScene recording={{ phase: RecordPhase.FAILED, code: RecordCode.NO_SPACE }} />,
  },
  {
    id: "editor-record-stopped-early",
    state: "edge: the window closed mid-recording, and the part before was saved",
    group: "Editor Studio",
    title: "Record · stopped early, part saved",
    note: "A recording that stopped early but saved what it had shows that part, with the reason above it, and is as editable as any other. What to check: the description names only the tracks that were saved.",
    render: () => <RecordStepScene recording={{ phase: RecordPhase.FAILED, code: RecordCode.SOURCE_GONE, file: { ...RECORDED, seconds: 192, tracks: [Track.SCREEN, Track.MIC] } }} />,
  },
  {
    id: "editor-desk-measuring",
    state: "a recording being measured, and one that could not be",
    group: "Editor Studio",
    title: "The shelf while a recording is opened",
    note: "Edit measures the recording (a second or two) and opens it. What to check: only the pressed tile spins, every other way in is off meanwhile, and a recording that could not be read says so under the shelf.",
    render: () => <EditorDeskScene adding={`${EDITOR_FOLDER.grant_id}/takes/pricing-page-tour.mov`} problem={{ step: "probe", code: JobCode.NOT_FOUND }} />,
  },
  {
    id: "editor-list",
    state: "the desktop hero over three videos",
    group: "Editor Studio",
    title: "Editor Studio in a browser",
    note: "What /editor shows without the desktop app: what the editor does today (it promises no recording, zooms or posting, which are not built), one way to get it, the real transcript over a few invented sentences framed as an example, and the project's videos to read. What to check: the example sits beside the words from 56rem and under them below; a row's badge never wraps under its title; the length reads kept-from-source once a list is applied; a published row says its views before its length.",
    render: () => (
      <div className="app-main flex w-full flex-col gap-6 bg-background p-4">
        <EditorDesktopHero />
        <div className="flex flex-col gap-3">
          {[EDITOR_NEW, EDITOR_PROPOSED, EDITOR_PUBLISHED].map((video, n) => (
            <VideoCard key={n} video={editorSummary(video)} onDelete={() => {}} />
          ))}
        </div>
      </div>
    ),
  },
  {
    id: "editor-first",
    state: "a Mac that can record, a computer that cannot, an app from before one file could be added",
    group: "Editor Studio",
    title: "Editor Studio with nothing in it yet",
    note: "The first visit: what it does, the ways in, and the transcript with its cuts as an example. Where Duct can record, Record leads and one file is second, with the folder a line under them; on Windows, Linux or an older macOS the file is the one way in and is filled, and only a Mac says it can be dropped. The third is the app before 0.11.0: the folder alone. The header has no buttons of its own here, because it would only repeat these. What to check: one filled button in each; the example sits beside the words from 56rem and under them below.",
    render: () => (
      <div className="app-main flex w-full flex-col gap-6 bg-background p-6">
        <FirstVideo onRecord={() => {}} onAdd={() => {}} onFile={() => {}} drop />
        <FirstVideo onAdd={() => {}} onFile={() => {}} />
        <FirstVideo onRecord={() => {}} onAdd={() => {}} />
      </div>
    ),
  },
  {
    id: "editor-drop",
    state: "a file over the page",
    group: "Editor Studio",
    title: "Dropping a recording",
    note: "The whole window takes a drop, the New video dialog included, and one line says what will happen. What to check: it covers the window and not only the page's column; the page behind still reads as the page; nothing here can be clicked.",
    render: () => <DropScene />,
  },
  {
    id: "editor-drop-adding",
    state: "a large recording being copied",
    group: "Editor Studio",
    title: "Adding a dropped recording",
    note: "A copy on the same disk is instant, so this is only seen for a file from another one. What to check: the same box in the same place as before the drop.",
    render: () => <DropScene busy />,
  },
  {
    id: "editor-new-video-first",
    state: "no folder yet, and no key that can transcribe",
    group: "Editor Studio",
    title: "New video before anything is attached",
    note: "Two ways in and nothing to pick. The line about the key names every provider that would do, from the backend, so it never sends somebody to open an account they do not need.",
    render: () => <NewVideoScene folders={EDITOR_NO_FOLDERS} speech={editorNoKey} />,
  },
  {
    id: "editor-new-video-setup",
    state: "a folder attached, no key, and this Mac can transcribe after one download",
    group: "Editor Studio",
    title: "New video, with this Mac set up in the dialog",
    note: "Solo persona. Propose cuts is off until something can find the words. The dialog does not send her away to fix that: Set up this Mac starts the download here and shows it running, and the button comes alive when it ends. What to check: the block names the download and its size; while it runs there is one progress bar and Stop; nothing in the dialog is a dead end.",
    render: () => <NewVideoScene computer={{}} />,
  },
  {
    id: "editor-new-video",
    state: "a folder attached, five recordings, newest first, one just added and picked",
    group: "Editor Studio",
    title: "New video",
    note: "Which recording and how hard to cut. The tiles are the attached folder's recordings, newest first, each with a frame, its length and when it was made; the page never holds a path on the disk. What to check: the tiles shimmer at their final size and then fill; Propose cuts is off until a recording is picked; the picked tile is told by its border and its ground, not colour alone; the line beside the buttons says about what it will cost once a recording is picked, and what leaves the computer; a recording Duct made says so in place of its file name.",
    render: () => <NewVideoScene adder={EDITOR_ADDER} chosen={EDITOR_CHOSEN} />,
  },
  {
    id: "editor-new-video-names",
    state: "a helper from before pictures: names only",
    group: "Editor Studio",
    title: "New video with a helper that cannot look",
    note: "The same dialog where the helper has no thumbnail job and the app lists no dates: a tile is a name and where it is, in the shorter list it had before.",
    render: () => <NewVideoScene pictures={false} />,
  },
  {
    id: "plan-list-month",
    state: "a fresh 30-day plan, every post pending",
    group: "PlanList",
    title: "The plan as an agenda",
    note: "What the plan workspace shows once submit_plan runs: thirty posts in date order, grouped by week from the plan's first day, filterable by status. Pending rows carry no badge (thirty identical pills is noise); hovering one says Draft. What to check: the week header sticks while the list scrolls; platforms drop out of the row in a narrow pane before the title loses room.",
    render: () => (
      <div style={{ height: 640, display: "flex" }} className="bg-background">
        <PlanList plan={PLAN_MONTH} onReviseDay={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-list-story",
    state: "one week: two posted, one drafted, two pending",
    group: "PlanList",
    title: "A plan with posts moving",
    note: "The story week. Posted and drafted rows carry their status and time; a scheduled post would say Scheduled. The filter counts follow, and Discarded appears only once something is in it.",
    render: () => (
      <div style={{ height: 420, display: "flex" }} className="bg-background">
        <PlanList plan={STORY_PLAN} postsById={STORY_POSTS} onReviseDay={() => {}} />
      </div>
    ),
  },
  {
    id: "plan-row-dense",
    state: "every part of a row filled, at a phone's width",
    group: "PlanList",
    title: "The fullest agenda row",
    note: "One row with everything on it: just updated, a long pillar, a goal, a time and a Scheduled status, then the same with a long title. In a column this narrow the cover tile goes, the type is an icon, and the meta stays one line: the pillar gives way first, then the goal, and the status stays whole at the end. What to check: no row is wider than the frame, and Scheduled is never cut.",
    render: () => {
      const date = new Date(2026, 11, 3);
      const schedule = { kind: "scheduled", date, time: "10:00 AM" };
      const day = (topic) => ({ topic, pillar: "Freelance money habits that stick", objective: "Engagement", post_type: "slideshow", status: "draft", platforms: ["tiktok", "instagram"] });
      return (
        <ul className="@container w-[22rem] max-w-full rounded-lg border bg-background">
          <li><PostMiniCard variant="row" day={day("Net 30 is a choice")} schedule={schedule} updated /></li>
          <li><PostMiniCard variant="row" day={day("A quick guide to choosing what to charge a client who wants it yesterday")} schedule={schedule} updated /></li>
        </ul>
      );
    },
  },
  {
    id: "plan-strategy",
    state: "three channels, each on its own history",
    group: "PlanStrategy",
    title: "What the plan bets on, by channel",
    note: "One row per channel the plan's days are on: what that channel's own history says to lean on and to try, counted from its days, and how its share moved since the last plan and why. Instagram has no results yet, so it shows the mix it is trying; LinkedIn makes only text, so it leans on nothing. The agent's reasons are behind the ?, with the hook names written as words. Check: the channel names share one column from @xl and stack below it; the change line never wraps onto its own row at desktop width.",
    render: () => <div className="bg-card"><PlanStrategy strategy={PLAN_STRATEGY_MIX} days={PLAN_STRATEGY_DAYS} /></div>,
  },
  {
    id: "plan-strategy-card",
    state: "on the board page",
    group: "PlanStrategy",
    title: "The board's strategy card",
    note: "The same rows in the quiet card the full-bleed board route uses, where a ruled strip would float between the toolbar and the list.",
    render: () => <div className="bg-background p-4"><PlanStrategy strategy={PLAN_STRATEGY_MIX} days={PLAN_STRATEGY_DAYS} variant="card" /></div>,
  },
  {
    id: "plan-strategy-one-channel",
    state: "the board filtered to one channel",
    group: "PlanStrategy",
    title: "One channel picked",
    note: "With a channel chip picked on the board, the card says that channel's row alone, the way the list below shows that channel's posts alone.",
    render: () => <div className="bg-card"><PlanStrategy strategy={PLAN_STRATEGY_MIX} days={PLAN_STRATEGY_DAYS} channel="tiktok" /></div>,
  },
  {
    id: "plan-strategy-cold",
    state: "no posting history yet",
    group: "PlanStrategy",
    title: "The strategy of a first plan",
    note: "An account with nothing published: no channel leans on anything, each shows the mix it is trying, and the ? has only the agent's reason for testing.",
    render: () => <div className="bg-card"><PlanStrategy strategy={PLAN_STRATEGY_COLD} days={PLAN_STRATEGY_DAYS} /></div>,
  },
  {
    id: "plan-strategy-legacy",
    state: "a plan made before the channel mix",
    group: "PlanStrategy",
    title: "An older plan",
    note: "A plan stored before plans kept their channel mix has the agent's one choice and no per-channel facts: the choice lands on its busiest channel, the channel the prompt named, and the others show their mix. No up or down arrows, because nothing recorded the last plan's split.",
    render: () => <div className="bg-card"><PlanStrategy strategy={PLAN_STRATEGY_ALL_PROVEN} days={PLAN_STRATEGY_DAYS} /></div>,
  },
  {
    id: "plan-viewport-strategy",
    state: "a live plan with its strategy",
    group: "PlanViewport",
    title: "The plan pane in the workspace",
    note: "The right pane of a plan session once submit_plan has run: the name bar, the strategy, then the list. A plan made before strategies were recorded shows no strategy band at all.",
    render: () => (
      <div style={{ height: 720, display: "flex" }} className="bg-background">
        <div className="flex-1 min-w-0">
          <PlanViewport payload={{ type: "plan", ...PLAN_MONTH, strategy: PLAN_STRATEGY }} onReviseDay={() => {}} />
        </div>
      </div>
    ),
  },
  // The decision bar: a plan the agent submits is a proposal until the
  // person accepts it, and the bar under the header is that choice. Accept
  // and Reject call the real API here, so in the preview they end in the
  // inline error; Modify opens the note and sends nowhere.
  {
    id: "plan-viewport-proposed-replacing",
    state: "proposed · replaces a plan already running",
    group: "PlanViewport",
    title: "A proposal over a live plan",
    note: "Half way through a month with posts out and drafted, the agent proposes a new plan. The bar says what Accept does to the running one (from today on, drafted posts stay) and offers Accept, Modify, Reject. Sweep the width: the buttons drop under the line on a phone, and nothing is under 24px.",
    render: () => <PlanViewportScene scenario="mid-month" status="proposed" replaces />,
  },
  {
    id: "plan-viewport-proposed-fresh",
    state: "proposed · nothing to replace",
    group: "PlanViewport",
    title: "A first proposal",
    note: "No live plan for the period, so the line is the short one: Accept saves it. Click Modify: the note opens under the bar with its label, Cancel and Send; Send is off until something is typed.",
    render: () => <PlanViewportScene scenario="fresh" status="proposed" />,
  },
  {
    id: "plan-viewport-day-change",
    state: "proposed · one day changed",
    group: "PlanViewport",
    title: "A change to one day",
    note: "What revise_plan_days puts in the pane when the person asks for one day: that day alone, the new topic over the old one, the type that moved as before → after, and a line saying the other days stay. Accept writes this day and nothing else.",
    render: () => <PlanViewportScene status="proposed" replaces change="one" />,
  },
  {
    id: "plan-viewport-week-change",
    state: "proposed · four days of a week changed",
    group: "PlanViewport",
    title: "A change to a week",
    note: "Four days at once: a hook moved, a channel moved, a series and objective set on a day whose topic stayed (no Was line), and a topic long enough to wrap. Field names are translated; values the agent wrote (hooks) lose their underscores.",
    render: () => <PlanViewportScene status="proposed" replaces change="week" />,
  },
  {
    id: "plan-viewport-rework",
    state: "proposed · three days reworked, most tags moved",
    group: "PlanViewport",
    title: "A rework of several days",
    note: "The case that buried the decision: every day's idea moved and with it most of the planner's tags, so a list of before → after rows ran twenty lines for three days. Each day is a card now: the date as a calendar leaf, the new idea over the one it replaces (struck through), the type only when it moved, the new pillar and series as chips, and the planner's other tags folded under \"N more changes\" with their names, so they are one line until someone wants them.",
    render: () => <PlanViewportScene status="proposed" replaces change="rework" />,
  },
  {
    id: "plan-viewport-rework-accepted",
    state: "a rework of three days, accepted",
    group: "PlanViewport",
    title: "After Accept: which days changed",
    note: "Once a change to some days is saved, the pane goes back to the whole plan, where those days used to vanish among the rest. The bar says how many days were updated, an \"Updated\" filter is offered and opens first so the list starts on what moved, and each of those rows is tinted and says Updated in words. All is one tap away.",
    render: () => <PlanViewportScene status="accepted" replaces change="rework" />,
  },
  {
    id: "plan-viewport-day-change-rejected",
    state: "a change to one day, rejected",
    group: "PlanViewport",
    title: "A day change, discarded",
    note: "After Reject on a change to some days: the note says the plan stays as it was (a whole plan's says it was discarded), and the day turned down stays listed. Reject also tells the agent the changes were turned down, so it asks what to change instead.",
    render: () => <PlanViewportScene status="rejected" replaces change="one" />,
  },
  {
    id: "plan-viewport-accepted",
    state: "accepted",
    group: "PlanViewport",
    title: "The plan, saved",
    note: "What the pane shows once Accept has landed, or when the session's PLAN_GENERATED echo arrives with status accepted: the bar gives way to one chip and Draft the next post, which opens the post workspace on the first day from today still waiting for a draft (its topic in the tooltip). Accept sends nothing into the chat: the agent hears of it with the person's next message. A plan from before proposals existed has no status and shows nothing in this slot (the scene above).",
    render: () => <PlanViewportScene scenario="fresh" status="accepted" />,
  },
  {
    id: "plan-viewport-rejected",
    state: "rejected",
    group: "PlanViewport",
    title: "The proposal, discarded",
    note: "After Reject: a quiet note in the bar's slot, the proposed days still listed below so the person can see what they turned down. Nothing is deleted from the board.",
    render: () => <PlanViewportScene scenario="fresh" status="rejected" />,
  },
  // One question, the sources read, the answer: the transcript with nothing
  // around it. Three audiences ask the story week three things; the copy
  // comes from the story so the card never says something the session does not.
  ...Object.entries(STORY_ANSWERS).map(([key, a]) => ({
    id: `shot-answer-${key}`,
    state: `${key} · ${a.sources.length} sources read`,
    group: "AgentChat",
    title: `An answer, alone: ${a.question}`,
    note: "The rows of a session with the workspace removed: the user bubble, the memories it opened with, the collected-source steps done, the assistant bubble. 600px wide so the capture lands near 3:2, the landing pages' card window; wider and the crop takes the question. What to check: the user bubble stays at 82% and right-aligned, the steps read as muted history not live progress, and bold inside the answer is one span per finding, never a whole paragraph.",
    render: () => (
      <div data-shot style={{ maxWidth: 600, padding: "20px 20px 8px" }} className="bg-card">
        <TranscriptRow msg={{ role: ChatRow.USER, text: a.question }} />
        <TranscriptRow msg={{ role: ChatRow.MEMORY_RECALL, memories: a.recalled.map((id) => { const m = STORY_MEMORIES.find((x) => x.id === id); return { id, memory_id: id, title: m.title, kind: m.kind }; }) }} />
        <div className="mb-4">
          <StepProgress steps={a.sources.map((s, i) => ({ step_id: `collect_source_data:${s.id}:${i}`, label: s.label, status: StepStatus.SUCCESS, connector_id: s.id }))} />
        </div>
        <TranscriptRow msg={{ role: ChatRow.ASSISTANT, text: a.answer }} />
      </div>
    ),
  })),
  {
    id: "chat-code-and-long-link",
    group: "AgentChat",
    title: "A code block and a long link in a reply",
    state: "settled reply, highlighter loading on first sight",
    note: "The highlighter is not in the chat's first load: the first code block on screen fetches it, and until then the block is drawn plain in the same dark box at the same size, so only the token colours arrive late. Reload with the network throttled to see the swap. The link has no spaces to break at; it must wrap inside the column rather than scroll the transcript sideways at phone width.",
    render: () => (
      <div className="max-w-xl">
        <TranscriptRow
          msg={{
            role: "assistant",
            text: "The redirect chain is in the response headers:\n\n```bash\ncurl -sI https://example.com/pricing | grep -i location\n```\n\nThe canonical it lands on is https://example.com/pricing/plans/annual?utm_source=newsletter&utm_medium=email&utm_campaign=october-launch-reminder-second-send, which no internal link points to.",
          }}
        />
      </div>
    ),
  },
  {
    id: "artifact-chart",
    group: "Artifacts",
    title: "A chart artifact",
    state: "line chart, Recharts loaded on first sight",
    note: "Recharts loads when a chart is on screen, not with every screen that can show an artifact; a skeleton of the chart's own height holds the place, so nothing below it moves when the chart arrives.",
    render: () => (
      <ChartJsonView
        source={JSON.stringify({
          type: "line",
          title: "Organic sessions, last six weeks",
          x: "week",
          series: [{ key: "sessions", label: "Sessions" }, { key: "signups", label: "Sign-ups" }],
          data: [
            { week: "W1", sessions: 1240, signups: 31 },
            { week: "W2", sessions: 1310, signups: 35 },
            { week: "W3", sessions: 1180, signups: 29 },
            { week: "W4", sessions: 1420, signups: 41 },
            { week: "W5", sessions: 1510, signups: 44 },
            { week: "W6", sessions: 1630, signups: 52 },
          ],
        })}
      />
    ),
  },
  {
    id: "quick-check-questions",
    group: "Audit",
    title: "The free score: what it answers",
    state: "idle — under the field, before anything is checked",
    note: "Four questions, not twelve check names: a solo founder knows what 'can Google find it' means and not what a canonical is. Centred under the field on the SEO page.",
    render: () => <QuickCheckQuestions />,
  },
  {
    id: "quick-check-scan",
    group: "Audit",
    title: "The free score, reading",
    state: "scanning — seven stones in, the sitemap still out",
    note: "One stone a beat. A stone whose check waits on the crawl plan (robots.txt, the sitemap) stays the breathing outline until it answers. Each settled stone carries a glyph as well as its tint (WCAG 1.4.1); check it under vision=deuteranopia.",
    render: () => <QuickCheckScan checks={SOLO_QUICK_CHECK_WAITING.checks} revealed={7} />,
  },
  {
    id: "quick-check-score",
    group: "Audit",
    title: "The free score",
    state: "result — 71, good, the share card the weakest question",
    note: "The ring counts up once. The headline comes from the weakest question that has a failed check (lib/quickCheck.js headlineCode), never from a model, so it cannot claim more than the checks found. Below the @xl container width the ring stacks above the words.",
    render: () => <QuickCheckScore result={SOLO_QUICK_CHECK} host="solobudget.app" />,
  },
  {
    id: "quick-check-score-nearly",
    group: "Audit",
    title: "The free score",
    state: "edge: 96, healthy, one warning and nothing failed",
    note: "Warnings alone raise no alarm: the headline says what is true and the count under it names what is left. Read the headline against the badge; on a healthy score they must agree.",
    render: () => <QuickCheckScore result={SOLO_QUICK_CHECK_NEARLY} host="solobudget.app" />,
  },
  {
    id: "quick-check-groups",
    group: "Audit",
    title: "The free score: every check",
    state: "result — what each found, and the fix where it fell short",
    note: "One card per question. A warning or a failure gets one sentence that fixes it; a pass gets only what was found. Two columns from the @2xl container width.",
    render: () => <QuickCheckGroups checks={SOLO_QUICK_CHECK.checks} />,
  },
  {
    id: "quick-check-groups-waiting",
    group: "Audit",
    title: "The free score: every check, sitemap still reading",
    state: "partial — the score shown before the crawl plan answered",
    note: "After nine seconds the score shows anyway; the two checks still reading keep a spinner and fill in where they stand.",
    render: () => <QuickCheckGroups checks={SOLO_QUICK_CHECK_WAITING.checks} />,
  },
  {
    id: "provider-step",
    state: "in a browser, where the ChatGPT plan lives in the desktop app",
    group: "ProviderStep",
    title: "Step II on /start: how the full audit runs",
    note: "Two ways, one card each, sharing a left edge. A browser cannot run the ChatGPT sign-in, so the first card says where it works and links the download; it shows only when the backend allows the plan at all. The second is the key: providers as chips, the line under the title changing with the chip. One filled button on the stage, and the way out keeps her answer.",
    render: () => (
      <div style={{ maxWidth: 520, padding: 24 }}>
        <ProviderStep
          onVerified={() => {}}
          onSkip={() => {}}
          startLabel="Start the full audit"
          skipLabel="Not now, keep my answer"
          loadProviders={async () => ({ providers: [], chatgptAuthEnabled: true })}
        />
      </div>
    ),
  },
  {
    id: "provider-step-leaving",
    state: "“Not now” was pressed and the next page is loading",
    group: "ProviderStep",
    title: "Step II, on the way out",
    note: "The way out waits a beat and then loads a route, about three seconds on a slow connection. The pressed button shows a spinner and neither can be pressed again; before this the tap changed nothing on screen.",
    render: () => (
      <div style={{ maxWidth: 520, padding: 24 }}>
        <ProviderStep
          onVerified={() => {}}
          onSkip={() => {}}
          startLabel="Start the full audit"
          skipLabel="Not now, keep my answer"
          leaving
          loadProviders={async () => ({ providers: [], chatgptAuthEnabled: true })}
        />
      </div>
    ),
  },
  {
    id: "provider-step-key-only",
    state: "the backend's ChatGPT switch is off",
    group: "ProviderStep",
    title: "Step II, a key only",
    note: "With the plan switched off there is nothing to point at, so no first card and no divider: the key card alone, under the default labels the SEO page's card uses.",
    render: () => (
      <div style={{ maxWidth: 520, padding: 24 }}>
        <ProviderStep onVerified={() => {}} onSkip={() => {}} loadProviders={async () => ({ providers: [], chatgptAuthEnabled: false })} />
      </div>
    ),
  },
  {
    id: "quick-answer",
    state: "no description, and a sentence on the share card",
    group: "QuickAnswer",
    title: "The first answer on /start",
    note: "Her link the way a search result shows it. The description is missing and her share card has a sentence, so the dashed space fills with her own line and empties again, on a loop; with motion reduced it stays on Today. Nothing here is written by a model: check that every word in the result is in the fixture. Three fixes, failures first, in the page's order.",
    render: () => (
      <div style={{ maxWidth: 480, padding: 24 }}>
        <QuickAnswer
          result={SOLO_QUICK_CHECK}
          site={{ url: "https://solobudget.app/", title: "Solo — budgeting for people who invoice", description: "Track income, set aside tax and see what you can spend, built for people who invoice.", favicon: "" }}
          host="solobudget.app"
          name="Solo"
          pages={48}
        />
      </div>
    ),
  },
  {
    id: "quick-answer-gap",
    state: "no description anywhere, a title too short, the crawl still reading",
    group: "QuickAnswer",
    title: "The first answer on /start",
    note: "No sentence of hers to show, so the space stays empty and the caption says who fills it meanwhile. The title carries its tag in Duct's type on Google's picture. The last line says the crawl is still reading.",
    render: () => (
      <div style={{ maxWidth: 480, padding: 24 }}>
        <QuickAnswer
          result={{
            ...SOLO_QUICK_CHECK,
            checks: SOLO_QUICK_CHECK.checks.map((c) =>
              c.id === "title" ? { ...c, status: "warn", facts: { text: "Solo", length: 4, bound: "short" } } : c,
            ),
          }}
          site={{ url: "https://solobudget.app/", title: "Solo", description: "", favicon: "" }}
          host="solobudget.app"
          name="Solo"
          pages={1}
          reading
        />
      </div>
    ),
  },
  {
    id: "quick-answer-icon-refused",
    state: "the site's icon will not load",
    group: "QuickAnswer",
    title: "The first answer on /start",
    note: "Plenty of sites refuse to have their icon loaded from elsewhere. The letter stands in (components/SiteIcon.jsx); the browser's broken-image glyph beside her own name read as Duct breaking.",
    render: () => (
      <div style={{ maxWidth: 480, padding: 24 }}>
        <QuickAnswer
          result={SOLO_QUICK_CHECK_NEARLY}
          site={{ url: "https://solobudget.app/", title: "Solo", description: "", favicon: "/icons/no-such-icon.svg" }}
          host="solobudget.app"
          name="Solo"
          pages={48}
        />
      </div>
    ),
  },
  {
    id: "quick-answer-clean",
    state: "every check passes",
    group: "QuickAnswer",
    title: "The first answer on /start",
    note: "Nothing to fix: no list, no chip, the result as it is, and the count says twelve fine. The way on is still the full audit, offered by what it adds.",
    render: () => (
      <div style={{ maxWidth: 480, padding: 24 }}>
        <QuickAnswer
          result={{
            ...SOLO_QUICK_CHECK,
            score: 100,
            checks: SOLO_QUICK_CHECK.checks.map((c) =>
              c.id === "description"
                ? { ...c, status: "pass", facts: { text: "Track income, set aside tax and see what you can spend. Solo is budgeting built for people who invoice.", length: 128 } }
                : { ...c, status: "pass" },
            ),
          }}
          site={{ url: "https://solobudget.app/", title: "Solo — budgeting for people who invoice", description: "", favicon: "" }}
          host="solobudget.app"
          name="Solo"
          pages={48}
        />
      </div>
    ),
  },
  {
    id: "quick-check-deep",
    group: "Audit",
    title: "The way on to the full audit",
    state: "a model connected — the audit one click away",
    note: "Sold by what the score could not see: one page lit among the ones the sitemap lists. Two counts, never mixed: 48 listed, 35 read, and the audit promises the 35. The competitors are the project's own.",
    render: () => <DeepAuditCard pages={48} read={35} competitors={["Ledgerly", "Tallyo"]} hasModel onRun={() => {}} />,
  },
  {
    id: "quick-check-deep-connect",
    group: "Audit",
    title: "The way on, no model yet",
    state: "no model — the provider list opened in the card",
    note: "The key is asked for here, after the score, not before anything was shown. The two cards are /start's ProviderStep; in the desktop app the first is Continue with ChatGPT.",
    render: () => <DeepAuditCard pages={48} read={35} competitors={[]} hasModel={false} defaultConnecting onRun={() => {}} />,
  },
  {
    id: "quick-check-deep-no-sitemap",
    group: "Audit",
    title: "The way on, a site with no sitemap",
    state: "edge — nothing to count",
    note: "No sitemap, so no number to promise: the headline says the audit follows the homepage's links instead.",
    render: () => <DeepAuditCard pages={0} hasModel onRun={() => {}} />,
  },
  ...[
    ["offer", "Google Ads not connected: the offer", { loadConnected: async () => false, hasModel: false }],
    ["connected", "back from Google, an AI set up: the question, ready to ask", { loadConnected: async () => true, hasModel: true, defaultJustConnected: true }],
    ["connected-no-model", "back from Google, no AI yet: what is missing, and no dead button", { loadConnected: async () => true, hasModel: false, defaultJustConnected: true }],
  ].map(([id, state, props]) => ({
    id: `ads-next-${id}`,
    group: "Audit",
    title: "From the free score to the ads answer",
    state,
    note: "The homepage promises the ad that wastes money; the free check answers about the website. Quieter than the full-audit card above it: outline button, plain card.",
    render: () => <AdsNextCard {...props} />,
  })),
  {
    id: "site-health-report",
    group: "Audit",
    title: "SEO report",
    state: "Solo's audit: nine areas, five fixes, a plan",
    note:
      "The site-health artifact (src/artifacts/site-health) drawn from Solo's audit in the story, the same data the old thirteen-screen report was handed. What to check: the first screen holds the score, the verdict and five cards and nothing else; the first card is the largest; each problem appears once. The wheel is the artifact's own block, in a sandboxed frame: hover an arc on a phone-width frame and the caption names it. Open a door at the bottom: it opens in place, and a second door replaces the first. It follows the theme, so look at it dark too.",
    render: () => <SiteHealthReport data={STORY_AUDIT} onFix={() => {}} />,
  },
  {
    id: "site-health-report-pins",
    group: "Audit",
    title: "SEO report, with comment pins",
    state: "two threads: one answered, one waiting",
    note:
      "Press Comment, then click a spot or drag over an area, type, send: the comment goes to the agent with the part's address, and an area with the words under it (shown in the popover). Pin 1 has an answer; pin 2 pulses because Duct is still reading it. A pin sits at the spot it was dropped, as a fraction of its block, so resize the frame and it follows. In comment mode the report's own buttons do not fire. Tick resolves a thread and its pin goes.",
    render: () => <PinnedReportScene />,
  },
  {
    id: "site-health-report-busy",
    group: "Audit",
    title: "SEO report, while the agent is answering",
    state: "the fix buttons wait",
    note: "A fix was just handed to the agent, so there is nobody to hand a second one to. The buttons are disabled, not gone: a button that vanishes reads as a bug.",
    render: () => <SiteHealthReport data={STORY_AUDIT} onFix={() => {}} busy />,
  },
  {
    id: "site-health-report-healthy",
    group: "Audit",
    title: "SEO report, a site with nothing urgent",
    state: "edge: no ranked fixes, no verdict, two findings",
    note: "An audit that ranked no priorities and wrote no headline (an older report, or a small clean site). The cards are left out, not drawn empty; the page closes up; the doors still open what little was found.",
    render: () => <SiteHealthReport data={HEALTHY_AUDIT} onFix={() => {}} />,
  },
  {
    id: "site-health-report-stored",
    group: "Audit",
    title: "SEO report, nowhere to send a fix",
    state: "no agent to ask: the cards have no button",
    note: "An audit with no conversation to return to. The cards still say what to do; they do not offer a button that could do nothing.",
    render: () => <SiteHealthReport data={STORY_AUDIT} />,
  },
  {
    id: "artifact-contract-failed",
    group: "Audit",
    title: "An artifact whose data breaks its contract",
    state: "error: the run is not drawn at all",
    note: "A run that does not match the artifact's data schema (here the score is a word and the band is one the schema has never heard of). Nothing is drawn from it: a block handed the wrong shape draws something plausible and wrong. The person is told and what to do.",
    render: () => (
      <div className="p-5">
        <ArtifactView artifact={ARTIFACTS["duct/artifacts/site-health"]} run={BROKEN_RUN} />
      </div>
    ),
  },
  {
    id: "search-growth-report",
    group: "Reports",
    title: "Search growth report",
    state: "a full run: five numbers, a line, two tables, signals, actions",
    note:
      "The Search growth artifact (src/artifacts/search-growth) drawn from its sample run, through the same component a stored report opens in. The agent returned the numbers and the sentences; the layout is the artifact's. What to check: the verdict is the largest type on the page; the Change column is worked out by the app from two numbers the run carries, green up and red down; rankings is absent because this run has none (OpenSEO not connected), not drawn empty; what could not be checked is on the page, not behind a click. Narrow it to a phone: the tables scroll inside their card and the page does not.",
    render: () => (
      <StoredArtifactRun className="p-4" artifact={{ meta: { artifact_id: "duct/artifacts/search-growth" }, structured_json: SEARCH_GROWTH_SAMPLE }} />
    ),
  },
  {
    id: "search-growth-report-quiet",
    group: "Reports",
    title: "Search growth report, a month where nothing moved",
    state: "edge: the numbers, no tables, no signals, no actions",
    note: "A run with a headline and nothing else to say. Every block with nothing in it is left out and the page closes up; the sources and what could not be checked stay.",
    render: () => (
      <StoredArtifactRun className="p-4" artifact={{ meta: { artifact_id: "duct/artifacts/search-growth" }, structured_json: SEARCH_GROWTH_QUIET }} />
    ),
  },
  ...[
    ["growth-overview", GROWTH_OVERVIEW_SAMPLE, "Growth overview report", "a full run: four numbers, a line, channels, a table, posts, product numbers",
      "The Growth overview artifact (src/artifacts/growth-overview) drawn from its sample run. What to check: channels show each one's share of the sessions listed, worked out by the app; the second strip of numbers (Product) sits under its own title; the search table's Change column is worked out from two numbers."],
    ["social-posts", SOCIAL_POSTS_SAMPLE, "Social posts report", "a full run: posts ranked, views by platform, visits from social",
      "The Social posts artifact (src/artifacts/social-posts). What to check: a post's title wraps rather than clips and its platform sits under it; Views by platform shows each platform's share of the total, not a pie."],
    ["product-growth", PRODUCT_GROWTH_SAMPLE, "Product report", "a full run: a funnel, key events, friction and experiments",
      "The Product artifact (src/artifacts/product-growth). What to check: each funnel step shows its share of the first; rage and dead clicks are percentages of the page's sessions; an experiment's status and result read as words, not as a number column."],
    ["product-growth-quiet", PRODUCT_GROWTH_QUIET, "Product report, a month where nothing moved", "edge: the numbers alone",
      "Every block with nothing in it is left out; the sources and what could not be checked stay."],
  ].map(([id, run, title, state, note]) => ({
    id: `${id}-report`,
    group: "Reports",
    title,
    state,
    note,
    render: () => (
      <StoredArtifactRun className="p-4" artifact={{ meta: { artifact_id: `duct/artifacts/${id.replace(/-quiet$/, "")}` }, structured_json: run }} />
    ),
  })),
  {
    id: "growth-report-stored-before",
    group: "Reports",
    title: "A growth report stored in the old shape",
    state: "a report written in the block shape, read into its artifact",
    note: "A Growth overview written as blocks and rows, the shape every growth report had until they became artifacts. lib/legacyGrowthReport.js reads it into a run of the Growth overview artifact, so there is one renderer. What to check: the numbers, the line, the channels, the queries, the posts, signals and actions all come through; nothing is drawn that the old report did not have.",
    render: () => (
      <StoredArtifactRun className="p-4" legacy artifact={{ meta: { template: "growth_overview" }, structured_json: GROWTH_REPORT }} />
    ),
  },
  {
    id: "growth-report-stored-unreadable",
    group: "Reports",
    title: "A growth report in the old shape that cannot be read",
    state: "edge: no headline numbers to draw",
    note: "An old report with no headline numbers cannot fill its artifact, so it is not drawn wrong: the verdict stays, and the person is told to refresh it.",
    render: () => (
      <StoredArtifactRun className="p-4" legacy artifact={{ meta: { template: "seo" }, structured_json: { ...GROWTH_REPORT, blocks: [] } }} />
    ),
  },
  {
    id: "artifact-run-newer",
    group: "Reports",
    title: "A report this version of the app does not know",
    state: "edge: a tab left open across a release",
    note: "The stored row names an artifact this build does not carry. It is not guessed at from its data: the person is told to reload.",
    render: () => (
      <StoredArtifactRun className="p-4" artifact={{ meta: { artifact_id: "duct/artifacts/not-yet" }, structured_json: {} }} />
    ),
  },
  {
    id: "clone-dialog",
    state: "empty — nothing pasted yet",
    group: "Clone a TikTok",
    title: "Paste a post that worked",
    note: "Opened from the Posts tab. What to check: the field has a visible label, the hint under it says the clone is always a carousel, and Draft a clone is the rightmost action. Nothing is fetched here; the session does the rest.",
    render: () => <CloneDialogScene />,
  },
  {
    id: "clone-dialog-share-link",
    state: "error — a share link, which carries no post id",
    group: "Clone a TikTok",
    title: "A vm.tiktok.com link, refused with what to do instead",
    note: "The server refuses the same link with a 422 (service/clone_reference.py); this says so before a session starts. The error replaces the hint rather than stacking under it, so the dialog does not grow, and the field is aria-invalid.",
    render: () => <CloneDialogScene initialValue="https://vm.tiktok.com/ZMabc123/" />,
  },
  {
    id: "clone-source",
    state: "in niche and proven — a close copy",
    group: "Clone a TikTok",
    title: "Where a cloned post came from",
    note: "Sits in the post viewport between the image bar and the caption. The author links out to the reference; the chip is the approach the server derived from the clone's fit × proof call, not something the model typed.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 24 }}>
        <CloneSourceNote source={CLONE_SOURCE} />
      </div>
    ),
  },
  {
    id: "clone-source-inferred",
    state: "out of niche, the reading failed, no author",
    group: "Clone a TikTok",
    title: "A clone whose reference could only be inferred",
    note: "The diagnosis call failed, so there is no why-it-worked line, and the saved post named no author. The note still says what it was modelled on and how closely, and the link falls back to the word TikTok. An href that is not a TikTok post link is dropped, not rendered.",
    render: () => (
      <div style={{ maxWidth: 672, padding: 24 }}>
        <CloneSourceNote
          source={{
            url: "https://www.tiktok.com/@x/video/7300000000000000009",
            approach: "structure_only",
            kept: "Only the before-and-after structure: the reference was about skincare, the brand is about haircuts.",
          }}
        />
      </div>
    ),
  },
  {
    id: "format-library-grid",
    state: "a built-in, a customised built-in, a custom with no spec, a name that wraps",
    group: "FormatLibrary",
    title: "The format library as a grid",
    note: "Built-ins carry the sparkle badge and no delete; a customised built-in offers reset instead. Each card says what it applies to: media kinds as words, channels as glyphs, and \"Any media · Every channel\" for a format that declared nothing. Sweep 448–720 for the badge row wrapping under a long description.",
    render: () => <FormatGridScene />,
  },
  {
    id: "format-editor-builtin",
    state: "customising a built-in · slug locked · spec in the visual editor",
    group: "FormatLibrary",
    title: "Customise a built-in format",
    note: "The slug is read-only so the copy stands in for the built-in, the header says what saving does, and the spec opens in the visual editor: headings, bold, lists and a real table from the toolbar, Markdown kept underneath (toggle Source on the right of the toolbar). No slider, no linked styles: the spec carries the slide count and names its caption classes.",
    render: () => <FormatEditorScene initial={FORMATS_FIXTURE[0]} />,
  },
  {
    id: "format-editor-new",
    state: "a new format · nothing picked yet",
    group: "FormatLibrary",
    title: "A new format from nothing",
    note: "Empty filters read as any media and every channel, and say so beside the chips rather than leaving a blank row. The editor shows its placeholder until the first keystroke.",
    render: () => <FormatEditorScene initial={{}} />,
  },
  {
    id: "format-detail-builtin",
    state: "read view of a built-in",
    group: "FormatLibrary",
    title: "A built-in format, read",
    note: "Customise where Edit would be, no delete, and the footer says the format ships with Duct. The applicability row repeats what the card said so the sheet stands alone.",
    render: () => <FormatDetailScene format={FORMATS_FIXTURE[0]} />,
  },
];

const CLONE_SOURCE = {
  reference_asset_id: "5c0f2a57-0000-4000-8000-000000000001",
  url: "https://www.tiktok.com/@kestrel.studio/video/7300000000000000001",
  author: "kestrel.studio",
  why_it_worked: "Slide 4 is a self-test people save: it names the viewer's face shape and the one cut that flatters it, so the post is a tool they come back to rather than a tip they scroll past.",
  fit: "in_niche",
  proof: "proven",
  approach: "close",
  kept: "The identity-call hook, one face shape per slide, and the self-test on slide 4, because at 42× the creator's following the format carried it.",
};

/** The clone dialog, open on arrival; the button brings it back after Escape. */
const FEED_ITEMS = [
  { ref: "gh:r-v1.4.0", kind: "release", title: "v1.4.0: invoices in two clicks", url: "https://github.com/acme/app/releases/tag/v1.4.0" },
  { ref: "cs:3f2a9c1d", kind: "change_set", title: "Shift budget to brand search (google_ads, applied)", url: "" },
  { ref: "gh:pr-412", kind: "pull_request", title: "feat(invoices): send from the job card", url: "https://github.com/acme/app/pull/412" },
  { ref: "art:weekly-brief", kind: "artifact", title: "Organic signups up 18% after the invoice launch", url: "/artifacts/1" },
  { ref: "gh:c-bbb2222", kind: "commit", title: "fix: drafts keep their hook on resume", url: "" },
];
const FEED_READ = {
  window: { from: "2026-10-29", to: "2026-11-11" },
  worth_a_plan: true, score: 9, gate: 3, items: FEED_ITEMS,
  left_out: { chore: 12, dependency: 6, squashed: 4, bot: 1 }, notes: [], max_days: 2, disclosure: "shipped",
};
const FEED_QUIET = {
  window: { from: "2026-10-29", to: "2026-11-11" },
  worth_a_plan: false, score: 1, gate: 3,
  items: [{ ref: "gh:c-aaa1111", kind: "commit", title: "fix: typo in the footer", url: "" }],
  left_out: { chore: 7, dependency: 3 }, notes: [], max_days: 2, disclosure: "shipped",
};
const PLAN_WITH_FEED_DAYS = {
  ...PLAN_MONTH,
  days: PLAN_MONTH.days.slice(0, 7).map((d, i) =>
    i === 1 ? { ...d, topic: "Invoices in two clicks, from the job card", sources: FEED_ITEMS.slice(0, 3),
      brief: { idea: "Send the invoice before you leave the driveway, not on Sunday night.",
        evidence: ["invoices go out from the job card [gh:pr-412]"] } }
      : i === 4 ? { ...d, topic: "What the invoice launch did to signups", sources: [FEED_ITEMS[3]] }
        : d,
  ),
};

function FeedDialogScene({ githubConnected = true, initial, connected, showOptions = false }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open the setup sheet</Button>
      <FeedPlanDialog open={open} onOpenChange={setOpen} onStart={() => setOpen(false)} onRepeat={() => setOpen(false)}
        githubConnected={githubConnected} connected={connected} showOptions={showOptions} {...(initial ? { initial } : {})} />
    </>
  );
}

const SCHEDULE_BASE = {
  project_id: "p", job: "content.plan_from_work", cadence: "weekly", weekday: 0, at_time: "09:00",
  timezone: "Europe/Berlin", enabled: true, host: "cloud", monthly_cap: 6, config: {}, running: false,
  needs_reason: "", mine: true, next_run_at: "2026-11-16T08:00:21Z",
};
const SCHEDULES = [
  { ...SCHEDULE_BASE, id: "s1", name: "Weekly plan from your work", runs_this_month: 2, waiting: true,
    last: { at: "2026-11-09T08:04:00Z", outcome: "proposed", cost_usd: 0.0995, conversation_id: "c1" },
    recent: [
      { at: "2026-11-09T08:04:00Z", outcome: "proposed" }, { at: "2026-11-02T08:20:00Z", outcome: "interrupted", will_retry: true },
      { at: "2026-10-26T08:03:00Z", outcome: "nothing_new" }, { at: "2026-10-19T08:06:00Z", outcome: "proposed" },
      { at: "2026-10-12T08:02:00Z", outcome: "proposed" },
    ] },
  { ...SCHEDULE_BASE, id: "s2", name: "Daily plan from your work", cadence: "daily", host: "local", running: true,
    runs_this_month: 5, last: { at: "2026-11-10T08:02:00Z", outcome: "nothing_new", cost_usd: 0 },
    recent: Array.from({ length: 8 }, (_, i) => ({ at: `2026-11-${String(10 - i).padStart(2, "0")}T08:02:00Z`, outcome: i % 3 ? "nothing_new" : "proposed" })) },
  { ...SCHEDULE_BASE, id: "s3", name: "Weekly plan, client repo", needs_reason: "no_model_key", runs_this_month: 0,
    last: { at: "2026-11-09T08:01:00Z", outcome: "skipped", reason: "no_model_key" },
    recent: [{ at: "2026-11-09T08:01:00Z", outcome: "skipped" }, { at: "2026-11-09T07:46:00Z", outcome: "skipped" }] },
  { ...SCHEDULE_BASE, id: "s5", name: "Plan on each release", cadence: "on_release", runs_this_month: 1, waiting: false,
    last: { at: "2026-11-06T14:12:00Z", outcome: "proposed", cost_usd: 0.11, conversation_id: "c5" },
    recent: [{ at: "2026-11-06T14:12:00Z", outcome: "proposed" }, { at: "2026-10-22T10:05:00Z", outcome: "proposed" }] },
  { ...SCHEDULE_BASE, id: "s6", job: "insights.refresh_report", name: "When to stop Google Ads", runs_this_month: 2,
    config: { report: "6c1f5d1e-group" }, timezone: "Europe/Madrid",
    last: { at: "2026-11-09T08:12:00Z", outcome: "refreshed", cost_usd: 0.064, artifact_id: "6c1f5d1e-designed" },
    recent: [
      { at: "2026-11-09T08:12:00Z", outcome: "refreshed" }, { at: "2026-11-02T08:27:00Z", outcome: "failed" },
      { at: "2026-11-02T08:11:00Z", outcome: "failed", will_retry: true },
    ] },
  { ...SCHEDULE_BASE, id: "s4", name: "Paused experiment", enabled: false, next_run_at: null, cadence: "weekdays",
    runs_this_month: 1, mine: false, last: { at: "2026-11-03T08:05:00Z", outcome: "failed", reason: "rate_limited" },
    recent: [{ at: "2026-11-03T08:05:00Z", outcome: "failed" }, { at: "2026-11-02T08:05:00Z", outcome: "proposed" }] },
];
const SCHEDULE_HISTORY = [
  { at: "2026-11-09T08:04:00Z", outcome: "proposed", cost_usd: 0.0995, conversation_id: "c1" },
  { at: "2026-11-02T08:20:00Z", outcome: "interrupted", reason: "interrupted", will_retry: true },
  { at: "2026-10-26T08:03:00Z", outcome: "nothing_new", cost_usd: 0 },
  { at: "2026-10-19T08:06:00Z", outcome: "skipped", reason: "stale" },
];

function CloneDialogScene({ initialValue = "" }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Open the clone dialog</Button>
      <CloneFromUrlDialog open={open} onOpenChange={setOpen} onClone={() => setOpen(false)} initialValue={initialValue} />
    </>
  );
}


/**
 * One audit report, enough of it to judge the layout and the theming.
 * Deliberately not a trimmed stub: the rows that break are a category with no
 * failures, a finding with affected URLs, and a phase whose tasks carry an
 * effort estimate.
 */
const PRIVATE_MEMORIES = [
  { id: "p-1", kind: "communication", status: "confirmed", title: "Give me the number first, then the why", body: "", source_type: "user", recorded_at: "2026-09-12T09:00:00Z", observed_at: "2026-09-12", source_refs: [] },
  { id: "p-2", kind: "method", status: "confirmed", project_id: "solo", title: "Always compare to the same week last year", body: "Weekly numbers swing with paydays; week over week misleads.", source_type: "user", recorded_at: "2026-10-02T09:00:00Z", observed_at: "2026-10-02", source_refs: [] },
  { id: "p-3", kind: "method", status: "proposed", title: "Trusts GA4 over the Ads conversion count", body: "Said twice in the 6 Nov brief chat.", source_type: "agent", recorded_at: "2026-11-06T15:00:00Z", observed_at: "2026-11-06", source_refs: [{ conversation_id: "c-1" }] },
];

function StoryMemoryScene({ items: source = STORY_MEMORIES, groups = PROJECT_KIND_GROUPS, binding = null }) {
  const api = useMemo(() => {
    const items = source.map((m) => ({ ...m })).sort((a, b) => (a.observed_at < b.observed_at ? 1 : -1));
    const kinds = Array.from(new Set(items.map((m) => m.kind))).sort();
    const noop = async () => ({});
    return {
      list: async ({ q = "", kind = "", status = "", includeSuperseded = true } = {}) => ({
        items: items.filter(
          (m) =>
            (includeSuperseded || !["superseded", "archived"].includes(m.status)) &&
            (!kind || kind.split(",").includes(m.kind)) &&
            (!status || m.status === status) &&
            (!q || `${m.title} ${m.body}`.toLowerCase().includes(q.toLowerCase())),
        ),
        kinds,
        memory_paused: false,
      }),
      get: async ({ memoryId }) => items.find((m) => m.id === memoryId) || null,
      create: noop, patch: noop, remove: noop, reset: noop, setPaused: noop,
      move: binding ? noop : undefined,
    };
    // Keyed on the id: the scene passes a fresh object each render, and a new
    // api would refetch on every one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, binding?.projectId]);
  return (
    <div style={{ maxWidth: 880, padding: 24 }}>
      <MemoryTimeline api={api} groups={groups} binding={binding} />
    </div>
  );
}

// The GitHub card as the Connections page builds it when the server has a
// GitHub App. onStart resolves "browser", which is what the desktop shell's
// hand-off to the system browser returns, so the waiting copy is visible.
function OneClickCardScene() {
  const oneClick = {
    label: "Connect GitHub",
    againLabel: "Refresh from GitHub",
    blurb: "Choose the repositories on GitHub. Duct gets read-only access to those and nothing else.",
    waiting: "Finish on GitHub in your browser. Your repositories appear here when you come back.",
    onStart: () => new Promise((resolve) => setTimeout(() => resolve("browser"), 400)),
    manageUrl: "https://github.com/apps/duct/installations/select_target",
    manageLabel: "Choose repositories on GitHub",
    tokenLabel: "Use a token instead",
  };
  const fields = [
    {
      key: "token",
      label: "Fine-grained personal access token",
      placeholder: "github_pat_…",
      secret: true,
      hint: "Choose \u201cOnly select repositories\u201d, then read-only access to Contents, Pull requests, Issues and Metadata.",
    },
  ];
  // The rows as GET /api/user/connectors answers them for an App grant: one
  // per repository, grouped by owner, each granted the App's four permissions.
  const APP_SCOPES = [
    ["github:contents:read", "Code and commits", "Reads commits and changed docs, to see what shipped. Read-only."],
    ["github:issues:read", "Issues", "Reads closed issues, for what got fixed. Read-only."],
    ["github:metadata:read", "Repository details", "Names, descriptions and visibility, which GitHub grants every app."],
    ["github:pull_requests:read", "Pull requests", "Reads merged pull requests, the main record of shipped work. Read-only."],
  ].map(([scope, label, why]) => ({ scope, label, why, access: "read", required: true, granted: true }));
  const row = (id, name) => ({
    id,
    connector_type: "github",
    account_id: name,
    account_name: name,
    storage: "cloud",
    residency: "server",
    entity_noun: "repository",
    entity_noun_plural: "repositories",
    entity_per_row: true,
    entity_group: name.split("/")[0],
    scopes: APP_SCOPES,
    scope_status: "complete",
    missing_scopes: [],
  });
  const common = {
    type: "github",
    title: "GitHub",
    description: "Merged pull requests, releases, closed issues and doc changes, by date.",
    logo: LOGOS.github,
    fields,
    accountField: "repo",
    docsUrl: "https://github.com/settings/personal-access-tokens/new",
    docsLabel: "Create a fine-grained token (GitHub settings)",
    signedIn: true,
    oneClick,
    onSaved: async () => {},
    onRemoveRow: async () => {},
    onDisconnect: async () => {},
    projectName: "Solo",
    onEntityChange: () => {},
  };
  return (
    <div className="conn-grid">
      <ManualConnectorCard {...common} serverRowList={[]} />
      <ManualConnectorCard
        {...common}
        serverRowList={[row("r1", "acme/app"), row("r2", "acme/site")]}
        binding={{ connector_credential_id: "r1", entity_id: "acme/app", entity_name: "acme/app" }}
      />
    </div>
  );
}

function OAuthCardScene() {
  const GA4_READ = "https://www.googleapis.com/auth/analytics.readonly";
  const GA4_EDIT = "https://www.googleapis.com/auth/analytics.edit";
  const scopes = [
    { scope: GA4_READ, label: "Read reports", why: "To read traffic and conversions for briefs.", access: "read", required: true, granted: true },
    { scope: GA4_EDIT, label: "Edit configuration", why: "To stage key events you approve.", access: "write", required: false, granted: false },
  ];
  const row = {
    id: "r1",
    connector_type: "ga4",
    account_id: "",
    account_name: "",
    storage: "cloud",
    residency: "server",
    scopes,
    scope_status: "partial",
    missing_scopes: [GA4_EDIT],
  };
  const common = {
    connectorType: "ga4",
    title: "Google Analytics",
    description: "Traffic, sessions, engagement and conversions.",
    logo: LOGOS.ga4,
    start: () => new Promise((resolve) => setTimeout(() => resolve("browser"), 400)),
    onDisconnect: () => {},
  };
  return (
    <div className="conn-grid">
      <OAuthConnectorCard {...common} connected={false} oauthConnected={false} tone="off" status="Not connected" />
      <OAuthConnectorCard
        {...common}
        connected
        oauthConnected
        tone="partial"
        status="Connected · 1 permission missing"
        scopes={scopes}
        scopeStatus="partial"
        rows={[row]}
      />
      {/* Google refused the stored sign-in on its last read (needs_reconnect). */}
      <OAuthConnectorCard
        {...common}
        connected={false}
        oauthConnected
        tone="partial"
        status="Reconnect"
        rows={[{ ...row, scope_status: "complete", missing_scopes: [], needs_reconnect: true }]}
      />
    </div>
  );
}

/** The grid the MCP tiles join on Connections, with two native tiles ahead of
 *  them so the source lines can be compared, and the page's message line. */
function ConnectorGrid({ children }) {
  return (
    <div className="conn-grid">
      <ConnectorTile
        logo={LOGOS.ga4}
        title="Google Analytics"
        source={NATIVE_SOURCE}
        description="Traffic, sessions, engagement and conversions."
        tone="on"
        status="Connected"
        onClick={() => {}}
      />
      <ConnectorTile
        logo={LOGOS.stripe}
        title="Stripe"
        source={NATIVE_SOURCE}
        description="Settled revenue, subscriptions, refunds and payment outcomes."
        status="Not connected"
        onClick={() => {}}
      />
      {children}
    </div>
  );
}

function McpMessage({ message }) {
  if (message.error) return <p role="alert" className="mb-3 text-sm text-destructive">{message.error}</p>;
  if (message.notice) return <p role="status" className="mb-3 text-sm text-muted-foreground">{message.notice}</p>;
  return null;
}

/**
 * The MCP tiles over a stub that behaves like the backend: connecting adds a
 * server, Disconnect removes it. `answer` is what a connect without a key
 * gets back — "authorize" (the desktop shell's browser hand-off, so the
 * dialog waits instead of navigating the preview away) or "needs_key".
 */
function McpScene({ servers, answer, signedIn = true }) {
  const [message, setMessage] = useState({});
  const api = useMemo(() => {
    let rows = [...servers];
    return {
      listPresets: async () => MCP_PRESETS,
      listServers: async () => rows,
      systemBrowser: async () => true,
      openSignIn: async () => "browser",
      claim: async () => null,
      remove: async (id) => {
        rows = rows.filter((r) => r.id !== id);
      },
      // A server that was only down answers now; a sign-in or key problem
      // is still there, because only reconnecting fixes those.
      check: async (id) => {
        await new Promise((r) => setTimeout(r, 600));
        const row = rows.find((r) => r.id === id);
        const fixed = !row?.status || row.status === "connected" || row.status === "failing";
        const server = fixed ? { ...row, status: "connected", problem: "", problem_at: null } : row;
        rows = rows.map((r) => (r.id === id ? server : r));
        return { server, tools: fixed ? 4 : null };
      },
      connect: async ({ preset, url, name, apiKey }) => {
        await new Promise((r) => setTimeout(r, 500));
        if (!apiKey && answer === "authorize") return { status: "authorize", authorize_url: "https://example.com/authorize" };
        if (!apiKey) return { status: "needs_key", message: "no authorization server metadata" };
        const chosen = MCP_PRESETS.find((p) => p.id === preset);
        const server = mcpServer(`new-${rows.length}`, {
          url: chosen?.url || url,
          name: chosen?.label || name || "New server",
          preset: chosen?.id || "",
          auth: "key",
        });
        rows = [...rows.filter((r) => r.url !== server.url), server];
        return { status: "connected", server };
      },
    };
  }, [servers, answer]);
  return (
    <div>
      <McpMessage message={message} />
      <ConnectorGrid>
        <McpConnectors signedIn={signedIn} api={api} onMessage={setMessage} />
      </ConnectorGrid>
    </div>
  );
}

/** The key-asked state is the far side of a server round trip, so these open
 *  straight into it. */
function McpKeyScene() {
  const [open, setOpen] = useState("");
  const connect = () => new Promise((resolve) => setTimeout(() => resolve({ done: true }), 600));
  const close = (next) => !next && setOpen("");
  return (
    <div className="space-y-8">
      <Row>
        <Button size="sm" variant="outline" onClick={() => setOpen("preset")}>Open OpenSEO, key asked for</Button>
        <Button size="sm" variant="outline" onClick={() => setOpen("custom")}>Open a server by address, key asked for</Button>
      </Row>
      <McpConnectDialog
        open={open === "preset"}
        onOpenChange={close}
        logo={<EntityAvatar url="https://openseo.so" name="OpenSEO" className="conn-favicon" />}
        description="Keyword volume, difficulty and backlinks for the topics you ask about."
        source={{ kind: "mcp", publisher: "OpenSEO" }}
        preset={MCP_PRESETS[0]}
        initialNeedsKey
        onConnect={connect}
      />
      <McpConnectDialog
        open={open === "custom"}
        onOpenChange={close}
        logo={LOGO}
        description="Paste the address of any remote MCP server."
        source={{ kind: "mcp", publisher: "" }}
        initialUrl="https://tools.example.com/mcp"
        initialNeedsKey
        onConnect={connect}
      />
      <McpScene servers={MCP_NONE} answer="needs_key" />
    </div>
  );
}

const MCP_PENDING = {
  listPresets: () => new Promise(() => {}),
  listServers: () => new Promise(() => {}),
};
const MCP_FAILING = {
  listPresets: async () => {
    throw new Error("Server error 502");
  },
  listServers: async () => [],
};

function McpEdgesScene() {
  return (
    <div className="space-y-10">
      <ConnectorGrid>
        <McpConnectors signedIn={false} api={MCP_PENDING} />
      </ConnectorGrid>
      <ConnectorGrid>
        <McpConnectors signedIn api={MCP_PENDING} />
      </ConnectorGrid>
      <ConnectorGrid>
        <McpConnectors signedIn api={MCP_FAILING} />
      </ConnectorGrid>
    </div>
  );
}
