"use client";

// A take that landed in the folder since the person last looked (#701): the
// one press from "I just stopped recording" to a proposed cut. Duct does not
// ask which app recorded it, a screen recorder, a phone or a camera's card:
// a file in an attached folder is a recording, and the helper reads it with
// ffmpeg whatever made it.

import { X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { titleFromPath } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import RecordingThumb from "./RecordingThumb";

/**
 * @param take       `{ grant, path, modified, recorded? }`, from `newTake`.
 * @param glance     Its picture and length, where the helper can look.
 * @param adding     True while it is being measured.
 * @param onEdit     (take) => void.
 * @param onDismiss  Not this one: it stays on the shelf.
 */
export default function NewTakeNotice({ take, glance, adding, onEdit, onDismiss }) {
  const { t } = useLingui();
  if (!take) return null;
  const title = titleFromPath(take.path);
  return (
    // Narrow, the button goes under the picture and the name rather than squeezing them.
    <Card size="sm" role="region" aria-label={t`New recording`} className="data-[size=sm]:pr-12 @md:flex-row @md:items-center @md:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3 @md:gap-4">
        <RecordingThumb path={take.path} glance={glance} className="w-24 @md:w-36" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-medium"><Trans>Your new recording is here</Trans></p>
          <p className="truncate text-sm text-muted-foreground">{title} · {take.recorded ? <Trans>Recorded in Duct</Trans> : take.grant.name}</p>
        </div>
      </div>
      <Button size="sm" className="self-start @md:self-auto" disabled={adding} onClick={() => onEdit(take)}>
        {adding && <Spinner />} <Trans>Edit it</Trans>
      </Button>
      <Button size="icon-sm" variant="ghost" className="absolute right-2 top-2" onClick={onDismiss} aria-label={t`Not now`}>
        <X aria-hidden="true" />
      </Button>
    </Card>
  );
}
