"use client";

import { useCallback, useState } from "react";
import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { FAILURE } from "@/lib/artifactFormat";
import { pageHeight } from "@/lib/designedReport";
import OwnBlock from "./OwnBlock";

/**
 * An artifact whose app is a page of its own (`app.kind: "static"`, no
 * stage), drawn whole: a report the agent wrote as a page, or the page an
 * app's source was built into (`AppView`). The page sits in OwnBlock's sandbox, is sent the run, and says how
 * tall it is; the frame takes that height, so the page reads as part of the
 * document and never scrolls inside it.
 *
 * A page that never says it is ready, or reports an error, is not left as a
 * blank box: the verdict the run carries is shown in its place, with a line
 * saying the rest could not be drawn. `failed` says so before it is tried
 * (an app whose build failed, `AppView`); `kind` picks the line's words.
 * An app passes `onCall` (what it may ask its host for) and has the
 * watchdog: one that stops answering is replaced by the same card, saying so.
 */
export default function PageView({ page, run, label, theme, onFailure, failed: before = false, kind = "report", onCall }) {
  const [height, setHeight] = useState(0);
  const [broke, setFailed] = useState("");
  const failed = before || Boolean(broke);
  const onSize = useCallback((h) => setHeight(pageHeight(h)), []);
  const failure = useCallback(
    (code, detail) => {
      setFailed(code || "failed");
      onFailure?.(code, detail);
    },
    [onFailure],
  );
  if (failed) {
    return (
      <Card variant="quiet" role="alert" className="gap-2">
        {typeof run?.verdict === "string" && run.verdict && <p className="max-w-prose text-base font-medium">{run.verdict}</p>}
        <p className="text-sm text-muted-foreground">
          {broke === FAILURE.unresponsive ? (
            <Trans>This app stopped responding, so Duct closed it. Reload the page to open it again.</Trans>
          ) : kind === "app" ? (
            <Trans>This app could not be drawn. Ask Duct to build it again.</Trans>
          ) : (
            <Trans>The rest of this report could not be drawn. Ask Duct to build it again.</Trans>
          )}
        </p>
      </Card>
    );
  }
  return (
    <OwnBlock
      page={page}
      input={run}
      label={label}
      theme={theme}
      onSize={onSize}
      onFailure={failure}
      onCall={onCall}
      watchdog={kind === "app"}
      // Until the page says how tall it is, a screen's worth, so the frame
      // does not open as a sliver and jump.
      style={{ height: height ? `${height}px` : "40rem" }}
    />
  );
}
