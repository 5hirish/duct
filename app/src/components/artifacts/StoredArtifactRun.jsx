"use client";

import { useCallback } from "react";
import { Trans } from "@lingui/react/macro";
import { ARTIFACTS } from "@/artifacts/index.gen";
import { Card } from "@/components/ui/card";
import { trackEvent } from "@/lib/analytics";
import { ARTIFACT_COPY } from "@/lib/artifactCopy";
import ArtifactView from "./host/ArtifactView";

/**
 * A stored run of an artifact, drawn by the artifact it names (#645).
 *
 * The row carries the run as `structured_json` and which artifact it fills
 * as `meta.artifact_id`; the layout comes from this build of the app, never
 * from the row. A run of an artifact this build does not have (the backend
 * deployed a new one minutes before the app did, or a tab left open across
 * a release) says so, and is not guessed at.
 */
export default function StoredArtifactRun({ artifact, className }) {
  const id = artifact?.meta?.artifact_id || "";
  const known = ARTIFACTS[id];
  const onFailure = useCallback((code) => trackEvent("artifact_failed", { artifact: id.split("/").pop(), code }), [id]);
  if (!known) {
    return (
      <Card variant="quiet" className={className}>
        <p className="text-sm"><Trans>This report was written for a newer version of Duct. Reload the page to open it.</Trans></p>
      </Card>
    );
  }
  return (
    <div className={className}>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
        <ArtifactView artifact={known} run={artifact.structured_json || {}} copy={ARTIFACT_COPY[id]} onFailure={onFailure} />
      </div>
    </div>
  );
}
