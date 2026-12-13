"use client";

import { Circle, FolderOpen } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import EditorHero from "./EditorHero";

/**
 * Nothing here yet: what Editor Studio does, and the ways in. Where Duct can
 * record, that leads; a recording made elsewhere is as good a start.
 */
export default function FirstVideo({ onRecord, onAdd, disabled }) {
  return (
    <EditorHero
      title={<Trans>Turn a recording into a finished video</Trans>}
      says={<Trans>Duct marks the ums, retakes and long pauses. You keep or drop each one, and your computer makes the video.</Trans>}
    >
      <div className="flex flex-wrap gap-3">
        {onRecord && (
          <Button size="lg" onClick={onRecord} disabled={disabled}>
            <Circle className="fill-current" aria-hidden="true" /> <Trans>Record a video</Trans>
          </Button>
        )}
        <Button size="lg" variant={onRecord ? "outline" : "default"} onClick={onAdd} disabled={disabled}>
          <FolderOpen aria-hidden="true" /> <Trans>Add recordings</Trans>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {onRecord ? <Trans>Your screen, camera and voice. The video stays on this computer.</Trans> : <Trans>Made with any recorder, or your phone. The video stays on this computer.</Trans>}
      </p>
    </EditorHero>
  );
}
