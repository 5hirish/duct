"use client";

/**
 * One line of the Activity page: who did what to which thing, when.
 *
 * The audit trail stores a sentence per row (`summary`), written in English by
 * the backend for a log reader: "Created artifact “X” (document)", "Proposed
 * “Y” — 2 change(s) on ga4 · eligible for auto-apply". This component writes
 * its own sentence from the row's fields instead, so it is translated, names
 * the actor once instead of a status pill on every line, and links the thing
 * by its name. The backend's summary is still the fallback for a row whose
 * action this file does not know yet, so a new kind of row is never dropped.
 *
 * Every sentence exists twice, once with "You" and once with a named actor,
 * because most languages conjugate the verb for the person ("Du hast", "Duct
 * hat") and a sentence with the actor as a value cannot.
 */

import { memo } from "react";
import Link from "next/link";
import {
  CalendarClock,
  Check,
  CircleAlert,
  FileText,
  History,
  Link2,
  Pencil,
  SquareTerminal,
  Undo2,
} from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { CONNECTOR_NAMES } from "@/components/connections/logos";
import { formatDate, formatTime, relativeTime, titleCase } from "@/lib/format";
import {
  Action,
  DayBucket,
  EntryKind,
  actorOf,
  boundEntity,
  isWaiting,
  quoted,
  stepOf,
  versionLabel,
} from "@/lib/activityFeed";
import { Outcome } from "@/lib/schedules";
import ConnectorMark from "./ConnectorMark";
import UndoEdit from "./UndoEdit";

// models/artifact.py's kinds, as the library's tabs name them in the singular.
const DOCUMENT_KINDS = {
  report: msg`Report`,
  brief: msg`Brief`,
  document: msg`Document`,
  "growth-report": msg`Growth report`,
};

// A change set's trail, one word per step it went through.
const STEP_WORDS = {
  proposed: msg`Proposed`,
  approved: msg`Approved`,
  rejected: msg`Turned down`,
  applied: msg`Applied`,
  partial: msg`Applied in part`,
  failed: msg`Didn't go through`,
  rollback_requested: msg`Rollback asked for`,
  rolled_back: msg`Rolled back`,
  rollback_partial: msg`Rolled back in part`,
};

const SCHEDULE_WORDS = {
  [Outcome.PROPOSED]: msg`A scheduled run proposed a plan`,
  [Outcome.REFRESHED]: msg`A scheduled run refreshed a report`,
  [Outcome.NOTHING_NEW]: msg`A scheduled run found nothing new`,
  [Outcome.NO_PROPOSAL]: msg`A scheduled run read your work and proposed nothing`,
  [Outcome.FAILED]: msg`A scheduled run failed`,
  [Outcome.SKIPPED]: msg`A scheduled run was skipped`,
  [Outcome.INTERRUPTED]: msg`A scheduled run was cut short`,
};

function connectorName(type, i18n) {
  const name = CONNECTOR_NAMES[type];
  return name ? i18n._(name) : titleCase(String(type || "").replace(/_/g, " "));
}

function documentKind(kind, i18n) {
  const words = DOCUMENT_KINDS[kind];
  return words ? i18n._(words) : titleCase(String(kind || "").replace(/[-_]/g, " "));
}

function href(row) {
  switch (row.target_type) {
    case "artifact":
      return row.target_id ? `/artifacts/${row.target_id}` : null;
    case "change_set":
      return "/execute";
    case "project":
      return row.target_id ? `/project/${row.target_id}` : null;
    case "schedule":
      return "/scheduled";
    case "content_post":
      return row.target_id ? `/content/posts/${row.target_id}` : null;
    default:
      return null;
  }
}

/** The thing the line is about, by name, linked where it has a page. */
function Thing({ row, children }) {
  const to = href(row);
  const text = children || quoted(row.summary) || row.summary;
  if (!to) return <span className="font-medium">{text}</span>;
  return (
    <Link href={to} className="font-medium underline-offset-2 hover:underline">
      {text}
    </Link>
  );
}

