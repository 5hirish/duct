"use client";

// Onboarding: the audit is the onboarding.
//
//   I    Your answer     one field → the root page read back in a second and
//                        the twelve free checks answered on this screen, the
//                        crawl continuing in the background meanwhile
//   II   Your AI         a key verified by spending it, or the ChatGPT plan
//                        they already pay for — or skipped
//   III  The full audit  the session, inside the real app, crawl already
//                        done; skipped, the SEO page's free score of the same
//                        crawl, whose full-audit card asks for the model and
//                        then runs this same session
//
// The order is the point: an answer before an ask. The free checks need no
// model, so step I gives them, and the model is first mentioned on step II
// as what the full audit needs (#750).
//
// The first submit mints a guest (lib/guest.js); there is no "start" click
// that does nothing visible. Design in docs/engineering/2026-09-08-smart-onboarding-plan.md.
// The water in the aqueduct strip is the state: it reaches an arch when that
// step does.

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Check, FolderOpen, Globe } from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { MOSAIC } from "@/components/MosaicPanel";
import SiteIcon from "@/components/SiteIcon";
import QuickAnswer from "@/components/audit/QuickAnswer";
import { QuickCheckScan } from "@/components/audit/QuickCheck";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { DEFAULT_AUDIT_TEMPLATE_ID, ReportMode } from "@/lib/audit";
import { preferencesForMessage } from "@/lib/userPreferences";
import { modelPayload } from "@/lib/modelTiers";
import { PROJECT_EXISTING, PROJECT_NEW, openAuditSession, seoCheckPath } from "@/lib/auditSession";
import { hydrateProjectsFromBackend, projectsForSite } from "@/lib/projects";
import { CheckStatus, headlineCode, siteHost } from "@/lib/quickCheck";
import { ensureGuest, isSignedInUser } from "../../../lib/guest";
import { handedOverSite } from "../../../lib/startUrl";
import {
  DocumentError,
  localDocumentError,
  prefetchSite,
  prefetchStatus,
  uploadDocuments,
} from "../../../lib/onboardingApi";
import { applyProjectDraft } from "../../../lib/projectDraft";
import { randomId } from "../../../lib/randomId";
import Aqueduct, { STEP_ACTIVE, STEP_DONE, STEP_DRY, STEP_TODO } from "../../../components/onboarding/Aqueduct";
import DocumentPicker, { DocumentState } from "../../../components/onboarding/DocumentPicker";
import ProviderStep from "../../../components/onboarding/ProviderStep";
import Threshold from "../../../components/onboarding/Threshold";
import TesseraBurst from "../../../components/onboarding/TesseraBurst";

const STEP = Object.freeze({ URL: 1, PROVIDER: 2 });
const POLL_MS = 2000;
// Long enough for the water to reach the arch before the page changes.
const LEAVE_AFTER_VERIFY_MS = 1100;
const LEAVE_AFTER_SKIP_MS = 600;
// The twelve stones, one a beat, before the answer: long enough to read as
// "it looked", short enough to stay inside the ten seconds promised. The
// same beat the SEO page's score uses.
const CHECKS = 12;
const STONE_MS = 260;
// robots.txt and the sitemap arrive with the crawl plan, a few seconds after
// the root page. Past this the answer shows without them rather than wait.
const SCAN_WAIT_MS = 9000;

