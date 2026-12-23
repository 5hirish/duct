"use client";

// One video in the list: what it is called, where it stands, how many have
// watched it once it is up, and the one thing to do next. The whole card opens it.

import Link from "next/link";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useVideoName } from "@/hooks/useVideoName";
import { clock } from "@/lib/editor";
import { EditorStatus, PublishState } from "@/lib/editorEnums";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { STATUS_LABEL } from "./copy";
import RecordingThumb from "./RecordingThumb";

const STATUS_VARIANT = {
  [EditorStatus.PROPOSED]: "info",
  [EditorStatus.APPLIED]: "outline",
  [EditorStatus.RENDERED]: "success",
};

/**
 * @param video     A row of `GET /editor/videos`.
 * @param thumb     Whether the recording's picture is drawn: false where there is none
 *                  to be had (a browser, an older helper), and the row goes without.
 * @param glance    What `glanceRecordings` found for it; nothing yet while it looks.
 * @param onDelete  Forgets the video; omit where it cannot be removed.
 */
export default function VideoCard({ video, thumb = false, glance, onDelete }) {
  const { i18n, t } = useLingui();
  const title = useVideoName()(video);
  // How long the cut is: measured at Apply, and again by the render.
  const kept = video.kept_seconds ?? video.render?.seconds;
  const cuts = video.cuts?.on || 0;
  // What its scheduler last reported, read when the video was last opened; nothing while unknown.
  const views = video.publish?.state === PublishState.PUBLISHED && Number.isFinite(video.publish.views) ? video.publish.views : null;
  return (
    // The title's block has a floor, so on a phone the length and the badge
    // go under it instead of crushing it to a few letters.
    <Card variant="interactive" size="sm" className="flex-row flex-wrap items-center gap-x-4 gap-y-2">
      {thumb && <RecordingThumb path={video.path} glance={glance} bare className="w-24" />}
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
        <Link href={`/editor/${video.id}`} data-card-link className="truncate font-medium outline-none after:absolute after:inset-0">
          {title}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {video.folder?.name} · {video.path}
          {cuts > 0 && <> · <Plural value={cuts} one="# cut" other="# cuts" /></>}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {views !== null && (
          <span className="text-xs tabular-nums"><Plural value={views} one="# view" other="# views" /></span>
        )}
        <span className="text-xs tabular-nums text-muted-foreground">
          {kept ? t`${clock(kept)} from ${clock(video.probe?.seconds)}` : clock(video.probe?.seconds)}
        </span>
        <Badge variant={STATUS_VARIANT[video.status] || "secondary"}>{i18n._(STATUS_LABEL[video.status] || STATUS_LABEL[EditorStatus.NEW])}</Badge>
        {onDelete && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="relative z-10" aria-label={t`More for ${title}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 aria-hidden="true" /> <Trans>Remove from the editor</Trans>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </Card>
  );
}