/** "Duct", "You", "Claude Code (duct)": the subject of the sentence. */
function useActorName(row) {
  const { t } = useLingui();
  const actor = actorOf(row);
  if (actor.kind === "outside_agent") return actor.name || t`An agent`;
  return "Duct";
}

/** When it happened, in the precision its day group leaves unsaid. */
function When({ at, bucket }) {
  const { i18n } = useLingui();
  const text =
    bucket === DayBucket.TODAY
      ? relativeTime(at, { locale: i18n.locale })
      : bucket === DayBucket.YESTERDAY || bucket === DayBucket.WEEKDAY
        ? formatTime(at, { locale: i18n.locale })
        : formatDate(at, { withYear: false, locale: i18n.locale });
  return <time dateTime={at} className="shrink-0 pt-0.5 text-xs text-muted-foreground">{text}</time>;
}

function ChangeLine({ entry }) {
  const { i18n } = useLingui();
  const row = entry.row;
  const step = stepOf(row);
  const you = row.source === "user";
  const auto = row.source === "auto";
  const actor = useActorName(row);
  const thing = <Thing row={row} />;
  switch (step) {
    case "proposed":
      return you ? <Trans>You proposed {thing}</Trans> : <Trans><b>{actor}</b> proposed {thing}</Trans>;
    case "approved":
      return <Trans>You approved {thing}</Trans>;
    case "rejected":
      return <Trans>You turned down {thing}</Trans>;
    case "applied":
      if (auto) return <Trans><b>Duct</b> applied {thing} on its own</Trans>;
      return you ? <Trans>You applied {thing}</Trans> : <Trans><b>{actor}</b> applied {thing}</Trans>;
    case "partial":
      return <Trans>{thing} went through in part</Trans>;
    case "failed":
      return <Trans>{thing} didn&apos;t go through</Trans>;
    case "rollback_requested":
      return <Trans>You asked to roll back {thing}</Trans>;
    case "rolled_back":
      return you ? <Trans>You rolled back {thing}</Trans> : <Trans>{thing} was rolled back</Trans>;
    case "rollback_partial":
      return <Trans>{thing} was rolled back in part</Trans>;
    default:
      return <span>{row.summary || i18n._(msg`A change`)}</span>;
  }
}

/** Proposed by Duct · Approved by you · Applied: the steps the old feed spent a line each on. */
function Trail({ steps }) {
  const { i18n } = useLingui();
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {steps.map((s) => {
        const step = stepOf(s);
        const words = STEP_WORDS[step];
        if (!words) return null;
        const who = s.source === "user" ? "you" : s.source === "auto" ? "auto" : "duct";
        return (
          <li key={s.id} className="inline-flex items-center gap-1">
            <span className="flex size-3.5 items-center justify-center rounded-full bg-success/15 text-success" aria-hidden="true">
              <Check className="size-2.5" strokeWidth={3} />
            </span>
            <span className="text-foreground">{i18n._(words)}</span>
            {who === "you" && <Trans>by you</Trans>}
            {who === "duct" && step === "proposed" && <Trans>by Duct</Trans>}
            {who === "auto" && <Trans>on its own</Trans>}
          </li>
        );
      })}
    </ol>
  );
}

function ChangeMeta({ entry }) {
  const { i18n } = useLingui();
  const row = entry.row;
  const data = row.data || {};
  const connector = connectorName(row.connector_type, i18n);
  if (entry.steps.length > 1) return <Trail steps={entry.steps} />;
  if (isWaiting(entry)) {
    const count = Number(data.change_count) || 0;
    const held = Number(data.blocked) || 0;
    return (
      <span>
        <Trans>
          <Plural value={count} one="# change" other="# changes" /> on {connector}
        </Trans>
        {held > 0 && (
          <>
            {" · "}
            <span className="text-warning">
              <Plural value={held} one="# held by your guardrails" other="# held by your guardrails" />
            </span>
          </>
        )}
        {" · "}
        <span className="font-medium text-brand">
          <Trans>Waiting for you</Trans>
        </span>
      </span>
    );
  }
  if (stepOf(row) === "partial") {
    const applied = Number(data.applied) || 0;
    const failed = Number(data.failed) || 0;
    return <Trans>{applied} applied, {failed} didn&apos;t</Trans>;
  }
  return connector ? <span>{connector}</span> : null;
}

