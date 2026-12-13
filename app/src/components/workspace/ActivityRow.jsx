"use client";

/**
 * What the agent did, in the transcript, where it happened.
 *
 * A run is mostly tool calls, and the app used to show almost none of them: a
 * data pull became a line in a separate tab, a web search and an image the
 * agent drew became nothing at all. The reader got ninety seconds of
 * "Working…" and then a brief citing a source they never saw it open.
 *
 * One row per call, in the flow of the conversation. Deliberately **one line**
 * until you ask for more: a run that reads twelve sources would otherwise push
 * the prose off the screen with twelve panels, and the point of the row is to
 * be glanceable while the agent is mid-thought. Expanded it carries what the
 * kind actually has — the window and the row count for a pull, the sources for
 * a search, the picture for an image — and, when something failed, the
 * provider's own sentence and the place the fix lives.
 *
 * The vocabulary is shared on purpose: the memory rows above it and these read
 * as the same quiet register, because to a reader "it remembered something"
 * and "it read Search Console" are the same kind of fact. Both are a
 * `TranscriptLine` (workspace/Transcript), which owns the size, the icon slot
 * and the edge; this file only knows what each kind of call has to say.
 */

import { memo, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Brain,
  CheckCircle2,
  CircleCheck,
  CornerDownRight,
  Database,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Layers,
  Link as LinkIcon,
  Plug,
} from "lucide-react";
import { msg, plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ActivityKind } from "@/lib/agentEvents";
import { NEEDS_ACCOUNT, VERIFY_SUBAGENT, isFailure, isQuietOutcome, plainLine, verifyTally } from "@/lib/transcript";
import { StepStatus } from "@/lib/agentSteps";
import { Spinner } from "@/components/ui/spinner";
import { Lightbox } from "@/components/ui/lightbox";
import { FOLDER_IMPORT_TOOL, VIDEO_TOOLS } from "@/lib/toolActivity";
import { CONNECTOR_NAMES, LOGOS } from "@/components/connections/logos";
import { faviconUrl, safeHostname } from "@/lib/favicon";
import { formatDate } from "@/lib/format";
import { formatCost } from "@/lib/usageApi";
import { ThinkingMarkdown } from "./ChatMarkdown";
import { LineDetail, TEXT_EDGE, TranscriptLine } from "./Transcript";

// A pull that failed for one of these is fixed on the Connections page, and
// nowhere else. Any other failure is the agent's problem to route around, so
// the row says what happened and offers nothing. A pull waiting on which
// account to use is not on this list: nothing is broken, and in a chat the
// card under it is where the person chooses.
const RECONNECT_REASONS = new Set(["reauth_required", "not_connected"]);

const KIND_ICONS = {
  [ActivityKind.DATA]: Database,
  [ActivityKind.WEB_SEARCH]: Globe,
  [ActivityKind.WEB_FETCH]: LinkIcon,
  [ActivityKind.IMAGE]: ImageIcon,
  [ActivityKind.VIDEO]: Film,
  [ActivityKind.SLIDE]: Layers,
  // A helper is work handed on, not magic: the sparkle read as an AI
  // flourish beside "Checked the numbers" (review, 2026-12-08).
  [ActivityKind.SUBAGENT]: CornerDownRight,
  [ActivityKind.MEMORY]: Brain,
  [ActivityKind.CONTEXT]: BookOpen,
  [ActivityKind.ARTIFACT]: FileText,
  [ActivityKind.ACTION]: CheckCircle2,
  [ActivityKind.CONNECTED_TOOL]: Plug,
};

