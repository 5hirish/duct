"use client";

// Drop a recording anywhere on the page. The whole window takes it, so there
// is no box to aim for; while a file is over it the page says what will
// happen, and while a large one is being copied it says that.
//
// The page hands the file on as it is described to it (name, size, date) and
// reads none of it: the desktop shell finds the file and copies it.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Film } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

const holdsFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");

/**
 * @param enabled  Whether a drop can be taken here at all; a page that cannot listens for none.
 * @param busy     A recording is being copied.
 * @param onDrop   (File) => void.
 * @param over     For the preview: shown as if a file were over the page.
 */
export default function RecordingDrop({ enabled, busy, onDrop, over: shown = false }) {
  const [over, setOver] = useState(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => setOver(shown), [shown]);

  useEffect(() => {
    if (!enabled) return undefined;
    // Entering a child fires before leaving its parent, so the two are counted.
    let depth = 0;
    const on = {
      dragenter: (event) => {
        if (!holdsFiles(event)) return;
        depth += 1;
        setOver(true);
      },
      dragleave: (event) => {
        if (!holdsFiles(event)) return;
        depth = Math.max(0, depth - 1);
        if (!depth) setOver(false);
      },
      dragover: (event) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      },
      drop: (event) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        depth = 0;
        setOver(false);
        const file = event.dataTransfer.files?.[0];
        if (file) drop.current?.(file);
      },
    };
    for (const [name, listener] of Object.entries(on)) window.addEventListener(name, listener);
    return () => {
      for (const [name, listener] of Object.entries(on)) window.removeEventListener(name, listener);
    };
  }, [enabled]);

  if (!over && !busy) return null;
  // On the body: inside the page it would cover only the column the page is in (its container holds `fixed` children).
  return createPortal(
    // Over everything, the New video dialog included, and never in the way of the drop itself.
    <div role="status" className="pointer-events-none fixed inset-0 z-100 flex items-center justify-center bg-background/80 p-6">
      <Card variant="hero" className="flex-row items-center gap-3 border-2 border-dashed border-primary bg-card px-6 py-5 text-base font-medium shadow-lg">
        {busy ? (
          <><Spinner /> <Trans>Adding your recording</Trans></>
        ) : (
          <><Film className="size-5 text-muted-foreground" aria-hidden="true" /> <Trans>Drop it to edit it</Trans></>
        )}
      </Card>
    </div>,
    document.body,
  );
}