function DocumentLine({ row }) {
  const { i18n } = useLingui();
  const actor = useActorName(row);
  const you = row.source === "user";
  const thing = <Thing row={row} />;
  if (row.action === Action.ARTIFACT_VERSION) {
    return you ? <Trans>You updated {thing}</Trans> : <Trans><b>{actor}</b> updated {thing}</Trans>;
  }
  // A new document's kind is all there is to add, so it rides the sentence
  // instead of taking a line of its own.
  const kind = documentKind(row.data?.kind, i18n);
  return (
    <>
      {you ? <Trans>You wrote {thing}</Trans> : <Trans><b>{actor}</b> wrote {thing}</Trans>}
      {kind && <span className="text-muted-foreground"> · {kind}</span>}
    </>
  );
}

function DocumentMeta({ row }) {
  const { i18n } = useLingui();
  const kind = documentKind(row.data?.kind, i18n);
  const version = Number(row.data?.version) || 2;
  const label = versionLabel(row.summary);
  // "Version 2" is what the store writes when nobody named the version: a
  // label that only repeats the number says nothing the number did not.
  const named = label && !/^version \d+$/i.test(label);
  return (
    <span>
      {kind} · <Trans>version {version}</Trans>
      {named && <> · {label}</>}
    </span>
  );
}

function fieldWords(fields) {
  return (fields || []).map((f) => String(f).replace(/_/g, " ")).join(", ");
}

function showValue(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  return Array.isArray(value) ? value.join(", ") : JSON.stringify(value);
}

/** What an outside agent's edit replaced, field by field. */
function EditDiff({ data }) {
  const fields = data.fields || [];
  if (!fields.length) return null;
  return (
    <div className="mt-1.5 flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs leading-relaxed">
      {fields.map((f) => {
        const before = showValue(data.before?.[f]);
        const after = showValue(data.after?.[f]);
        return (
          <div key={f} className="min-w-0">
            {fields.length > 1 && <p className="font-medium text-muted-foreground">{String(f).replace(/_/g, " ")}</p>}
            {before && <p className="text-muted-foreground line-through decoration-muted-foreground/60 line-clamp-2">{before}</p>}
            <p className="line-clamp-3 text-foreground">{after}</p>
          </div>
        );
      })}
    </div>
  );
}

function ProjectLine({ entry }) {
  const row = entry.row;
  const actor = useActorName(row);
  const data = row.data || {};
  const fields = fieldWords(data.fields);
  switch (entry.kind) {
    case EntryKind.PROJECT_EDIT:
      return fields ? (
        <Trans><b>{actor}</b> changed the project&apos;s {fields}</Trans>
      ) : (
        <Trans><b>{actor}</b> changed the project</Trans>
      );
    case EntryKind.PROJECT_UNDO: {
      const restored = fieldWords(data.restored);
      return restored ? <Trans>You put back the project&apos;s {restored}</Trans> : <Trans>You undid an edit to the project</Trans>;
    }
    default:
      return row.action === Action.PROJECT_CREATED ? (
        <Trans><b>{actor}</b> started this project</Trans>
      ) : fields ? (
        <Trans><b>{actor}</b> filled in the project&apos;s {fields}</Trans>
      ) : (
        <Trans><b>{actor}</b> filled in the project</Trans>
      );
  }
}

function ConnectorLine({ row }) {
  const { i18n } = useLingui();
  const connector = connectorName(row.connector_type, i18n);
  if (row.action === Action.CONNECTOR_UNBOUND) return <Trans>You unlinked {connector} from this project</Trans>;
  const entity = boundEntity(row.summary);
  return entity ? (
    <Trans>You linked {connector} to <b>{entity}</b></Trans>
  ) : (
    <Trans>You linked {connector} to this project</Trans>
  );
}

