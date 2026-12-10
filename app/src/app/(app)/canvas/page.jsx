"use client";

// The canvas: one session's whole job on one page, several sessions in tabs.
// The route holds nothing: which sessions are open is the browser's
// (lib/canvasTabs.js), and each one is an insights conversation.

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useLingui } from "@lingui/react/macro";
import CanvasWorkspace from "@/components/canvas/CanvasWorkspace";
import { SkeletonDocument } from "@/components/ui/skeleton";
import { getActiveProjectId } from "@/lib/projects";

function Canvas() {
  const params = useSearchParams();
  const projectId = params.get("project") || getActiveProjectId() || "";
  // Keyed by project: another project's tabs are another set.
  return (
    <div className="h-full">
      <CanvasWorkspace key={projectId} projectId={projectId} />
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
