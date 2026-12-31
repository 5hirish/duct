"use client";

// From "Transcribe and propose cuts" to the cuts, as one card. Three things
// happen (the voice is taken out, the words are written down, the words are
// read for cuts) and each used to be a card of its own, so the wait looked
// like something breaking twice. This one keeps its place and its size, and
// the steps tick off inside it. A computer that can find where each word
// starts and stops (#966) does that as a step of its own, after the words
// and before the cuts, and the list has it from the start.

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
// With the words placed as well: listening a second time takes about half as
// long again as writing them down.
const SPAN_WITH_EDGES = [[0, 8], [8, 58], [58, 84], [84, 100]];

/**
 * @param phase     `TRANSCRIBING` or `PROPOSING`.
 * @param progress  `{ stage, done, total, edges }`, or null. `edges` says the words will be placed.
 * @param edges     The same, known before the run says anything (`speechPlan().edges`), so the list does not grow a row as it starts.
 * @param onCancel  Stops the transcription; the last step has nothing to stop.
 */
export default function FindingCuts({ phase, progress, edges = false, onCancel }) {
  const { t } = useLingui();
  // What the run says once it has said anything. Before that, what the plan
  // says, and only for a run that will write the words down: a recording
  // transcribed earlier has nothing placed now.
  const placing = Boolean(progress?.edges ?? (phase === EditorPhase.TRANSCRIBING && edges));
  const last = placing ? 3 : 2;
  const at = phase === EditorPhase.PROPOSING ? last : placing && progress?.stage === "edges" ? 2 : progress?.stage === "transcribe" ? 1 : 0;
  const [from, to] = (placing ? SPAN_WITH_EDGES : SPAN)[at];
  const share = Math.round(from + ((to - from) * (percent(progress) ?? 0)) / 100);
  const piece = progress?.done;
  const pieces = progress?.total;
  const state = (n) => (n < at ? "done" : n === at ? "now" : "next");
  const stoppable = onCancel && at < last;
  return (
    <Card size="sm" role="status">
      <h2 className="font-semibold"><Trans>Finding what to cut</Trans></h2>
      <Progress value={share} aria-label={t`Finding what to cut`} />
      <StepList
        steps={[
          { key: "audio", label: <Trans>Getting the audio ready</Trans>, state: state(0) },
          { key: "words", label: <Trans>Writing down what you say</Trans>, state: state(1), detail: at === 1 && pieces > 1 ? t`${piece} of ${pieces}` : null },
          // No count beside this one, and few words: at the card's narrowest the line has to fit in the bolder weight
          // of the step being done, or it wraps there alone and the card moves.
          ...(placing ? [{ key: "edges", label: <Trans>Finding each word’s start and end</Trans>, state: state(2) }] : []),
          { key: "cuts", label: <Trans>Marking what to cut</Trans>, state: state(last) },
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