// The verb for each tool whose card carries no sentence of its own — the
// reads of what the project holds and the things done on the person's
// behalf. The backend sends fields, never prose; the words live here so
// they are translated with the rest of the interface.
const TOOL_WORDS = {
  ProjectContext: msg`Read project context`,
  ListDataSources: msg`Checked connected sources`,
  fetch_brand_context: msg`Read the brand context`,
  fetch_topic_bank: msg`Read the topic bank`,
  fetch_format_library: msg`Read the format library`,
  fetch_avatar_library: msg`Read the avatar library`,
  fetch_content_history: msg`Read what was posted before`,
  fetch_content_assets: msg`Read the asset library`,
  fetch_discovered_references: msg`Read the discovered references`,
  discover_tiktok: msg`Searched TikTok`,
  fetch_post: msg`Opened the post`,
  fetch_panel_posts: msg`Read past posts to test the audience panel`,
  fetch_slide_context: msg`Read the slide`,
  read_shipped_work: msg`Read what shipped`,
  open_plan: msg`Read your posts and what they earned`,
  open_post: msg`Opened the post`,
  submit_plan: msg`Proposed a plan`,
  revise_plan_days: msg`Proposed changes to the plan`,
  submit_post_draft: msg`Saved the draft`,
  edit_slide: msg`Edited a slide`,
  restore_slide: msg`Restored an earlier version of a slide`,
  import_from_folder: msg`Brought in a file from your folder`,
  look_at_video: msg`Looked at a video`,
  read_speech: msg`Read what is said in a recording`,
  edit_video: msg`Edited a video`,
  propose_cuts: msg`Proposed cuts to a recording`,
  submit_assessment: msg`Reviewed the post`,
  publish_post: msg`Published the post`,
  mark_posted: msg`Marked as posted`,
  log_metrics: msg`Logged metrics`,
};

// The verb above claims the thing happened; these say it did not.
const FAILED_WORDS = {
  [FOLDER_IMPORT_TOOL]: msg`Couldn't bring that file in`,
  [VIDEO_TOOLS.LOOK]: msg`Couldn't look at the video`,
  [VIDEO_TOOLS.LISTEN]: msg`Couldn't read what is said`,
  [VIDEO_TOOLS.EDIT]: msg`Couldn't make the edit`,
  [VIDEO_TOOLS.CUTS]: msg`Couldn't propose cuts`,
};

// What a row says when the person answered no on the approval card, or the
// run had nobody to ask. The verb in TOOL_WORDS would claim the thing happened.
const DECLINED_WORDS = {
  discover_tiktok: msg`Skipped the TikTok search`,
  publish_post: msg`Didn't publish the post`,
};
const HELD_WORDS = {
  discover_tiktok: msg`Held the TikTok search for your approval`,
  publish_post: msg`Held the post for your approval`,
};

// The sub-agents a runner can dispatch, by the name the model calls them
// (content: agents/content/subagents; insights: agents/insights/subagents),
// as what they do while running and what they did once back. The name is a
// code identifier and never the row's words.
const SUBAGENT_WORDS = {
  research_pillar: { running: msg`Researching a pillar`, done: msg`Researched a pillar` },
  draft_post: { running: msg`Drafting a post`, done: msg`Drafted a post` },
  review_post: { running: msg`Reviewing a post`, done: msg`Reviewed a post` },
  verify: { running: msg`Checking the numbers`, done: msg`Checked the numbers` },
  "general-purpose": { running: msg`Working on a side task`, done: msg`Finished a side task` },
};

// What each block of a run's context is called on the row. The keys are the
// runners' own block names; an unknown one falls back to its key in words.
const BLOCK_WORDS = {
  business_context: msg`business`,
  user_context: msg`your profile`,
  profile: msg`your profile`,
  memory: msg`memory`,
  project_memory: msg`memory`,
  data_sources: msg`connected sources`,
  research_context: msg`research`,
  brand: msg`brand`,
  crawl_pages: msg`the crawl`,
  prompt: msg`your ask`,
};
// Run settings the person chose; not a thing the model "read".
const SETTING_BLOCKS = new Set(["artifact_format", "autonomy", "compress", "resume_primer"]);

function blockWords(blocks, i18n) {
  return (blocks || [])
    .filter((b) => !SETTING_BLOCKS.has(b))
    .map((b) => (BLOCK_WORDS[b] ? i18n._(BLOCK_WORDS[b]) : String(b).replace(/_/g, " ")))
    .join(" · ");
}

/** `ga4_landing_pages` → `landing pages`. The entity ids are written for the
 *  model; the connector's name is already beside it, so its prefix is noise. */
function entityWords(title, source) {
  const words = String(title || "").replace(/_/g, " ");
  const prefix = String(source || "").replace(/_/g, " ");
  return prefix && words.startsWith(`${prefix} `) ? words.slice(prefix.length + 1) : words;
}

/** `get_keyword_metrics` → `get keyword metrics`. A connected tool's name is
 *  the vendor's identifier; the line reads it as words and the exact name
 *  waits behind the chevron, the way a pull's entity id does. */
