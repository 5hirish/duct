"use client";

import { useLayoutEffect, useRef } from "react";
import { artboardNamed } from "@/lib/artboards";

/**
 * A designed piece at the width it was designed for (lib/artboards.js), and
 * scaled down whole where there is less room: on a phone, in a pane, in a
 * card. Never scaled up, and centred where there is more.
 *
 * The sizes are written to the elements rather than held in state, as the
 * desk's own zoom is (canvas/CanvasFrames.jsx, `Zoomed`): they change with
 * every drag of a pane and nothing else needs to hear of it.
 */
export default function Artboard({ name, children }) {
  const width = artboardNamed(name).w;
  const outer = useRef(null);
  const inner = useRef(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const piece = inner.current;
    if (!box || !piece) return undefined;
    const fit = () => {
      const scale = Math.min(1, box.clientWidth / width) || 1;
      piece.style.transform = scale < 1 ? `scale(${scale})` : "";
      box.style.height = `${piece.offsetHeight * scale}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    // A frame later, not inside the callback: `fit` sizes the box it watches,
    // which WebKit reports as a page error when done in the same pass.
    let next = 0;
    const watch = new ResizeObserver(() => {
      cancelAnimationFrame(next);
      next = requestAnimationFrame(fit);
    });
    watch.observe(box);
    watch.observe(piece);
    return () => {
      cancelAnimationFrame(next);
      watch.disconnect();
    };
  }, [width]);
  return (
    <div ref={outer} className="relative mx-auto w-full overflow-hidden" style={{ maxWidth: width }}>
      <div ref={inner} className="absolute left-0 top-0 origin-top-left" style={{ width }}>
        {children}
      </div>
    </div>
  );
}
