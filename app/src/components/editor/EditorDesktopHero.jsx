"use client";

// What /editor shows where there is no editor: a browser, or a desktop app
// from before it. The recording never leaves the computer, so editing is
// something only the desktop app can do, and this says so with one way
// forward. It promises what this version does and nothing it does not.
//
// Beside the words is the thing itself: the real transcript component over a
// few invented sentences, framed as an example, so a person sees what
// "Duct proposes the cuts" looks like before installing anything.

import { useMemo } from "react";
import { Clapperboard, Download } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ExampleFrame } from "@/components/ui/empty-state";
import { CutLevel, CutReason } from "@/lib/editorEnums";
import { DESKTOP_DOWNLOAD_URL } from "@/lib/shell";
import CutTranscript from "./CutTranscript";

// A few seconds of somebody talking to a screen recorder, the same freelancer
// budgeting app the product's screenshots use. A piece with a reason is a cut
// Duct would propose.
const SAMPLE = [
  [msg`Hi, I'm Maya from Solo.`],
  [msg({ message: "Um,", context: "a filler word in a sample transcript" }), CutReason.FILLER],
  [msg`today I want to show you`],
  [msg`how you can,`, CutReason.RETAKE],
  [msg`how a freelancer sets tax aside without thinking about it.`],
  [msg`So this is the tax pot.`],
  [msg({ message: "Basically,", context: "a habit word in a sample transcript" }), CutReason.TIC],
  [msg`every time an invoice is paid, Solo moves a slice of it here.`],
];
const WORD_MS = 300;

/** The sample as the transcript component reads it: words with times, and cuts by word number. */
function sampleTake(i18n) {
  const words = [];
  const cuts = [];
  for (const [piece, why] of SAMPLE) {
    const text = i18n._(piece);
    const first = words.length;
    // Split on spaces where the language has them; a sentence without any is one piece.
    for (const word of text.split(" ")) words.push({ text: word, startMs: words.length * WORD_MS, endMs: (words.length + 1) * WORD_MS - 50 });
    if (why) cuts.push({ words: [first, words.length - 1], text, why, off: false });
  }
  return { words, cut: { level: CutLevel.MEDIUM, cuts, chapters: [] } };
}

/**
 * @param outdated  The desktop app, but a version from before the editor.
 */
export default function EditorDesktopHero({ outdated = false }) {
  const { i18n, t } = useLingui();
  // The locale is what changes the words; `i18n` itself is one object for the session.
  const sample = useMemo(() => sampleTake(i18n), [i18n, i18n.locale]);
  return (
    <Card variant="hero" size="lg" className="grid items-center gap-8 @4xl:grid-cols-2">
      <div className="flex min-w-0 flex-col items-start gap-6">
        <Badge variant="outline" className="gap-1.5">
          <Clapperboard className="size-3.5" aria-hidden="true" />
          <Trans>Editor Studio is in Duct for desktop</Trans>
        </Badge>
        <div className="flex max-w-(--measure) flex-col gap-3">
          <h2 className="font-display text-3xl leading-tight tracking-tight text-balance">
            <Trans>Cut a recording without scrubbing a timeline</Trans>
          </h2>
          <p className="text-pretty leading-relaxed text-muted-foreground">
            <Trans>
              Pick a recording on your computer. Duct proposes the fillers, retakes and long pauses to cut, you approve
              the list, and the edit is rendered beside the original.
            </Trans>
          </p>
        </div>
        <Button asChild>
          <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
            <Download aria-hidden="true" />
            {outdated ? <Trans>Update Duct for desktop</Trans> : <Trans>Get Duct for desktop</Trans>}
          </a>
        </Button>
        <p className="text-xs text-muted-foreground">
          <Trans>Free during the beta, on your own model keys. Recordings and renders stay on your computer.</Trans>
        </p>
      </div>
      <ExampleFrame label={t`Example`}>
        <div className="rounded-lg border bg-background p-4">
          <CutTranscript words={sample.words} cut={sample.cut} readOnly />
        </div>
      </ExampleFrame>
    </Card>
  );
}
