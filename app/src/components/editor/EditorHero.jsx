"use client";

// The first thing Editor Studio shows someone with nothing in it yet: what it
// does, the way in, and beside the words the thing itself. That is the real
// transcript component over a few invented sentences, framed as an example, so
// a person sees what "Duct proposes the cuts" looks like before they have a
// recording. A browser and an empty desktop app show the same picture and
// differ in the way in (`children`).

import { useMemo } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { ExampleFrame } from "@/components/ui/empty-state";
import { CutLevel, CutReason } from "@/lib/editorEnums";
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
 * @param badge     A line above the title, or nothing.
 * @param title, says  What it does.
 * @param children  The way in: buttons, tiles, a note.
 */
export default function EditorHero({ badge, title, says, children }) {
  const { i18n, t } = useLingui();
  // The locale is what changes the words; `i18n` itself is one object for the session.
  const sample = useMemo(() => sampleTake(i18n), [i18n, i18n.locale]);
  return (
    <Card variant="hero" size="lg" className="grid grid-cols-1 items-center gap-8 @4xl:grid-cols-2">
      <div className="flex min-w-0 flex-col items-start gap-6">
        {badge}
        <div className="flex max-w-(--measure) flex-col gap-3">
          <h2 className="font-display text-3xl leading-tight tracking-tight text-balance">{title}</h2>
          <p className="text-pretty leading-relaxed text-muted-foreground">{says}</p>
        </div>
        {children}
      </div>
      <ExampleFrame label={t`Example`}>
        <div className="rounded-lg border bg-background p-4">
          <CutTranscript words={sample.words} cut={sample.cut} readOnly />
        </div>
      </ExampleFrame>
    </Card>
  );
}
