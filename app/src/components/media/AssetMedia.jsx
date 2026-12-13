"use client";

/**
 * One picture or clip, drawn the same way wherever it is shown for itself: on
 * the canvas's board, in a report's Media section, in a Markdown brief.
 *
 * `asset` is one already in hand; `id` is one to ask for. Spans and not divs,
 * because Markdown puts a picture inside a paragraph.
 */

import { createContext, useContext, useEffect, useState } from "react";
import { ImageOff } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Lightbox } from "@/components/ui/lightbox";
import { mediaUrl } from "@/lib/contentApi";
import { isClip, loadAsset, mediaRatio, mediaTitle } from "@/lib/mediaAssets";
import { cn } from "@/lib/utils";

/** How an id becomes an asset. /preview hands in its own, having no API. */
export const AssetLoader = createContext(loadAsset);

export default function AssetMedia({ asset, id = "", alt = "", zoom = false, className }) {
  const { t } = useLingui();
  const load = useContext(AssetLoader);
  const [found, setFound] = useState(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (asset || !id) return undefined;
    let cancelled = false;
    setFound(null);
    setGone(false);
    load(id)
      .then((row) => { if (!cancelled) setFound(row); })
      .catch(() => { if (!cancelled) setGone(true); });
    return () => { cancelled = true; };
  }, [asset, id, load]);

  const shown = asset || found;
  const name = alt || mediaTitle(shown) || t`Picture`;

  if (!shown) {
    return (
      <span
        role={gone ? undefined : "status"}
        className={cn("flex min-h-32 w-full items-center justify-center gap-2 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground", className)}
      >
        {gone ? (
          <>
            <ImageOff className="size-4 shrink-0" aria-hidden="true" />
            <Trans>This picture could not be loaded.</Trans>
          </>
        ) : <span className="sr-only"><Trans>Loading the picture</Trans></span>}
      </span>
    );
  }

  const src = mediaUrl(shown.url);
  // Its room is held before it arrives, so nothing under it jumps.
  const style = mediaRatio(shown) ? { aspectRatio: mediaRatio(shown) } : undefined;
  const fit = cn("mx-auto block max-h-[32rem] max-w-full rounded-lg object-contain", className);

  if (isClip(shown)) {
    const poster = shown.params?.first_frame_url;
    return (
      <video
        // With no poster WebKit shows black until played; the fragment makes
        // it draw a first frame (see PostVideo).
        src={poster ? src : `${src}#t=0.1`}
        poster={poster ? mediaUrl(poster) : undefined}
        controls
        playsInline
        preload="metadata"
        aria-label={name}
        style={style}
        className={cn(fit, "bg-black")}
      />
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  const picture = <img src={src} alt={name} loading="lazy" style={style} className={fit} />;
  if (!zoom) return picture;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={t`View full screen`} className="block w-full cursor-zoom-in rounded-lg">
        {picture}
      </button>
      <Lightbox open={open} onOpenChange={setOpen} src={src} alt={name} />
    </>
  );
}
