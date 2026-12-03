"use client";

// The top of the Toolbox: the ways in that are not a tile in the catalogue,
// an MCP server for any tool and a folder on this computer (issue #603).
//
// With nothing connected it is the page's welcome, so it is a carousel of the
// two, each with its own picture: the first thing someone sees is what Duct
// can reach, not a form. It never turns on its own (a hero that moves while
// someone reads loses them, and people rarely click past a first slide that
// rotates away), the next slide shows at the edge so it reads as more, and
// arrows and dots move it. Once anything is connected it is one card with
// both ways side by side, so the page has one hero and the person's own tools
// come straight after it.

import { useState } from "react";
import { ChartColumn, ChevronLeft, ChevronRight, Clapperboard, Download, FileText, FolderPlus, Presentation, Sheet, Video } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DESKTOP_DOWNLOAD_URL } from "@/lib/shell";
import { cn } from "@/lib/utils";
import BringAnyTool, { Channels, Ground } from "./BringAnyTool";

/**
 * @param anyConnected  Whether the person has connected anything yet.
 * @param onAddServer   Opens the add-an-MCP-server dialog.
 * @param onSearch      (name) => searches the catalogue, for the hero's tool tiles.
 * @param folders       `useFolderGrants()`: `supported` in the desktop app.
 * @param onAddFolder   Opens the system folder dialog.
 */
export default function ToolboxHero({ anyConnected, onAddServer, onSearch, folders, onAddFolder }) {
  const desktop = Boolean(folders?.supported);
  if (anyConnected) {
    return (
      <BringAnyTool
        onAdd={onAddServer}
        onSearch={onSearch}
        alsoFolder={<FolderWay desktop={desktop} onAdd={onAddFolder} />}
      />
    );
  }
  return (
    <HeroCarousel
      slides={[
        { id: "tool", title: <Trans>Bring any tool</Trans>, body: <BringAnyTool onAdd={onAddServer} onSearch={onSearch} /> },
        { id: "folder", title: <Trans>Work in a folder</Trans>, body: <FolderCard desktop={desktop} onAdd={onAddFolder} /> },
      ]}
    />
  );
}

/** The folder way in, as words and one button: beside Bring any tool in the
 *  combined hero, and the left half of the folder slide. */
export function FolderWay({ desktop, onAdd }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-start justify-center gap-4 p-6">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-semibold">
          <Trans>Work in a folder</Trans>
        </h3>
        <p className="max-w-(--measure) text-pretty text-sm leading-relaxed text-muted-foreground">
          {desktop ? (
            <Trans>
              Your exports, decks and recordings live in folders. Duct reads them on this computer and saves what it
              makes beside them. Nothing uploads.
            </Trans>
          ) : (
            <Trans>
              Duct can read and save files in a folder on your computer. A browser cannot reach your folders, so this
              needs the desktop app.
            </Trans>
          )}
        </p>
      </div>
      {desktop ? (
        <Button variant="outline" onClick={onAdd}>
          <FolderPlus aria-hidden="true" />
          <Trans>Add a folder</Trans>
        </Button>
      ) : (
        <Button variant="outline" asChild>
          <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
            <Download aria-hidden="true" />
            <Trans>Get Duct for desktop</Trans>
          </a>
        </Button>
      )}
    </div>
  );
}

// What comes in from a folder and what Duct leaves beside it. Kinds of file,
// not file names: the picture says what a folder is for, not whose it is.
const FILES_IN = ["exports", "decks", "recordings"];
const FILES_OUT = ["charts", "briefs", "clips"];

/** The folder slide: the same stones and water as Bring any tool, with files
 *  running into Duct and its work running back out beside them. */
function FolderCard({ desktop, onAdd }) {
  const { t } = useLingui();
  const label = {
    exports: t`Exports`,
    decks: t`Decks`,
    recordings: t`Recordings`,
    charts: t`Charts`,
    briefs: t`Briefs`,
    clips: t`Clips`,
  };
  const icon = { exports: Sheet, decks: Presentation, recordings: Video, charts: ChartColumn, briefs: FileText, clips: Clapperboard };
  const stone = (key) => {
    const Icon = icon[key];
    return (
      <span key={key} className="bring-tile bring-tile-still inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-medium">
        <span className="bring-stone">
          <Icon aria-hidden="true" className="size-4" />
        </span>
        {label[key]}
      </span>
    );
  };
  return (
    <Card variant="hero" className="bring-any-tool @container h-full gap-0 overflow-hidden p-0">
      <div className="flex h-full flex-col @2xl:flex-row">
        <FolderWay desktop={desktop} onAdd={onAdd} />
        <div className="bring-floor">
          <Ground />
          <div className="bring-map" aria-hidden="true">
            <div className="bring-tools">{FILES_IN.map(stone)}</div>
            <Channels tools={FILES_IN} lit={null} />
            <span className="bring-hub">
              <img src="/icons/icon.svg" alt="" width="48" height="48" decoding="async" />
            </span>
            <Channels tools={FILES_OUT} lit={null} flip />
            <div className="bring-tools">{FILES_OUT.map(stone)}</div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/**
 * Slides side by side on a track that moves by transform, the next one
 * showing at the edge. Arrows and dots only: no timer, no swipe library, no
 * hidden scrollbar. Reduced motion jumps instead of sliding (connections.css).
 */
function HeroCarousel({ slides }) {
  const { t } = useLingui();
  const [index, setIndex] = useState(0);
  const last = slides.length - 1;
  const go = (i) => setIndex(Math.max(0, Math.min(last, i)));
  return (
    <section aria-roledescription={t`carousel`} aria-label={t`Ways to start`} className="flex min-w-0 flex-col gap-3">
      <div className="hero-carousel">
        <div className="hero-carousel-track" style={{ "--hero-index": index }}>
          {slides.map((slide, i) => (
            <div
              key={slide.id}
              role="group"
              aria-roledescription={t`slide`}
              aria-label={t`${i + 1} of ${slides.length}`}
              aria-hidden={i === index ? undefined : "true"}
              inert={i === index ? undefined : true}
              className="hero-carousel-slide"
            >
              {slide.body}
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {slides.map((slide, i) => (
            <button
              key={slide.id}
              type="button"
              onClick={() => go(i)}
              aria-current={i === index ? "true" : undefined}
              aria-label={t`Show slide ${i + 1}`}
              className={cn("hero-carousel-dot", i === index && "is-current")}
            />
          ))}
          <span className="ml-1.5 truncate text-xs text-muted-foreground">{slides[index].title}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="outline" size="icon-sm" className="rounded-full" onClick={() => go(index - 1)} disabled={index === 0} aria-label={t`Previous`}>
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="outline" size="icon-sm" className="rounded-full" onClick={() => go(index + 1)} disabled={index === last} aria-label={t`Next`}>
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  );
}
