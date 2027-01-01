"use client";

import { useCallback, useMemo } from "react";
import { Trans } from "@lingui/react/macro";
import { ARTIFACTS } from "@/artifacts/index.gen";
import { Card } from "@/components/ui/card";
import { trackEvent } from "@/lib/analytics";
import { artboardOf } from "@/lib/artboards";
import { ARTIFACT_COPY } from "@/lib/artifactCopy";
import { RUNTIME_ARTIFACT_ID, designedArtifact } from "@/lib/designedReport";
import { runFromLegacyReport } from "@/lib/legacyGrowthReport";
import { cn } from "@/lib/utils";
import Artboard from "./host/Artboard";
import ArtifactView from "./host/ArtifactView";

// A box that passes on the height its holder has left.
const FILLS = "flex min-h-0 flex-1 flex-col";

/**
 * A stored run of an artifact, drawn by the artifact it names (#645).
 *
 * The row carries the run as `structured_json` and which artifact it fills
 * as `meta.artifact_id`; the layout comes from this build of the app, never
 * from the row. The one exception is a report the agent designed
 * (lib/designedReport.js), which has no build to come from. A run of an artifact this build does not have (the backend
 * deployed a new one minutes before the app did, or a tab left open across
 * a release) says so, and is not guessed at.
 *
 * `legacy` is a growth report stored before its template became an artifact
 * (#646): its blocks are read into a run of that template's artifact
 * (lib/legacyGrowthReport.js), so every growth report is drawn by the same
 * layout. One whose numbers cannot be read is not drawn wrong: the person
 * gets its verdict and is told to refresh it.
 *
 * A designed piece (lib/artboards.js) is drawn edge to edge at its own
 * width: the padding in `className` is a report's margin, not its.
 *
 * `fill` is for a holder that has a height to give (an app's own page): an
 * app then takes all of it and scrolls inside its frame (`AppView`).
 * Everything else is as tall as it is, as without it.
 *
 * `onFailed(code, detail)` is told when what is drawn fails (`FAILURE`), for
 * a holder that can put something else in its place.
 */
export default function StoredArtifactRun({ artifact, legacy = false, className, pinnable = false, fill = false, onFailed }) {
  const fromLegacy = useMemo(
    () => (legacy ? runFromLegacyReport(artifact?.structured_json, artifact?.meta?.template) : null),
    [legacy, artifact],
  );
  const id = legacy ? fromLegacy?.artifactId || "" : artifact?.meta?.artifact_id || "";
  const run = legacy ? fromLegacy?.run : artifact?.structured_json || {};
  const designed = useMemo(() => (id === RUNTIME_ARTIFACT_ID ? designedArtifact(artifact) : null), [id, artifact]);
  const known = designed || ARTIFACTS[id];
  const onFailure = useCallback((code, detail) => {
    trackEvent("artifact_failed", { artifact: id.split("/").pop(), code });
    // A holder that can do something about it (an app's own page, #982) is told too.
    onFailed?.(code, detail);
  }, [id, onFailed]);

  if (legacy && !fromLegacy) {
    const verdict = artifact?.structured_json?.verdict;
    return (
      <Card variant="quiet" className={className}>
        {typeof verdict === "string" && verdict && <p className="max-w-prose text-base font-medium">{verdict}</p>}
        <p className="text-sm text-muted-foreground">
          <Trans>This report was written in an earlier format, and its numbers cannot be shown here. Refresh it from Home to get the current report.</Trans>
        </p>
      </Card>
    );
  }
  if (!known) {
    return (
      <Card variant="quiet" className={className}>
        <p className="text-sm"><Trans>This report was written for a newer version of Duct. Reload the page to open it.</Trans></p>
      </Card>
    );
  }
  const artboard = designed ? artboardOf(artifact) : "";
  if (artboard) {
    return (
      <Artboard name={artboard}>
        <ArtifactView artifact={known} run={run} onFailure={onFailure} pinnable={pinnable} />
      </Artboard>
    );
  }
  return (
    <div className={cn(className, fill && FILLS)} data-export-root="">
      <div className={cn("mx-auto flex w-full max-w-6xl flex-col gap-8", fill && FILLS)}>
        <ArtifactView artifact={known} run={run} copy={ARTIFACT_COPY[id]} onFailure={onFailure} pinnable={pinnable} fill={fill} />
      </div>
    </div>
  );
}