function toolWords(name) {
  return String(name || "").replace(/[_-]+/g, " ").trim();
}

/** The row's words when the person declined it or it waits for them, else "". */
function declinedWords(activity, i18n) {
  const table = activity.reason === "skipped" ? DECLINED_WORDS : activity.reason === "needs_approval" ? HELD_WORDS : null;
  const words = table?.[activity.tool];
  return words ? i18n._(words) : "";
}

/**
 * "20 Aug → 17 Sep" in the reader's locale, or "" when there is no window.
 *
 * No year on either end: the window is almost always inside one, it is the
 * aside on a one-line row, and "Aug 20, 2026 → Sep 17, 2026" is wider than
 * everything it sits beside.
 */
function windowLabel(meta, locale) {
  const from = meta?.date_from;
  const to = meta?.date_to;
  if (!from) return "";
  const opts = { locale, withYear: false };
  return to ? `${formatDate(from, opts)} → ${formatDate(to, opts)}` : formatDate(from, opts);
}

/** The row's mark, for the line's icon slot: the connector's own logo for a
 *  pull, a tick for the verifier once it is back, else the kind's glyph. */
export function ActivityMark({ activity }) {
  const logo = activity.kind === ActivityKind.DATA ? LOGOS[activity.source] : null;
  if (logo) return logo;
  const verified = activity.kind === ActivityKind.SUBAGENT && activity.title === VERIFY_SUBAGENT;
  const Icon = verified ? CircleCheck : KIND_ICONS[activity.kind] || Database;
  return <Icon aria-hidden="true" />;
}

/** What the verifier found, as one line: its own count when its report ends
 *  on the two lists its prompt asks for, else the report's first line. */
function verifyWords(activity) {
  const meta = activity.meta || {};
  const tally = verifyTally(meta.report || meta.summary || "");
  if (!tally) return plainLine(meta.summary || meta.brief || "");
  if (!tally.unchecked) {
    return plural(tally.matched, { one: "# figure matches its source", other: "All # figures match their sources" });
  }
  const matched = plural(tally.matched, { one: "# figure matches its source", other: "# figures match their sources" });
  const unchecked = plural(tally.unchecked, { one: "# could not be checked", other: "# could not be checked" });
  return `${matched} · ${unchecked}`;
}

/** The one-line summary. Each kind says the one thing worth reading at a
 *  glance; everything else waits behind the chevron. `named` is false where
 *  the connector is already the heading above the row — the Data roll-up —
 *  and the entity then leads instead of being said twice. */
