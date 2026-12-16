"use client";

/**
 * One picture or clip, drawn the same way wherever it is shown for itself: on
 * the canvas's board, in a report's Media section, in a Markdown brief.
 *
 * `asset` is one already in hand; `id` is one to ask for. Spans and not divs,
 * because Markdown puts a picture inside a paragraph.
 */

import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ImageOff } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Lightbox } from "@/components/ui/lightbox";
import { mediaUrl } from "@/lib/contentApi";
import { isAnimatedRaster, isAudio, isClip, loadAsset, loadAssetBytes, mediaRatio, mediaTitle } from "@/lib/mediaAssets";
import { cn } from "@/lib/utils";

/** How an id becomes an asset. /preview hands in its own, having no API. */
export const AssetLoader = createContext(loadAsset);

export default function AssetMedia({ asset, id = "", alt = "", zoom = false, className }) {
  const { t } = useLingui();
  const load = useContext(AssetLoader);
  const [found, setFound] = useState(null);
  const [gone, setGone] = useState(false);
  const [open, setOpen] = useState(false);
  const [playingGif, setPlayingGif] = useState(false);
  const [prefersReduced, setPrefersReduced] = useState(false);
  const [blobUrl, setBlobUrl] = useState("");
  const [mediaError, setMediaError] = useState(false);
  const fallbackRef = useRef({ key: "", activeUrl: "", attempted: false });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReduced(mq.matches);
    const onChange = (e) => setPrefersReduced(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    if (asset || !id) return undefined;
    let cancelled = false;
    setFound(null);
    setGone(false);
    setPlayingGif(false);
    load(id)
      .then((row) => { if (!cancelled) setFound(row); })
      .catch(() => { if (!cancelled) setGone(true); });
    return () => { cancelled = true; };
  }, [asset, id, load]);

  const shown = asset || found;
  const name = alt || mediaTitle(shown) || t`Picture`;
  const mediaKey = `${shown?.id || ""}:${shown?.url || ""}`;

  useEffect(() => {
    setBlobUrl("");
    setMediaError(false);
    fallbackRef.current.key = mediaKey;
    fallbackRef.current.attempted = false;
    return () => {
      if (fallbackRef.current.activeUrl) {
        URL.revokeObjectURL(fallbackRef.current.activeUrl);
        fallbackRef.current.activeUrl = "";
      }
    };
  }, [mediaKey]);

  const handleMediaError = () => {
    const ref = fallbackRef.current;
    if (ref.attempted || !shown?.id || typeof URL?.createObjectURL !== "function") {
      setMediaError(true);
      return;
    }
    ref.attempted = true;
    const requestKey = mediaKey;
    loadAssetBytes(shown.id)
      .then((content) => {
        const buffer = content?.buffer;
        if (!buffer || ref.key !== requestKey) {
          if (ref.key === requestKey) setMediaError(true);
          return;
        }
        const url = URL.createObjectURL(
          new Blob([buffer], { type: content.mimeType || shown.mime_type || "application/octet-stream" }),
        );
        if (ref.key !== requestKey) {
          URL.revokeObjectURL(url);
          return;
        }
        if (ref.activeUrl) URL.revokeObjectURL(ref.activeUrl);
        ref.activeUrl = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (ref.key === requestKey) setMediaError(true);
      });
  };

  if (!shown || mediaError) {
    return (
      <span
        role={!shown && !gone ? "status" : undefined}
        className={cn("flex min-h-32 w-full items-center justify-center gap-2 rounded-lg bg-muted/50 p-4 text-sm text-muted-foreground", className)}
      >
        {gone || mediaError ? (
          <>
            <ImageOff className="size-4 shrink-0" aria-hidden="true" />
            <Trans>This picture could not be loaded.</Trans>
          </>
        ) : <span className="sr-only"><Trans>Loading the picture</Trans></span>}
      </span>
    );
  }

  const src = blobUrl || mediaUrl(shown.url);
  // Its room is held before it arrives, so nothing under it jumps.
  const style = mediaRatio(shown) ? { aspectRatio: mediaRatio(shown) } : undefined;
  const fit = cn("mx-auto block max-h-[32rem] max-w-full rounded-lg object-contain", className);

  if (isAudio(shown)) {
    return (
      <span className={cn("flex w-full flex-col gap-1.5 rounded-lg border border-border bg-muted/30 p-3", className)}>
        {name && <span className="text-xs font-medium text-foreground">{name}</span>}
        <audio controls preload="metadata" src={src} onError={handleMediaError} aria-label={name} className="w-full" />
      </span>
    );
  }

  if (isClip(shown)) {
    const poster = shown.params?.first_frame_url;
    return (
      <video
        // With no poster WebKit shows black until played; the fragment makes
        // it draw a first frame (see PostVideo).
        src={poster || blobUrl ? src : `${src}#t=0.1`}
        poster={poster ? mediaUrl(poster) : undefined}
        controls
        playsInline
        preload="metadata"
        onError={handleMediaError}
        aria-label={name}
        style={style}
        className={cn(fit, "bg-black")}
      />
    );
  }

  const animated = isAnimatedRaster(shown);
  const poster = shown.params?.first_frame_url ? mediaUrl(shown.params.first_frame_url) : "";
  const pausedGif = animated && prefersReduced && poster && !playingGif && !blobUrl;
  // eslint-disable-next-line @next/next/no-img-element
  const picture = <img src={pausedGif ? poster : src} alt={name} loading="lazy" onError={handleMediaError} style={style} className={fit} />;

  if (pausedGif) {
    return (
      <span className="relative block w-full">
        {zoom ? (
          <>
            <button type="button" onClick={() => setOpen(true)} title={t`View full screen`} className="block w-full cursor-zoom-in rounded-lg">
              {picture}
            </button>
            <Lightbox open={open} onOpenChange={setOpen} src={src} alt={name} />
          </>
        ) : picture}
        <button
          type="button"
          onClick={() => setPlayingGif(true)}
          aria-label={t`Play animation`}
          className="absolute right-3 bottom-3 inline-flex min-h-11 items-center rounded-md border border-border bg-background/95 px-3 py-1 text-xs font-medium text-foreground shadow-md backdrop-blur-sm"
        >
          <Trans>Play GIF</Trans>
        </button>
      </span>
    );
  }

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
