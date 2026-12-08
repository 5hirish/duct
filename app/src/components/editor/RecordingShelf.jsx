"use client";

// Recordings, not edited yet: what is in the folders this project's videos
// came from and is not a video here. One press on Edit measures the
// recording and opens it, where the transcription and the proposal run, so a
// person who records into the same folder every time never opens a dialog.
//
// A tile has a name and nothing else, because that is all the shell lists:
// no length and no date until the recording is measured.

import { FolderSearch } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { titleFromPath } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card, CardFooter, cardLinkClass } from "@/components/ui/card";
import { Section, TileGrid } from "@/components/ui/page";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import EditorProblemNotice from "./EditorProblemNotice";

// The shelf is a way in, not the folder: the rest are behind "Another recording".
export const SHELF_TILES = 3;

/**
 * @param recordings  `[{ grant: { grant_id, name }, path }]`, the ones to show first.
 * @param total       How many there are in all.
 * @param adding      The recording being measured (`grant_id/path`), or null.
 * @param problem     A step that did not finish, for `EditorProblemNotice`.
 * @param onEdit      (recording) => void.
 * @param onBrowse    Opens New video, for any other recording.
 */
export default function RecordingShelf({ recordings, total, adding, problem, onEdit, onBrowse }) {
  const { t } = useLingui();
  if (!recordings?.length) return null;
  const folderName = recordings[0].grant.name;
  const oneFolder = recordings.every((r) => r.grant.grant_id === recordings[0].grant.grant_id);
  return (
    <Section
      title={t`Recordings, not edited yet`}
      count={total}
      actions={oneFolder && <span className="truncate text-xs text-muted-foreground"><Trans>In {folderName}</Trans></span>}
    >
      <TileGrid cols={4}>
        {recordings.slice(0, SHELF_TILES).map((recording) => {
          const key = `${recording.grant.grant_id}/${recording.path}`;
          const title = titleFromPath(recording.path);
          return (
            <Card key={key} size="sm">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="line-clamp-2 font-medium break-words">{title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {oneFolder ? recording.path : `${recording.grant.name} · ${recording.path}`}
                </p>
              </div>
              <CardFooter>
                <Button size="sm" variant="outline" disabled={Boolean(adding)} onClick={() => onEdit(recording)} aria-label={t`Edit ${title}`}>
                  {adding === key && <Spinner />} <Trans>Edit</Trans>
                </Button>
              </CardFooter>
            </Card>
          );
        })}
        <Card variant="interactive" size="sm" className="items-center justify-center border-dashed text-center">
          <FolderSearch className="size-5 text-muted-foreground" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <button type="button" data-card-link className={cn(cardLinkClass, "font-medium")} disabled={Boolean(adding)} onClick={onBrowse}>
              <Trans>Another recording</Trans>
            </button>
            <p className="text-xs text-muted-foreground"><Trans>From any folder on this computer</Trans></p>
          </div>
        </Card>
      </TileGrid>
      <EditorProblemNotice problem={problem} />
    </Section>
  );
}
