"use client";

/**
 * A video on the canvas's board that lives in a folder on the person's
 * computer (VIDEO_ADDED, backend `agents/tools/video/tools.py`): one Duct cut
 * there, or a recording whose cut list waits for a yes.
 *
 * The board holds a card about the file and never the file. In Duct for desktop
 * the shell plays it from the folder, with Editor Studio's own player; anywhere
 * else the frame says where it is. A cut list is reviewed and applied in Editor
 * Studio, so its frame is one line and the way there.
 *
 * `open` is the shell's side, a prop so /preview needs no shell.
 */

import Link from "next/link";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import RecordingPlayer from "@/components/editor/RecordingPlayer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRecordingMedia } from "@/hooks/useRecordingMedia";
import { clock } from "@/lib/editor";
import { VideoCard } from "@/lib/boardVideos";
import { openRecording } from "@/lib/recordingPlayer";

// A tall video is drawn a screen high at most, so its controls are on the screen
// with it. Rem, like the board's other frames.
const TALLEST_REM = 32;

export default function VideoFrameBody({ video, open = openRecording }) {
  return video.kind === VideoCard.CUTS ? <CutsWaiting video={video} /> : <LocalVideo video={video} open={open} />;
}

function LocalVideo({ video, open }) {
  const answer = useRecordingMedia(video.grant_id, video.path, open);
  const { folder, path, width, height } = video;
  const fits = width && height ? { maxWidth: `${(TALLEST_REM * width) / height}rem` } : undefined;
  if (answer === null) {
    return (
      <Card className="block px-3 py-4 text-sm text-muted-foreground">
        <Trans>
          The video is on your computer, in the folder {folder}: <span className="font-medium text-foreground">{path}</span>.
          Open this canvas in Duct for desktop to play it here.
        </Trans>
      </Card>
    );
  }
  return (
    <div>
      <div style={fits}>
        <RecordingPlayer answer={answer} path={path} seconds={video.seconds} width={width} height={height} />
      </div>
      <p className="mt-2 truncate text-xs text-muted-foreground" title={path}>
        <Trans>In your folder {folder}: {path}</Trans>
      </p>
    </div>
  );
}

function CutsWaiting({ video }) {
  const { t } = useLingui();
  const { cuts } = video;
  return (
    <Card className="flex-row flex-wrap items-center justify-between gap-3 px-3 py-4">
      <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">
        <Plural value={cuts} one="# cut is proposed." other="# cuts are proposed." />{" "}
        <Trans>Nothing is cut until you press Apply.</Trans>
      </p>
      <Button asChild size="sm">
        <Link href={`/editor/${encodeURIComponent(video.id)}`} aria-label={t`Review the cuts in Editor Studio`}>
          <Trans>Review the cuts</Trans>
        </Link>
      </Button>
    </Card>
  );
}

/** A video's length as the frame's header says it. */
export function videoLength(video) {
  return video.seconds ? clock(video.seconds) : "";
}
