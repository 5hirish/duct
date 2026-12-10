"use client";

// What /editor shows where there is no editor: a browser, or a desktop app
// from before it. The recording never leaves the computer, so editing is
// something only the desktop app can do, and this says so with one way
// forward. It promises what this version does and nothing it does not.

import { Clapperboard, Download } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DESKTOP_DOWNLOAD_URL } from "@/lib/shell";
import EditorHero from "./EditorHero";

/**
 * @param outdated  The desktop app, but a version from before the editor.
 */
export default function EditorDesktopHero({ outdated = false }) {
  return (
    <EditorHero
      badge={
        <Badge variant="outline" className="gap-1.5">
          <Clapperboard className="size-3.5" aria-hidden="true" />
          <Trans>Editor Studio is in Duct for desktop</Trans>
        </Badge>
      }
      title={<Trans>Cut a recording without scrubbing a timeline</Trans>}
      says={
        <Trans>
          Pick a recording on your computer. Duct proposes the fillers, retakes and long pauses to cut, you approve
          the list, and the edit is rendered beside the original.
        </Trans>
      }
    >
      <Button asChild>
        <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
          <Download aria-hidden="true" />
          {outdated ? <Trans>Update Duct for desktop</Trans> : <Trans>Get Duct for desktop</Trans>}
        </a>
      </Button>
      <p className="text-xs text-muted-foreground">
        <Trans>Free during the beta, on your own model keys. Recordings and renders stay on your computer.</Trans>
      </p>
    </EditorHero>
  );
}
