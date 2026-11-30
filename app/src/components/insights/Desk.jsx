"use client";

// The Organic Growth desk.
//
// What is front and centre is what changed while you were away — not a blank
// composer. The old page opened on five mode tabs and "No insights yet", which
// asked the user to classify their problem before describing it and then
// admitted it had nothing; both are gone.
//
// Six reads, issued together (lib/deskApi.js), arranged by one function
// (`arrangeDesk` in lib/desk.js) into a fixed shape: a headline picked from
// the page's state, at most one lead item, a bounded queue, a few notes. The
// page holds no rule of its own, because everything on it was written at run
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
import { buildHomeReport, loadDesk, loadHomeReports, pinArtifact, pinConversation } from "@/lib/deskApi";
import { GOALS, auditSummary, pickTemplates } from "@/lib/homeReports";
import { fetchProjectConfig, getFallbackProjectConfig } from "@/lib/projectConfig";
import { getActiveProjectId, getProjectById, PROJECTS_CHANGED, pushProjectToBackend, saveProject } from "@/lib/projects";
import { trackEvent } from "@/lib/analytics";
import { pageHidden, pollWhileVisible } from "@/lib/visibility";
import { AUTONOMY_ASK } from "@/lib/projectsApi";
import { Skeleton } from "@/components/ui/skeleton";
import { Reveal } from "@/components/ui/reveal";
import { cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/ui/page";
import { DeskAllClear, DeskConnectFirst, DeskFreshLook } from "./desk/DeskCards";
import { DeskFiled, DeskLead, DeskNotes, DeskRows, DeskWorking } from "./desk/DeskQueue";
import { useGreeting } from "./desk/useGreeting";
import DeskLists from "./desk/DeskLists";
import DeskActivity, { activityGridClass } from "./desk/DeskActivity";
import DeskComposer from "./desk/DeskComposer";
import DeskDayOne from "./desk/DeskDayOne";
import DeskReports, { AUDIT_ASK, REPORT_COPY, useRotatingHint } from "./desk/DeskReports";
import { useRelativeTime } from "./desk/useRelativeTime";

// How often the desk re-reads its lists while a thread is working.
const DESK_POLL_MS = 30_000;

// How often the report row re-reads while a report is being written. A run
// takes a minute or two; a quicker poll only spends requests.
const REPORTS_POLL_MS = 15_000;

// Whether the Activity rail is folded away, remembered per browser. A viewing
// preference for one person on one machine, so localStorage rather than the
// profile — nothing else needs to know, and the scheduled brief has no rail.
const ACTIVITY_COLLAPSED_KEY = "duct_desk_activity_collapsed";

const EMPTY = {
  memories: [], conversations: [], artifacts: [], activity: [], changeSets: [], sourceCount: 0,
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
  // Expanded on both server and first client paint, then corrected from
  // storage in an effect: reading localStorage during render is a hydration
  // mismatch, and the rail is the half of the desk it is safe to be briefly
  // wrong about.
  const [activityCollapsed, setActivityCollapsed] = useState(false);
  const [reports, setReports] = useState({ audit: null, states: {} });
  const [reportsLoading, setReportsLoading] = useState(true);
  const [building, setBuilding] = useState({});
  const [buildErrors, setBuildErrors] = useState({});
  const [goalOptions, setGoalOptions] = useState([]);

  useEffect(() => {
    try {
      setActivityCollapsed(window.localStorage.getItem(ACTIVITY_COLLAPSED_KEY) === "1");
    } catch {
      // Private mode or blocked storage: the default stands.
    }
  }, []);

  const toggleActivity = useCallback(() => {
    setActivityCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(ACTIVITY_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // Not worth failing a click the user can simply repeat next visit.
      }
      return next;
    });
  }, []);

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

  const desk = useMemo(() => arrangeDesk(data), [data]);
  const { state } = desk;

  // Plain identifiers, so the catalogue names them ({waiting}) rather than
  // numbering them ({0}) — AGENTS.md, "Values in a string".
  const { waiting, sourceCount } = desk;
  const lastChecked = relative(desk.lookedAt);
  const since = elapsed(desk.lookedAt, { locale: i18n.locale });
  const hasActivity = data.activity.length > 0;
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
    desk.notesTotal === 0 &&
    desk.waiting === 0 &&
    desk.filed.length === 0;

  function ask(question) {
    const params = new URLSearchParams({ q: question });
    if (projectId) params.set("project", projectId);
    router.push(`/insights/session?${params}`);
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
      {/* Sized off this region's own box, not the viewport (AGENTS.md). The
          rail only exists once there is activity to show: an empty 288px
          column of "Nothing yet" was what pushed the cards into one stacked
          column at the desktop app's default width. */}
      <div className={cn("grid flex-1 gap-y-10", hasActivity && activityGridClass(activityCollapsed))}>
        {/* Its own container: once split, this column is narrower than
            `.app-main`, and the cards size off that. The composer lives in
            this column too, so it shares the content's left edge instead of
            centring under the rail. */}
        <div className="@container flex min-w-0 flex-col">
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
                actions={desk.working.length ? <DeskWorking items={desk.working} /> : null}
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
                actions={desk.working.length ? <DeskWorking items={desk.working} /> : null}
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
            {!fresh && desk.lead && <DeskLead item={desk.lead} />}

            {/* With the reports leading, the item that would have been the
                lead is the first row. */}
            {(fresh && desk.lead ? 1 : 0) + desk.rows.length + desk.more.length > 0 ? (
              <DeskRows
                rows={fresh && desk.lead ? [desk.lead, ...desk.rows] : desk.rows}
                more={desk.more}
                filed={desk.filed}
                title={desk.lead && !fresh ? <Trans>Up next</Trans> : <Trans>Still open</Trans>}
              />
            ) : (
              desk.filed.length > 0 && <DeskFiled items={desk.filed} />
            )}

            {!fresh && state === DESK_STATE.CLEAR && desk.notes.length === 0 && (
              <DeskAllClear lastChecked={lastChecked} />
            )}
            {desk.notes.length > 0 && (
              <DeskNotes notes={desk.notes} total={desk.notesTotal} projectId={projectId} />
            )}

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

        {hasActivity && (
          <DeskActivity
            items={data.activity}
            collapsed={activityCollapsed}
            onToggle={toggleActivity}
          />
        )}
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
