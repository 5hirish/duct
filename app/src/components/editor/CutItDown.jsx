"use client";

// A recording with no cut list yet: how hard to cut, and the one button that
// starts it. The words come from this computer's own model or from a speech
// model on one of the person's keys. Where neither can do it yet, the card
// says what would, and does it here: this computer is set up in place, with
// the download shown as it runs, so she never leaves her recording to start
// it and never has to find her way back.

import Link from "next/link";
import { CircleCheck, KeyRound, TriangleAlert } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useExpectedCost } from "@/hooks/useExpectedCost";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import LocalSetup, { SetupKind } from "@/components/models/LocalSetup";
import { SETUP_REFUSED, sentenceFor } from "@/components/models/localCopy";
import { LocalState } from "@/lib/localModels";
import { isMac } from "@/lib/shell";
import LevelPicker from "./LevelPicker";
import SpeechKeys from "./SpeechKeys";
import { PROVIDERS_HREF, TRANSCRIPTS_HREF, YOUR_AI_HREF } from "./copy";

/** Why the card cannot start a run, in the order it is checked. */
const Wait = Object.freeze({
  // The shell could not say what this computer holds: nothing is sent anywhere until it can.
  UNSURE: "unsure",
  // This computer is fetching its model.
  GETTING_READY: "getting-ready",
  // This computer could do it after a download, and nothing else of hers can.
  SET_UP: "set-up",
  // Only a key can do it.
  KEY: "key",
});

function waitFor({ needsKey, speech, setup }) {
  if (speech?.blocked && speech.why === "unknown") return Wait.UNSURE;
  const state = setup?.model.state;
  if (state === LocalState.DOWNLOADING) return needsKey || speech?.blocked ? Wait.GETTING_READY : "";
  if (!needsKey) return "";
  return setup && state !== LocalState.READY ? Wait.SET_UP : Wait.KEY;
}

/**
 * @param transcribed  Whether the words are already there, and only the cut list is missing.
 * @param canEdit      False in a browser: the card then only says where it stands.
 * @param needsKey     Whether nothing of this person's can transcribe yet.
 * @param speech       `speechPlan()`'s answer, or null until it is in. `here` set means this computer transcribes.
 * @param setup        This computer's set-up for transcripts and its presses (`useSpeechSetup`), or null where it has none.
 *                     Its `edges` is the model that finds word edges while that is the one part still to get.
 * @param fellBackTo   The provider that finished the last transcript because this computer could not, or "".
 * @param onCheckAgain Asks the plan again.
 * @param seconds      The recording's length, for what it will cost.
 */
