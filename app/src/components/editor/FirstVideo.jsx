"use client";

import { Circle, FileVideo, FolderOpen } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import EditorHero from "./EditorHero";

/**
 * Nothing here yet: what Editor Studio does, and the ways in. Where Duct can
 * record, that leads; a recording made elsewhere is as good a start. Where one
 * file can be added by itself that is the second way, and the folder the rest
 * are in is a line under it.
 *
 * @param onRecord  Opens Record; omit where this computer cannot.
 * @param onAdd     Attaches a folder.
 * @param onFile    Chooses one file; omit where the shell cannot add one.
 * @param drop      Whether a file can be dropped on the page.
 */
export default function FirstVideo({ onRecord, onAdd, onFile, drop = false, disabled }) {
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
        <Button size="lg" variant={onRecord ? "outline" : "default"} onClick={onFile || onAdd} disabled={disabled}>
          {onFile ? <><FileVideo aria-hidden="true" /> <Trans>Choose a file</Trans></> : <><FolderOpen aria-hidden="true" /> <Trans>Add recordings</Trans></>}
        </Button>
      </div>
      {onFile && (
        <p className="text-sm text-muted-foreground">
          {drop ? <Trans>Or drop one here. Have many?</Trans> : <Trans>Have many?</Trans>}{" "}
          <Button variant="link" className="h-auto p-0" onClick={onAdd} disabled={disabled}><Trans>Add their folder</Trans></Button>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {onRecord ? <Trans>Your screen, camera and voice. The video stays on this computer.</Trans> : <Trans>Made with any recorder, or your phone. The video stays on this computer.</Trans>}
      </p>
    </EditorHero>
  );
}
