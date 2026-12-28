"use client";

// Whether the finished video has the words on it (issue #965). One switch, on
// until somebody turns it off, under the cuts: both decide what the video is,
// where the player's own controls only change how it is watched. The player
// above shows the captions while it plays, so the choice is made looking at it.
//
// The caption file beside the video is written either way, and the line says
// so: it is the one place the person is told the file exists.

import { Trans, useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";

/**
 * @param on        Whether the words are on the video (`captionsOn`).
 * @param onChange  (on) => void.
 * @param disabled  While a step runs, or where the list cannot be edited.
 */
export default function CaptionsCard({ on, onChange, disabled }) {
  const { t } = useLingui();
  return (
    <Card size="sm">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold"><Trans>Captions on the video</Trans></p>
        <Switch size="sm" checked={on} disabled={disabled} aria-label={t`Captions on the video`} onCheckedChange={onChange} />
      </div>
      <p className="text-xs text-muted-foreground">
        {on ? (
          <Trans>The words you kept, as the finished video shows them. A caption file is saved beside it too.</Trans>
        ) : (
          <Trans>No words on the video. A caption file is still saved beside it.</Trans>
        )}
      </p>
    </Card>
  );
}
