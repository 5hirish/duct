"use client";

// What /editor shows where there is no editor: a browser, or a desktop app
// from before it. The recording never leaves the computer, so editing is
// something only the desktop app can do, and this says so with one way
// forward. It promises what this version does and nothing it does not.

import { Clapperboard, Download } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DESKTOP_DOWNLOAD_URL } from "@/lib/shell";

/**
 * @param outdated  The desktop app, but a version from before the editor.
 */
export default function EditorDesktopHero({ outdated = false }) {
  return (
    <Card variant="hero" size="lg" className="items-start">
      <Badge variant="outline" className="gap-1.5">
        <Clapperboard className="size-3.5" aria-hidden="true" />
        <Trans>Editor Studio is in Duct for desktop</Trans>
      </Badge>
      <div className="flex max-w-(--measure) flex-col gap-3">
        <h2 className="font-display text-3xl leading-tight tracking-tight text-balance">
          <Trans>Cut a recording without scrubbing a timeline</Trans>
        </h2>
        <p className="text-pretty leading-relaxed text-muted-foreground">
          <Trans>
            Pick a recording on your computer. Duct proposes the fillers, retakes and long pauses to cut, you approve
            the list, and the edit is rendered beside the original.
          </Trans>
        </p>
      </div>
      <Button asChild>
        <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
          <Download aria-hidden="true" />
          {outdated ? <Trans>Update Duct for desktop</Trans> : <Trans>Get Duct for desktop</Trans>}
        </a>
      </Button>
      <p className="text-xs text-muted-foreground">
        <Trans>Free during the beta, on your own model keys. Recordings and renders stay on your computer.</Trans>
      </p>
    </Card>
  );
}
