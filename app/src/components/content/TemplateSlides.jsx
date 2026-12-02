"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import StageView from "@/components/artifacts/host/StageView";
import { Skeleton } from "@/components/ui/skeleton";
import { getSlidePictures } from "@/lib/contentApi";
import { carouselRun, inlinePictures, slidePictureUrls, templateFor } from "@/lib/carouselRun";

/**
 * A post's slides drawn by its carousel template (src/artifacts/carousel), in
 * the stage player: what publishes, at 9:16 and at 4:5.
 *
 * The template's page may load nothing, so its pictures are handed over as
 * data: URLs, fetched one slide at a time as the person pages (the one in
 * view and the next): a post's pictures together are tens of megabytes. A
 * picture just made is painted from its inline copy meanwhile.
 *
 * The template itself loads only when a post needs it. An app with no
 * version of the post's template shows `fallback`, the old engine's carousel.
 *
 * @param post     The post (its id and `carousel_template`).
 * @param slides   The slides to draw: the post's, or with one shown as an
 *                 earlier version.
 * @param fallback What to show when this app has no version of the template.
 */
export default function TemplateSlides({ post, slides, index, onIndexChange, note, fallback }) {
  const [artifacts, setArtifacts] = useState(null);
  useEffect(() => {
    let live = true;
    import("@/artifacts/index.gen").then((m) => live && setArtifacts(m.ARTIFACTS));
    return () => {
      live = false;
    };
  }, []);
  const artifact = artifacts ? templateFor(post, artifacts) : null;
  const run = useMemo(() => carouselRun(slides), [slides]);

  // Fetched pictures by url, kept for the post; asked-for urls, so a slow
  // answer is not asked for twice.
  const [fetched, setFetched] = useState({});
  const asked = useRef(new Set());
  useEffect(() => {
    setFetched({});
    asked.current = new Set();
  }, [post?.id]);
  const wanted = useMemo(
    () =>
      [slides?.[index], slides?.[index + 1]]
        .flatMap((slide) => slidePictureUrls(slide))
        .filter((url) => !url.startsWith("data:")),
    [slides, index],
  );
  useEffect(() => {
    if (!post?.id) return;
    const missing = wanted.filter((url) => !asked.current.has(url));
    if (missing.length === 0) return;
    for (const url of missing) asked.current.add(url);
    getSlidePictures(post.id, { urls: missing })
      .then(({ pictures }) => setFetched((had) => ({ ...had, ...(pictures || {}) })))
      // A picture that cannot be fetched shows as not made yet; asking again
      // on the next visit to the slide may find it.
      .catch(() => {
        for (const url of missing) asked.current.delete(url);
      });
  }, [post?.id, wanted]);

  const inline = useMemo(() => inlinePictures(slides), [slides]);
  const media = useMemo(() => ({ ...inline, ...fetched }), [inline, fetched]);

  if (!artifacts) return <Skeleton className="aspect-[9/16] max-h-[600px] w-full rounded-2xl" />;
  if (!artifact) return fallback;
  return <StageView artifact={artifact} run={run} media={media} index={index} onIndexChange={onIndexChange} note={note} />;
}
