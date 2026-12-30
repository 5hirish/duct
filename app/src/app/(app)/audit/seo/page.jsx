"use client";

/**
 * SEO Audit: a free score first, the full audit when it is wanted.
 *
 * Since #950 the SEO audit is an app Duct ships, and this address sends a
 * person on to it (`SeoAuditPage`, at the foot of this file). What follows
 * is the screen that was here before, `SeoAuditHub`, still drawn for the two
 * arrivals the app cannot serve: onboarding's, and a project whose app
 * could not be found.
 *
 * The page opens on one field. "Check my site" reads the homepage the way
 * the prefetch does for onboarding (`/api/audit/prefetch`, Duct's bandwidth,
 * no model) and draws twelve checks as they settle, then the score. The full
 * audit is offered under it by what the score could not see, and it reuses
 * the same crawl (`crawl_id`), so the three minutes start from where the ten
 * seconds ended. Someone with no model connected connects one in that card:
 * the key is asked for when it is needed, not before anything has been shown.
 *
 * Three phases, one at a time: `idle` (the centred field), `scanning` (the
 * stones filling in) and `result`.
 *
 * `/start`'s "Not now, keep my answer" lands here too (`seoCheckPath`): `?crawl=` is the
 * crawl onboarding already made, so the scan plays without fetching the site
 * again, and `?session=` is the onboarding audit it parked, which the
 * full-audit card runs as stored (project draft, documents and all) once a
 * model is connected.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowRight, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { BarButton } from "@/components/ui/app-bar";
import { Page, PageHeader } from "@/components/ui/page";
import AdsNextCard from "@/components/audit/AdsNextCard";
import AuditSettingsFold from "@/components/audit/AuditSettingsFold";
import PreviousAudits from "@/components/audit/PreviousAudits";
import { DeepAuditCard, QuickCheckGroups, QuickCheckQuestions, QuickCheckScan, QuickCheckScore } from "@/components/audit/QuickCheck";
import { preferencesForMessage } from "@/lib/userPreferences";
import { getActiveProject } from "@/lib/projects";
import { ReportMode, DEFAULT_AUDIT_TEMPLATE_ID } from "@/lib/audit";
import { archiveAgentConversation, listAgentConversations } from "@/lib/api";
import { useApps } from "@/hooks/useApps";
import { ShippedApp, appHref, shippedApp } from "@/lib/appPins";
import { hasAuthToken } from "@/lib/authFetch";
import { SEO_CHECK_CRAWL_PARAM, SEO_CHECK_SESSION_PARAM, openAuditSession, readAuditSession, seoCheckPath } from "@/lib/auditSession";
import { fetchProviderStatus } from "@/lib/modelTiers";
import { prefetchSite, prefetchStatus } from "@/lib/onboardingApi";
import { pagesListed, siteHost } from "@/lib/quickCheck";
import { pollWhileVisible } from "@/lib/visibility";

const Phase = Object.freeze({ IDLE: "idle", SCANNING: "scanning", RESULT: "result" });

// One stone a beat: slow enough to read as twelve separate checks, quick
// enough that the whole scan is about three seconds once the page is read.
const STONE_MS = 260;
const CHECKS = 12;
// The sitemap and robots.txt arrive with the crawl plan, seconds behind the
// homepage. Ask this often while they are outstanding.
const POLL_MS = 1000;
// Past this, the score shows with those two still reading rather than hold
// the screen on a site whose sitemap is slow; they fill in where they stand.
const SCAN_WAIT_MS = 9000;
// Polls that fail in a row before the crawl counts as gone (expired after
// fifteen minutes, or answered by a replica that never held it). One miss can
// be the network; three is the entry.
const POLL_MISSES = 3;

const EMPTY_CONTEXT = Object.freeze({
  businessName: "",
  description: "",
  goals: "",
  keywords: "",
  competitors: "",
  contentType: "",
  effort: "medium",
  adaptiveThinking: true,
  // "Don't remember this session": the one-off counterpart to the standing
  // pause switch on /project/[id]/memory.
  remember: true,
});

// The durable competitor field users actually fill in project context is
// `compare_against` (a comma-joined string). `competitors` is a richer
// [{ name, differentiator }] list with no editor yet, so fall back to its
// names only when present — never join the raw objects (that prints
// "[object Object]").
function projectCompetitors(project) {
  const competition = project.competition || {};
  if (typeof competition.compare_against === "string" && competition.compare_against.trim()) {
    return competition.compare_against.trim();
  }
  return (Array.isArray(competition.competitors) ? competition.competitors : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.name || ""))
    .filter(Boolean)
    .join(", ");
}

// Pre-fill the business-context fields from the saved project profile. Only
// fields with a genuine project equivalent: there is no target-keywords field
// in the profile, so keywords stay empty rather than borrowing the unrelated
// competitor list.
function contextFromProject(project) {
  return {
    ...EMPTY_CONTEXT,
    businessName: project.company?.name || "",
    description: project.company?.pitch || "",
    goals: project.targets?.north_star_metric || "",
    competitors: projectCompetitors(project),
  };
}

// The fields the project fills in. The "use project context" switch swaps
// only these: effort, thinking and remember are the user's own choices.
const BUSINESS_FIELDS = ["businessName", "description", "goals", "competitors"];

const splitList = (text) => text.split(",").map((s) => s.trim()).filter(Boolean);

function SeoAuditHub() {
  const { t } = useLingui();
  const router = useRouter();
  const [phase, setPhase] = useState(Phase.IDLE);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [crawl, setCrawl] = useState(null);
  const [revealed, setRevealed] = useState(0);
  const [starting, setStarting] = useState(false);
  // null until the server answers. The card shows its Run button meanwhile
  // (what anyone with a model will see) but holds it until the answer is in,
  // so a fast click cannot start an audit with no model behind it.
  const [hasModel, setHasModel] = useState(null);
  const [activeProject, setActiveProject] = useState(null);
  const [useProject, setUseProject] = useState(true);
  const [context, setContext] = useState(EMPTY_CONTEXT);
  const [prevAudits, setPrevAudits] = useState([]);
  // The audit onboarding parked (see the header): run as stored.
  const [parkedSession, setParkedSession] = useState(null);
  const scanStartedAt = useRef(0);
  // The crawl on screen, read by poll answers that may land after the user
  // moved on: one for a site they left must not come back.
  const crawlIdRef = useRef(null);

  const showCrawl = useCallback((next) => {
    crawlIdRef.current = next?.crawl_id || null;
    setCrawl(next);
  }, []);

  const blockedMessage = () =>
    // A bot wall or a login answered instead of the site: grading that page
    // would grade the wall.
    t`That site turned Duct's reader away, so there is nothing fair to score. The full audit can still try.`;

  useEffect(() => {
    const project = getActiveProject();
    if (!project) return;
    setActiveProject(project);
    setUrl(project.company?.website_url || "");
    setContext(contextFromProject(project));
  }, []);

  // Arriving from /start's skip: read the crawl it made and play the scan.
  // Read from the address in an effect, not during render, because the
  // first render has to match the server's (LocalBackendGate).
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const crawlParam = query.get(SEO_CHECK_CRAWL_PARAM);
    const sessionParam = query.get(SEO_CHECK_SESSION_PARAM);
    if (sessionParam && readAuditSession(sessionParam)) setParkedSession(sessionParam);
    if (!crawlParam) return undefined;
    let live = true;
    setBusy(true);
    prefetchStatus(crawlParam)
      .then((next) => {
        if (!live || !next) return;
        setUrl(next.site?.url || "");
        showCrawl(next);
        if (!next.quick_check) {
          // Blocked: say so, and keep "Try the full audit anyway" in reach of
          // the audit onboarding parked, rather than an empty field.
          setError(blockedMessage());
          return;
        }
        setRevealed(0);
        scanStartedAt.current = Date.now();
        setPhase(Phase.SCANNING);
      })
      .catch(() => {
        // Expired (fifteen minutes) or not this person's: the field is there.
      })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
    // Once, on arrival: the address is read a single time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let live = true;
    fetchProviderStatus().then((status) => {
      if (live) setHasModel(status.providers.some((p) => p.reachable));
    });
    return () => { live = false; };
  }, []);

  // Previous audits for this project (persisted conversations) — signed-in only.
  const loadPrevAudits = useCallback(() => {
    if (!activeProject?.id || !hasAuthToken()) return;
    listAgentConversations("audit_seo", { projectId: activeProject.id })
      .then((rows) => setPrevAudits((rows || []).filter((c) => c.last_seq > 0)))
      .catch(() => {});
  }, [activeProject]);

  useEffect(() => { loadPrevAudits(); }, [loadPrevAudits]);

  // Archive a past audit conversation: it leaves this list (and resume), but
  // its report artifacts stay in the library untouched.
  async function archivePrevAudit(conversationId) {
    setPrevAudits((rows) => rows.filter((c) => c.id !== conversationId)); // optimistic
    try {
      await archiveAgentConversation("audit_seo", conversationId);
    } catch {
      loadPrevAudits(); // restore on failure
    }
  }

  const result = crawl?.quick_check || null;
  const checks = result?.checks || [];

  // The stones, one a beat, then the score once every stone has had its turn
  // and the crawl plan has answered (or kept us long enough).
  useEffect(() => {
    if (phase !== Phase.SCANNING || !result) return undefined;
    if (revealed < CHECKS) {
      const timer = setTimeout(() => setRevealed((n) => n + 1), STONE_MS);
      return () => clearTimeout(timer);
    }
    const waited = Date.now() - scanStartedAt.current;
    if (result.complete || waited >= SCAN_WAIT_MS) {
      const timer = setTimeout(() => setPhase(Phase.RESULT), STONE_MS * 2);
      return () => clearTimeout(timer);
    }
    // Still reading robots.txt or the sitemap: a poll landing re-runs this;
    // if none does in time, the score shows with those two marked waiting.
    const timer = setTimeout(() => setPhase(Phase.RESULT), SCAN_WAIT_MS - waited);
    return () => clearTimeout(timer);
  }, [phase, result, revealed]);

  // Keep asking while robots.txt and the sitemap are still being read.
  const crawlId = crawl?.crawl_id;
  const waiting = Boolean(crawlId) && result != null && !result.complete && crawl?.state === "running";
  useEffect(() => {
    if (!waiting) return undefined;
    let misses = 0;
    return pollWhileVisible(async () => {
      try {
        const next = await prefetchStatus(crawlId);
        misses = 0;
        if (crawlIdRef.current === crawlId) setCrawl(next);
      } catch {
        // Expired or gone: the score stands on what it has. Stop asking, or a
        // tab left open asks once a second for as long as it stays open.
        misses += 1;
        if (misses >= POLL_MISSES && crawlIdRef.current === crawlId) {
          setCrawl((current) => (current?.crawl_id === crawlId ? { ...current, state: "gone" } : current));
        }
      }
    }, POLL_MS);
  }, [waiting, crawlId]);

  async function check(e) {
    e.preventDefault();
    setError("");
    const address = url.trim();
    if (!address) {
      setError(t`Enter a website address.`);
      return;
    }
    setBusy(true);
    try {
      const next = await prefetchSite(address);
      showCrawl(next);
      if (!next.quick_check) {
        setError(blockedMessage());
        return;
      }
      setRevealed(0);
      scanStartedAt.current = Date.now();
      setPhase(Phase.SCANNING);
    } catch (err) {
      setError(err.message || t`Duct couldn't read that site. Check the address and try again.`);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    // Another site is not the one onboarding parked an audit for.
    setParkedSession(null);
    setPhase(Phase.IDLE);
    showCrawl(null);
    setRevealed(0);
    setError("");
  }

  function toggleProject(next) {
    setUseProject(next);
    // Auditing a different business or a competitor: drop everything sourced
    // from our own project so only what the user types is used. The settings
    // (effort, thinking, remember) are not the project's and stay as set.
    const source = next && activeProject ? contextFromProject(activeProject) : EMPTY_CONTEXT;
    setContext((current) => ({ ...current, ...Object.fromEntries(BUSINESS_FIELDS.map((key) => [key, source[key]])) }));
  }

  function runFullAudit() {
    if (!hasModel) return; // unknown or none: the card asks for one first
    if (parkedSession) {
      setStarting(true);
      router.push(`/audit/seo/${parkedSession}`);
      return;
    }
    const siteUrl = crawl?.site?.url || url.trim();
    if (!siteUrl) return;
    setStarting(true);
    const forProject = useProject && activeProject;
    const request = {
      url: siteUrl,
      // Project scoping: report versions persist to the artifact library when
      // the audit belongs to the active project and the user is signed in.
      project_id: forProject ? activeProject.id : null,
      business_context: {
        business_name: context.businessName.trim(),
        business_description: context.description.trim(),
        business_goals: context.goals.trim(),
        target_keywords: splitList(context.keywords),
        competitors: splitList(context.competitors),
        primary_content_type: context.contentType,
        // Richer fields from the saved project profile — only appended when the
        // audit is for this project. Skipped when auditing another business so
        // we don't leak our own context into someone else's report.
        ...(forProject ? {
          industry: activeProject.company?.industry || "",
          business_model: activeProject.company?.business_model || "",
          positioning_statement: activeProject.competition?.positioning_statement || "",
          audience_segment: activeProject.audience?.primary_segment || "",
          brand_voice: activeProject.brand_channels?.brand_voice || "",
          growth_stage: activeProject.targets?.growth_stage_milestone || "",
        } : {}),
      },
      effort: context.effort,
      adaptive_thinking: context.adaptiveThinking,
      remember: context.remember,
      user_preferences: preferencesForMessage(),
      // Structured template report: the agent
      // calls SubmitAuditReport instead of streaming freeform HTML.
      report_mode: ReportMode.TEMPLATE,
      template_id: DEFAULT_AUDIT_TEMPLATE_ID,
      // The crawl the score already started: the pipeline takes it instead of
      // fetching the site a second time.
      ...(crawlId ? { crawl_id: crawlId } : {}),
    };
    const sessionId = openAuditSession(request);
    router.push(`/audit/seo/${sessionId}`);
  }

  const host = siteHost(crawl?.site?.url || url);
  const competitors = splitList(context.competitors);

  if (phase === Phase.RESULT && result) {
    return (
      <Page width="focus">
        <PageHeader
          // The site is what is open. "SEO Audit" is where it sits, said as a
          // word: the way to another check is the button.
          trail={[{ href: "/audit/seo", label: <Trans>SEO Audit</Trans>, disabled: true }]}
          title={host}
          status={<Trans>Homepage, checked just now</Trans>}
          actions={<BarButton icon={RotateCcw} onClick={reset}><Trans>Check another site</Trans></BarButton>}
        />
        <div className="flex flex-col gap-3">
          <QuickCheckScore result={result} host={host} />
          <DeepAuditCard
            pages={pagesListed(checks)}
            read={crawl?.state === "done" ? crawl.pages : null}
            competitors={competitors}
            hasModel={hasModel}
            onRun={runFullAudit}
            starting={starting}
            onConnected={() => setHasModel(true)}
          />
          <AdsNextCard
            projectId={activeProject?.id || ""}
            hasModel={hasModel}
            returnTo={seoCheckPath({ crawlId, sessionId: parkedSession })}
          />
          {/* Onboarding's audit carries its own context (the project it drafted). */}
          {!parkedSession && <AuditSettingsFold
            context={context}
            onChange={(name, value) => setContext((c) => ({ ...c, [name]: value }))}
            activeProject={activeProject}
            useProject={useProject}
            onUseProject={toggleProject}
          />}
        </div>
        <QuickCheckGroups checks={checks} />
        <PreviousAudits audits={prevAudits} onArchive={archivePrevAudit} />
      </Page>
    );
  }

  const scanning = phase === Phase.SCANNING;
  return (
    <Page width="focus">
      <div className="flex flex-col items-center gap-8 pt-6 @2xl:pt-12">
        <PageHeader
          size="hero"
          align="center"
          eyebrow={<Trans>SEO Audit</Trans>}
          title={scanning ? <Trans>Reading {host}</Trans> : <Trans>How does Google see your site?</Trans>}
          status={scanning
            ? <Trans>Twelve checks, the way a search engine makes them.</Trans>
            : <Trans>A free score in about ten seconds. No AI needed.</Trans>}
          className="w-full"
        />

        {scanning ? (
          <QuickCheckScan checks={checks} revealed={revealed} />
        ) : (
          <>
            <form onSubmit={check} className="flex w-full max-w-xl flex-col gap-2">
              {/* The field and its button are one row, like the front door: a
                  single-field form over a full-width button reads as two steps. */}
              <div className="flex flex-col gap-2 @md:flex-row">
                <label className="sr-only" htmlFor="url"><Trans>Website address</Trans></label>
                <Input
                  id="url" type="text" inputMode="url" autoComplete="url"
                  placeholder={t`yoursite.com`}
                  value={url} onChange={(e) => setUrl(e.target.value)}
                  className="h-11 text-base"
                />
                <Button type="submit" size="lg" disabled={busy} className="h-11 shrink-0 px-5">
                  {busy ? <Spinner className="size-4" /> : null}
                  {busy ? <Trans>Reading…</Trans> : <Trans>Check my site</Trans>}
                  {!busy && <ArrowRight aria-hidden />}
                </Button>
              </div>
              {error && <p role="alert" className="text-center text-sm text-destructive">{error}</p>}
            </form>
            {error && crawl?.site?.blocked && hasModel && (
              <Button type="button" variant="outline" onClick={runFullAudit}>
                <Trans>Try the full audit anyway</Trans>
              </Button>
            )}
            <QuickCheckQuestions />
          </>
        )}
      </div>
      {!scanning && <PreviousAudits audits={prevAudits} onArchive={archivePrevAudit} />}
    </Page>
  );
}

