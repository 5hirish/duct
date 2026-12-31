"use client";

import { useCallback, useState } from "react";
import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { FAILURE } from "@/lib/artifactFormat";
import { pageHeight } from "@/lib/designedReport";
import OwnBlock from "./OwnBlock";

// The least a frame that fills its holder is given, in a window too short for
// more: under it the page around the frame scrolls instead (.app-main-fill).
const FILL_FLOOR = "24rem";

/**
 * An artifact whose app is a page of its own (`app.kind: "static"`, no
 * stage), drawn whole: a report the agent wrote as a page, or the page an
 * app's source was built into (`AppView`). The page sits in OwnBlock's sandbox, is sent the run, and says how
 * tall it is; the frame takes that height, so the page reads as part of the
 * document and never scrolls inside it.
 *
 * `fill` is the other way round, for a holder that is a window (an app on its
 * own page): the frame takes the height its holder has left, whatever the page
 * reports, and the page scrolls inside it. Only then can the page keep
 * something at the bottom of the window, as Post studio keeps a draft's
 * answers: in a frame as tall as its content there is nothing to stick to.
 * Its holder draws the edge it scrolls under (an app's page: the top bar).
 * A page that is the window stands on the window's ground, not a card's: in
 * the dark theme the two differ, and a frame on the card colour showed as a
 * lighter box with the page's gutter round it.
 *
 * A page that never says it is ready, or reports an error, is not left as a
 * blank box: the verdict the run carries is shown in its place, with a line
 * saying the rest could not be drawn. `failed` says so before it is tried
 * (an app whose build failed, `AppView`); `kind` picks the line's words.
 * An app passes `onCall` (what it may ask its host for) and has the
 * watchdog: one that stops answering is replaced by the same card, saying so.
 * `changed` counts the times the project changed under an app, and `working`
 * is what Duct is doing in the chat beside it (`OwnBlock`).
 */
export default function PageView({ page, run, label, theme, onFailure, failed: before = false, kind = "report", onCall, fill = false, changed = 0, working = null }) {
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
      changed={changed}
      working={working}
      watchdog={kind === "app"}
      // OwnBlock reads the host's colours where the frame stands (`readHost`).
      className={fill ? "[--card:var(--background)]" : undefined}
      // Until the page says how tall it is, a screen's worth, so the frame
      // does not open as a sliver and jump.
      style={fill ? { flex: "1 1 0", minHeight: FILL_FLOOR } : { height: height ? `${height}px` : "40rem" }}
    />
  );
}
