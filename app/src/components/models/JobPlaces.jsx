"use client";

/**
 * A job opened from Your AI: where it runs, and on which model.
 *
 * The first build of this was a card per account ("which of my keys pays"),
 * with the model as a select inside the lit card. That answered the question
 * for someone with two keys and hid everything else: which models exist, what
 * each is for, what one costs, and that her own computer can do the job at
 * all. So the page is now two things, top to bottom.
 *
 * The cards are the places a job can run: this computer, and online. Each
 * shows the one model it would use. Pressing a card makes that place the one
 * in use and lists its models underneath, where she can search them, put them
 * in price order, and pick another; the pick shows in the card. A place that
 * is not set up is still a full card: what it would give her, and one button.
 *
 * Everything said about a model here is the catalogue's (`lib/jobModels.js`
 * says where each fact comes from). This file draws; it decides nothing about
 * what runs.
 */

import { useMemo, useState } from "react";
import { ArrowUpDown, Ban, Bird, Check, Clock, Minus, Search } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Button } from "@/components/ui/button";
import { Card, cardLinkClass } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import DeviceArt from "./DeviceArt";
import LocalSetup from "./LocalSetup";
import SourceMark from "./SourceMark";
import { DOWNLOAD_STOPPED, sentenceFor } from "./localCopy";
import { formatBytes, formatPrice } from "@/lib/format";
import {
  FIT_COPY,
  FIT_SLOW,
  FIT_TOO_BIG,
  LABEL_COPY,
  ORDER_PRICE,
  ORDER_SUGGESTED,
  PLACE_MAC,
  PRICE_BY_SIZE,
  PRICE_FREE,
  PRICE_FROM,
  canOrderByPrice,
  jobPlaces,
  listGroups,
} from "@/lib/jobModels";
import { LocalState } from "@/lib/localModels";
import { isMac } from "@/lib/shell";
import { cn } from "@/lib/utils";

// What each job's page says. The unit is the size of thing a person makes:
// one picture, a video of ten minutes.
const COPY = {
  transcripts: {
    group: msg`Where transcripts are made`,
    unit: msg`for a 10-minute video`,
    onlineNote: msg`Prices are for a 10-minute video.`,
    notSetUp: msg`Not set up for transcripts yet`,
    fine: msg`Only models that time every word are listed. ChatGPT and Claude can’t, so they are not here.`,
  },
  pictures: {
    group: msg`Where pictures are made`,
    unit: msg`a picture`,
    onlineNote: msg`Prices are for one picture. “By size” models charge by how big and detailed the picture is.`,
    notSetUp: msg`Not set up for pictures yet`,
    fine: msg`Only models that can make pictures are listed. A ChatGPT plan can’t make them in Duct. What each model can do, and its price, is read from its maker’s public listing.`,
  },
  video: {
    group: msg`Where video is made`,
    unit: msg`a clip`,
    onlineNote: null,
    notSetUp: msg`Not set up for video yet`,
    fine: msg`Only models that can make video are listed. A ChatGPT plan can’t make it in Duct.`,
  },
};

// "This Mac" where it is one; the same card on any other computer.
const THIS_COMPUTER = { mac: msg`This Mac`, other: msg`This computer` };
const ON_THIS_COMPUTER = { mac: msg`On this Mac`, other: msg`On this computer` };
const MODELS_HERE = { mac: msg`Models for this Mac`, other: msg`Models for this computer` };

/** The radio's mark: a ring, filled when this is the one in use. */
function RadioDot({ checked }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border", checked ? "border-primary" : "border-control")}
    >
      {checked && <span className="size-2.5 rounded-full bg-primary" />}
    </span>
  );
}

/** A label worked out from the model's facts, as a quiet chip. */
function LabelChip({ label, className }) {
  const { i18n } = useLingui();
  if (!label) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium leading-tight whitespace-nowrap",
        label === "retired" ? "border-border bg-card text-muted-foreground" : "border-border bg-muted text-foreground",
        className
      )}
    >
      {i18n._(LABEL_COPY[label])}
    </span>
  );
}

/**
 * Open, wherever a model is named in a list: its files are public, so anyone
 * can run it and no company can withdraw it. A bird, free to go anywhere; a
 * padlock would be about security.
 */
