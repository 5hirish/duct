"use client";

// A step running on this computer or at the model: what it is doing, how far
// along it is when the helper says, and a way to stop it when there is
// something to stop. A model call has neither a share nor a stop, so it gets
// the bar's moving form and one honest line about how long it takes.

import { Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase } from "@/hooks/useEditorVideo";
import { percent } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";

// Time left is a guess from the pace so far, so none is given until there is
// a pace: a few seconds in and a few percent done.
const ETA_AFTER_MS = 8000;
const ETA_AFTER_PERCENT = 3;

function minutesLeft(share, startedAt, now) {
  if (share == null || !startedAt || share < ETA_AFTER_PERCENT || share >= 100) return null;
  const elapsed = now - startedAt;
  if (elapsed < ETA_AFTER_MS) return null;
  return Math.max(1, Math.round((elapsed * (100 - share)) / share / 60000));
}

/**
 * @param phase      An `EditorPhase`.
 * @param progress   `{ stage, done, total }` from the helper, or null.
 * @param startedAt  When the job started (ms), for the time left.
 * @param now        The clock, passed in so a preview can hold it still.
 * @param onCancel   Stops the job; omit for a step that cannot be stopped.
 * @param children   What the step is made of, under the bar (the render's checklist).
 */
export default function JobProgress({ phase, progress, startedAt, now = Date.now(), onCancel, children }) {
  const { t } = useLingui();
  const share = percent(progress);
  const left = minutesLeft(share, startedAt, now);
  const piece = progress?.done;
  const pieces = progress?.total;

  let title;
  let detail = null;
  // A sentence, so it goes under the title: beside it, it would squeeze the title in a narrow column.
  let note = null;
  if (phase === EditorPhase.TRANSCRIBING) {
    title = progress?.stage === "edges" ? t`Finding each word’s start and end` : progress?.stage === "transcribe" ? t`Writing down what you say` : t`Getting the audio ready`;
    if (pieces > 1) detail = t`Part ${piece} of ${pieces}`;
  } else if (phase === EditorPhase.PROPOSING) {
    title = t`Reading the transcript for cuts`;
    note = t`A long recording takes a minute or two.`;
  } else if (phase === EditorPhase.APPLYING) {
    title = t`Placing the cuts on the audio`;
  } else if (phase === EditorPhase.RENDERING) {
    title = t`Rendering on this computer`;
    if (share != null) detail = left ? t`${share}% · about ${left} min left` : t`${share}%`;
  } else if (phase === EditorPhase.UPLOADING) {
    title = t`Sending from this computer`;
    if (share != null) detail = left ? t`${share}% · about ${left} min left` : t`${share}%`;
  } else if (phase === EditorPhase.PUBLISHING) {
    title = t`Asking for the post`;
  } else {
    title = t`Writing the publishing kit`;
  }

  return (
    <Card size="sm" role="status" aria-live="polite">
      <div className="flex items-baseline gap-3">
        <Spinner className="shrink-0 self-start text-brand" />
        <p className="min-w-0 flex-1 text-balance font-medium">{title}</p>
        {detail && <p className="shrink-0 text-xs tabular-nums text-muted-foreground">{detail}</p>}
      </div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
      {share != null && <Progress value={share} aria-label={title} />}
      {children}
      {phase === EditorPhase.RENDERING && (
        <p className="text-xs text-muted-foreground">
          <Trans>Keep Duct open until it finishes. You can use other screens meanwhile, and your recording stays in its folder.</Trans>
        </p>
      )}
      {phase === EditorPhase.UPLOADING && (
        <p className="text-xs text-muted-foreground">
          <Trans>Keep Duct open until it finishes. If it stops part way, publishing again starts the file from the beginning.</Trans>
        </p>
      )}
      {onCancel && (
        <div>
          <Button size="sm" variant="outline" onClick={onCancel}>
            {phase === EditorPhase.RENDERING ? <Trans>Cancel render</Trans> : phase === EditorPhase.UPLOADING ? <Trans>Stop sending</Trans> : <Trans>Cancel</Trans>}
          </Button>
        </div>
      )}
    </Card>
  );
}
