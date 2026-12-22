"use client";

import { useEffect, useRef, useState } from "react";

/**
 * A site's own icon, by the address its page declares, with something to show
 * when it will not load. A site that refuses hotlinking (a
 * `Cross-Origin-Resource-Policy` header, a 403) is common, and the browser's
 * broken-image glyph beside someone's own name reads as Duct breaking.
 *
 * `EntityAvatar` is the picker's version: it guesses `/favicon.ico` from a
 * URL and falls back to a letter. This one is given the address, and the
 * caller says what stands in, so each frame keeps its own look.
 */
export default function SiteIcon({ src, fallback = null }) {
  const [broken, setBroken] = useState(false);
  const img = useRef(null);
  // The next site must not inherit the last one's failure, and an icon in the
  // server's HTML can fail before React is there to hear it.
  useEffect(() => setBroken(Boolean(img.current?.complete && !img.current.naturalWidth)), [src]);
  if (!src || broken) return fallback;
  // Plain <img>: a third-party origin per site, which next/image would have to
  // be told about one at a time.
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={img} src={src} alt="" onError={() => setBroken(true)} />;
}
