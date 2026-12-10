"use client";

// What a card says once the person has acted on it, and how a pause card looks
// from then on. An approve, a reject, a pick or a skip is the one thing in a
// thread only a human does, so it reads as a line of its own, in their name,
// on a tinted strip at the foot of the card: never a badge that quietly
// changed colour, and never a card that vanished or stayed as it was.
//
// One strip for the change-set card and every pause card (PauseCard), so
// "you did this" looks the same wherever it was done.

import { UserCheck, UserX } from "lucide-react";
import { useLingui } from "@lingui/react/macro";
import { relativeTime } from "@/lib/format";
import { CardStrip, MEASURE } from "./Transcript";

/** The person's own act: `declined` for a reject or a skip, `at` for when. */
export default function DecisionLine({ declined = false, at = null, className = "", children }) {
  const { i18n } = useLingui();
  // The transcript's card strip, in the person's voice: full ink, their mark.
  return (
    <CardStrip icon={declined ? UserX : UserCheck} iconClassName="text-brand" className={`font-medium text-foreground ${className}`}>
      {children}
      {at && (
        <span className="font-normal text-muted-foreground">
          {" "}· {relativeTime(at, { locale: i18n.locale })}
        </span>
      )}
    </CardStrip>
  );
}

// A pause card's padding, which its answered strip reaches past to sit flush
// with the card's edges.
const FLUSH = "-mx-4 -mb-4";

/** The strip at the foot of an answered pause card. */
export function PauseDecision({ declined = false, children }) {
  return <DecisionLine declined={declined} className={FLUSH}>{children}</DecisionLine>;
}

/**
 * A pause card's frame. Waiting, it wears its kind's tint, which is what says
 * "this needs you". Answered, it is a plain card: nothing on it asks for
 * anything any more, and the tint going is half of how that is said.
 *
 * At the transcript's measure and with no margin of its own: the gap around a
 * card is the transcript's (`TranscriptBlock`), the same above and below.
 */
export function pauseFrame(waitingTint, answered) {
  return `${MEASURE} overflow-hidden rounded-xl border p-4 ${answered ? "border-border bg-card" : waitingTint}`;
}

/** An option the person did not pick, once they have picked: still readable, plainly not live. */
export const UNPICKED = "opacity-50";
