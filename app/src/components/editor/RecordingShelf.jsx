"use client";

// Recordings, not edited yet: what is in the folders this project's videos
// came from and is not a video here. One press on Edit measures the
// recording and opens it, where the transcription and the proposal run, so a
// person who records into the same folder every time never opens a dialog.
//
// A tile shows the recording's picture, length and date where this computer's
// shell and helper can say them. Where they cannot (a desktop app from before
// either), it has a name and nothing else, and still works.

import { FolderSearch } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { glanceId } from "@/hooks/useRecordingGlances";
import { titleFromPath } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card, CardFooter, cardLinkClass } from "@/components/ui/card";
import { Section, TileGrid } from "@/components/ui/page";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import EditorProblemNotice from "./EditorProblemNotice";
import RecordingThumb, { RecordedWhen } from "./RecordingThumb";

// The shelf is a way in, not the folder: the rest are behind "Another recording".
export const SHELF_TILES = 3;

/**
 * @param recordings  `[{ grant: { grant_id, name }, path, modified? }]`, the ones to show first.
 * @param total       How many there are in all.
 * @param glances     `useRecordingGlances()`: a picture and a length per recording, or null
 *                    where the helper cannot look and the tiles go without.
 * @param adding      The recording being measured (`grant_id/path`), or null.
 * @param problem     A step that did not finish, for `EditorProblemNotice`.
 * @param onEdit      (recording) => void.
 * @param onBrowse    Opens New video, for any other recording.
 */
export default function RecordingShelf({ recordings, total, glances = null, adding, problem, onEdit, onBrowse }) {
  const { i18n, t } = useLingui();
  if (!recordings?.length) return null;
  const folderName = recordings[0].grant.name;
  const oneFolder = recordings.every((r) => r.grant.grant_id === recordings[0].grant.grant_id);
  return (
    <Section
      title={t`Recordings, not edited yet`}
      count={total}
      actions={oneFolder && <span className="truncate text-xs text-muted-foreground"><Trans>In {folderName}</Trans></span>}
    >
      {/* Four across sooner than a set of four usually goes: a tile is a small picture and a name, and
          at the desktop app's own width two across made each picture half the window. */}
      <TileGrid cols={4} className="@3xl:grid-cols-4">
        {recordings.slice(0, SHELF_TILES).map((recording) => {
          const key = `${recording.grant.grant_id}/${recording.path}`;
          const title = titleFromPath(recording.path);
          const where = oneFolder ? recording.path : `${recording.grant.name} · ${recording.path}`;
          return (
            <Card key={key} size="sm">
              {glances && <RecordingThumb path={recording.path} glance={glances[glanceId(recording.grant.grant_id, recording.path)]} />}
              <div className="flex min-w-0 flex-col gap-1">
                <p className="line-clamp-2 font-medium break-words">{title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {recording.modified ? <><RecordedWhen modified={recording.modified} locale={i18n.locale} /> · {where}</> : where}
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
