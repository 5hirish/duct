"use client";

// A way in, drawn as a tile so it can stand beside the recordings it adds to:
// "Record a new one" first, the files already on this computer last. The same
// ones in the shelf and New video.

import { FileVideo, FolderOpen } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { cn } from "@/lib/utils";

/**
 * @param icon       Drawn above the words.
 * @param title, says  What it does, and the few words under it.
 */
export default function StartTile({ icon, title, says, onClick, disabled, className }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "flex min-h-32 min-w-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center outline-none transition-colors hover:border-primary/50 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/30 disabled:pointer-events-none disabled:opacity-60",
        className,
      )}
    >
      {icon}
      <span className="text-sm font-medium">{title}</span>
      <span className="text-xs text-balance text-muted-foreground">{says}</span>
    </button>
  );
}

/** The red dot every recorder has, so the tile is known before it is read. */
function RecordDot() {
  return (
    <span className="flex size-10 items-center justify-center rounded-full border-2" aria-hidden="true">
      <span className="size-5 rounded-full bg-destructive" />
    </span>
  );
}

export function RecordTile(props) {
  return <StartTile icon={<RecordDot />} title={<Trans>Record a new one</Trans>} says={<Trans>Screen, camera and voice</Trans>} {...props} />;
}

/** One file from anywhere. `drop`: it can be dropped here too. */
export function FileTile({ drop, ...props }) {
  return (
    <StartTile
      icon={<FileVideo className="size-6 text-muted-foreground" aria-hidden="true" />}
      title={<Trans>Choose a file</Trans>}
      says={drop ? <Trans>Or drop one here</Trans> : <Trans>From anywhere on this computer</Trans>}
      {...props}
    />
  );
}

export function FolderTile(props) {
  return (
    <StartTile
      icon={<FolderOpen className="size-6 text-muted-foreground" aria-hidden="true" />}
      title={<Trans>Add recordings</Trans>}
      says={<Trans>From a folder on this computer</Trans>}
      {...props}
    />
  );
}
