"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Trans } from "@lingui/react/macro";
import AuditWorkspace from "../../../../../components/audit/AuditWorkspace";
import { readAuditSession, seoCheckPath, writeAuditSession } from "../../../../../lib/auditSession";

export default function AuditSessionPage() {
  const { sessionId } = useParams();
  const router = useRouter();
  const [params, setParams] = useState(null);
  // Client-only state the starter parked beside the request (lib/auditSession.js).
  const [client, setClient] = useState({});

  useEffect(() => {
    if (!sessionId) return;
    const stored = readAuditSession(sessionId);
    if (!stored) {
      router.replace("/audit/seo");
      return;
    }
    if (stored.client.pendingProvider) {
      // Parked by an onboarding from before the free score, waiting for a
      // model: the score page is where one is connected now, and it runs this
      // session from its full-audit card. Cleared first, so that run lands
      // here instead of bouncing back.
      writeAuditSession(sessionId, stored.request, { ...stored.client, pendingProvider: false });
      router.replace(seoCheckPath({ crawlId: stored.request.crawl_id, sessionId }));
      return;
    }
    setClient(stored.client);
    setParams(stored.request);
    if (stored.client.kickoff) {
      // Spent once. A reload must reattach quietly, not ask the agent the
      // same thing a second time.
      writeAuditSession(sessionId, stored.request, { ...stored.client, kickoff: "" });
    }
  }, [sessionId, router]);

  if (!params) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-sm text-muted-foreground"><Trans>Loading audit session…</Trans></p>
      </div>
    );
  }

  return (
    <div className="h-full">
      <AuditWorkspace
        sessionId={sessionId}
        auditParams={params}
        kickoff={client.kickoff || ""}
        projectMode={client.projectMode || ""}
      />
    </div>
  );
}
