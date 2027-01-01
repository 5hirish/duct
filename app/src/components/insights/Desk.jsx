"use client";

// The Organic Growth desk.
//
// What is front and centre is what changed while you were away — not a blank
// composer. The old page opened on five mode tabs and "No insights yet", which
// asked the user to classify their problem before describing it and then
// admitted it had nothing; both are gone.
//
// Seven reads, issued together (lib/deskApi.js), arranged by one function
// (`arrangeDesk` in lib/desk.js) into a fixed shape: a headline picked from
// the page's state, then three lists, one per tense. Needs you (the lead card
// and up to four rows), Up next (what Duct does without you: running now,
// scheduled runs, what it watches) and What's done (changes applied,
// documents built, results measured). What Duct merely knows is on the
// project's memory page, and the activity log is a link from What's done,
// not a rail beside the page. The page holds no rule of its own, because everything on it was written at run
// time and its count, length and age cannot be known when the page is drawn.
// A single GET /projects/{id}/desk is the right end state once the shape
// settles.
//
// Above the queue sits a row of three reports (desk/DeskReports.jsx, #619):
// the site audit, then two chosen by the project's North Star. On a project
// with no insights work yet it leads the page, in place of the setup
// checklist and the connect card a new project used to open on.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { DESK_STATE, STALE_AFTER_DAYS, ageDays, arrangeDesk, elapsed } from "@/lib/desk";
import { sendToCanvas } from "@/lib/canvasLinks";
import { buildHomeReport, loadDesk, loadHomeReports, pinArtifact, pinConversation } from "@/lib/deskApi";
import { GOALS, auditSummary, pickTemplates } from "@/lib/homeReports";
import { fetchProjectConfig, getFallbackProjectConfig } from "@/lib/projectConfig";
import { getActiveProjectId, getProjectById, PROJECTS_CHANGED, pushProjectToBackend, saveProject } from "@/lib/projects";
import { trackEvent } from "@/lib/analytics";
import { pageHidden, pollWhileVisible } from "@/lib/visibility";
import { AUTONOMY_ASK } from "@/lib/projectsApi";
import { Skeleton } from "@/components/ui/skeleton";
import { Reveal } from "@/components/ui/reveal";
import { Page, PageHeader } from "@/components/ui/page";
import { DeskConnectFirst, DeskFreshLook } from "./desk/DeskCards";
import { DeskFiled, DeskNeeds } from "./desk/DeskQueue";
import DeskNextDone from "./desk/DeskNextDone";
import { useGreeting } from "./desk/useGreeting";
import DeskLists from "./desk/DeskLists";
import DeskComposer from "./desk/DeskComposer";
import DeskDayOne from "./desk/DeskDayOne";
import DeskReports, { AUDIT_ASK, REPORT_COPY, useRotatingHint } from "./desk/DeskReports";
import { useRelativeTime } from "./desk/useRelativeTime";

// How often the desk re-reads its lists while a thread is working.
const DESK_POLL_MS = 30_000;

// How often the report row re-reads while a report is being written. A run
// takes a minute or two; a quicker poll only spends requests.
const REPORTS_POLL_MS = 15_000;

const EMPTY = {
  memories: [], conversations: [], artifacts: [], activity: [], changeSets: [], schedules: [], sourceCount: 0,
};

