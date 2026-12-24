"use client";

/**
 * The Apps page's invitation onto Canvas: three requests she could make,
 * each drawn as the thing she would get, one click from Canvas with the
 * request already typed.
 *
 * Written for someone who says "I don't make apps": nothing here asks her to
 * make or build anything. She asks in a sentence and Duct builds it, so each
 * card's words are the sentence itself, quoted, and the picture above it is
 * the answer. The pictures are `CanvasArt`'s, the ones the canvas's own start
 * shows, laid a little askew like papers on a desk (styles/apps-invite.css).
 *
 * It promises nothing about this page. What she makes on a canvas does not
 * appear under Apps until it can be published (#916), so no line here says
 * "shows up here", "keep it" or "pin it": it says where the click goes and
 * that nothing runs until she sends it (lib/canvasLinks.js).
 *
 * Two sizes, chosen by `invitationFor` in lib/appPins.js:
 * - whole: the body of a page with no apps. Headline, line, the cards, and
 *   the page's one filled button.
 * - `compact`: a section under a grid that holds only Duct's own apps. The
 *   section's title is the headline and the header's button is the action,
 *   so it carries neither.
 */

import { useId } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { CanvasArt } from "@/components/canvas/CanvasArt";
import { Button } from "@/components/ui/button";
import { Card, cardLinkClass } from "@/components/ui/card";
import { Section } from "@/components/ui/page";
import { canvasHref } from "@/lib/canvasLinks";
import { Art } from "@/lib/canvasPast";
import { cn } from "@/lib/utils";

// Each request, the picture of its answer and the words in that picture.
// The first is the canvas start's own example, message for message, so the
// catalogue holds each once. `tilt` is how the paper lies.
const REQUESTS = [
  {
    art: Art.APP,
    ask: msg`Build me a calculator for my ad budget`,
    words: { title: msg`Move €300 to brand search?`, lost: msg`Lost`, gained: msg`Gained`, unit: msg`signups` },
    tilt: "-2deg",
  },
  {
    art: Art.CALCULATOR,
    ask: msg`Make a pricing calculator my customers can use`,
    words: { title: msg`What will it cost you?`, first: msg`Seats`, second: msg`Months`, unit: msg`a year` },
    tilt: "1.5deg",
  },
  {
    art: Art.REPORT,
    ask: msg`Show me my week on one page: visits, signups and spend`,
    words: { title: msg`Returns up, signups down`, detail: msg`8–14 Sep · Google Ads, Stripe` },
    tilt: "-1deg",
  },
];
// Between one paper landing and the next.
const STAGGER_MS = 60;

/** One request: the picture, then the sentence that asks for it. */
function Request({ request, index }) {
  const { i18n, t } = useLingui();
  const ask = i18n._(request.ask);
  const words = Object.fromEntries(Object.entries(request.words).map(([key, message]) => [key, i18n._(message)]));
  return (
    // Never wider than 20rem: past that the picture outgrows its sentence.
    <li
      className="apps-invite-card flex w-full max-w-80 min-w-0"
      style={{ "--tilt": request.tilt, animationDelay: `${index * STAGGER_MS}ms` }}
    >
      <Card variant="interactive" className="w-full gap-0 overflow-hidden p-0 shadow-md">
        {/* The picture's own words keep their left edge inside a centred page. */}
        <div className="border-b border-border/60 text-left">
          <CanvasArt kind={request.art} sample words={words} />
        </div>
        {/* The whole card is this link (`cardLinkClass`). Its name says where
            the click goes, which the arrow only hints at. */}
        <Link
          href={canvasHref({ ask })}
          data-card-link
          aria-label={t`${ask}: opens Canvas with this typed`}
          className={cn(cardLinkClass, "flex min-h-11 flex-1 items-start justify-between gap-3 p-4 text-left text-sm font-medium")}
        >
          <q>{ask}</q>
          <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-colors group-hover/card:text-foreground" aria-hidden="true" />
        </Link>
      </Card>
    </li>
  );
}

export default function AppsInvite({ compact = false }) {
  const headline = useId();
  const requests = (
    // Three across where the page's column has room for three, else one
    // under another. Never two and one: the one left over drew larger than
    // the pair above it. The cap is three 20rem papers and their two gaps.
    <ul className={cn("grid w-full max-w-252 grid-cols-1 gap-x-6 gap-y-8 @2xl:grid-cols-3", compact ? "justify-items-start px-1" : "justify-items-center")}>
      {REQUESTS.map((request, index) => <Request key={request.art} request={request} index={index} />)}
    </ul>
  );
  const promise = (
    <p className="text-sm text-pretty text-muted-foreground">
      <Trans>This opens Canvas with the request typed. Nothing runs until you send it.</Trans>
    </p>
  );

  if (compact) {
    return (
      <Section title={<Trans>Want one of your own?</Trans>} className="gap-6">
        {requests}
        {promise}
      </Section>
    );
  }
  return (
    // `text-center` also tells check:layout this column is centred on purpose.
    <section aria-labelledby={headline} className="flex w-full min-w-0 flex-col items-center gap-8 py-4 text-center @2xl:py-10">
      <div className="flex max-w-xl flex-col gap-3">
        <h2 id={headline} className="text-3xl font-bold tracking-tight text-balance">
          <Trans>Need a calculator or a planner? Ask for it.</Trans>
        </h2>
        <p className="text-sm text-pretty text-muted-foreground">
          <Trans>Say what you need in a sentence. Duct builds it on a canvas, from your own numbers.</Trans>
        </p>
      </div>
      {requests}
      {promise}
      <Button asChild className="pointer-coarse:h-11">
        <Link href={canvasHref()}><Trans>Ask Duct to make one</Trans></Link>
      </Button>
    </section>
  );
}
