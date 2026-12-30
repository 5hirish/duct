"use client";

import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { Check, Download, History, MessageSquarePlus, Printer } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Phase } from "../workspace/agentPhase";
import { AuditStep } from "../../lib/auditEvents";
import { StepStatus } from "../../lib/agentSteps";
import { errorText } from "../../lib/agentSession";
import { saveText } from "../../lib/download";
import PipelineProgress from "../PipelineProgress";
import { BarButton, BarMenu } from "@/components/ui/app-bar";
import { PageHeader } from "@/components/ui/page";
import { SkeletonDocument } from "@/components/ui/skeleton";
import ShareReport from "./ShareReport";
import { withFramePolicy } from "@/lib/framePolicy";

// The workspace spends its first minutes on the progress ladder; the report
// is fetched when a run produces one.
import PinLayer from "../artifacts/PinLayer";
const SiteHealthReport = lazy(() => import("./SiteHealthReport"));

// ---------------------------------------------------------------------------
// Synthesis progress — shown in the report panel while Duct works
// ---------------------------------------------------------------------------

// Virtual step ID — not emitted by the backend, driven by isStreamingReport prop
const STEP_WRITE_REPORT = "write_report";

// Module-level tables hold message descriptors; SynthesisProgress resolves
// them for the current locale before PipelineProgress sees them.
const STAGE_META = [
  { id: AuditStep.FETCH_SITEMAP,    label: msg`Mapping your site structure`,          virtual: false },
  { id: AuditStep.CRAWL_PAGES,      label: msg`Reading and parsing your pages`,       virtual: false },
  // conditional: enrichment is skipped when a run has no business context,
  // so only render this stage once the backend actually emits it.
  { id: AuditStep.ENRICHING,        label: msg`Researching competitors`,              virtual: false, conditional: true },
  { id: AuditStep.SYNTHESIZE_AUDIT, label: msg`Scoring signals & building findings`,  virtual: false },
  { id: STEP_WRITE_REPORT,          label: msg`Generating report`,                    virtual: true  },
];

const SYNTHESIS_LINES = [
  msg`Evaluating title tags and meta descriptions…`,
  msg`Checking structured data coverage…`,
  msg`Reviewing Open Graph completeness…`,
  msg`Analysing internal linking patterns…`,
  msg`Measuring E-E-A-T signals…`,
  msg`Scoring each SEO category…`,
  msg`Composing findings and priorities…`,
];

// Right-aligned payload chips, audit-specific (sitemap page counts, competitor
// counts). Everything else (icons, time estimate, progress bar, rotating lines)
// is the shared PipelineProgress.
function AuditStageChip({ step, status }) {
  if (step?.payload?.landing_pages != null) {
    const pages = step.payload.landing_pages;
    const posts = step.payload.blog_posts;
    return (
      <span className="text-xs text-muted-foreground shrink-0">
        <Plural value={pages} one="# page" other="# pages" />
        {posts > 0 && <>, <Plural value={posts} one="# post" other="# posts" /></>}
      </span>
    );
  }
  if (status === StepStatus.SUCCESS && step?.payload?.competitors != null) {
    const competitors = step.payload.competitors.length;
    return (
      <span className="text-xs text-muted-foreground shrink-0">
        <Plural value={competitors} one="# competitor" other="# competitors" />
      </span>
    );
  }
  return null;
}

function auditStageChip(stage, step, status) {
  return <AuditStageChip step={step} status={status} />;
}

function SynthesisProgress({ steps, isStreamingReport = false }) {
  const { t, i18n } = useLingui();
  const stages = useMemo(
    () => STAGE_META.map((stage) => ({ ...stage, label: i18n._(stage.label) })),
    [i18n],
  );
  const lines = useMemo(() => SYNTHESIS_LINES.map((line) => i18n._(line)), [i18n]);
  // Once the model starts adding categories the focal row carries live "N/9
  // categories" progress (emitted per AddAuditCategory call by the backend).
  // Until then it carries nothing: there is no honest estimate of how long
  // synthesis takes, and the panel's clock is the only figure.
  const synthStep = steps?.find((s) => s.step_id === AuditStep.SYNTHESIZE_AUDIT);
  const done = synthStep?.payload?.categories_done;
  const total = synthStep?.payload?.categories_total ?? 9;
  const estimate = done != null ? t`${done}/${total} categories` : undefined;
  return (
    <PipelineProgress
      stages={stages}
      steps={steps}
      activeId={AuditStep.SYNTHESIZE_AUDIT}
      writingId={STEP_WRITE_REPORT}
      writing={isStreamingReport}
      lines={lines}
      estimate={estimate}
      buildingLabel={t`Building report`}
      streamingLabel={t`Generating report`}
      streamingSubtitle={t`Writing your report…`}
      idleSubtitle={t`Working on your report…`}
      stageChip={auditStageChip}
    />
  );
}

// ---------------------------------------------------------------------------
// Failed overlay — shown over the report (or alone) on pipeline failure
// ---------------------------------------------------------------------------

