"use client";

// The canvas: one session's whole job on one page, several sessions in tabs.
// The route holds nothing: which sessions are open is the browser's
// (lib/canvasTabs.js), and each one is an insights conversation. A link from
// another screen opens a tab with its request typed, and a thread's row on
// Home opens its tab (lib/canvasLinks.js).

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLingui } from "@lingui/react/macro";
import CanvasWorkspace from "@/components/canvas/CanvasWorkspace";
import { SkeletonDocument } from "@/components/ui/skeleton";
import { fromCanvasHref } from "@/lib/canvasLinks";
import { getActiveProjectId } from "@/lib/projects";

function Canvas() {
  const params = useSearchParams();
  const router = useRouter();
  const projectId = params.get("project") || getActiveProjectId() || "";
  // Read once and taken off the address, so a reload opens no second tab.
  const [request, setRequest] = useState(() => fromCanvasHref(params));
  useEffect(() => {
    if (!request) return;
    setRequest(null);
    // Off the address so a reload opens no second tab; the tab on screen
    // writes its own `?c=` once it has a conversation.
    router.replace("/canvas");
  }, [request, router]);
  // Keyed by project: another project's tabs are another set.
  return (
    <div className="h-full">
      <CanvasWorkspace key={projectId} projectId={projectId} request={request} thread={params.get("c") || ""} artifact={params.get("a") || ""} />
    </div>
  );
}

export default function CanvasPage() {
  const { t } = useLingui();
  return (
    <Suspense fallback={<SkeletonDocument className="p-8" label={t`Loading the canvas`} />}>
      <Canvas />
    </Suspense>
  );
}
