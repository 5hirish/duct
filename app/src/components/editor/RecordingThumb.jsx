"use client";

// A recording's picture: a frame the helper took on this computer, with the
// length in its corner. It is what tells "Screen Recording 2026-12-08 at
// 14.02.11" from the one made five minutes later.
//
// The box is 16:9 whatever the recording is, so a row of tiles lines up; a
// tall recording is shown whole inside it. While the frame is on its way the
// box shimmers at its final size, and a recording with no picture (a
// voiceover, a frame that would not decode) gets an icon that says which.

import { AudioLines, Film } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { clock, isAudioPath, sameDay } from "@/lib/editor";
import { formatDate, formatTime } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * @param path     The recording, for which icon stands in for a picture.
 * @param glance   What `glanceRecordings` found; nothing yet while it looks.
 * @param seconds  A length already known (a video's own); else the glance's.
 * @param bare     No length in the corner: a small picture beside a row that says it.
 */
export default function RecordingThumb({ path, glance, seconds, bare = false, className }) {
  const length = bare ? 0 : Number(seconds) || glance?.seconds || 0;
  const Icon = isAudioPath(path) ? AudioLines : Film;
  return (
    <div className={cn("relative aspect-video w-full shrink-0 overflow-hidden rounded-md border bg-muted", className)}>
      {glance == null ? (
        <Skeleton className="absolute inset-0 rounded-none" />
      ) : glance.image ? (
        // A data: URL from the helper, drawn as it is: no optimiser has anything to fetch.
        <img src={glance.image} alt="" className="absolute inset-0 size-full object-contain" />
      ) : (
        <Icon className="absolute inset-0 m-auto size-6 text-muted-foreground" aria-hidden="true" />
      )}
      {length > 0 && (
        <span className="absolute bottom-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums text-white">
          {clock(length)}
        </span>
      )}
    </div>
  );
}

/**
 * The line under a recording's name: when it was made, and where it is. One
 * Duct recorded says that instead of its file name, which is only its date.
 */
export function RecordingFacts({ modified, recorded, where, locale }) {
  const from = recorded ? <Trans>Recorded in Duct</Trans> : where;
  return modified ? <><RecordedWhen modified={modified} locale={locale} /> · {from}</> : from;
}

/** When a recording was made: the time if that was today, the date if not. */
export function RecordedWhen({ modified, locale }) {
  if (!modified) return null;
  const now = new Date();
  const then = new Date(modified);
  if (sameDay(now, then)) {
    const time = formatTime(then, { locale });
    return <Trans>Today {time}</Trans>;
  }
  return formatDate(then, { locale, withYear: then.getFullYear() !== now.getFullYear() });
}