export default function CutItDown({ transcribed, canEdit, needsKey, speech, setup = null, fellBackTo = "", onCheckAgain, seconds, level, onLevel, onStart }) {
  const { t, i18n } = useLingui();
  const provider = speech?.label;
  const here = Boolean(speech?.here);
  const backup = speech?.fallbackLabel;
  const cost = useExpectedCost()(speech, seconds, { transcribed });
  const wait = canEdit && !transcribed ? waitFor({ needsKey, speech, setup }) : canEdit && needsKey ? Wait.KEY : "";
  const mac = isMac();
  // A key of hers can do it, and so could this computer, for free: offered
  // quietly under the button, open before closed.
  const offerHere = canEdit && !transcribed && !wait && !here && speech?.provider && setup && setup.model.state !== LocalState.READY;
  // Her transcripts work on this computer and one more download would put her
  // cuts between words (#966). Offered before the words are written down,
  // which is when it can still change this recording's cuts.
  const edges = canEdit && !transcribed && !wait ? setup?.edges : null;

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
      {/* How hard to cut is asked when it can be answered: not while the card is still waiting for something that can transcribe. */}
      {canEdit && (!wait || wait === Wait.KEY) && <LevelPicker value={level} onChange={onLevel} label={t`How hard to cut`} />}

      {/* Each waiting state is one short line and one thing to press. The why is on Your AI, for whoever wants it. */}
      {wait === Wait.UNSURE && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <p className="flex items-start gap-2">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span>{mac ? <Trans>Couldn’t check this Mac. Nothing was sent anywhere.</Trans> : <Trans>Couldn’t check this computer. Nothing was sent anywhere.</Trans>}</span>
          </p>
          <Button variant="outline" className="w-full" onClick={onCheckAgain}><Trans>Check again</Trans></Button>
        </div>
      )}

      {wait === Wait.GETTING_READY && (
        <div className="flex flex-col gap-3 border-t pt-4">
          <p>{mac ? <Trans>Getting this Mac ready.</Trans> : <Trans>Getting this computer ready.</Trans>}</p>
          <LocalSetup model={setup.model} left={setup.left} onSetUp={setup.onSetUp} onStop={setup.onStop} />
        </div>
      )}

      {wait === Wait.SET_UP && (
        <div className="flex flex-col gap-3 border-t pt-4">
          {/* A download that stopped says why in its own line (`LocalSetup`); the offer is not said again above it. */}
          {setup.model.state !== LocalState.FAILED && <p>{mac ? <Trans>This Mac can transcribe it for free.</Trans> : <Trans>This computer can transcribe it for free.</Trans>}</p>}
          <LocalSetup model={setup.model} left={setup.left} lead onSetUp={setup.onSetUp} onStop={setup.onStop} />
          {setup.refused && <p className="text-sm text-destructive" role="alert">{i18n._(sentenceFor(SETUP_REFUSED, setup.refused))}</p>}
          <p className="text-xs text-muted-foreground">
            {speech?.online ? (
              // She has a key that could, and chose this computer: the other choice is one screen away, never taken for her.
              <Trans>Or <Link href={TRANSCRIPTS_HREF} className="underline underline-offset-2">use an online model</Link></Trans>
            ) : (
              <Trans>Or <Link href={PROVIDERS_HREF} className="underline underline-offset-2">add a key</Link></Trans>
            )}
          </p>
        </div>
      )}

      {wait === Wait.KEY && (
        <>
          <div className="flex items-start gap-2 border-t pt-4">
            <KeyRound className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <p><SpeechKeys works={speech?.works_with} /></p>
          </div>
          <Button asChild className="w-full">
            <Link href={PROVIDERS_HREF}><Trans>Add a key</Trans></Link>
          </Button>
        </>
      )}

      {canEdit && !wait && (
        <div className="flex flex-col gap-2">
          {setup?.justReady && here && (
            <p className="flex items-center gap-2 text-sm" role="status">
              <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
              {mac ? <Trans>This Mac is ready.</Trans> : <Trans>This computer is ready.</Trans>}
            </p>
          )}
          {fellBackTo && (
            <p className="flex items-start gap-2 text-sm" role="status">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <span><Trans>{fellBackTo} finished this transcript, so part of the sound went online.</Trans></span>
            </p>
          )}
          {/* The words can be found and nothing of hers can read them: said before she presses, with the one fix. */}
          {speech?.cuts_ready === false && (
            <p className="flex items-start gap-2 text-sm">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <span>
                <Trans>Marking the cuts needs an AI. <Link href={YOUR_AI_HREF} className="underline underline-offset-2">Connect ChatGPT or add a key</Link></Trans>
              </span>
            </p>
          )}
          <Button className="w-full" variant={speech?.cuts_ready === false ? "outline" : "default"} onClick={onStart}>
            {transcribed ? <Trans>Propose cuts</Trans> : speech?.cuts_ready === false ? <Trans>Transcribe it for now</Trans> : <Trans>Transcribe and propose cuts</Trans>}
          </Button>
          {/* One line under the button: what it costs and where the words are made. "Free" and "here" only while they are the whole truth. */}
          <p className="text-center text-xs text-muted-foreground empty:hidden">
            {!transcribed && here && backup ? (
              <Trans>Transcribed here. If this computer can’t finish, {backup} does, online.</Trans>
            ) : (
              <>
                {cost && (transcribed ? <Trans>{cost} on your own key</Trans> : here ? <Trans>{cost} to mark the cuts. Transcribing is free here.</Trans> : <Trans>{cost} in all, transcribed on your {provider} key</Trans>)}
                {!cost && !transcribed && here && <Trans>Transcribed on this computer, for free</Trans>}
                {!cost && !transcribed && !here && provider && <Trans>Transcribed on your {provider} key</Trans>}
              </>
            )}
          </p>
          {offerHere && (
            <div className="flex flex-col gap-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">{mac ? <Trans>Or free, on this Mac.</Trans> : <Trans>Or free, on this computer.</Trans>}</p>
              <LocalSetup model={setup.model} left={setup.left} size="sm" onSetUp={setup.onSetUp} onStop={setup.onStop} />
            </div>
          )}
          {edges && (
            <div className="flex flex-col gap-2 border-t pt-3">
              {/* One line: what is wrong today, or, once she pressed, when it stops being so. A download that stopped says why itself. */}
              {edges.model.state !== LocalState.FAILED && (
                <p className="text-xs text-muted-foreground">
                  {edges.model.state === LocalState.DOWNLOADING ? <Trans>Cuts you make after this finishes are cleaner.</Trans> : <Trans>A cut can clip the start or end of a word.</Trans>}
                </p>
              )}
              <LocalSetup kind={SetupKind.EDGES} model={edges.model} left={edges.left} size="sm" onSetUp={setup.onSetUp} onStop={setup.onStop} />
              {setup.refused && <p className="text-sm text-destructive" role="alert">{i18n._(sentenceFor(SETUP_REFUSED, setup.refused))}</p>}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
