"use client";

import { useRouter } from "next/navigation";
import { startAuditResume } from "@/lib/auditResume";
import { ASK_PREFIX, fixAsk } from "@/lib/siteHealth";
import SiteHealthReport from "./SiteHealthReport";

/**
 * A stored audit, opened from Documents or from Home.
 *
 * There is no agent on that page to hand a fix to, so "Draft the fix" reopens the
 * audit's own conversation and sends the fix there as its first message
 * (the kickoff a resumed audit already knows how to send, lib/auditResume.js).
 * An audit with no conversation to return to is drawn without the buttons.
 */
export default function StoredAuditReport({ artifact, data }) {
  const router = useRouter();
  const canAsk = Boolean(artifact?.conversation_id) && artifact?.agent_type === "audit_seo";
  const onFix = canAsk
    ? (fix) =>
        startAuditResume(router, {
          conversationId: artifact.conversation_id,
          projectId: artifact.project_id,
          url: artifact.meta?.url || "",
          reportMode: artifact.meta?.report_mode || "",
          kickoff: `${ASK_PREFIX}${fixAsk(fix)}`,
        })
    : undefined;
  return <SiteHealthReport data={data} onFix={onFix} />;
}
