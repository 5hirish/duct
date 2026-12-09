"use client";

// A recording with no cut list yet: how hard to cut, and the one button that
// starts it. Transcribing runs on the person's own key, so where this
// computer has none, the card says so before anything is pressed and the
// button is the way to add one.

import Link from "next/link";
import { KeyRound } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import LevelPicker from "./LevelPicker";
import { PROVIDERS_HREF } from "./copy";

/**
 * @param transcribed  Whether the words are already there, and only the cut list is missing.
 * @param canEdit      False in a browser: the card then only says where it stands.
 * @param needsKey     Whether this computer has no key to transcribe with.
 */
export default function CutItDown({ transcribed, canEdit, needsKey, level, onLevel, onStart }) {
  const { t } = useLingui();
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
          <p><Trans>Transcribing runs on your OpenRouter key, and this computer doesn’t have one yet.</Trans></p>
        </div>
      )}
      {canEdit && (needsKey ? (
        <Button asChild className="w-full">
          <Link href={PROVIDERS_HREF}><Trans>Add your OpenRouter key</Trans></Link>
        </Button>
      ) : (
        <Button className="w-full" onClick={onStart}>
          {transcribed ? <Trans>Propose cuts</Trans> : <Trans>Transcribe and propose cuts</Trans>}
        </Button>
      ))}
    </Card>
  );
}