function ScheduleLine({ entry }) {
  const { i18n } = useLingui();
  const words = SCHEDULE_WORDS[entry.row.data?.outcome] || SCHEDULE_WORDS[Outcome.FAILED];
  return (
    <Link href="/scheduled" className="underline-offset-2 hover:underline">
      {i18n._(words)}
    </Link>
  );
}

function PublishLine({ row }) {
  const version = String(row.data?.published_version_id || "");
  if (row.data?.rollback) return <Trans>Put Tag Manager version {version} back live</Trans>;
  return <Trans>Published Tag Manager version {version}</Trans>;
}

const MARKS = {
  [EntryKind.DOCUMENT]: { icon: FileText, tone: "brand" },
  [EntryKind.PROJECT_EDIT]: { icon: Pencil },
  [EntryKind.PROJECT_UNDO]: { icon: Undo2 },
  [EntryKind.PROJECT_DRAFT]: { icon: SquareTerminal },
  [EntryKind.CONNECTOR]: { icon: Link2 },
  [EntryKind.SCHEDULE]: { icon: CalendarClock },
  [EntryKind.POST_FAILED]: { icon: CircleAlert, tone: "danger" },
  [EntryKind.OTHER]: { icon: History },
};

function Mark({ entry }) {
  const { kind, row } = entry;
  if (kind === EntryKind.CHANGE || kind === EntryKind.PUBLISH || kind === EntryKind.CONNECTOR) {
    return <ConnectorMark type={row.connector_type} icon={MARKS[EntryKind.CONNECTOR].icon} />;
  }
  const mark = MARKS[kind] || MARKS[EntryKind.OTHER];
  return <ConnectorMark icon={mark.icon} tone={mark.tone} />;
}

function Sentence({ entry }) {
  const row = entry.row;
  switch (entry.kind) {
    case EntryKind.CHANGE:
      return <ChangeLine entry={entry} />;
    case EntryKind.PUBLISH:
      return <PublishLine row={row} />;
    case EntryKind.DOCUMENT:
      return <DocumentLine row={row} />;
    case EntryKind.PROJECT_EDIT:
    case EntryKind.PROJECT_UNDO:
    case EntryKind.PROJECT_DRAFT:
      return <ProjectLine entry={entry} />;
    case EntryKind.CONNECTOR:
      return <ConnectorLine row={row} />;
    case EntryKind.SCHEDULE:
      return <ScheduleLine entry={entry} />;
    case EntryKind.POST_FAILED:
      return (
        <Trans>
          <Thing row={row} /> didn&apos;t publish at its scheduled time
        </Trans>
      );
    default:
      return <span>{row.summary || row.action}</span>;
  }
}

/** The line under the sentence, or null when the sentence says it all. */
function metaFor(entry) {
  const row = entry.row;
  switch (entry.kind) {
    case EntryKind.CHANGE:
      return <ChangeMeta entry={entry} />;
    case EntryKind.DOCUMENT:
      return row.action === Action.ARTIFACT_VERSION ? <DocumentMeta row={row} /> : null;
    case EntryKind.PROJECT_EDIT:
      return (
        <>
          <EditDiff data={row.data || {}} />
          {row.target_id && (
            <div className="mt-2">
              <UndoEdit row={row} />
            </div>
          )}
        </>
      );
    case EntryKind.SCHEDULE:
      return entry.count > 1 ? <Plural value={entry.count} one="Ran once" other="Ran # times that day" /> : null;
    case EntryKind.POST_FAILED:
      // The scheduler's own reason: a third party's words, shown as data.
      return row.data?.reason ? <span className="line-clamp-2">{String(row.data.reason)}</span> : null;
    default:
      return null;
  }
}

function ActivityEntry({ entry, bucket }) {
  const meta = metaFor(entry);
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <Mark entry={entry} />
      <div className="min-w-0 flex-1">
        <p className="text-sm leading-snug [&_b]:font-semibold">
          <Sentence entry={entry} />
        </p>
        {meta && <div className="mt-1 text-xs text-muted-foreground">{meta}</div>}
      </div>
      <When at={entry.at} bucket={bucket} />
    </li>
  );
}

export default memo(ActivityEntry);