/** How this address was reached. Read from it in an effect: the first render has to match the server's (LocalBackendGate). */
const Arrival = Object.freeze({ UNKNOWN: "unknown", ONBOARDING: "onboarding", PLAIN: "plain" });

/**
 * `/audit/seo`: on to the SEO audit app's own page, found in the project's
 * Apps by the key it ships under.
 *
 * Two arrivals stay on the screen above. Onboarding's "Not now, keep my
 * answer" (`seoCheckPath`) carries a crawl and a parked audit the app knows
 * nothing about. And a project whose list could not be read, or holds no such
 * app, gets the screen that was always here: never a dead end.
 *
 * Decided once. The list is read again when the window regains focus, and a
 * person halfway through a check here is not taken away from it because that
 * read found the app.
 */
export default function SeoAuditPage() {
  const router = useRouter();
  const { apps, loading } = useApps();
  const [arrival, setArrival] = useState(Arrival.UNKNOWN);
  const [staying, setStaying] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const fromOnboarding = query.has(SEO_CHECK_CRAWL_PARAM) || query.has(SEO_CHECK_SESSION_PARAM);
    setArrival(fromOnboarding ? Arrival.ONBOARDING : Arrival.PLAIN);
  }, []);

  const appId = arrival === Arrival.PLAIN ? shippedApp(apps, ShippedApp.SEO_AUDIT)?.app_id || "" : "";
  const noApp = arrival === Arrival.PLAIN && !loading && !appId;
  useEffect(() => {
    if (arrival === Arrival.ONBOARDING || noApp) setStaying(true);
  }, [arrival, noApp]);
  useEffect(() => {
    // `replace`: Back from the app goes where the person was, not here to be sent on again.
    if (appId && !staying) router.replace(appHref(appId));
  }, [appId, staying, router]);

  if (staying) return <SeoAuditHub />;
  return (
    <Page width="focus">
      <p role="status" className="flex items-center justify-center gap-2 pt-12 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        <Trans>Opening the SEO audit…</Trans>
      </p>
    </Page>
  );
}
