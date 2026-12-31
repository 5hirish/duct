"use client";

/**
 * One app under Apps (#915), as a card: a look inside it, then its mark, its
 * name, Pin, one line about it, and who can open it.
 *
 * The look inside is the app itself, drawn small by the same view the canvas
 * frames it with (`RunThumbnail`), which draws every row with no host: an
 * app's calls are refused there, as on a public share link, and it shows its
 * resting state. The row is read only once the card is near the screen.
 *
 * The whole card opens the app: the name is the link and stretches over it
 * (`cardLinkClass`), so there is one tab stop with a readable name. Pin sits
 * above that link and is the second.
 *
 * An app's name and its one line are whatever the person or the agent wrote,
 * so both are clamped to two lines, and the line keeps the height of two when
 * it is shorter or missing: every card in a row is the same shape and their
 * last lines share a baseline.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock, Users } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { RunThumbnail } from "@/components/artifacts/ArtifactCards";
import { Card, CardDescription, CardFooter, CardTitle, cardLinkClass } from "@/components/ui/card";
import { ClampTooltipContent, clampClass } from "@/components/ui/clamp-text";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { useNearViewport } from "@/hooks/useNearViewport";
import { AppAccess, AppSource, appHref, appIcon, whoCanOpen } from "@/lib/appPins";
import { isOwn } from "@/lib/ownVersion";
import { getArtifact } from "@/lib/artifactsApi";
import { cn } from "@/lib/utils";
import PinToggle from "./PinToggle";

// The card is the one card (ui/card) with the look inside running to its
// edges, as a document's card is (ArtifactCards' TILE).
const TILE = "gap-0 overflow-hidden p-0 shadow-sm";
// The look inside: wider than tall, since an app opens on its top, and the
// app sits on it as a sheet with the desk showing around three sides.
const PEEK = "aspect-[16/9] w-full overflow-hidden border-b border-border/60 bg-muted/60 px-5 pt-4";
const SHEET = "h-full w-full rounded-t-lg border border-b-0 border-border/60 shadow-sm";
// How small the app is drawn. A document's thumbnail is 0.4, which lays an
// app out at a laptop's width and leaves its first line 10px tall; at 0.6 it
// is laid out near a tablet's width, and its headline can be read.
const PEEK_SCALE = 0.6;

const ACCESS = {
  [AppAccess.ONLY_YOU]: { icon: Lock, label: msg`Only you` },
  [AppAccess.PROJECT]: { icon: Users, label: msg`Everyone in this project` },
};

/** An app's mark: its icon on a tile, recognised before its name is read. */
export function AppMark({ icon, className }) {
  const Icon = appIcon(icon);
  return (
    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-muted/60", className)} aria-hidden="true">
      <Icon className="size-4" />
    </span>
  );
}

/**
 * Who can open an app, who made it when that was Duct, whether what the
 * person sees is their own version of it, and its version, as one line of
 * small print. `members` is the project's head count.
 */
export function AppAccessLine({ app, members, className }) {
  const { i18n } = useLingui();
  // Her own version in the app's place (#982): what she sees is hers alone,
  // and the line says so wherever the app is named.
  const own = isOwn(app);
  const access = ACCESS[own ? AppAccess.ONLY_YOU : whoCanOpen(members)];
  const Icon = access.icon;
  // A version number reads the same in every language, as on a document's card.
  const version = app.version > 0 ? `v${app.version}` : "";
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground", className)}>
      <span className="flex items-center gap-1.5">
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        {i18n._(access.label)}
      </span>
      {app.source === AppSource.DUCT && <Detail>{own ? <Trans>made by Duct, changed for you</Trans> : <Trans>made by Duct</Trans>}</Detail>}
      {app.source !== AppSource.DUCT && own && <Detail><Trans>changed for you</Trans></Detail>}
      {version && <Detail>{version}</Detail>}
    </span>
  );
}

function Detail({ children }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true">·</span>
      <span>{children}</span>
    </span>
  );
}

/**
 * @param app      One listed app (`appsFrom` in lib/appPins.js).
 * @param pinned   Whether the caller has it in their sidebar.
 * @param full     The caller's pins are at the cap.
 * @param members  How many people are in the project.
 * @param loadRow  Reads the app's stored row; a prop so /preview hands in a fixture.
 */
export default function AppCard({ app, pinned = false, full = false, members = 0, onTogglePin, loadRow = getArtifact }) {
  const { t } = useLingui();
  const [cardRef, near] = useNearViewport();
  const [row, setRow] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRow(null);
    setFailed(!app.artifact_id);
    if (!near || !app.artifact_id) return undefined;
    loadRow(app.artifact_id)
      .then((stored) => { if (!cancelled) setRow(stored); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [app.artifact_id, loadRow, near]);

  const title = app.title || t`Untitled app`;
  const link = (
    <Link href={appHref(app.app_id)} data-card-link className={cardLinkClass} title={title}>
      {/* On a span: the link is inline, and a clamp needs a box. */}
      <span className={clampClass(2)}>{title}</span>
    </Link>
  );

  return (
    <Card ref={cardRef} variant="interactive" className={TILE}>
      <div className={PEEK}>
        {row ? (
          <RunThumbnail row={row} className={SHEET} scale={PEEK_SCALE} />
        ) : failed ? (
          <div className="flex h-full w-full items-center justify-center pb-4 text-muted-foreground">
            <AppMark icon={app.icon} className="size-12 [&>svg]:size-5" />
          </div>
        ) : (
          <Skeleton className={cn(SHEET, "rounded-b-none")} />
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
        <div className="flex min-w-0 items-start gap-3">
          <AppMark icon={app.icon} />
          {/* Centred on the mark when it is one line, and growing down from
              it when it is two. */}
          <CardTitle className="flex min-h-8 min-w-0 flex-1 items-center">
            {app.description ? (
              // The line under the name is cut at two lines; the link, the
              // card's one tab stop, is what shows the rest.
              <Tooltip>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <ClampTooltipContent text={app.description} />
              </Tooltip>
            ) : link}
          </CardTitle>
          <PinToggle title={title} pinned={pinned} full={full} onToggle={() => onTogglePin?.(app.app_id)} className="relative z-10" />
        </div>
        <CardDescription className={cn(clampClass(2), "min-h-[2lh]")}>{app.description}</CardDescription>
        <CardFooter>
          <AppAccessLine app={app} members={members} />
        </CardFooter>
      </div>
    </Card>
  );
}

/** A card's shape while the list is being read: the swap changes texture, not geometry. */
export function AppCardSkeleton() {
  return (
    <Card className={TILE} aria-hidden="true">
      <div className={PEEK}>
        <Skeleton className={cn(SHEET, "rounded-b-none")} />
      </div>
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8" />
          <Skeleton className="h-4 w-2/5 rounded" />
          <Skeleton className="ml-auto h-8 w-16" />
        </div>
        <div className="flex min-h-[2lh] flex-col justify-center gap-2 text-sm leading-relaxed">
          <Skeleton className="h-3.5 w-11/12 rounded" />
          <Skeleton className="h-3.5 w-1/2 rounded" />
        </div>
        <Skeleton className="h-3 w-1/3 rounded" />
      </div>
    </Card>
  );
}
