"use client";

// The video whose cuts are waiting for the person: the list page's one hero.
// It says what Duct proposed in a few numbers and has the one thing to do
// about it. What it does not say is how long the cut will be: the pauses are
// measured on the audio at Apply, so before that only the talking is known.

import Link from "next/link";
import { Trans, useLingui } from "@lingui/react/macro";
import { useVideoName } from "@/hooks/useVideoName";
import { clock, topReasons } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { REASON_ROWS } from "./copy";
import RecordingThumb from "./RecordingThumb";

/** One figure with its name under it, as the hero and the publish tiles draw it. */
export function Stat({ value, label, className }) {
  return (
    <div className={className}>
      <p className="text-2xl font-semibold leading-tight tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

const REASON_NAME = Object.fromEntries(REASON_ROWS);

/**
 * @param video   A row of `GET /editor/videos` with `cuts` (a list is on screen).
 * @param thumb   Whether the recording's picture is drawn: false where there is none to be
 *                had (a browser, an older helper), and the hero is then its words alone.
 * @param glance  What `glanceRecordings` found for it; nothing yet while it looks.
 */
export default function VideoHero({ video, thumb = false, glance }) {
  const { i18n, t } = useLingui();
  const title = useVideoName()(video);
  const source = Number(video.probe?.seconds) || 0;
  const spoken = Number(video.cuts?.spoken_seconds) || 0;
  const kept = source > 0 ? Math.max(0, Math.min(100, Math.round((1 - spoken / source) * 100))) : 100;
  const reasons = topReasons(video.cuts?.by_reason);

  const review = (
    <Button asChild>
      <Link href={`/editor/${video.id}`}><Trans>Review the cut</Trans></Link>
    </Button>
  );
  const heading = (
    <div className="flex min-w-0 flex-col gap-1">
      <h2 className="text-lg font-semibold leading-snug text-balance">{title}</h2>
      <p className="truncate text-sm text-muted-foreground">
        {video.folder?.name} · {video.path}
      </p>
    </div>
  );
  const numbers = (
    <>
      <div className="flex flex-col gap-1.5">
        <Progress value={kept} aria-label={t`How much of the recording stays`} />
        <div className="flex justify-between gap-4 text-xs tabular-nums text-muted-foreground">
          <span><Trans>{clock(source)} recorded</Trans></span>
          <span className="text-right"><Trans>About {clock(spoken)} of talking cut, plus the long pauses</Trans></span>
        </div>
      </div>
      {reasons.length > 0 && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 @md:grid-cols-4">
          {reasons.map(([why, count]) => (
            <Stat key={why} value={count} label={REASON_NAME[why] ? i18n._(REASON_NAME[why]) : why} />
          ))}
        </div>
      )}
    </>
  );

  // With a picture the hero is the recording on one side and everything said
  // about it on the other; without one it is the two columns of words alone.
  if (thumb) {
    return (
      <Card variant="hero" className="grid items-center gap-x-8 gap-y-5 @3xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        <RecordingThumb path={video.path} glance={glance} seconds={source} className="max-w-80 rounded-lg" />
        <div className="flex min-w-0 flex-col gap-5">
          {heading}
          {numbers}
          <div>{review}</div>
        </div>
      </Card>
    );
  }

  return (
    <Card variant="hero" className="grid gap-x-10 gap-y-5 @3xl:grid-cols-2">
      {heading}
      <div className="flex min-w-0 flex-col gap-5 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1">{numbers}</div>
      <div className="flex items-end">{review}</div>
    </Card>
  );
}