export default function Desk({
  loadDeskFn = loadDesk,
  loadReportsFn = loadHomeReports,
  buildReportFn = buildHomeReport,
  loadConfigFn = fetchProjectConfig,
  projectIdOverride = null,
  // A project to show in place of the stored one: /preview has no projects.
  projectOverride = null,
}) {
  const { t, i18n } = useLingui();
  const relative = useRelativeTime();
  const router = useRouter();
  // `null` until the active project has been read, which is not the same as
  // "" — signed in with no project at all, which the desk still has an answer
  // for. Without the distinction, mount fires an account-level load and then a
  // second one the moment the id arrives, and the two race.
  const [projectId, setProjectId] = useState(null);
  const [project, setProject] = useState(null);
  const [data, setData] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [autonomy, setAutonomy] = useState(AUTONOMY_ASK);
  const [reports, setReports] = useState({ audit: null, states: {} });
  const [reportsLoading, setReportsLoading] = useState(true);
  const [building, setBuilding] = useState({});
  const [buildErrors, setBuildErrors] = useState({});
  const [goalOptions, setGoalOptions] = useState([]);

  // The active project can change from the sidebar switcher without a
  // navigation, so this listens rather than reading once.
  useEffect(() => {
    const sync = () => {
      const id = projectIdOverride ?? (getActiveProjectId() || "");
      setProjectId(id);
      const p = projectOverride || (id ? getProjectById(id) : null);
      setProject(p);
      setAutonomy(p?.autonomyLevel || AUTONOMY_ASK);
    };
    sync();
    if (projectIdOverride !== null) return undefined;
    window.addEventListener(PROJECTS_CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PROJECTS_CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, [projectIdOverride, projectOverride]);

  // Loads overlap — a focus refresh, the status poll and a project switch can
  // all be in flight at once — and they do not answer in the order they were
  // asked. Only the newest answer may be shown; a slow one that started
  // earlier, against the project you have since left, would otherwise land on
  // top of it.
  const latest = useRef(0);

  // Asked even with no project: loadDesk answers the account-level half of the
  // question (which sources are connected) either way, and the day-one
  // checklist would otherwise tell someone with three live connectors to go
  // and connect one.
  const refresh = useCallback(async ({ replaceContent = false } = {}) => {
    const mine = ++latest.current;
    // The first load and a project change have no trustworthy content to keep
    // on screen. Focus and status polling do: hiding it on every re-read makes
    // the desk look as though the app window has reloaded.
    if (replaceContent) setLoading(true);
    try {
      const next = await loadDeskFn({ projectId });
      if (mine !== latest.current) return;
      setData(next);
    } finally {
      // The newest load lowers the skeleton, not whichever load raised it: a
      // background refresh can overtake the first load, and the first load is
      // then the one that must not declare the desk ready.
      if (mine === latest.current) setLoading(false);
    }
  }, [loadDeskFn, projectId]);

  useEffect(() => {
    // Nothing to ask for until the active project has been read once.
    if (projectId === null) return;
    // A project switch is an identity boundary, so do not briefly show the
    // previous project's desk while its replacement loads.
    refresh({ replaceContent: true });
  }, [refresh, projectId]);

  // The report row loads on its own, so the desk never waits on four report
  // reads, and the same newest-answer-wins rule applies to it.
  const latestReports = useRef(0);
  const refreshReports = useCallback(async ({ replaceContent = false } = {}) => {
    const mine = ++latestReports.current;
    if (replaceContent) setReportsLoading(true);
    try {
      const next = await loadReportsFn({ projectId });
      if (mine === latestReports.current) setReports(next);
    } catch {
      // Each report then says it is not available; nothing more to say here.
    } finally {
      if (mine === latestReports.current) setReportsLoading(false);
    }
  }, [loadReportsFn, projectId]);

  // Only a project has reports; an account with none asks for nothing.
  const hasProject = Boolean(project);
  useEffect(() => {
    if (!projectId || !hasProject) {
      setReportsLoading(false);
      return;
    }
    setBuilding({});
    setBuildErrors({});
    refreshReports({ replaceContent: true });
  }, [refreshReports, projectId, hasProject]);

  const writing = Object.values(reports.states).some((s) => s?.generating);
  useEffect(() => (writing ? pollWhileVisible(() => refreshReports(), REPORTS_POLL_MS) : undefined), [writing, refreshReports]);

  // The North Star choices this project's industry allows, as the Project page
  // offers them, less the ones Home has no reports for ("Custom").
  const industry = project?.company?.industry || "";
  const businessModel = project?.company?.business_model || "";
  useEffect(() => {
    if (!hasProject) return undefined;
    let alive = true;
    const keep = (config) => (config?.north_star_metric_options || []).filter((o) => GOALS.includes(o.value));
    loadConfigFn({ industry, businessModel })
      .then((config) => { if (alive) setGoalOptions(keep(config)); })
      .catch(() => { if (alive) setGoalOptions(keep(getFallbackProjectConfig())); });
    return () => { alive = false; };
  }, [loadConfigFn, industry, businessModel, hasProject]);

  // The list's run badges are read, not pushed: refresh when the user comes
  // back to the tab, and every half minute while any thread is working. These
  // updates keep the current desk visible, so "Working…" becomes "Needs you"
  // without looking like a reload. Idle desks stay quiet.
  const working = data.conversations.some((c) => c.run_status === "running");
  useEffect(() => {
    const onVisible = () => {
      // The report row is not re-read here: while a report is being written
      // its own poller (pollWhileVisible) ticks on return, and otherwise four
      // report reads would come back with nothing new.
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    // The visibility listener above already refreshes on return, so a hidden
    // tick has nothing to add.
    const timer = working
      ? setInterval(() => {
          if (!pageHidden()) refresh();
        }, DESK_POLL_MS)
      : null;
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearInterval(timer);
    };
  }, [refresh, working]);

  // The reports being written are Up next's "running now", beside the threads.
  const writingReports = useMemo(
    () =>
      Object.entries(reports.states)
        .filter(([, s]) => s?.generating)
        .map(([template, s]) => ({ template, at: s.started_at || "" })),
    [reports.states],
  );
  const desk = useMemo(() => arrangeDesk({ ...data, writing: writingReports }), [data, writingReports]);
  const { state } = desk;

  // Plain identifiers, so the catalogue names them ({waiting}) rather than
  // numbering them ({0}) — AGENTS.md, "Values in a string".
  const { waiting, sourceCount } = desk;
  const lastChecked = relative(desk.lookedAt);
  const since = elapsed(desk.lookedAt, { locale: i18n.locale });
  const greeting = useGreeting();

  const goal = project?.targets?.north_star_metric || "";
  const audit = auditSummary(reports.audit);
  const templates = pickTemplates(goal, reports.states);
  const hints = useMemo(
    () => (project ? [...(audit ? [AUDIT_ASK] : []), ...templates.map((id) => REPORT_COPY[id].ask)].map((m) => i18n._(m)) : []),
    // `templates` is a fresh array each render; its contents are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [project, Boolean(audit), templates.join(","), i18n],
  );
  // A project with no insights work yet, whose audit is recent (or which has
  // none and nothing else either): the reports lead the page. An old audit is
  // not news, and an old project keeps its own headline and lead.
  const auditRecent = audit ? ageDays(audit.createdAt, Date.now()) <= STALE_AFTER_DAYS : !desk.hasRun;
  const fresh =
    !loading && Boolean(project) && data.conversations.length === 0 && data.artifacts.length === 0 && auditRecent;
  // What the audit found that waits on the person: its incidents, not the
  // approvals or paused threads that share the queue.
  const problems = [desk.lead, ...desk.rows, ...desk.more].filter((item) => item?.type === "memory").length;

  // Day one is "this project has produced nothing yet" — not "the fetch was
  // slow" and not "there is no project".
  const isDayOne =
    !loading &&
    data.conversations.length === 0 &&
    data.artifacts.length === 0 &&
    desk.known === 0 &&
    desk.done.length === 0 &&
    desk.waiting === 0 &&
    desk.filed.length === 0;

  // Home has no chat of its own: a question asked here is a session on the
  // canvas, already sent. The one agent there decides whether it is an answer
  // in chat or a job for the board.
  function ask(question) {
    router.push(sendToCanvas(question));
  }

  function pickGoal(value) {
    if (!project || value === goal) return;
    trackEvent("home_goal_picked", { goal: value });
    const changed = { ...project, targets: { ...project.targets, north_star_metric: value } };
    // A project handed in from outside (/preview) is not the stored one:
    // saving it would leave a project behind for every other scene.
    if (projectOverride) {
      setProject(changed);
      return;
    }
    const next = saveProject(changed);
    setProject(next);
    pushProjectToBackend(next);
  }

  async function buildReport(template) {
    setBuilding((b) => ({ ...b, [template]: true }));
    setBuildErrors((e) => ({ ...e, [template]: null }));
    trackEvent("home_report_build_started", { report: template });
    try {
      const next = await buildReportFn(projectId, template);
      if (next) setReports((r) => ({ ...r, states: { ...r.states, [template]: next } }));
    } catch (e) {
      setBuildErrors((x) => ({ ...x, [template]: { message: e?.message || t`Couldn't start the report.`, status: e?.status } }));
    } finally {
      setBuilding((b) => ({ ...b, [template]: false }));
    }
  }

  // A run that failed after it started says so on the next read; a start that
  // was refused says so at once.
  const reportErrors = Object.fromEntries(
    templates.map((id) => [id, buildErrors[id] || (reports.states[id]?.error?.message ? { message: reports.states[id].error.message } : null)]),
  );

  const reportRow = (
    // An anchor: Up next's "Writing" row for a report points here.
    <div id="home-reports" className="scroll-mt-20">
      <DeskReports
        audit={audit}
        states={reports.states}
        templates={templates}
        goal={goal}
        goals={goalOptions}
        loading={reportsLoading}
        building={building}
        errors={reportErrors}
        onPickGoal={pickGoal}
        onBuild={buildReport}
        onOpen={(report) => trackEvent("home_report_opened", { report })}
      />
    </div>
  );

  // Pins are optimistic: the row moves under the cursor that clicked it, and a
  // failed write puts it back rather than leaving the list lying.
  async function togglePinThread(conv) {
    const next = !conv.pinned;
    setData((d) => ({
      ...d,
      conversations: d.conversations.map((c) => (c.id === conv.id ? { ...c, pinned: next } : c)),
    }));
    try {
      await pinConversation(conv.id, next);
    } catch {
      setData((d) => ({
        ...d,
        conversations: d.conversations.map((c) => (c.id === conv.id ? { ...c, pinned: !next } : c)),
      }));
    }
  }

  async function togglePinArtifact(doc) {
    const next = !doc.pinned;
    setData((d) => ({
      ...d,
      artifacts: d.artifacts.map((a) => (a.id === doc.id ? { ...a, pinned: next } : a)),
    }));
    try {
      await pinArtifact(doc.id, next);
    } catch {
      setData((d) => ({
        ...d,
        artifacts: d.artifacts.map((a) => (a.id === doc.id ? { ...a, pinned: !next } : a)),
      }));
    }
  }

  // `mt-auto` belongs on the sticky element itself, not on a wrapper around it.
  // A sticky box can only travel inside its parent's content box, and a wrapper
  // sized to exactly one child gives it nowhere to go — so this read as sticky,
  // passed review as sticky, and scrolled away like any other block.
  const composer = (
    <div className="sticky bottom-0 z-10 mt-auto bg-gradient-to-t from-background from-60% pb-4 pt-8">
      <HintedComposer
        hints={hints}
        project={project}
        autonomy={autonomy}
        onAutonomyChange={setAutonomy}
        // Not the top finding's title: that is model-written and any length,
        // and a placeholder clips it mid-thought. The reports' questions are
        // Duct's own words, short, and say what is worth asking.
        fallback={t`Ask me anything about your site`}
      />
    </div>
  );

  if (loading) {
    return (
      <Page>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-10 w-[420px] max-w-full" />
          <Skeleton className="h-4 w-[300px] max-w-full" />
        </div>
        <div className="grid gap-3 @xl:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      </Page>
    );
  }

  // Day one is now only the person with no project at all: a project, even
  // one with nothing in it, opens on its reports.
  if (isDayOne && !project) {
    return (
      <div className="flex min-h-[calc(100svh-160px)] flex-col">
        <DeskDayOne
          greeting={greeting}
          hasProject={Boolean(project)}
          sourceCount={data.sourceCount}
          hasThread={data.conversations.length > 0}
          onAsk={ask}
        />
        {composer}
      </div>
    );
  }

  return (
    // The skeleton above is a different subtree, not this one crossfading
    // with itself — Reveal just eases the swap in rather than popping.
    <Reveal className="flex min-h-[calc(100svh-160px)] flex-col">
      {/* Its own container, sized off this region's box, not the viewport
          (AGENTS.md). The composer lives in this column too, so it shares the
          content's left edge. */}
      <div className="@container flex min-w-0 flex-1 flex-col">
        <Page className="flex-1">
          {fresh ? (
            <PageHeader
              size="hero"
              eyebrow={greeting}
              title={audit ? <Trans>Your audit is ready.</Trans> : <Trans>Start with your site audit.</Trans>}
              status={
                audit && problems ? (
                  <Trans>
                    <Plural value={problems} one="# problem found" other="# problems found" /> ·{" "}
                    <Plural value={sourceCount} one="# source connected" other="# sources connected" />
                  </Trans>
                ) : sourceCount ? (
                  <Plural value={sourceCount} one="# source connected" other="# sources connected" />
                ) : (
                  <Trans>Nothing is connected yet.</Trans>
                )
              }
            />
          ) : (
            <PageHeader
              size="hero"
              eyebrow={greeting}
              title={<DeskHeadline state={state} waiting={waiting} since={since} />}
              status={
                state === DESK_STATE.STALE || !desk.hasRun ? (
                  sourceCount ? (
                    <Plural value={sourceCount} one="# source connected" other="# sources connected" />
                  ) : (
                    <Trans>Nothing is connected yet.</Trans>
                  )
                ) : (
                  <Trans>
                    Last checked {lastChecked} ·{" "}
                    <Plural value={sourceCount} one="# source connected" other="# sources connected" />
                  </Trans>
                )
              }
            />
          )}

          {/* A new project leads with its reports, and its connect asks are
              on them; otherwise one lead a page, whichever state supplies it. */}
          {fresh && reportRow}
          {!fresh && state === DESK_STATE.CONNECT && (
            // Findings an agent remembers name their thread, not their source,
            // so threads and documents count as having had one too.
            <DeskConnectFirst returning={desk.readSource || data.conversations.length > 0 || data.artifacts.length > 0} />
          )}
          {!fresh && state === DESK_STATE.STALE && <DeskFreshLook lookedAt={desk.lookedAt} onAsk={ask} />}

          {/* Needs you: gone when nothing waits, because the headline says so.
              With the reports leading, the item that would have been the lead
              is the first row. */}
          {desk.waiting > 0 ? (
            <DeskNeeds
              lead={fresh ? null : desk.lead}
              rows={fresh && desk.lead ? [desk.lead, ...desk.rows] : desk.rows}
              more={desk.more}
              filed={desk.filed}
            />
          ) : (
            desk.filed.length > 0 && <DeskFiled items={desk.filed} />
          )}

          <DeskNextDone next={desk.next} done={desk.done} />

          {/* Once there is work on the desk, the reports sit under it. */}
          {!fresh && project && reportRow}

          <DeskLists
            conversations={data.conversations}
            artifacts={data.artifacts}
            onPinThread={togglePinThread}
            onPinArtifact={togglePinArtifact}
          />
        </Page>
        {composer}
      </div>
    </Reveal>
  );
}

/**
 * The composer, with its hint moving through `hints`. The rotation's state
 * lives here, so a tick re-renders the composer and not the whole desk.
 */
function HintedComposer({ hints, fallback, ...props }) {
  const hint = useRotatingHint(hints);
  return <DeskComposer {...props} placeholder={hint || fallback} />;
}

/**
 * The page's one sentence, from its state and never from content: the agent's
 * words go in the lead below, where a clamp holds them. Each state has one
 * sentence, so the largest type on the page is always a known length.
 */
function DeskHeadline({ state, waiting, since }) {
  switch (state) {
    case DESK_STATE.CONNECT:
      return <Trans>Nothing is connected right now.</Trans>;
    case DESK_STATE.WORKING:
      return <Trans>Duct is looking now.</Trans>;
    case DESK_STATE.STALE:
      return <Trans>Duct last looked {since}.</Trans>;
    case DESK_STATE.NEEDS_YOU:
      return <Plural value={waiting} one="One thing needs you." other="# things need you." />;
    case DESK_STATE.CLEAR:
      return <Trans>Nothing needs you right now.</Trans>;
    default:
      return <Trans>Nothing to report yet.</Trans>;
  }
}