// Interrupted report document — lines written, then cut off mid-page
function InterruptedReport() {
  // Rows: true = written (solid line), false = empty (faded dashes), null = break point
  const rows = [true, true, true, true, null, false, false];

  return (
    <div className="relative mx-auto w-[52px]" style={{ height: "66px" }}>
      {/* Page body */}
      <div className="absolute inset-0 rounded border-2 border-border bg-background rounded-tr-none" />

      {/* Folded corner */}
      <div
        className="absolute top-0 right-0 w-[14px] h-[14px] bg-muted border-l-2 border-b-2 border-border"
        style={{ borderBottomLeftRadius: "3px" }}
      />

      {/* Content rows */}
      <div className="absolute inset-x-2 top-[18px] space-y-[5px]">
        {rows.map((filled, i) => {
          if (filled === null) {
            // Break divider — where writing stopped
            return (
              <div key={i} className="flex items-center gap-1 py-[1px]">
                <div className="flex-1 h-px bg-destructive/40" style={{ borderTop: "1px dashed rgba(239,68,68,0.4)" }} />
                <span className="text-2xs text-destructive/60 font-medium shrink-0"><Trans>stopped</Trans></span>
              </div>
            );
          }
          return (
            <div
              key={i}
              className={`h-[3px] rounded-full transition-all ${
                filled
                  ? "bg-foreground/25"
                  : "bg-muted-foreground/10"
              }`}
              style={{ width: filled ? (i % 2 === 0 ? "100%" : "72%") : (i % 2 === 0 ? "55%" : "40%") }}
            />
          );
        })}
      </div>
    </div>
  );
}

