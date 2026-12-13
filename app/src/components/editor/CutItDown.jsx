"use client";

// A recording with no cut list yet: how hard to cut, and the one button that
// starts it. The words come from a speech model on one of the person's own
// keys. Where none of theirs can do it, the card says which would before
// anything is pressed, and the button is the way to add one.

import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useExpectedCost } from "@/hooks/useExpectedCost";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import LevelPicker from "./LevelPicker";
import SpeechKeys from "./SpeechKeys";
import { PROVIDERS_HREF } from "./copy";

/**
 * @param transcribed  Whether the words are already there, and only the cut list is missing.
 * @param canEdit      False in a browser: the card then only says where it stands.
 * @param needsKey     Whether none of this person's keys can transcribe.
 * @param speech       `speechReady()`'s answer, or null until it is in.
 * @param seconds      The recording's length, for what it will cost.
 */
export default function CutItDown({ transcribed, canEdit, needsKey, speech, seconds, level, onLevel, onStart }) {
  const { t } = useLingui();
  const provider = speech?.label;
  const cost = useExpectedCost()(speech, seconds, { transcribed });
  return (
    <Card size="sm">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold"><Trans>Cut it down</Trans></h2>
        <p className="text-muted-foreground">
          {transcribed ? (
            <Trans>It is transcribed. Duct reads the words and marks what to cut. Nothing is cut until you apply.</Trans>
          ) : (
            <Trans>Duct transcribes it, then marks what to cut. Nothing is cut until you apply.</Trans>
          )}
        </p>
      </div>
      {canEdit && <LevelPicker value={level} onChange={onLevel} label={t`How hard to cut`} />}
      {canEdit && needsKey && (
        <div className="flex items-start gap-2 border-t pt-4">
          <KeyRound className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <p><SpeechKeys works={speech?.works_with} /></p>
        </div>
      )}
      {canEdit && (needsKey ? (
        <Button asChild className="w-full">
          <Link href={PROVIDERS_HREF}><Trans>Add a key</Trans></Link>
        </Button>
      ) : (
        <div className="flex flex-col gap-2">
          <Button className="w-full" onClick={onStart}>
            {transcribed ? <Trans>Propose cuts</Trans> : <Trans>Transcribe and propose cuts</Trans>}
          </Button>
          <p className="text-center text-xs text-muted-foreground empty:hidden">
            {cost && (transcribed ? <Trans>{cost} on your own key</Trans> : <Trans>{cost} in all, transcribed on your {provider} key</Trans>)}
            {!cost && !transcribed && provider && <Trans>Transcribed on your {provider} key</Trans>}
          </p>
        </div>
      ))}
    </Card>
  );
}
