"use client";

/**
 * The first tab of Your AI: what you have, then what Duct can do with it.
 *
 * Two lists and nothing to operate. The cards are the places AI comes from (a
 * plan, a key, a server), each with what it costs on its second line, because
 * "will this cost me" is asked before "which model". The rows are the five
 * things Duct does; each one is set up and names where it runs, or is not and
 * offers the one step that sets it up. A row with something to choose (a
 * model) opens its own view; the other two are answers. Model names and the
 * three modes are not on this screen: they are one click in.
 *
 * Every state here is `lib/yourAi.js` arranging the server's answers. This
 * file only draws them, so it has no opinion about what can run.
 */

import Link from "next/link";
import { ChevronRight, Circle, CircleCheck, Clock, Plus, Route, Wallet, Zap } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card, CardFooter, cardLinkClass } from "@/components/ui/card";
import { TileGrid } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import DeviceArt from "./DeviceArt";
import LocalSetup, { SetupKind } from "./LocalSetup";
import SourceMark from "./SourceMark";
import { LocalState, edgesToGet, readyEdgesModel, speechSetUp } from "@/lib/localModels";
import { isMac } from "@/lib/shell";
import { FIX_SIGN_IN, FIX_TURN_ON, sentenceList, sourceName } from "@/lib/yourAi";

// A link that reads as one inside a card or a row: the row's own colour, an
// underline in the field edge's grey. Above a card's stretched link.
const TEXT_LINK =
  "relative z-10 inline-flex min-h-9 items-center rounded-sm text-sm font-medium underline decoration-control underline-offset-[3px] outline-none hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/40";

/**
 * The first visit, with nothing set up: what this screen is for and the three
 * things worth knowing before choosing, in the app's first-run shape
 * (`content/ConnectorGate`: what it does, three benefits, then the ways in).
 * It goes the moment one thing is set up; the cards under it are the same
 * cards every other state shows.
 */
