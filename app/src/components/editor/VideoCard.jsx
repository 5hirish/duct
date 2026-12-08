"use client";

// One video in the list: what it is called, where it stands, and the one
// thing to do next. The whole card opens it.

import Link from "next/link";
import { MoreHorizontal, Trash2 } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { clock } from "@/lib/editor";
import { EditorStatus } from "@/lib/editorEnums";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { STATUS_LABEL } from "./copy";

const STATUS_VARIANT = {
  [EditorStatus.PROPOSED]: "info",
  [EditorStatus.APPLIED]: "outline",
  [EditorStatus.RENDERED]: "success",
};

/**
 * @param video     A row of `GET /editor/videos`.
 * @param onDelete  Forgets the video; omit where it cannot be removed.
 */
export default function VideoCard({ video, onDelete }) {
  const { i18n, t } = useLingui();
  const title = video.title || video.path;
  const rendered = video.render?.seconds;
  return (
    <Card variant="interactive" size="sm" className="flex-row items-center gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Link href={`/editor/${video.id}`} data-card-link className="truncate font-medium outline-none after:absolute after:inset-0">
          {title}
        </Link>
        <p className="truncate text-xs text-muted-foreground">
          {video.folder?.name} · {video.path}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <span className="text-xs tabular-nums text-muted-foreground">
          {rendered ? t`${clock(rendered)} from ${clock(video.probe?.seconds)}` : clock(video.probe?.seconds)}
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
