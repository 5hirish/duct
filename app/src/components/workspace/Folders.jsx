"use client";

/**
 * Folders on the person's computer, in the composer (issue #603): the chips
 * that say which folders this chat works in, and the paperclip menu that
 * attaches one.
 *
 * Both take the `useChatFolders` result (`folders`) and nothing else, so the
 * preview gallery can hand them a plain object. Neither ever shows a path:
 * the page holds a grant id and a name, and the folder's name is what the
 * person picked in their own system dialog.
 *
 * A chip has three states. On this computer it is a name with ×. Not found
 * here (another computer, or the folder was moved) it is muted and says so,
 * because the agent's reads would fail. In a browser there is no ×, and one
 * line under the chips says to open the desktop app, which is the only place
 * the folder can be reached.
 */

import { FileUp, FolderOpen, FolderPlus, Paperclip, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { folderReachable, recentFolders } from "@/lib/folders";
import { cn } from "@/lib/utils";

export function FolderChips({ folders, className }) {
  const { t } = useLingui();
  const list = folders?.attached || [];
  // A failed first attach still has to say so, with no chip to sit under.
  if (!list.length) return folders?.error ? <FolderError code={folders.error} className={className} /> : null;
  const removable = Boolean(folders.canRemove);
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <ul className="flex flex-wrap gap-1.5" aria-label={t`Folders this chat works in`}>
        {list.map((folder) => {
          const name = folder.name;
          const reachable = folders.supported ? folderReachable(folder, folders.grants) : null;
          return (
            <li
              key={folder.grant_id}
              className={cn(
                "inline-flex h-7 max-w-[18rem] items-center gap-1.5 rounded-md border border-border/70 bg-muted/50 pl-2 text-xs",
                removable ? "pr-0.5" : "pr-2",
                reachable === false && "border-dashed text-muted-foreground",
              )}
              title={reachable === false ? t`${name} is not on this computer` : name}
            >
              <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate font-medium">{name}</span>
              {reachable === false && (
                <span className="shrink-0 text-2xs">
                  <Trans>not on this computer</Trans>
                </span>
              )}
              {removable && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => folders.remove(folder.grant_id)}
                  aria-label={t`Remove ${name} from this chat`}
                  className="size-6 text-muted-foreground"
                >
                  <X aria-hidden />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {!folders.supported && (
        <p className="text-2xs text-muted-foreground">
          <Trans>Open Duct for desktop to keep working in these folders.</Trans>
        </p>
      )}
      <FolderError code={folders.error} />
    </div>
  );
}

function FolderError({ code, className }) {
  if (!code) return null;
  return (
    <p role="status" className={cn("text-2xs text-warning", className)}>
      {code === "too_many" ? (
        <Trans>A chat can work in up to 8 folders. Remove one to add another.</Trans>
      ) : code === "not_kept" ? (
        <Trans>These folders work now, but did not save to this chat. Reopened later, it will not have them.</Trans>
      ) : code === "pick_failed" ? (
        <Trans>The folder picker did not open. Try again.</Trans>
      ) : (
        <Trans>The folders did not save. Try again.</Trans>
      )}
    </p>
  );
}

/**
 * The paperclip, as a menu: Files (today's picker), Folder (the system
 * dialog), and up to three recent folders that attach in one click. Opening
 * it re-reads the grants, so a folder revoked in settings a moment ago is not
 * offered.
 */
export function AttachMenu({ folders, onFiles, disabled }) {
  const { t } = useLingui();
  const recent = recentFolders(folders.grants, folders.attached);
  const blocked = disabled || !folders.canAttach;
  return (
    <DropdownMenu onOpenChange={(open) => open && folders.refreshGrants()}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={t`Attach files or a folder`}
          title={t`Attach files or a folder`}
          className="text-muted-foreground"
        >
          <Paperclip aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <DropdownMenuItem onSelect={onFiles}>
          <FileUp aria-hidden />
          <span className="flex-1">
            <Trans>Files…</Trans>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => folders.pick()} disabled={blocked}>
          <FolderPlus aria-hidden />
          <span className="flex-1">
            <Trans>Folder…</Trans>
          </span>
        </DropdownMenuItem>
        {recent.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-2xs font-medium text-muted-foreground">
              <Trans>Recent folders</Trans>
            </DropdownMenuLabel>
            {recent.map((folder) => (
              <DropdownMenuItem
                key={folder.grant_id}
                onSelect={() => folders.attach(folder, "recent")}
                disabled={blocked}
              >
                <FolderOpen aria-hidden />
                <span className="flex-1 truncate">{folder.name}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
