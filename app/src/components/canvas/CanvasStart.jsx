"use client";

/**
 * A blank tab on the canvas, which is a canvas already: the question in the
 * middle of the desk, what Duct could put there around it, and the person's
 * earlier canvases underneath, each as a small picture of its board.
 *
 * An example is a question: pressing one puts it in the box, to send or to
 * change. With no room at the sides they are a row under the box.
 *
 * Nothing is created until the first message is sent. The insights page opens
 * a session the moment it mounts, which is right for a link that carries a
 * question and wrong for an empty tab: a tab opened and closed should cost
 * nothing on the person's key. Opened from another screen the request is
 * already typed (`ask`), the cursor at its end, and `about` ("post" or
 * "document") says it is about what is beside it; then there is one thing to do, and no examples.
 */

import { useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import Link from "next/link";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useTypedHint } from "@/hooks/useTypedHint";
import { Art } from "@/lib/canvasPast";
import { TabStatus, tabStatus } from "@/lib/canvasTabs";
import { relativeTime } from "@/lib/format";
import { isComposing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { CanvasArt, CanvasThumb } from "./CanvasArt";

// Places are from the desk's centre line, in rem; `duct` is the pipe from the
// box to it, in the 74 by 31 rem picture DUCTS_BOX draws.
const EXAMPLES = [
  { art: Art.REPORT, name: msg`Report`, words: { title: msg`Returns up, signups down`, detail: msg`8–14 Sep · Google Ads, Stripe` }, ask: msg`Why are signups down when ad returns are up?`, place: "left-[calc(50%-35rem)] top-[2.75rem] w-[14.75rem]", tilt: "-2deg", duct: "M312 262C290 262 286 170 262 160" },
  { art: Art.SLIDE, name: msg`Slide`, words: { kicker: msg`What one signup cost us`, line: msg`They left within a week.` }, ask: msg`Turn this week’s numbers into a carousel`, place: "left-[calc(50%-31.25rem)] top-[16.5rem] w-[11rem]", tilt: "2.5deg", duct: "M312 316C292 316 296 350 270 352" },
  { art: Art.APP, name: msg`App`, words: { title: msg`Move €300 to brand search?`, lost: msg`Lost`, gained: msg`Gained`, unit: msg`signups` }, ask: msg`Build me a calculator for my ad budget`, place: "left-[calc(50%+19.75rem)] top-[2.5rem] w-[15rem]", tilt: "2deg", duct: "M872 262C894 262 890 170 914 150" },
  { art: Art.PAGE, name: msg`Landing page`, words: { title: msg`Know what you can spend`, action: msg`Try it free` }, ask: msg`Make a landing page for my best customers`, place: "left-[calc(50%+19.5rem)] top-[16.25rem] w-[9.375rem]", tilt: "-2deg", duct: "M872 306C888 306 888 330 908 338" },
  { art: Art.VIDEO, name: msg`Video`, ask: msg`Make a 12-second video of the new feature`, place: "left-[calc(50%+29.875rem)] top-[16.5rem] w-[5.5rem]", tilt: "3deg", duct: "", crop: "flex items-center" },
];
const DUCTS_BOX = { w: 1184, h: 496 };

const QUESTIONS = [
  msg`Google Ads costs me $1,500 a month. When do I stop?`,
  msg`Why did signups drop last week?`,
  msg`Make a landing page for freelancers`,
  msg`Turn this week’s numbers into a carousel`,
  msg`Which blog posts bring paying customers?`,
  msg`Build me a calculator for my ad budget`,
];

// The canvases shown under the desk: a row of four at the width most people have.
const PAST_SHOWN = 4;

export default function CanvasStart({ recent = [], art = {}, onStart, onOpen, ask = "", about = "" }) {
  const { i18n, t } = useLingui();
  const [text, setText] = useState(ask);
  const box = useRef(null);
  useEffect(() => {
    box.current?.setSelectionRange(ask.length, ask.length);
  }, [ask]);
  const ready = Boolean(text.trim());
  const typed = useTypedHint(QUESTIONS.map((q) => i18n._(q)), Boolean(text || about));
  const examples = !ask && !about;
  const past = recent.slice(0, PAST_SHOWN);

  function submit() {
    if (ready) onStart(text);
  }
  function fill(question) {
    setText(question);
    box.current?.focus();
  }

  const title = about === "post" ? t`What should change in this post?` : about ? t`What should change in this document?` : t`What are you trying to fix today?`;
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <section className={cn("canvas-desk relative shrink-0 overflow-hidden", past.length > 0 ? "border-b border-border" : "grid min-h-full content-center")}>
        <div className={cn("relative w-full px-4 py-10 @md:py-16", examples && "@[70rem]:h-[31rem] @[70rem]:py-0")}>
          {examples && <Ducts />}
          {examples &&
            EXAMPLES.map((example, i) => (
              <Example key={example.art} example={example} onAsk={fill} className={cn("absolute hidden @[70rem]:block", example.place)} style={{ "--tilt": example.tilt, animationDelay: `${i * 60}ms` }} />
            ))}

          <div className={cn("relative mx-auto flex w-full max-w-[35rem] flex-col gap-6", examples && "@[70rem]:pt-[5.5rem]")}>
            <div className="flex flex-col gap-3 text-center">
              {/* The page's title is the app header's "Canvas"; this is the tab's question. */}
              <h2 className="text-3xl font-bold tracking-tight text-balance">{title}</h2>
              <p className="mx-auto max-w-[27rem] text-base text-pretty text-muted-foreground">
                {about === "document" ? (
                  <Trans>Say it in your own words. Duct changes the document, and the one you have now stays in its versions.</Trans>
                ) : about ? (
                  <Trans>Say it in your own words. Duct changes the post, and it goes out only when you publish it.</Trans>
                ) : ask ? (
                  <Trans>Finish this or change it. Nothing runs until you send it.</Trans>
                ) : (
                  <Trans>Ask for anything here. Duct makes it from your own numbers and puts it on your canvas.</Trans>
                )}
              </p>
            </div>

            <form
              className="flex items-end gap-2 rounded-3xl border border-border bg-popover p-2.5 pl-5 shadow-lg transition-shadow focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <Textarea
                ref={box}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !isComposing(e)) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={3}
                autoFocus
                aria-label={title}
                placeholder={about ? t`Make the first line shorter.` : typed}
                className="min-h-24 resize-none border-0 bg-transparent px-0 pt-2 text-base! focus-visible:ring-0"
              />
              <Button type="submit" size="icon-lg" className="rounded-full pointer-coarse:size-11" disabled={!ready} aria-label={t`Start`} title={t`Start`}>
                <ArrowUp />
              </Button>
            </form>
          </div>

          {examples && (
            <ul className="relative mx-auto mt-8 flex w-full max-w-3xl gap-4 overflow-x-auto px-1 pb-2 pt-2 @2xl:justify-center @[70rem]:hidden">
              {EXAMPLES.map((example) => (
                <li key={example.art} className="w-28 shrink-0">
                  <Example example={example} onAsk={fill} className="block w-full" crop />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {past.length > 0 && (
        <section aria-label={t`Your canvases`} className="mx-auto w-full max-w-[74rem] px-4 pb-8 pt-5 @4xl:px-6">
          <div className="mb-3 flex items-baseline justify-between gap-4">
            <h3 className="text-base font-semibold"><Trans>Your canvases</Trans></h3>
            <Link href="/insights" className="text-sm text-muted-foreground hover:text-foreground"><Trans>See all</Trans></Link>
          </div>
          <ul className="grid grid-cols-2 gap-4 @4xl:grid-cols-4">
            {past.map((conv) => (
              <PastCanvas key={conv.id} conv={conv} kinds={art[conv.id] || []} onOpen={onOpen} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The pipes from the box to each example, drawn only where both are. */
function Ducts() {
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${DUCTS_BOX.w} ${DUCTS_BOX.h}`}
      className="pointer-events-none absolute left-1/2 top-0 hidden h-[31rem] w-[74rem] -translate-x-1/2 @[70rem]:block"
    >
      {EXAMPLES.filter((e) => e.duct).map(({ art, duct }) => (
        <g key={art} fill="none" stroke="var(--primary)" strokeLinecap="round">
          <path d={duct} strokeWidth="7" opacity=".26" />
          <path d={duct} strokeWidth="3.5" strokeDasharray="0 16" className="canvas-flow" />
        </g>
      ))}
    </svg>
  );
}

/** Something Duct could make, and the question that asks for it. */
function Example({ example, onAsk, className, style, crop = false }) {
  const { i18n } = useLingui();
  const name = i18n._(example.name);
  const question = i18n._(example.ask);
  // The small strip under the box is too small to read words: shapes there.
  const words = !crop && example.words && Object.fromEntries(Object.entries(example.words).map(([k, m]) => [k, i18n._(m)]));
  return (
    <button type="button" onClick={() => onAsk(question)} title={question} aria-label={`${name}: ${question}`} style={style} className={cn("canvas-example group/example text-left outline-none", className)}>
      <span className="mb-1.5 block truncate px-0.5 text-xs font-medium text-muted-foreground">{name}</span>
      <span
        className={cn(
          "block overflow-hidden rounded-xl shadow-lg ring-1 ring-foreground/10 transition-shadow group-hover/example:ring-2 group-hover/example:ring-primary group-focus-visible/example:ring-2 group-focus-visible/example:ring-primary",
          crop && cn("h-20 shadow-md", example.crop),
        )}
      >
        <CanvasArt kind={example.art} sample words={words} />
      </span>
    </button>
  );
}

function PastCanvas({ conv, kinds, onOpen }) {
  const { i18n, t } = useLingui();
  const status = tabStatus({ conversationId: conv.id }, { conversations: [conv] });
  const title = conv.title || t`Untitled session`;
  return (
    <li className="min-w-0">
      <button type="button" onClick={() => onOpen(conv)} className="group/past block w-full text-left outline-none">
        <span className="canvas-desk canvas-desk-small block overflow-hidden rounded-xl border border-border transition-colors group-hover/past:border-primary group-focus-visible/past:ring-2 group-focus-visible/past:ring-ring">
          <CanvasThumb kinds={kinds} className="block h-auto w-full" />
        </span>
        <span className="mt-2 block truncate px-0.5 text-sm font-semibold" title={title}>{title}</span>
        <span className="flex items-center gap-1.5 px-0.5 text-sm text-muted-foreground">
          {status === TabStatus.NEEDS_YOU ? (
            <>
              <span className="size-2 rounded-full bg-brand" aria-hidden="true" />
              <span className="font-medium text-foreground"><Trans>Needs you</Trans></span>
            </>
          ) : status === TabStatus.WORKING ? (
            <>
              <Spinner className="size-3" aria-hidden="true" />
              <Trans>Working</Trans>
            </>
          ) : (
            relativeTime(conv.last_active_at || conv.created_at, { locale: i18n.locale })
          )}
        </span>
      </button>
    </li>
  );
}