export function Welcome() {
  const benefits = [
    { icon: Zap, title: <Trans>Start with one</Trans>, text: <Trans>Each turns on different jobs. Add the others when you need them.</Trans> },
    { icon: Route, title: <Trans>Duct picks the model</Trans>, text: <Trans>For each job it uses one that does it well. You never have to choose.</Trans> },
    { icon: Wallet, title: <Trans>No bill from Duct</Trans>, text: <Trans>A plan you already pay for costs nothing more, and a key is pay as you go.</Trans> },
  ];
  return (
    <section aria-labelledby="your-ai-welcome" className="flex flex-col gap-5 rounded-xl border border-primary/20 bg-primary/5 p-6">
      <div>
        <h2 id="your-ai-welcome" className="text-lg font-semibold leading-snug tracking-tight">
          <Trans>Give Duct an AI to work with</Trans>
        </h2>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          <Trans>Duct has no AI of its own. It works with one you already have.</Trans>
        </p>
      </div>
      <ul className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
        {benefits.map(({ icon: Icon, title, text }, index) => (
          <li key={index} className="flex min-w-0 gap-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-brand" aria-hidden="true">
              <Icon className="size-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium">{title}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * This computer, as one more thing she has: free, and what it makes stays on
 * it. Not set up, it offers the one download that sets it up; while that runs
 * it shows how far along and how long is left; set up, it says what it does.
 * `model` is the shell's row for the transcript model (its name is not shown
 * here: the card is about the computer, and the model is one click in).
 */
/**
 * @param model   this computer's set-up for transcripts, as one row (`speechSetUp`).
 * @param cleaner the model that finds word edges is here too, so her cuts land between words.
 * @param edges   `{ model, left }` while that model is the one part still to get, else null.
 */
function ComputerCard({ device, model, cleaner = false, edges = null, lead, href, mayGoOnline = false, inUse = true, left = null, onSetUp, onStop }) {
  const { t } = useLingui();
  const mac = isMac();
  const ready = model.state === LocalState.READY;
  const downloading = model.state === LocalState.DOWNLOADING;
  return (
    <Card className="shadow-xs">
      <div className="flex min-w-0 items-center gap-3.5">
        <DeviceArt lit={ready} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-semibold leading-tight">{device?.name || (mac ? t`This Mac` : t`This computer`)}</h3>
          <p className="text-sm leading-snug">
            <Trans>Free</Trans>
          </p>
        </div>
      </div>
      <p className="text-sm leading-snug text-muted-foreground">
        {downloading ? (
          // What is arriving, said once: the numbers are under it, with the bar.
          <Trans>Getting ready to make transcripts.</Trans>
        ) : ready && !inUse ? (
          // She chose an online model for transcripts: nothing is promised about recordings she sends there.
          <Trans>Ready for transcripts. You’re using an online model instead.</Trans>
        ) : mayGoOnline ? (
          // She let transcripts go online when this computer cannot finish one, so "never" would be untrue.
          !ready ? (
            <Trans>Can make transcripts.</Trans>
          ) : cleaner ? (
            <Trans>Transcripts, and cuts that land between your words. A recording goes online only when this computer can’t finish it.</Trans>
          ) : (
            <Trans>Transcripts. A recording goes online only when this computer can’t finish it.</Trans>
          )
        ) : ready && cleaner ? (
          <Trans>Transcripts, and cuts that land between your words. Your recordings never leave it.</Trans>
        ) : ready ? (
          <Trans>Transcripts. Your recordings never leave it.</Trans>
        ) : (
          <Trans>Can make transcripts. Your recordings never leave it.</Trans>
        )}
      </p>
      <CardFooter className="flex-wrap gap-x-3 gap-y-1">
        {ready ? (
          <>
            {/* Her transcripts work here; what would put her cuts between words is one more download, said with why. */}
            {edges && (
              <LocalSetup className="w-full" kind={SetupKind.EDGES} note={<Trans>A cut can clip a word.</Trans>} model={edges.model} left={edges.left} onSetUp={onSetUp} onStop={onStop} />
            )}
            <Link href={href} scroll={false} className={TEXT_LINK}>
              <Trans>What runs here</Trans>
            </Link>
          </>
        ) : (
          <LocalSetup className="w-full" model={model} left={left} lead={lead} onSetUp={onSetUp} onStop={onStop} />
        )}
      </CardFooter>
    </Card>
  );
}

/**
 * @param local      the shell's `local_models` answer, or null: adds this computer's card.
 * @param localMayGoOnline  she let transcripts go online when this computer cannot finish one.
 * @param planHref   where "Continue with ChatGPT" leads, or "" when this app cannot offer it.
 * @param jobHref    (jobId) a job's own page.
 * @param leftOf     (modelId) seconds a download has left, or null.
 * @param onSetUp, onStop  (model) start or resume this computer's download, and stop it.
 */
export function SourceCards({ sources, jobs = [], loading, accountsHref, accountHref, usageHref, local = null, localMayGoOnline = false, planHref = "", jobHref, leftOf = () => null, onSetUp, onStop }) {
  const { i18n } = useLingui();
  const jobLabel = (id) => i18n._(jobs.find((job) => job.id === id).label);
  // What a key would add: the jobs nothing runs yet.
  const missing = jobs.filter((job) => !job.pending && !job.ready).map((job) => i18n._(job.label));
  const computer = local?.supported ? speechSetUp(local) : null;
  const computerOn = computer?.state === LocalState.READY;
  const more = computerOn ? edgesToGet(local) : null;
  // False once she chose an online model for transcripts: the card then makes
  // no promise about recordings she sends there.
  const transcripts = jobs.find((job) => job.id === "transcripts");
  const transcriptsHere = transcripts ? Boolean(transcripts.here) : true;
  // Nothing she has yet: the plan she may already pay for is the one step
  // that turns on thinking and writing, so it leads and is the one filled
  // button. With a plan in place setting the computer up is the next step.
  const first = !loading && sources.length === 0 && !computerOn;
  const offerPlan = first && Boolean(planHref);
  return (
    <TileGrid size="md">
      {loading && <Skeleton className="h-40 rounded-xl" />}
      {offerPlan && (
        <Card className="shadow-xs">
          <div className="flex min-w-0 items-center gap-3.5">
            <SourceMark providerId="openai" size="lg" />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-base font-semibold leading-tight">ChatGPT</h3>
              <p className="text-sm leading-snug">
                <Trans>Included in your plan</Trans>
              </p>
            </div>
          </div>
          <p className="text-sm leading-snug text-muted-foreground">
            <Trans>For thinking and writing. Works with the plan you already have.</Trans>
          </p>
          <CardFooter>
            <Button asChild>
              <Link href={planHref} scroll={false}>
                <Trans>Continue with ChatGPT</Trans>
              </Link>
            </Button>
          </CardFooter>
        </Card>
      )}
      {!loading &&
        sources.map((source) => (
          // The account is the subject of this card, so it is drawn at the
          // size of one: the first build was a 40px mark and three lines of
          // 14px text, which read as a table row with a border.
          <Card key={source.id} variant="interactive" className="shadow-xs">
            <div className="flex min-w-0 items-center gap-3.5">
              <SourceMark providerId={source.id} size="lg" />
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-base font-semibold leading-tight">
                  <Link href={accountHref(source.id)} scroll={false} data-card-link className={cardLinkClass}>
                    {source.name}
                  </Link>
                </h3>
                <p className="text-sm leading-snug">{i18n._(source.cost)}</p>
              </div>
            </div>
            <p className="line-clamp-2 text-sm leading-snug text-muted-foreground">
              {source.does.length ? source.does.map(jobLabel).join(" · ") : <Trans>Not in use yet</Trans>}
            </p>
            <CardFooter>
              <Link href={usageHref} scroll={false} className={TEXT_LINK}>
                <Trans>Usage</Trans>
              </Link>
            </CardFooter>
          </Card>
        ))}
      {!loading && computer && (
        <ComputerCard
          device={local.device}
          model={computer}
          cleaner={Boolean(readyEdgesModel(local))}
          edges={more ? { model: more, left: leftOf(more.id) } : null}
          lead={!first && !computerOn}
          href={jobHref?.("transcripts") || accountsHref}
          mayGoOnline={localMayGoOnline}
          inUse={transcriptsHere}
          left={leftOf(computer.id)}
          onSetUp={onSetUp}
          onStop={onStop}
        />
      )}
      {!loading && (
        <Card className="border-dashed bg-transparent">
          <div className="flex min-w-0 items-center gap-3.5">
            <SourceMark size="lg">
              <Plus className="size-6" strokeWidth={1.75} />
            </SourceMark>
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-base font-semibold leading-tight">
                {sources.length ? <Trans>Add another</Trans> : offerPlan ? <Trans>Add a key</Trans> : <Trans>Add your AI</Trans>}
              </h3>
              {/* With the plan offered on its own card, this one is the other way in. */}
              <p className="text-sm leading-snug">{offerPlan ? <Trans>Pay as you go</Trans> : <Trans>A plan or a key</Trans>}</p>
            </div>
          </div>
          {missing.length > 0 && (
            <p className="line-clamp-2 text-sm leading-snug text-muted-foreground">{missing.join(" · ")}</p>
          )}
          <CardFooter>
            {/* The page's one filled button: the plan's when it is offered,
                the computer's when that is the next step, else this one. */}
            <Button asChild variant={first && !offerPlan ? "default" : "outline"}>
              <Link href={accountsHref} scroll={false}>
                {sources.length || offerPlan ? <Trans>Add a key</Trans> : <Trans>Add your AI</Trans>}
              </Link>
            </Button>
          </CardFooter>
        </Card>
      )}
    </TileGrid>
  );
}

function JobRow({ job, providersById, hrefFor, fixHref, onTurnOn }) {
  const { t, i18n } = useLingui();
  const label = i18n._(job.label);
  const names = job.here ? (isMac() ? t`This Mac` : t`This computer`) : sentenceListOfSources(job, providersById, i18n.locale);
  // A job with models to look at opens whether or not it is set up: its page
  // is where she finds out what would make it work.
  const opens = job.opens && !job.pending;
  // Set up or not, as a mark and never colour alone: the right side says the
  // rest in words (where it runs, or the one step that sets it up).
  const Status = job.ready ? CircleCheck : Circle;

  return (
    <li className="relative flex min-h-16 flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 @md:px-6">
      {job.pending ? (
        <Skeleton className="size-[1.125rem] shrink-0 rounded-full" />
      ) : (
        <Status
          aria-hidden="true"
          className={job.ready ? "size-[1.125rem] shrink-0 text-success" : "size-[1.125rem] shrink-0 text-muted-foreground"}
          strokeWidth={1.75}
        />
      )}
      <div className="min-w-0 flex-[1_1_9rem]">
        {opens ? (
          <Link
            href={hrefFor(job.id)}
            scroll={false}
            className="text-sm font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/40"
          >
            {label}
          </Link>
        ) : (
          <p className="text-sm font-medium">{label}</p>
        )}
        {/* What the job is for, in her words. Which model runs it is one
            click in, on the job's own page. */}
        <p className="text-xs leading-snug text-muted-foreground">{i18n._(job.sub)}</p>
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-2 text-sm">
        {job.pending ? (
          <Skeleton className="h-4 w-24" />
        ) : job.ready ? (
          <>
            {job.here && (
              <SourceMark className="size-6 rounded-md [&_svg]:size-3.5">
                <DeviceArt small lit />
              </SourceMark>
            )}
            {job.providers.map((id) => (
              <SourceMark key={id} providerId={id} className="size-6 rounded-md [&_img]:size-4 [&_svg]:size-3.5" />
            ))}
            <span className="min-w-0 truncate text-muted-foreground">
              {job.whileOpen ? t`${names}, while Duct is open` : names}
            </span>
            {opens && <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
          </>
        ) : job.waiting ? (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground" role="status">
            <Clock aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
            <Trans>Getting ready</Trans>
          </span>
        ) : job.fix === FIX_TURN_ON ? (
          <button type="button" className={TEXT_LINK} onClick={() => onTurnOn(job.turnOn)}>
            {isMac() ? <Trans>Set up this Mac</Trans> : <Trans>Set up this computer</Trans>}
          </button>
        ) : (
          // A link, not a button: four of these can show at once, and the
          // page's one button is on the card above.
          <Link href={fixHref(job)} scroll={false} className={TEXT_LINK}>
            {job.fix === FIX_SIGN_IN ? <Trans>Connect ChatGPT</Trans> : <Trans>Add a key</Trans>}
          </Link>
        )}
      </div>
    </li>
  );
}

function sentenceListOfSources(job, providersById, locale) {
  const names = job.providers.map((id) => sourceName(providersById?.[id]) || id);
  // Names, not a sentence: keep each as written ("ChatGPT Go and Google Gemini").
  if (names.length < 2) return names[0] || "";
  return sentenceList(names, locale);
}

export function JobList({ jobs, providersById, hrefFor, fixHref, onTurnOn }) {
  return (
    <section aria-labelledby="your-ai-can" className="flex min-w-0 flex-col gap-4">
      <Card className="gap-0 p-0">
        <h2 id="your-ai-can" className="px-4 py-4 text-base font-semibold leading-tight @md:px-6">
          <Trans>What Duct can do</Trans>
        </h2>
        <ul className="divide-y divide-border border-t border-border">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} providersById={providersById} hrefFor={hrefFor} fixHref={fixHref} onTurnOn={onTurnOn} />
          ))}
        </ul>
      </Card>
      <p className="text-sm leading-snug text-muted-foreground">
        <Trans>Each AI can do different things. Duct only offers the ones that can do the job.</Trans>
      </p>
    </section>
  );
}