function useSummary(activity, named) {
  const { i18n, t } = useLingui();
  const meta = activity.meta || {};
  switch (activity.kind) {
    case ActivityKind.DATA: {
      const entity = entityWords(activity.title, activity.source);
      if (!named) return { lead: entity, detail: "", aside: windowLabel(meta, i18n.locale) };
      const name = CONNECTOR_NAMES[activity.source]
        ? i18n._(CONNECTOR_NAMES[activity.source])
        : String(activity.source || "").replace(/_/g, " ");
      // Waiting on which account to use: a state, said plainly, not a failure.
      if (activity.reason === NEEDS_ACCOUNT) return { lead: name, detail: t`no account chosen yet`, aside: "" };
      // An account was chosen on the way to this pull (lib/transcript.js).
      const account = meta.account || "";
      const detail = account
        ? t`chose ${account}, then pulled ${entity}`
        : meta.account_step
          ? t`chose your account, then pulled ${entity}`
          : entity;
      return { lead: name, detail, aside: windowLabel(meta, i18n.locale) };
    }
    case ActivityKind.WEB_SEARCH:
      return {
        lead: t`Searched the web`,
        detail: activity.title,
        aside: meta.source_count ? t`${meta.source_count} sources` : "",
      };
    case ActivityKind.WEB_FETCH: {
      const count = typeof meta.count === "number" && Array.isArray(meta.urls) ? meta.count : 0;
      return {
        lead: count > 1 ? t`Read ${count} pages of` : t`Read`,
        detail: activity.title,
        aside: meta.failed ? t`${meta.failed} failed` : "",
      };
    }
    case ActivityKind.IMAGE:
      return { lead: t`Drew an image`, detail: activity.title, aside: "" };
    case ActivityKind.VIDEO: {
      // Minutes, not seconds: the running row says it is still making it.
      const lead =
        activity.status === StepStatus.RUNNING ? t`Making a video clip`
        : activity.status === StepStatus.ERROR ? t`Couldn't make a video clip`
        : t`Made a video clip`;
      return { lead, detail: activity.title, aside: formatCost(meta.cost_usd) || "" };
    }
    case ActivityKind.SLIDE:
      return { lead: t`Rendered a slide`, detail: activity.title, aside: "" };
    case ActivityKind.MEMORY:
      if (meta.read) return { lead: t`Read a memory`, detail: activity.title, aside: "" };
      return {
        lead: t`Searched memory`,
        detail: activity.title,
        aside: typeof meta.count === "number" ? t`${meta.count} matches` : "",
      };
    case ActivityKind.CONTEXT: {
      const declined = declinedWords(activity, i18n);
      if (declined) return { lead: declined, detail: activity.title, aside: "" };
      const word = TOOL_WORDS[activity.tool] ? i18n._(TOOL_WORDS[activity.tool]) : t`Read project context`;
      const detail = Array.isArray(meta.blocks) ? blockWords(meta.blocks, i18n) : activity.title;
      return { lead: word, detail, aside: typeof meta.count === "number" ? String(meta.count) : "" };
    }
    case ActivityKind.ARTIFACT:
      if (meta.listing) return { lead: t`Listed this thread's documents`, detail: "", aside: typeof meta.count === "number" ? String(meta.count) : "" };
      return { lead: t`Opened`, detail: activity.title, aside: meta.version ? `v${meta.version}` : "" };
    case ActivityKind.ACTION: {
      const declined = declinedWords(activity, i18n);
      if (declined) return { lead: declined, detail: activity.title, aside: "" };
      if (FAILED_WORDS[activity.tool] && activity.status === StepStatus.ERROR) {
        return { lead: i18n._(FAILED_WORDS[activity.tool]), detail: activity.title, aside: "" };
      }
      // Minutes for a long video, so the row says it is still at it.
      if (activity.tool === VIDEO_TOOLS.EDIT && activity.status === StepStatus.RUNNING) {
        return { lead: t`Editing a video on your computer`, detail: activity.title, aside: "" };
      }
      const word = TOOL_WORDS[activity.tool] ? i18n._(TOOL_WORDS[activity.tool]) : t`Did something`;
      // When it goes out is the one fact a publish has that the verb does not.
      return { lead: word, detail: activity.title, aside: meta.scheduled_at ? formatDate(meta.scheduled_at, { locale: i18n.locale }) : "" };
    }
    case ActivityKind.CONNECTED_TOOL: {
      const tool = toolWords(activity.title);
      // The display name arrives with the verdict; until then the key the
      // agent addressed the server by is all there is.
      const server = activity.subtitle || activity.source;
      const name = tool || server;
      // The reason picks the sentence, because the person needs to know
      // which of these it was: their own skip, a sign-in to redo, a server
      // that did not answer, or the server's own error.
      // A failure the harness flagged without a status still gets words.
      const reason = activity.reason || (activity.status === StepStatus.ERROR ? "error" : "");
      switch (reason) {
        case "":
          break;
        case "skipped":
          return { lead: t`Skipped ${name}`, detail: tool ? server : "", aside: "" };
        case "needs_approval":
          // A run with nobody to ask (a scheduled brief): the call waits for
          // a person, and the sentence leads with that, not the tool's name.
          return { lead: t`Held ${name} for your approval`, detail: tool ? server : "", aside: "" };
        case "arguments_too_long":
          // Refused rather than shown cut, so nothing went to the server; the
          // agent usually retries smaller.
          return { lead: t`Held back ${name}: too long to show you first`, detail: tool ? server : "", aside: "" };
        case "reauth_required":
          return { lead: t`${server} needs reconnecting`, detail: tool, aside: "" };
        case "unreachable":
          return { lead: t`Couldn't reach ${server}`, detail: tool, aside: "" };
        // The server's own error text is kept off the row on purpose (it is
        // a third party's words), so these get a sentence of ours.
        case "protocol_error":
        case "tool_error":
          return { lead: t`${server} returned an error`, detail: tool, aside: "" };
        default:
          return { lead: t`Couldn't use ${name}`, detail: activity.error, aside: "" };
      }
      if (meta.listing) {
        return { lead: t`Checked connected tools`, detail: [server, tool].filter(Boolean).join(" · "), aside: "" };
      }
      const lead = activity.status === StepStatus.RUNNING ? t`Using ${tool}` : t`Used ${tool}`;
      return { lead, detail: server, aside: "" };
    }
    case ActivityKind.SUBAGENT: {
      const running = activity.status === StepStatus.RUNNING;
      if (activity.tool === "Spawn") {
        // The model named this helper, so the name leads.
        const name = activity.title || t`A helper`;
        return { lead: running ? t`${name} is working` : t`${name} reported back`, detail: plainLine(meta.summary || meta.brief || ""), aside: "" };
      }
      const words = SUBAGENT_WORDS[activity.title];
      const lead = words
        ? i18n._(running ? words.running : words.done)
        : running ? t`Asked a helper agent` : t`A helper agent answered`;
      if (activity.title === VERIFY_SUBAGENT && !running && activity.status !== StepStatus.ERROR) {
        return { lead, detail: verifyWords(activity), aside: "" };
      }
      // The brief says what was asked; the answer replaces it once it is back.
      // Either is a model's markdown, and a row is one plain line.
      return { lead, detail: plainLine(meta.summary || meta.brief || ""), aside: "" };
    }
    default:
      return { lead: t`Asked ${activity.title}`, detail: meta.brief || "", aside: "" };
  }
}

