"use client";

// From "Transcribe and propose cuts" to the cuts, as one card. Three things
// happen (the voice is taken out, the words are written down, the words are
// read for cuts) and each used to be a card of its own, so the wait looked
// like something breaking twice. This one keeps its place and its size, and
// the steps tick off inside it.

import { Trans, useLingui } from "@lingui/react/macro";
import { EditorPhase } from "@/hooks/useEditorVideo";
import { percent } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import StepList from "./StepList";

// The bar's share of the whole wait at the start of each step and the next.
// The words take longest by far; the last step says nothing until it is done.
const SPAN = [[0, 10], [10, 80], [80, 100]];

/**
 * @param phase     `TRANSCRIBING` or `PROPOSING`.
 * @param progress  `{ stage, done, total }`, or null.
 * @param onCancel  Stops the transcription; the last step has nothing to stop.
 */
export default function FindingCuts({ phase, progress, onCancel }) {
  const { t } = useLingui();
  const at = phase === EditorPhase.PROPOSING ? 2 : progress?.stage === "transcribe" ? 1 : 0;
  const [from, to] = SPAN[at];
  const share = Math.round(from + ((to - from) * (percent(progress) ?? 0)) / 100);
  const piece = progress?.done;
  const pieces = progress?.total;
  const state = (n) => (n < at ? "done" : n === at ? "now" : "next");
  const stoppable = onCancel && at < 2;
  return (
    <Card size="sm" role="status">
      <h2 className="font-semibold"><Trans>Finding what to cut</Trans></h2>
      <Progress value={share} aria-label={t`Finding what to cut`} />
      <StepList
        steps={[
          { key: "audio", label: <Trans>Getting the audio ready</Trans>, state: state(0) },
          { key: "words", label: <Trans>Writing down what you say</Trans>, state: state(1), detail: at === 1 && pieces > 1 ? t`${piece} of ${pieces}` : null },
          { key: "cuts", label: <Trans>Marking what to cut</Trans>, state: state(2) },
        ]}
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground"><Trans>Takes a minute or two.</Trans></p>
        {/* Kept in place when it has nothing to stop, so the card does not jump. */}
        <Button size="sm" variant="outline" onClick={onCancel} disabled={!stoppable} className={cn(!stoppable && "invisible")}><Trans>Cancel</Trans></Button>
      </div>
    </Card>
  );
}