function normaliseUrl(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  return /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function Eyebrow({ children }) {
  return <p className="start-eyebrow">{children}</p>;
}

export default function StartPage() {
  return (
    <Suspense fallback={null}>
      <StartPageContent />
    </Suspense>
  );
}

function StartPageContent() {
  const { t } = useLingui();
  const router = useRouter();
  const [step, setStep] = useState(STEP.URL);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const [crawl, setCrawl] = useState(null); // the prefetch status
  // The newest draft the crawl has produced, held rather than written: which
  // project it belongs to is the user's call when they already have one for
  // this site, and a merge cannot be taken back.
  const [draft, setDraft] = useState(null);
  // { mode: "new" } | { mode: "existing", project } | { mode: "ambiguous", options }
  const [target, setTarget] = useState({ mode: PROJECT_NEW });
  const [project, setProject] = useState(null);
  const [verified, setVerified] = useState(null); // provider verdict, or { skipped: true }
  // Files added beside the site, each read on upload; the audit gets the ids
  // of the ones that were. They outlive "try another": a deck is about the
  // business, not about whichever address was typed first.
  const [documents, setDocuments] = useState([]);
  const [signedIn, setSignedIn] = useState(false);
  // How many of the twelve stones the scan has reached, and whether it has
  // handed over to the answer.
  const [revealed, setRevealed] = useState(0);
  const [answered, setAnswered] = useState(false);
  const scanStartedAt = useRef(0);
  const answerTracked = useRef(false);
  const pollRef = useRef(null);
  // StrictMode double-invokes mount effects in dev; without this a `#url=`
  // hand-off from the landing page would mint two guests and prefetch twice.
  const autoStartedRef = useRef(false);

  useEffect(() => {
    setSignedIn(isSignedInUser());
  }, []);

  // The landing page's own URL field hands off here instead of duplicating
  // the guest+crawl logic — prefill and continue exactly as if the visitor
  // had typed it on this page.
  useEffect(() => {
    const prefill = handedOverSite(window.location);
    if (!prefill || autoStartedRef.current) return;
    autoStartedRef.current = true;
    setUrl(prefill);
    readSite(undefined, prefill);
    // Intentionally run once on mount, off the address — not `readSite`,
    // which is recreated whenever `url` changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Background crawl: keep the status fresh until it settles ───────────
  useEffect(() => {
    clearInterval(pollRef.current);
    if (!crawl?.crawl_id || crawl.state !== "running") return undefined;
    pollRef.current = setInterval(async () => {
      try {
        const next = await prefetchStatus(crawl.crawl_id);
        setCrawl(next);
        if (next.draft) setDraft(next.draft);
        if (next.state !== "running") {
          clearInterval(pollRef.current);
          // The full crawl knows more than the root page did — pillars,
          // channels, a better name. Same merge, same rules. Only once the
          // project is settled; before that the draft is just held.
          if (next.draft && project?.id) setProject(applyProjectDraft(next.draft, { projectId: project.id }));
        }
      } catch {
        clearInterval(pollRef.current);
      }
    }, POLL_MS);
    return () => clearInterval(pollRef.current);
  }, [crawl?.crawl_id, crawl?.state, project?.id]);

  // ── Step I: read the site ──────────────────────────────────────────────
  // `rawSite` lets the landing page's own URL field hand off straight into
  // this step (via `#url=`, lib/startUrl.js) without waiting on a state update —
  // the manual submit path still just reads `url`.
  const readSite = useCallback(
    async (event, rawSite) => {
      event?.preventDefault();
      const site = normaliseUrl(rawSite ?? url);
      if (!site) {
        setError(t`Enter your website address.`);
        return;
      }
      setBusy(true);
      setError("");
      try {
        // The first thing the audit makes needs an owner; a guest is one.
        const { guest, created } = await ensureGuest();
        trackEvent(AnalyticsEvent.OnboardingStarted, {
          [AnalyticsParam.Method]: guest ? (created ? "guest_new" : "guest_returning") : "signed_in",
        });
        let status;
        try {
          status = await prefetchSite(site);
        } catch (err) {
          // A token the browser trusts and the backend does not: mint a new
          // guest and try once more before telling the user anything.
          if (err?.status !== 401) throw err;
          await ensureGuest({ fresh: true });
          status = await prefetchSite(site);
        }
        setCrawl(status);
        setDraft(status.draft);
        setTarget(await resolveTarget(status.site?.url || site));
        trackEvent(AnalyticsEvent.OnboardingSiteFound, {
          [AnalyticsParam.Reason]: status.site?.blocked ? "blocked" : status.site?.is_spa_suspected ? "spa" : "ok",
        });
      } catch (err) {
        trackEvent(AnalyticsEvent.OnboardingSiteFailed, { [AnalyticsParam.Reason]: err?.reason || String(err?.status || "error") });
        setError(err?.message || t`Couldn't read that site.`);
      } finally {
        setBusy(false);
      }
    },
    [t, url],
  );

  // ── Documents beside the site ──────────────────────────────────────────
  // A file the browser can already refuse never uploads; the rest go in one
  // request and come back one result each, in order.
  async function addDocuments(files) {
    const rows = files.map((file) => {
      const error = localDocumentError(file);
      return { key: randomId(), name: file.name, state: error ? DocumentState.FAILED : DocumentState.READING, error };
    });
    setDocuments((prev) => [...prev, ...rows]);
    const sending = rows.filter((row) => row.state === DocumentState.READING);
    if (!sending.length) return;
    const byKey = new Map();
    try {
      const results = await uploadDocuments(files.filter((file) => !localDocumentError(file)));
      sending.forEach((row, i) => {
        const result = results[i] || { error: DocumentError.UPLOAD_FAILED };
        byKey.set(row.key, result.error
          ? { state: DocumentState.FAILED, error: result.error }
          : { state: DocumentState.READY, id: result.id, pages: result.pages, truncated: result.truncated });
      });
    } catch {
      sending.forEach((row) => byKey.set(row.key, { state: DocumentState.FAILED, error: DocumentError.UPLOAD_FAILED }));
    }
    setDocuments((prev) => prev.map((doc) => (byKey.has(doc.key) ? { ...doc, ...byKey.get(doc.key) } : doc)));
  }

  function removeDocument(key) {
    setDocuments((prev) => prev.filter((doc) => doc.key !== key));
  }

  const documentIds = useMemo(
    () => documents.filter((doc) => doc.state === DocumentState.READY).map((doc) => doc.id),
    [documents],
  );
  const documentsReading = documents.some((doc) => doc.state === DocumentState.READING);

  function tryAnother() {
    clearInterval(pollRef.current);
    setCrawl(null);
    setDraft(null);
    setTarget({ mode: PROJECT_NEW });
    setError("");
    setRevealed(0);
    setAnswered(false);
    scanStartedAt.current = 0;
    answerTracked.current = false;
  }

  /**
   * Which project this site's audit should write to.
   *
   * A guest has no projects, so the question only arises for someone signed
   * in — and for them it matters a great deal: the draft rewrites a project's
   * name, pitch, industry, personas and competitors, and before this it went
   * into whichever project happened to be active. Hydrating first is what
   * makes the answer right on a machine they have not used before, where the
   * local store is empty and every site would look new.
   */
  async function resolveTarget(siteUrl) {
    if (!isSignedInUser()) return { mode: PROJECT_NEW };
    try {
      await hydrateProjectsFromBackend();
    } catch {
      /* offline: match against whatever this browser already knows */
    }
    const matches = projectsForSite(siteUrl);
    if (matches.length === 1) return { mode: PROJECT_EXISTING, project: matches[0] };
    if (matches.length > 1) return { mode: "ambiguous", options: matches };
    return { mode: PROJECT_NEW };
  }

  /**
   * The user has settled which project this is. Write the draft, then move on.
   *
   * This is the first write of the whole flow — everything before it is a
   * read of their site — so it is also the last point at which "not that
   * project" costs nothing.
   */
  function commitProject({ projectId = null, createNew = false } = {}) {
    if (!draft) return;
    setProject(applyProjectDraft(draft, { projectId, createNew }));
    setStep(STEP.PROVIDER);
    // The answer is taller than the window and its button is at the foot, so
    // the next step would open scrolled halfway down it. Instant: the page
    // scrolls smoothly (styles/theme.css), and Safari drops a glide the
    // moment the step under it is swapped, which left a phone 800px down.
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  // What the run turned out to be, once committed: adding to a project that
  // already existed, or filling a new one.
  const committedMode = project && target.mode === PROJECT_EXISTING && project.id === target.project?.id
    ? PROJECT_EXISTING
    : PROJECT_NEW;

  // ── Step II → the session ──────────────────────────────────────────────
  const startAudit = useCallback(
    ({ skipped = false } = {}) => {
      if (!crawl?.site?.url) return;
      const params = {
        url: crawl.site.url,
        project_id: project?.id || null,
        business_context: {},
        remember: true,
        user_preferences: preferencesForMessage(),
        report_mode: ReportMode.TEMPLATE,
        template_id: DEFAULT_AUDIT_TEMPLATE_ID,
        crawl_id: crawl.crawl_id,
        draft_project: true,
        ...(documentIds.length ? { document_ids: documentIds } : {}),
        ...(modelPayload()?.tiers ? { tiers: modelPayload().tiers } : {}),
      };
      // Client-only, never sent: the card to show first, and whether this run
      // is adding to a project that already existed — which is the thing the
      // workspace has to tell the user about while they read the report.
      const sessionId = openAuditSession(params, {
        projectMode: committedMode,
        projectName: project?.name || "",
      });
      trackEvent(AnalyticsEvent.OnboardingAuditStarted, {
        [AnalyticsParam.Ok]: skipped ? "false" : "true",
        [AnalyticsParam.Documents]: String(documentIds.length),
      });
      // No model: the free score of the crawl already made, which costs
      // nothing, and the session parked behind its full-audit card. The
      // person who skipped still gets an answer, and the key is asked for
      // under it rather than on a card that only waits for one.
      router.push(skipped ? seoCheckPath({ crawlId: crawl.crawl_id, sessionId }) : `/audit/seo/${sessionId}`);
    },
    [committedMode, crawl, documentIds, project, router],
  );

  function onVerified(verdict) {
    trackEvent(AnalyticsEvent.ProviderVerified, {
      [AnalyticsParam.Provider]: verdict.subscription ? "chatgpt" : verdict.providerId,
      [AnalyticsParam.Ok]: verdict.ok === false ? "false" : "true",
      [AnalyticsParam.Code]: verdict.code || "",
    });
    if (verdict.ok === false) return;
    setVerified(verdict);
  }

  function onSkip() {
    trackEvent(AnalyticsEvent.ProviderSkipped, {});
    setVerified({ skipped: true });
  }

  // Leave for the audit once the step is settled, and not before a file that
  // is still being read has finished: its id has to be in the request, and
  // the documents sit on this step now, beside the button that starts it.
  const leaving = Boolean(verified) && !documentsReading;
  const skipped = Boolean(verified?.skipped);
  // Through a ref: `startAudit` is rebuilt on every crawl poll, and a timer
  // that restarted with it would be pushed back each time one landed.
  const startAuditRef = useRef(startAudit);
  useEffect(() => {
    startAuditRef.current = startAudit;
  }, [startAudit]);
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(
      () => startAuditRef.current({ skipped }),
      skipped ? LEAVE_AFTER_SKIP_MS : LEAVE_AFTER_VERIFY_MS,
    );
    return () => clearTimeout(timer);
  }, [leaving, skipped]);

  // ── The aqueduct's reading of all that ─────────────────────────────────
  const site = crawl?.site;
  const siteFound = Boolean(site);
  // Plain identifiers for the catalogue: a member expression inside <Trans>
  // becomes an anonymous {0} the translator cannot place.
  const httpStatus = site?.http_status;
  const targetProjectName = target.project?.name;
  // The twelve free checks of the page just read. Null for a site that
  // turned the crawler away: there is nothing honest to grade.
  const result = crawl?.quick_check || null;
  const checks = result?.checks || [];
  const host = siteHost(site?.url || "");
  const hasFailures = checks.some((check) => check.status === CheckStatus.FAIL);

  // The stones, one a beat, then the answer once every stone has had its
  // turn and the crawl plan has answered, or has kept us long enough.
  useEffect(() => {
    if (!result || answered) return undefined;
    if (!scanStartedAt.current) scanStartedAt.current = Date.now();
    if (revealed < CHECKS) {
      const timer = setTimeout(() => setRevealed((n) => n + 1), STONE_MS);
      return () => clearTimeout(timer);
    }
    const waited = Date.now() - scanStartedAt.current;
    const wait = result.complete || waited >= SCAN_WAIT_MS ? STONE_MS * 2 : SCAN_WAIT_MS - waited;
    const timer = setTimeout(() => setAnswered(true), wait);
    return () => clearTimeout(timer);
  }, [result, revealed, answered]);

  // Counted once per site: the step between "found" and "asked for a model",
  // so a drop-off there has a place (#750).
  useEffect(() => {
    if (!answered || answerTracked.current) return;
    answerTracked.current = true;
    trackEvent(AnalyticsEvent.OnboardingAnswerShown, { [AnalyticsParam.Reason]: headlineCode(checks) });
  }, [answered, checks]);
  // One arch when her answer is in, two once she is choosing how to go on.
  const reached = !siteFound ? 0 : step === STEP.PROVIDER ? 2 : 1;
  const steps = [
    { key: "answer", label: t`Your answer`, state: siteFound ? STEP_DONE : STEP_ACTIVE },
    {
      key: "ai",
      label: t`Your AI`,
      state: verified?.skipped ? STEP_DRY : verified ? STEP_DONE : step === STEP.PROVIDER ? STEP_ACTIVE : STEP_TODO,
    },
    { key: "audit", label: t`The full audit`, state: verified && !verified.skipped ? STEP_ACTIVE : STEP_TODO },
  ];

  // Before the commit there is no project to read a name from, so the draft
  // itself supplies it — the same value the merge would have written.
  const siteName =
    project?.company?.name || draft?.fields?.name?.value || site?.title || site?.url || "";
  const pages = crawl?.pages ?? 0;
  const pagesLine =
    crawl?.state === "running"
      ? t`Reading the rest of the site…`
      : crawl?.state === "done"
        ? plural(pages, { one: "Read # page", other: "Read # pages" })
        : crawl?.state === "failed"
          ? t`Could only read the front page — the audit will use that`
          : "";

  return (
    <div className="start-frame">
      {/* ── The threshold ─────────────────────────────────────────────── */}
      {/* The story column, shared with the front door so pressing its button
          changes only the stage. SALVE greets you once you are through. */}
      <Threshold
        panel={MOSAIC.salve}
        headline={
          // Her question, when a check failed; a site that passes is already
          // showing up, so asking it there would be untrue.
          hasFailures ? (
            <Trans>Why isn&rsquo;t {host} showing up on Google?</Trans>
          ) : result ? (
            <Trans>What Google sees on {host}</Trans>
          ) : (
            <Trans>See what Google sees.</Trans>
          )
        }
        lede={
          <Trans>
            Here is what a search engine sees, in about ten seconds, with no account. If you want
            more, Duct goes further with your say-so.
          </Trans>
        }
      >
        <Aqueduct steps={steps} reached={reached} className="start-aqueduct" />
      </Threshold>

      {/* ── The stage ─────────────────────────────────────────────────── */}
      <section className="start-stage">
        <div className="start-stage-inner">
          {step === STEP.URL && !siteFound && (
            <form onSubmit={readSite} className="grid grid-cols-1 gap-5">
              <div>
                <Eyebrow><Trans>Step I of III · Your answer</Trans></Eyebrow>
                <h1 className="start-title"><Trans>Start with your website.</Trans></h1>
                <p className="start-sub">
                  <Trans>
                    Your website is enough to start. Duct reads it now and keeps reading while you set up the rest.
                  </Trans>
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="site-url"><Trans>Your website</Trans></Label>
                <div className="start-url">
                  <Globe className="start-url-icon size-5" aria-hidden />
                  <Input
                    id="site-url"
                    inputMode="url"
                    autoComplete="url"
                    autoFocus
                    placeholder={t`yoursite.com`}
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? "site-url-error" : "site-url-hint"}
                    className="start-url-input"
                  />
                </div>
                {error ? (
                  <p id="site-url-error" className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : (
                  <p id="site-url-hint" className="text-xs text-muted-foreground">
                    <Trans>No account needed. Nothing is sent anywhere but your own model provider.</Trans>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" size="lg" disabled={busy}>
                  {busy ? <Spinner className="size-4" /> : <ArrowRight className="size-4" aria-hidden />}
                  {busy ? <Trans>Reading…</Trans> : <Trans>Check my site</Trans>}
                </Button>
                {signedIn ? (
                  <Button asChild variant="ghost" size="lg">
                    <Link href="/insights/organic-growth">
                      <Trans>Open Duct</Trans>
                    </Link>
                  </Button>
                ) : (
                  <Link href="/" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                    <Trans>I have an account</Trans>
                  </Link>
                )}
              </div>
            </form>
          )}

          {step === STEP.URL && siteFound && (
            <div className="grid grid-cols-1 gap-5">
              <div>
                <Eyebrow><Trans>Step I of III · Your answer</Trans></Eyebrow>
                <h1 className="start-title">
                  {/* A site that turned the crawler away has no answer to announce. */}
                  {!result ? (
                    <Trans>Found it.</Trans>
                  ) : answered ? (
                    <Trans>Found it. Here&rsquo;s your answer.</Trans>
                  ) : (
                    <Trans>Found it. Reading it now.</Trans>
                  )}
                </h1>
              </div>

              {/* Which site this is, in one row. Its sentence is in the answer
                  below, where it does a job, so it is not repeated here. */}
              <div className="start-site">
                <div className="start-site-icon" aria-hidden="true">
                  <SiteIcon src={site.favicon} fallback={<Globe className="size-5 text-muted-foreground" />} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold tracking-tight">{siteName}</p>
                  <p className="start-site-pages" role="status">
                    {crawl.state === "running" ? (
                      <Spinner className="size-3 text-muted-foreground" />
                    ) : (
                      <Check className="size-3.5 text-success" aria-hidden />
                    )}
                    <span>{pagesLine ? `${host} · ${pagesLine}` : host}</span>
                  </p>
                </div>
              </div>

              {site.blocked && (
                <p className="start-warn">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  <span>
                    <Trans>
                      The site answered <code>{httpStatus}</code> to our crawler, so this audit will be
                      thin — it may sit behind a bot wall.
                    </Trans>
                  </span>
                </p>
              )}
              {!site.blocked && site.is_spa_suspected && (
                <p className="start-warn">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
                  <span>
                    <Trans>
                      This looks like a client-rendered app, so the crawler may see very little — the same
                      as a search engine.
                    </Trans>
                  </span>
                </p>
              )}

              {/* The answer, before anything is asked for. The stones while the
                  twelve checks come in, then what they found. A site that
                  turned the crawler away has no checks and no card. */}
              {result && !answered && (
                <div className="start-scan">
                  <QuickCheckScan checks={checks} revealed={revealed} />
                </div>
              )}
              {result && answered && (
                <QuickAnswer
                  result={result}
                  site={site}
                  host={host}
                  name={siteName}
                  pages={pages}
                  reading={crawl.state === "running"}
                />
              )}

              {target.mode === PROJECT_EXISTING && (
                <div className="start-project" role="status">
                  <FolderOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p>
                      <Trans>
                        This will update <strong>{targetProjectName}</strong>, the project you already
                        have for this site. Anything you filled in yourself stays as it is.
                      </Trans>
                    </p>
                    <button type="button" className="start-project-alt" onClick={() => commitProject({ createNew: true })}>
                      <Trans>Keep it separate — start a new project instead</Trans>
                    </button>
                  </div>
                </div>
              )}

              {target.mode === "ambiguous" && (
                <div className="start-project" role="status">
                  <FolderOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <p>
                      <Trans>You have more than one project for this site. Which should this audit update?</Trans>
                    </p>
                    <div className="start-project-picks">
                      {target.options.map((option) => (
                        <Button
                          key={option.id}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => commitProject({ projectId: option.id })}
                        >
                          {option.name}
                        </Button>
                      ))}
                      <button type="button" className="start-project-alt" onClick={() => commitProject({ createNew: true })}>
                        <Trans>None of these — start a new one</Trans>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {(answered || !result) && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* An unanswered "which project?" has no continue — but a wrong
                      site always has a way back, or the only exit is a reload. */}
                  {target.mode !== "ambiguous" && (
                    <Button
                      type="button"
                      size="lg"
                      onClick={() =>
                        commitProject({ projectId: target.mode === PROJECT_EXISTING ? target.project.id : null })
                      }
                    >
                      <Trans>Find the searches I could win</Trans> <ArrowRight className="size-4" aria-hidden />
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="lg" onClick={tryAnother}>
                    <Trans>Not my site</Trans>
                  </Button>
                </div>
              )}
            </div>
          )}

          {step === STEP.PROVIDER && (
            <div className="relative grid grid-cols-1 gap-5">
              {verified && !verified.skipped && <TesseraBurst />}
              <div>
                <Eyebrow><Trans>Step II of III · Your AI</Trans></Eyebrow>
                <h1 className="start-title"><Trans>Find the searches you could win</Trans></h1>
                <p className="start-sub">
                  <Trans>
                    The full audit goes through every page Duct read on {host} and takes about three minutes. Pick how it runs.
                  </Trans>
                </p>
                {pagesLine && (
                  <p className="start-site-pages" role="status">
                    {crawl.state === "running" ? (
                      <Spinner className="size-3 text-muted-foreground" />
                    ) : (
                      <Check className="size-3.5 text-success" aria-hidden />
                    )}
                    <span>{pagesLine}</span>
                  </p>
                )}
              </div>
              <ProviderStep
                onVerified={onVerified}
                onSkip={onSkip}
                startLabel={<Trans>Start the full audit</Trans>}
                skipLabel={<Trans>Not now, keep my answer</Trans>}
                leaving={skipped}
                keepPlace
              />
              {/* Documents ride on this step: beside the button that starts
                  the audit they feed, and after the answer, not before it. */}
              <DocumentPicker documents={documents} onAdd={addDocuments} onRemove={removeDocument} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