function FailedOverlay({ errorMsg, onRetry, hasReport }) {
  const { i18n } = useLingui();
  return (
    <div
      className={[
        "flex items-center justify-center z-10",
        hasReport
          ? "absolute inset-0 bg-background/85 backdrop-blur-sm"
          : "h-full p-8",
      ].join(" ")}
    >
      <div className="rounded-2xl border border-destructive/20 bg-background/95 shadow-xl p-8 max-w-xs w-full text-center space-y-6">

        {/* Visual */}
        <div className="flex flex-col items-center gap-3">
          <InterruptedReport />
          <div className="space-y-1">
            <p className="font-semibold text-base tracking-tight">
              {hasReport ? <Trans>Scan cut short</Trans> : <Trans>Scan couldn't finish</Trans>}
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed max-w-[220px] mx-auto">
              {hasReport
                ? <Trans>The pipeline stopped early — your partial results are still visible above.</Trans>
                : errorMsg
                ? errorText(i18n, errorMsg)
                : <Trans>Something interrupted the audit. Your site is fine — this was on our end.</Trans>}
            </p>
          </div>
        </div>

        {/* Actions */}
        <div className="space-y-2">
          <button
            onClick={onRetry}
            className="w-full rounded-xl bg-destructive/10 hover:bg-destructive/20 border border-destructive/25 px-4 py-2.5 text-sm font-medium text-destructive transition-colors"
          >
            <Trans>↺ Try again</Trans>
          </button>
          <p className="text-2xs text-muted-foreground">
            <Trans>Usually resolves on the first retry</Trans>
          </p>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// AuditReport
// ---------------------------------------------------------------------------

export default function AuditReport({
  phase,
  steps,
  versions,
  selectedVersionId,
  onSelectVersion,
  streamingHtml,
  errorMsg,
  onRetry,
  // `(fix)` when a card's "Draft the fix" is pressed: the workspace sends it to the
  // audit agent in this conversation. `fixBusy` holds the buttons while the
  // agent is working.
  onFix,
  fixBusy = false,
  // The site being audited, as the top bar names it.
  site = "",
  // What the share control needs once there is a report, from the workspace,
  // which knows the conversation and the project: `{ conversationId, projectId, siteUrl }`.
  share = null,
  // Comment pins on the report (components/artifacts/PinLayer.jsx):
  // `{ threads, onSend, onResolve, disabled }` from the workspace, which owns
  // the session. Absent, the report draws as it always did.
  pins = null,
}) {
  const { t } = useLingui();
  const iframeRef = useRef(null);
  // A comment is being placed on the report: the bar's button says so, the layer draws it.
  const [commenting, setCommenting] = useState(false);

  const selectedVersion =
    versions?.find((v) => v.version_id === selectedVersionId) ||
    versions?.[versions.length - 1];

  const reportMode = selectedVersion?.report?.report_mode ?? "freehand";
  // A pin names the version it was dropped on, so a comment on version 2 is
  // not drawn over version 3, whose blocks may say something else.
  const pinTarget = `site-health@v${selectedVersion?.version_id ?? 0}`;
  const pinTitle = t`the site audit report`;
  const structuredData = selectedVersion?.report?.structured_data ?? null;
  // finalHtml is the complete HTML from ARTIFACT_VERSION — never the streaming partial chunks.
  // We only show the iframe once we have the full document to avoid white-flash reloads on
  // every srcDoc update during the streaming phase.
  const finalHtml = selectedVersion?.report?.html_report || "";
  const html = finalHtml || streamingHtml || "";  // used for download
  const hasReport = reportMode === "template" ? !!structuredData : !!finalHtml;
  const isStreamingReport = !finalHtml && !!streamingHtml;  // receiving chunks, final not yet ready
  const isFailed = phase === Phase.FAILED;
  const isPipeline = phase === Phase.PIPELINE || phase === Phase.STARTING;

  function handleDownload() {
    const stem = `duct-seo-v${selectedVersion?.version_id ?? "draft"}`;
    if (reportMode === "template" && structuredData) {
      saveText(JSON.stringify(structuredData, null, 2), `${stem}.json`, "application/json");
      return;
    }
    if (!html) return;
    saveText(html, `${stem}.html`, "text/html");
  }

  function handlePrint() {
    if (reportMode === "template") {
      window.print();
      return;
    }
    // sandbox="allow-modals allow-same-origin" (no allow-scripts) lets the parent call
    // contentWindow.print() while keeping agent HTML scripts inert.
    iframeRef.current?.contentWindow?.print();
  }

  const latest = versions?.[versions.length - 1];
  const older = Boolean(selectedVersion && latest && selectedVersion.version_id !== latest.version_id);
  const versionId = selectedVersion?.version_id;
  const versionLabel = selectedVersion?.label || "";
  const canComment = Boolean(pins) && hasReport && reportMode === "template" && Boolean(structuredData);

  return (
    <div className="flex flex-col h-full relative">
      {/* The top bar is the audit's header (ui/app-bar.jsx): the site is what
          is open, under SEO Audit, and which version this is is its line of
          state. What is done to the report is the bar's buttons; taking a
          copy out (a file, paper) is under the three dots. While the run must
          not be left, "SEO Audit" is a word and not a way out. */}
      <PageHeader
        trail={[{ href: "/audit/seo", label: <Trans>SEO Audit</Trans>, disabled: isPipeline }]}
        title={site || t`Site audit`}
        status={
          isFailed ? <Trans>The audit stopped</Trans>
            : !hasReport ? (isStreamingReport ? <Trans>Writing the report</Trans> : isPipeline ? <Trans>Reading your site</Trans> : null)
            : older ? <Trans>{versionLabel} · older version</Trans>
            : versionLabel
        }
        actions={hasReport && (
          <>
            <BarMenu
              icon={History}
              aria-label={t`Version ${versionId}, versions`}
              items={versions.length > 1 ? [...versions].reverse().map((v) => {
                const id = v.version_id;
                const label = v.label;
                return {
                  key: id,
                  icon: id === versionId ? Check : History,
                  current: id === versionId,
                  label: <Trans>v{id} — {label}</Trans>,
                  onSelect: () => onSelectVersion(id),
                };
              }) : []}
            >
              {t`v${versionId}`}
            </BarMenu>
            {canComment && (
              <BarButton
                icon={MessageSquarePlus}
                variant={commenting ? "default" : undefined}
                aria-pressed={commenting}
                disabled={pins.disabled}
                onClick={() => setCommenting(!commenting)}
              >
                {commenting ? <Trans>Click a spot or drag over an area</Trans> : <Trans>Comment</Trans>}
              </BarButton>
            )}
            {share && <ShareReport bar {...share} />}
          </>
        )}
        more={hasReport && [
          { icon: Download, label: <Trans>Download</Trans>, onSelect: handleDownload },
          { icon: Printer, label: <Trans>Print</Trans>, onSelect: handlePrint },
        ]}
      />

      {/* Body */}
      <div className="flex-1 overflow-hidden relative">
        {hasReport ? (
          <>
            {reportMode === "template" && structuredData ? (
              <div className="h-full overflow-auto">
                <Suspense fallback={<SkeletonDocument className="p-6" label={t`Loading the report`} />}>
                  {pins ? (
                    <PinLayer
                      threads={pins.threads.filter((th) => th.pin.artifact_id === pinTarget)}
                      artifactId={pinTarget}
                      title={pinTitle}
                      onSend={pins.onSend}
                      onResolve={pins.onResolve}
                      disabled={pins.disabled}
                      // The Comment button is the top bar's, so the bar owns whether one is being placed.
                      commenting={commenting}
                      onCommenting={setCommenting}
                    >
                      <SiteHealthReport data={structuredData} onFix={onFix} busy={fixBusy} pinnable />
                    </PinLayer>
                  ) : (
                    <SiteHealthReport data={structuredData} onFix={onFix} busy={fixBusy} />
                  )}
                </Suspense>
              </div>
            ) : (
              <iframe
                ref={iframeRef}
                // No scripts, but an image or stylesheet in the page would
                // still load: the frame policy stops that (lib/framePolicy).
                srcDoc={withFramePolicy(finalHtml)}
                sandbox="allow-modals allow-same-origin"
                title={t`SEO Audit Report`}
                className="w-full h-full border-0"
              />
            )}
            {isFailed && (
              <FailedOverlay errorMsg={errorMsg} onRetry={onRetry} hasReport={true} />
            )}
          </>
        ) : isFailed ? (
          <FailedOverlay errorMsg={errorMsg} onRetry={onRetry} hasReport={false} />
        ) : (
          <SynthesisProgress steps={steps || []} isStreamingReport={isStreamingReport} />
        )}
      </div>
    </div>
  );
}