/** A row's first words alone, for a line that names several rows at once
 *  (the folded burst). */
export function useActivityLead(activity) {
  return useSummary(activity, true).lead;
}

function StatusMark({ status }) {
  const { t } = useLingui();
  if (status === StepStatus.RUNNING) return <Spinner className="size-3 shrink-0 text-info" aria-label={t`Working`} />;
  if (status === StepStatus.ERROR) {
    return <span className="size-1.5 shrink-0 rounded-full bg-destructive" aria-label={t`Failed`} />;
  }
  return null;
}

/** The sources a search came back with, as chips. The favicon is the fastest
 *  "which site is this" there is; the title is what makes it a link. */
function SourceChips({ sources }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {sources.map((s, i) => {
        const host = safeHostname(s.url) || s.title;
        return (
          <a
            key={`${s.url}-${i}`}
            href={s.url}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-full border border-border bg-card px-2 py-0.5 text-xs text-muted-foreground no-underline transition-colors hover:text-foreground"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={faviconUrl(s.url, 32)} alt="" width="12" height="12" className="size-3 rounded-sm" loading="lazy" />
            <span className="truncate">{s.title || host}</span>
          </a>
        );
      })}
    </div>
  );
}

/** Pictures the agent made, at thumbnail size, full size on click. */
function ImageStrip({ images, alt }) {
  const [open, setOpen] = useState("");
  const { t } = useLingui();
  return (
    <div className="flex flex-wrap gap-2">
      {images.map((url) => {
        return (
          <button
            key={url}
            type="button"
            onClick={() => setOpen(url)}
            title={t`View full screen`}
            className="overflow-hidden rounded-lg border border-border/60 bg-muted/40 transition-opacity hover:opacity-95"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={alt || t`Generated image`} loading="lazy" className="block h-28 w-auto max-w-[12rem] object-cover" />
          </button>
        );
      })}
      <Lightbox open={Boolean(open)} onOpenChange={() => setOpen("")} src={open} alt={alt} />
    </div>
  );
}