function OpenChip() {
  const { t } = useLingui();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="relative z-10 inline-flex min-h-6 items-center gap-1 rounded-full bg-card px-2 py-0.5 text-xs font-medium leading-tight whitespace-nowrap inset-ring inset-ring-control outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
        >
          <Bird aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          <Trans>Open model</Trans>
        </span>
      </TooltipTrigger>
      <TooltipContent>{t`Its files are public. Anyone can run it, and no company can switch it off.`}</TooltipContent>
    </Tooltip>
  );
}

/** Three birds in flight: the open card's own mark, drawn once here. */
function Flock() {
  return (
    <svg viewBox="0 0 72 36" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="h-9 w-[4.5rem] shrink-0 text-brand">
      <path d="M3 17 C9 13 15 15 18 25 C21 15 27 13 33 17" />
      <path d="M38 10 C42 7.5 46 9 48 16 C50 9 54 7.5 58 10" />
      <path d="M59 3.5 C61.5 2 64 3 65 7.5 C66 3 68.5 2 71 3.5" />
    </svg>
  );
}

/**
 * On a card, open is not a chip: it is the card's base, a warm band, so the
 * open card is the one that stands out. `many` is a place whose models are
 * all open and none is picked yet.
 */
function OpenBand({ many }) {
  return (
    <div className="-mx-6 -mb-6 mt-auto flex items-center gap-3 rounded-b-xl border-t border-primary/20 bg-primary/5 px-6 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-tight">{many ? <Trans>Open models</Trans> : <Trans>Open model</Trans>}</p>
        <p className="text-xs leading-snug text-muted-foreground">
          {many ? <Trans>Public files. Nobody can switch them off.</Trans> : <Trans>Public files. Nobody can switch it off.</Trans>}
        </p>
      </div>
      <Flock />
    </div>
  );
}

const FIT_ICON = { well: Check, [FIT_SLOW]: Clock, [FIT_TOO_BIG]: Ban };
const FIT_BAR = {
  well: "bg-success",
  [FIT_SLOW]: "bg-warning",
  // Too big is hatched, not only red: colour is never the one sign.
  [FIT_TOO_BIG]: "bg-[repeating-linear-gradient(135deg,var(--muted-foreground)_0_3px,transparent_3px_6px)]",
};

/**
 * Whether a model will run on this computer: the verdict in words over a bar
 * of how much of its memory the model needs. The two numbers are a hover
 * away, and in the name a screen reader hears.
 */
function FitMeter({ fit }) {
  const { t, i18n } = useLingui();
  if (!fit) return null;
  const Icon = FIT_ICON[fit.verdict] || Check;
  const verdict = i18n._(FIT_COPY[fit.verdict]);
  const needs = formatBytes(fit.bytes, { locale: i18n.locale });
  const memory = formatBytes(fit.memoryBytes, { locale: i18n.locale, memory: true });
  const detail = isMac() ? t`Needs ${needs} of this Mac’s ${memory} of memory` : t`Needs ${needs} of this computer’s ${memory} of memory`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} role="img" aria-label={`${verdict}. ${detail}`} className="relative z-10 flex min-w-0 flex-col gap-1.5 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40">
          <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
            <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", fit.verdict === "well" ? "text-success" : fit.verdict === FIT_SLOW ? "text-warning" : "text-muted-foreground")} strokeWidth={2} />
            {verdict}
          </span>
          <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
            <span className={cn("block h-full rounded-full", FIT_BAR[fit.verdict])} style={{ width: `${Math.max(4, Math.round(fit.share * 100))}%` }} />
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}

function usePriceText() {
  const { t, i18n } = useLingui();
  return (price) => {
    if (!price?.kind) return "";
    if (price.kind === PRICE_FREE) return t`Free`;
    if (price.kind === PRICE_BY_SIZE) return t`By size`;
    const amount = formatPrice(price.usd, { locale: i18n.locale });
    return price.kind === PRICE_FROM ? t`From ${amount}` : amount;
  };
}

