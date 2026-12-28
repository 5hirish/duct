"use client";

import { useCallback, useEffect, useMemo } from "react";
import { ARTIFACTS } from "@/artifacts/index.gen";
import ArtifactView from "@/components/artifacts/host/ArtifactView";
import { trackEvent } from "@/lib/analytics";
import { runFromAudit } from "@/lib/siteHealth";
import { AREAS, COPY } from "@/lib/siteHealthCopy";

const ARTIFACT = ARTIFACTS["duct/artifacts/site-health"];

const NAMES = { areas: AREAS };

/**
 * The SEO audit's report: one screen that says what to do next (#630).
 *
 * It is the site-health artifact (src/artifacts/site-health) drawn from one
 * stored audit. `data` is the audit's `StructuredAuditData`, exactly what
 * the report it replaces was handed, so every audit already stored opens
 * here without a new run.
 *
 * @param onFix     `(fix)` when "Draft the fix" is pressed: the caller hands that one
 *                  fix to the audit agent. Without it the cards have no
 *                  button, which is right for a place with no agent to ask.
 * @param busy      The agent is working, so the buttons wait.
 */
export default function SiteHealthReport({ data, onFix, busy = false, pinnable = false }) {
  const run = useMemo(() => runFromAudit(data), [data]);
  const stamp = `${run.site}|${run.run.at}|${run.score.value}`;
  useEffect(() => {
    trackEvent("audit_report_viewed", { band: run.score.band, fixes: run.fixes.length });
    // One view per report, not per render: `stamp` is the report.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const onAction = useMemo(() => {
    if (!onFix) return undefined;
    return (name, item) => {
      if (name !== "fix") return;
      trackEvent("audit_fix_clicked", { rank: item.rank });
      onFix(item);
    };
  }, [onFix]);
  const onFailure = useCallback((code) => trackEvent("artifact_failed", { artifact: "site-health", code }), []);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 p-4 @md:p-6">
      <ArtifactView artifact={ARTIFACT} run={run} copy={COPY} names={NAMES} onAction={onAction} busy={busy} onFailure={onFailure} pinnable={pinnable} />
    </div>
  );
}