/** What the chevron reveals — per kind, and only what that kind has. */
function ActivityDetail({ activity }) {
  const { i18n, t } = useLingui();
  const meta = activity.meta || {};
  // Not a skip and not a wait for an account: those carry a message written
  // for the model, which is no error to show a person.
  const failed = isFailure(activity);
  const images = Array.isArray(meta.images) ? meta.images.filter(Boolean) : [];
  const videos = Array.isArray(meta.videos) ? meta.videos.filter(Boolean) : [];
  const seconds = Number.isInteger(meta.duration_seconds) ? meta.duration_seconds : null;
  const model = meta.model || "";
  const sources = Array.isArray(meta.sources) ? meta.sources.filter((s) => s?.url) : [];

  const waitingOnAccount = activity.reason === NEEDS_ACCOUNT;
  const account = meta.account || "";

  return (
    <LineDetail>
      {activity.kind === ActivityKind.DATA && !failed && account && (
        <p><Trans>Only one account fits, so Duct used {account} and saved it to this project.</Trans></p>
      )}
      {activity.kind === ActivityKind.DATA && !failed && !waitingOnAccount && (
        // What the line could not carry: the catalogue id the agent actually
        // asked for — the name to quote when a number looks wrong — and how
        // much came back. The window is already in the row above.
        <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono text-xs">{activity.title}</span>
          {typeof meta.rows === "number" && <span><Trans>{meta.rows} rows</Trans></span>}
        </p>
      )}
      {waitingOnAccount && (
        // In a chat the card below asks; a run nobody watched leaves the
        // choice in the Toolbox, where a project's accounts are set.
        <Link href="/connections" className="inline-block underline underline-offset-2 hover:text-foreground">
          <Trans>Choose the account in the Toolbox →</Trans>
        </Link>
      )}

      {activity.kind === ActivityKind.WEB_SEARCH && sources.length > 0 && <SourceChips sources={sources} />}

      {activity.kind === ActivityKind.WEB_FETCH && meta.url && (
        <p className="break-all">
          <a href={meta.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">
            {meta.url}
          </a>
          {meta.truncated && <span className="ml-2"><Trans>(read the first part of the page)</Trans></span>}
        </p>
      )}
      {activity.kind === ActivityKind.WEB_FETCH && Array.isArray(meta.urls) && meta.urls.length > 0 && (
        // Every page of the audit's read, each a link — the row above names
        // only the site.
        <ul className="space-y-0.5 break-all">
          {meta.urls.map((url) => (
            <li key={url}>
              <a href={url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">{url}</a>
            </li>
          ))}
        </ul>
      )}
      {activity.kind === ActivityKind.CONTEXT && activity.tool === "ProjectContext" && (
        <p><Trans>The turn the model read was composed from these, on top of your message — the same way every run on this project starts.</Trans></p>
      )}
      {activity.kind === ActivityKind.CONNECTED_TOOL && !failed && activity.title && (
        // The exact names, to quote when asking the vendor about a result.
        <p className="font-mono text-xs">{[activity.source, activity.title].filter(Boolean).join(" / ")}</p>
      )}
      {activity.kind === ActivityKind.ARTIFACT && meta.artifact_id && !meta.listing && (
        <Link href={`/artifacts/${meta.artifact_id}`} className="inline-block underline underline-offset-2 hover:text-foreground">
          <Trans>Open the document →</Trans>
        </Link>
      )}

      {images.length > 0 && <ImageStrip images={images} alt={activity.title} />}
      {videos.map((url) => (
        <video
          key={url}
          src={url}
          controls
          playsInline
          preload="metadata"
          aria-label={t`Video clip`}
          className="block h-40 w-auto max-w-[12rem] rounded-lg border border-border/60 bg-black"
        />
      ))}
      {activity.kind === ActivityKind.VIDEO && !failed && (seconds !== null || model) && (
        <p className="flex flex-wrap gap-x-3 text-xs">
          {seconds !== null && <span>{t`${seconds} s`}</span>}
          {model && <span>{t`Made by ${model}`}</span>}
        </p>
      )}

      {activity.kind === ActivityKind.SUBAGENT && (meta.report || meta.summary) && (
        // What it came back with, as it wrote it: a list stays a list. The
        // line above is one plain sentence of this.
        <div className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          <ThinkingMarkdown source={meta.report || meta.summary} />
        </div>
      )}

      {failed && activity.error && (
        // The provider's own sentence, not the model's paraphrase of it: the
        // person deciding whether to reconnect needs what the API said.
        <p className="break-words font-mono text-xs text-destructive/80">{activity.error}</p>
      )}
      {failed && RECONNECT_REASONS.has(activity.reason) && (
        <Link href="/connections" className="inline-block text-xs underline underline-offset-2 hover:text-foreground">
          <Trans>Reconnect this source →</Trans>
        </Link>
      )}
      {activity.kind === ActivityKind.IMAGE && (meta.model || meta.attached_to) && (
        <p className="flex flex-wrap gap-x-3 text-xs">
          {meta.attached_to && <span>{t`On slide ${meta.attached_to}`}</span>}
          {meta.model && <span>{t`Drawn by ${meta.model}`}</span>}
        </p>
      )}
    </LineDetail>
  );
}

/** Whether a row has anything behind the chevron. A search with no sources and
 *  a pull that came back clean with no counts have nothing to open, and a
 *  control that opens an empty panel is worse than no control. */
function hasDetail(activity) {
  const meta = activity.meta || {};
  if (activity.reason === NEEDS_ACCOUNT) return true;
  if (activity.status === StepStatus.ERROR) return Boolean(activity.error || RECONNECT_REASONS.has(activity.reason));
  switch (activity.kind) {
    case ActivityKind.DATA:
      return typeof meta.rows === "number" || Boolean(activity.title);
    case ActivityKind.WEB_SEARCH:
      return Array.isArray(meta.sources) && meta.sources.length > 0;
    case ActivityKind.WEB_FETCH:
      return Boolean(meta.url) || (Array.isArray(meta.urls) && meta.urls.length > 0);
    case ActivityKind.IMAGE:
    case ActivityKind.SLIDE:
      return Array.isArray(meta.images) && meta.images.length > 0;
    case ActivityKind.VIDEO:
      return Array.isArray(meta.videos) && meta.videos.length > 0;
    case ActivityKind.SUBAGENT:
      return Boolean(meta.report || meta.summary);
    case ActivityKind.CONTEXT:
      return activity.tool === "ProjectContext";
    case ActivityKind.ARTIFACT:
      return Boolean(meta.artifact_id) && !meta.listing;
    case ActivityKind.CONNECTED_TOOL:
      return Boolean(activity.title);
    default:
      return false;
  }
}

/** A helper's own calls, under its row and on the text edge, live while it works. */
function HelperCalls({ activities }) {
  if (!activities?.length) return null;
  return (
    <div className={TEXT_EDGE}>
      {activities.map((child) => <ActivityRow key={child.id} activity={child} />)}
    </div>
  );
}

/**
 * One call as one line. `named` is false under a heading that already names
 * the connector (the Data roll-up), where the row has no mark of its own;
 * `showWindow` is false inside a folded burst whose one line already said the
 * window for every row in it.
 */
export function ActivityRow({ activity, defaultOpen = false, named = true, showWindow = true }) {
  const [open, setOpen] = useState(defaultOpen);
  const { lead, detail, aside } = useSummary(activity, named);
  const expandable = hasDetail(activity);
  // A skip or a pull waiting on an account ends in the error status on the
  // wire, and is still not a failure to paint red.
  const failed = isFailure(activity);
  const isWindow = activity.kind === ActivityKind.DATA;

  return (
    <div>
      <TranscriptLine
        icon={named ? <ActivityMark activity={activity} /> : false}
        lead={failed ? <span className="text-destructive">{lead}</span> : lead}
        detail={detail}
        aside={isWindow && !showWindow ? "" : aside}
        mark={<StatusMark status={isQuietOutcome(activity) ? "" : activity.status} />}
        open={open}
        onToggle={expandable ? () => setOpen((v) => !v) : undefined}
      >
        <ActivityDetail activity={activity} />
      </TranscriptLine>
      <HelperCalls activities={activity.children} />
    </div>
  );
}

/**
 * A burst of calls as one block, every row showing. The transcript draws a
 * burst through `WorkBurst`, which folds it once the answer is in; this is
 * the plain list for a caller that always wants the rows (a preview scene).
 */
export const ActivityGroup = memo(function ActivityGroup({ activities, defaultOpen = false }) {
  if (!activities?.length) return null;
  return (
    <div>
      {activities.map((activity) => (
        <ActivityRow key={activity.id} activity={activity} defaultOpen={defaultOpen} />
      ))}
    </div>
  );
}, sameGroup);

/** The transcript regroups on every streamed token, so each group arrives as a
 *  new array; it is the same group when it holds the same activity objects. */
function sameGroup(prev, next) {
  if (prev.defaultOpen !== next.defaultOpen) return false;
  const a = prev.activities || [];
  const b = next.activities || [];
  return a.length === b.length && a.every((activity, i) => activity === b[i]);
}

export default ActivityGroup;
