"use client";

// What can be done with a word that was clicked: cut it, or spell it right.
// It sits under the word and takes no focus until Fix is pressed, so the
// second click of a longer cut still lands on the transcript.

import { useEffect, useRef, useState } from "react";
import { PenLine, Scissors } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { sameWords, splitWord, wordFixes } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";

/**
 * @param words, at  The transcript's words and the one that was clicked.
 * @param onCut      Cut this word alone.
 * @param onFix      ([{ at, text }]) => void; omit where a word cannot be corrected.
 * @param fixing, onFixing  Whether the spelling is being typed. The transcript holds it: a click on
 *                   another word is then a new word to look at, not the end of a cut.
 * @param onClose    Put it away.
 */
export default function WordMenu({ words, at, onCut, onFix, fixing, onFixing, onClose }) {
  const { t } = useLingui();
  const word = splitWord(words[at].text)[1] || words[at].text;
  const count = sameWords(words, at).length;
  const [spelling, setSpelling] = useState(word);
  const [everywhere, setEverywhere] = useState(true);
  const input = useRef(null);
  useEffect(() => {
    if (fixing) input.current?.select();
  }, [fixing]);

  if (!fixing) {
    return (
      <div className="flex items-center gap-1 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
        <Button size="sm" variant="ghost" onClick={onCut}><Scissors aria-hidden="true" /> <Trans>Cut word</Trans></Button>
        {onFix && <Button size="sm" variant="ghost" onClick={onFixing}><PenLine aria-hidden="true" /> <Trans>Fix spelling</Trans></Button>}
      </div>
    );
  }
  const fixes = wordFixes(words, at, spelling, everywhere);
  return (
    <form
      className="flex w-64 flex-col gap-3 rounded-lg border bg-popover p-3 text-popover-foreground shadow-md"
      onSubmit={(event) => {
        event.preventDefault();
        if (fixes.length) onFix(fixes);
        onClose();
      }}
    >
      <Input ref={input} value={spelling} onChange={(event) => setSpelling(event.target.value)} maxLength={60} aria-label={t`Spelling of “${word}”`} autoComplete="off" spellCheck={false} />
      {count > 1 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs">
          <Checkbox checked={everywhere} onCheckedChange={(on) => setEverywhere(on === true)} />
          <Trans>All {count} places</Trans>
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" type="button" variant="ghost" onClick={onClose}><Trans>Cancel</Trans></Button>
        <Button size="sm" type="submit" disabled={!fixes.length}><Trans>Fix</Trans></Button>
      </div>
    </form>
  );
}