function Points({ points }) {
  const { i18n } = useLingui();
  if (!points.length) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {points.map((entry, index) => {
        const Icon = entry.ok ? Check : Minus;
        return (
          <li key={index} className="flex items-start gap-2 text-sm leading-snug">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
            <span>{typeof entry.text === "string" ? entry.text : i18n._(entry.text)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * One place a job can run, standing for the model it would use there.
 *
 * `place.model` is that model when the place can run today. Without one the
 * card is an invitation: the model Duct would reach for (`place.offer`), what
 * it gives her, and the one step that sets it up.
 */
function PlaceCard({ jobId, place, inUse, looking, onUse, onLook, onAddKey, left = null, onSetUp, onStop }) {
  const { t, i18n } = useLingui();
  const priceText = usePriceText();
  const copy = COPY[jobId];
  const here = place.id === PLACE_MAC;
  const kind = isMac() ? "mac" : "other";
  const model = place.model;
  const shown = model || place.offer;
  const price = shown ? priceText(shown.price) : "";
  // By size is the whole answer; a number is a number of something.
  const unit = shown && shown.price.usd > 0 ? i18n._(copy.unit) : shown?.price.kind === PRICE_BY_SIZE ? t`a bigger picture costs more` : "";
  const name = here && !model ? i18n._(THIS_COMPUTER[kind]) : shown.name;
  const gettingReady = here && !model && shown.state === LocalState.DOWNLOADING;
  const where = here ? (model ? i18n._(ON_THIS_COMPUTER[kind]) : gettingReady ? t`Getting ready` : i18n._(copy.notSetUp)) : model ? t`Online, on your key` : t`Online, needs a key`;

  return (
    <Card
      variant={model && !inUse ? "interactive" : "default"}
      className={cn(inUse && "border-primary shadow-xs ring-3 ring-primary/10", !inUse && looking && "border-control")}
    >
      {shown.label && (
        <span className="absolute -top-2.5 left-5 flex items-center gap-1.5">
          <LabelChip label={shown.label} />
        </span>
      )}
      <div className="flex min-w-0 items-center gap-3.5">
        {here ? <DeviceArt lit={Boolean(model)} /> : <SourceMark providerId={shown.mark} size="lg" />}
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-tight">
            {model ? (
              <button type="button" role="radio" aria-checked={inUse} data-card-link className={cn("text-left", cardLinkClass)} onClick={onUse}>
                {name}
              </button>
            ) : (
              name
            )}
          </h3>
          <p className="text-sm leading-snug text-muted-foreground">{where}</p>
        </div>
        {model && <RadioDot checked={inUse} />}
      </div>
      {price && (
        <p className="text-2xl font-semibold leading-tight tracking-tight tabular-nums">
          {price} {unit && <small className="text-sm font-normal tracking-normal text-muted-foreground">{unit}</small>}
        </p>
      )}
      <Points points={shown.points} />
      {!model && (
        <div className="relative z-10 flex flex-wrap items-center gap-x-3 gap-y-1">
          {here ? (
            // The press starts the download here, on the card she pressed, and
            // shows it running. It also shows this place's list, where the
            // same download can be stopped.
            <LocalSetup
              className="w-full"
              model={shown}
              left={left}
              onSetUp={(model) => {
                onLook();
                onSetUp(model);
              }}
              onStop={onStop}
            />
          ) : (
            <Button type="button" onClick={() => onAddKey(shown.provider)}>
              <Trans>Add a key</Trans>
            </Button>
          )}
        </div>
      )}
      {(model ? model.open : place.allOpen) && <OpenBand many={!model} />}
    </Card>
  );
}

/** What a model on this computer is doing, or the button that changes it. */
function LocalAction({ model, onSetUp, onStop, onRemove }) {
  const { t, i18n } = useLingui();
  if (model.state === LocalState.DOWNLOADING) {
    const name = model.name;
    const done = formatBytes(model.doneBytes, { locale: i18n.locale });
    const total = formatBytes(model.bytes, { locale: i18n.locale });
    return (
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="min-w-32 flex-1">
          <Progress value={model.bytes ? Math.round((model.doneBytes / model.bytes) * 100) : 0} aria-label={t`Downloading ${name}`} />
          <p className="mt-1 text-xs text-muted-foreground tabular-nums" role="status">
            <Trans>
              {done} of {total}
            </Trans>
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => onStop(model)}>
          <Trans>Stop</Trans>
        </Button>
      </div>
    );
  }
  if (model.ready) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => onRemove(model.id)}>
        <Trans>Remove</Trans>
      </Button>
    );
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={() => onSetUp(model)} disabled={model.fit?.verdict === FIT_TOO_BIG}>
      {model.doneBytes > 0 ? <Trans>Resume</Trans> : <Trans>Download</Trans>}
    </Button>
  );
}

function ModelRow({ model, picked, canPick, onPick, onAddKey, lineOf, local }) {
  const { t, i18n } = useLingui();
  const priceText = usePriceText();
  const here = model.place === PLACE_MAC;
  const price = here ? "" : priceText(model.price);
  const line = lineOf(model);
  const name = model.name;
  return (
    <div
      className={cn(
        // The name keeps a width worth reading; what follows it wraps under
        // when the list is narrow or the text is large, so nothing is crushed.
        "relative flex min-h-16 flex-wrap items-center gap-x-3.5 gap-y-2 px-4 py-3 @md:px-6",
        // On a wide list of models for this computer the fit bars line up in
        // a column of their own, whatever button each row ends with.
        here && "@2xl:grid @2xl:grid-cols-[auto_minmax(0,1fr)_9rem_auto]"
      )}
    >
      <span className="flex shrink-0 items-center gap-3">
        {canPick && <RadioDot checked={picked} />}
        <SourceMark providerId={here ? undefined : model.mark} className="size-8 rounded-md [&_img]:size-5 [&_svg]:size-4">
          {here ? <DeviceArt small lit={model.ready} /> : undefined}
        </SourceMark>
      </span>
      <div className="min-w-0 flex-[1_1_11rem]">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
          {canPick ? (
            <button
              type="button"
              role="radio"
              aria-checked={picked}
              className="text-left outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-3 focus-visible:after:ring-ring/40"
              onClick={() => onPick(model)}
            >
              {model.name}
            </button>
          ) : (
            <span>{model.name}</span>
          )}
          <LabelChip label={model.label} />
          {model.open && <OpenChip />}
        </p>
        {line && <p className="text-xs leading-snug text-muted-foreground">{line}</p>}
        {here && model.state === LocalState.FAILED && (
          <p className="mt-1 text-xs text-destructive" role="alert">
            {i18n._(sentenceFor(DOWNLOAD_STOPPED, model.error))}
          </p>
        )}
      </div>
      {here && model.state !== LocalState.DOWNLOADING && (
        <div className="min-w-0 flex-[1_1_9rem] @2xl:col-start-3">
          <FitMeter fit={model.fit} />
        </div>
      )}
      <div className={cn("relative z-10 ml-auto flex min-w-0 items-center justify-end gap-3", here && model.state === LocalState.DOWNLOADING && "flex-[1_1_12rem] @2xl:col-span-2 @2xl:col-start-3", here && model.state !== LocalState.DOWNLOADING && "@2xl:col-start-4")}>
        {price && <span className="text-sm text-muted-foreground tabular-nums whitespace-nowrap">{price}</span>}
        {here ? (
          <LocalAction model={model} {...local} />
        ) : (
          model.needs === "key" && (
            <Button type="button" variant="outline" size="sm" onClick={() => onAddKey(model.provider)} aria-label={t`Add a key for ${name}`}>
              <Trans>Add a key</Trans>
            </Button>
          )
        )}
      </div>
    </div>
  );
}

/** Who made a model and under which licence, as the licence asks to be told. */
function Credit({ model }) {
  const name = model.name;
  const maker = model.maker;
  const licence = model.licence.toUpperCase();
  return (
    <p className="mt-1 text-xs">
      <Trans>
        {name} is by {maker}, shared under the {licence} licence.
      </Trans>
    </p>
  );
}

const GROUP_TITLE = {
  ready: msg`Ready to use`,
  key: msg`Needs a key`,
  download: msg`Needs a download`,
};

function ModelList({ jobId, place, pickedId, device, mayGoOnline = false, onPick, onAddKey, local }) {
  const { t, i18n } = useLingui();
  const [query, setQuery] = useState("");
  const [order, setOrder] = useState(ORDER_SUGGESTED);
  const here = place.id === PLACE_MAC;
  const kind = isMac() ? "mac" : "other";
  const lineOf = (model) => model.line.map((part) => (typeof part === "string" ? part : i18n._(part))).concat(here && model.bytes ? [formatBytes(model.bytes, { locale: i18n.locale })] : []).join(" · ");
  const groups = useMemo(
    () => listGroups(place.models, { query, order, textOf: (model) => `${model.name} ${model.providerName} ${lineOf(model)}` }),
    // `lineOf` reads the locale, which is fixed for the life of this list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [place.models, query, order]
  );
  const sortable = !here && canOrderByPrice(place.models);
  const note = here ? null : COPY[jobId].onlineNote;
  // More than a handful is where a search earns its place; a list of one or
  // two with a search box over it reads as broken.
  const searchable = place.models.length > 3;
  const memory = device ? formatBytes(device.memoryBytes, { locale: i18n.locale, memory: true }) : "";
  const free = device ? formatBytes(device.freeBytes, { locale: i18n.locale }) : "";
  const spec = device ? [device.chip, t`${memory} memory`, t`${free} free on disk`].filter(Boolean).join(" · ") : "";

  return (
    <Card className="gap-0 p-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 @md:px-6">
        <div className="min-w-0">
          <h2 id="job-models" className="text-base font-semibold leading-tight">
            {here ? i18n._(MODELS_HERE[kind]) : <Trans>Online models</Trans>}
          </h2>
          {here && spec && <p className="mt-0.5 text-sm text-muted-foreground">{spec}</p>}
        </div>
        {(sortable || searchable) && (
          <div className="flex min-w-0 flex-[1_1_16rem] flex-wrap items-center justify-end gap-2">
            {sortable && (
              // One quiet switch, not a pair of pills: it is a second-order
              // control beside the search.
              <button
                type="button"
                aria-pressed={order === ORDER_PRICE}
                onClick={() => setOrder(order === ORDER_PRICE ? ORDER_SUGGESTED : ORDER_PRICE)}
                className={cn(
                  "inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/40",
                  order === ORDER_PRICE ? "bg-primary/10 font-medium text-brand" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <ArrowUpDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                <Trans>Cheapest first</Trans>
              </button>
            )}
            {searchable && (
              <label className="flex min-h-10 min-w-40 flex-[0_1_14rem] items-center gap-2 rounded-lg border border-control bg-background px-3 focus-within:ring-3 focus-within:ring-ring/40">
                <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label={t`Search models`}
                  placeholder={t`Search models`}
                  className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
                />
              </label>
            )}
          </div>
        )}
      </div>
      {groups.map((group) => (
        <section key={group.id} aria-label={i18n._(GROUP_TITLE[group.id === "ready" ? "ready" : here ? "download" : "key"])}>
          <h3 className="border-t border-border px-4 pt-2.5 pb-1.5 text-xs font-medium text-muted-foreground @md:px-6">
            {i18n._(GROUP_TITLE[group.id === "ready" ? "ready" : here ? "download" : "key"])}
          </h3>
          <div role="radiogroup" aria-labelledby="job-models">
            {group.models.map((model) => (
              <ModelRow
                key={model.id}
                model={model}
                picked={model.id === pickedId}
                canPick={Boolean(onPick) && model.ready && place.models.filter((entry) => entry.ready).length > 1}
                onPick={onPick}
                onAddKey={onAddKey}
                lineOf={lineOf}
                local={local}
              />
            ))}
          </div>
        </section>
      ))}
      {!groups.length && (
        <p className="border-t border-border px-4 py-4 text-sm text-muted-foreground @md:px-6" role="status">
          <Trans>No model matches “{query}”.</Trans>
        </p>
      )}
      {groups.length > 0 && (note || here) && (
        <div className="border-t border-border px-4 py-3 text-sm leading-snug text-muted-foreground @md:px-6">
          {/* The promise is made only while it is true: with the switch below on, a recording can go online. */}
          <p>
            {!here ? (
              i18n._(note)
            ) : mayGoOnline ? (
              <Trans>Free. A recording goes online only when this computer can’t finish it.</Trans>
            ) : (
              <Trans>Free. The recording stays on this computer; only its transcript is saved to your Duct account.</Trans>
            )}
          </p>
          {/* An open licence asks for its maker to be named where the work is used. */}
          {here &&
            place.models.filter((model) => model.maker && model.licence).map((model) => <Credit key={model.id} model={model} />)}
        </div>
      )}
    </Card>
  );
}

/**
 * @param jobId          "transcripts" | "pictures" | "video"
 * @param catalogue      `/models/catalogue`, or null while it loads
 * @param providersById  `/providers/status` rows by id
 * @param status         `{ images, videos, speech }` from `/providers/status`, or null while it loads
 * @param pick           the saved online model for this job, or ""
 * @param local          the shell's `local_models` answer, or null
 * @param use            the place chosen for this job on this computer, or ""
 * @param fallback       whether the job may go online when this computer cannot do it right now; off until she turns it on
 * @param onPick         (modelId) the online model to use; null where the job has no saved pick
 * @param onUse          (placeId) the place to use on this computer
 * @param onFallback     (boolean)
 * @param onAddKey       (providerId)
 * @param leftOf         (modelId) seconds a download has left, or null
 * @param onSetUp, onStop  (model) start or resume a download on this computer, and stop it
 * @param onRemove       (modelId) delete a model from this computer
 */
export default function JobPlaces({ jobId, catalogue, providersById, status, pick = "", local = null, use = "", fallback = false, leftOf = () => null, onPick, onUse, onFallback, onAddKey, onSetUp, onStop, onRemove }) {
  const { t, i18n } = useLingui();
  const priceText = usePriceText();
  const [looking, setLooking] = useState("");
  const { places, inUse } = useMemo(() => jobPlaces({ jobId, catalogue, providersById, status, pick, local, use, fallback }), [jobId, catalogue, providersById, status, pick, local, use, fallback]);

  if (!catalogue || !status) {
    return (
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-4 @2xl:max-w-[46rem] @2xl:grid-cols-2">
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-56 rounded-xl" />
        </div>
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }

  const copy = COPY[jobId];
  const tab = places.find((place) => place.id === looking) || places.find((place) => place.id === inUse) || places[0];
  if (!tab) return null;
  const online = places.find((place) => place.id !== PLACE_MAC);
  const backup = online?.model;
  // Offered only where there is something to fall back to, and only while
  // this computer is the one she chose: also while a key is standing in for
  // it, or the switch that sent the job online could not be switched off.
  const showFallback = (inUse === PLACE_MAC || use === PLACE_MAC) && backup;
  const backupPrice = backup ? [priceText(backup.price), backup.price.usd > 0 ? i18n._(copy.unit) : ""].filter(Boolean).join(" ") : "";
  const backupName = backup?.name;

  return (
    <div className="flex flex-col gap-6">
      <div role="radiogroup" aria-label={i18n._(copy.group)} className="grid grid-cols-1 gap-4 pt-2.5 @2xl:max-w-[46rem] @2xl:grid-cols-2">
        {places.map((place) => (
          <PlaceCard
            key={place.id}
            jobId={jobId}
            place={place}
            inUse={place.id === inUse}
            looking={place.id === tab.id}
            onUse={() => {
              setLooking(place.id);
              onUse(place.id);
            }}
            onLook={() => setLooking(place.id)}
            onAddKey={onAddKey}
            left={place.offer ? leftOf(place.offer.id) : null}
            onSetUp={onSetUp}
            onStop={onStop}
          />
        ))}
      </div>
      <div className="@2xl:max-w-[46rem]">
        <ModelList
          key={tab.id}
          jobId={jobId}
          place={tab}
          pickedId={tab.model?.id}
          device={local?.device}
          mayGoOnline={Boolean(fallback && online?.model)}
          onPick={tab.id === PLACE_MAC || !onPick ? null : (model) => onPick(model.id)}
          onAddKey={onAddKey}
          local={{ onSetUp, onStop, onRemove }}
        />
      </div>
      <p className="max-w-[46rem] text-sm leading-snug text-muted-foreground">{i18n._(copy.fine)}</p>
      {showFallback && (
        <Card size="sm" className="max-w-[46rem] flex-row items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {isMac() ? <Trans>If this Mac can’t do it, use {backupName}</Trans> : <Trans>If this computer can’t do it, use {backupName}</Trans>}
            </p>
            {/* What going online would cost, so the switch is a choice with its price on it. */}
            {backupPrice && <p className="text-xs leading-snug text-muted-foreground">{backupPrice}</p>}
          </div>
          <Switch checked={fallback} onCheckedChange={onFallback} aria-label={isMac() ? t`If this Mac can’t do it, use ${backupName}` : t`If this computer can’t do it, use ${backupName}`} />
        </Card>
      )}
    </div>
  );
}
