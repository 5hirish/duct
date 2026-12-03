"use client";

// The folders this computer has granted to Duct (issue #603), as tiles among
// the person's connected sources on the Toolbox: a folder is one more thing
// Duct can reach, so it sits with the rest of them, in the same card. It
// opens a panel that says what Duct does there and holds Revoke, which takes
// effect at once in every chat that had the folder.
//
// Names only, never a path: the page never sees one (lib/folders.js).
// Desktop app 0.8.0 and later; nothing is drawn anywhere else.

import { useState } from "react";
import { FolderOpen } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatDate } from "@/lib/format";
import ConnectorDialog from "./ConnectorDialog";
import ConnectorDot from "./ConnectorDot";
import ConnectorTile from "./ConnectorTile";

/** One tile per grant, for `ConnectorBrowser`'s `extras`: a folder that has
 *  gone missing counts under Needs attention. */
export function folderTiles(folders) {
  if (!folders?.supported || !Array.isArray(folders.grants)) return [];
  return folders.grants.map((grant) => ({
    id: `folder:${grant.grant_id}`,
    attention: grant.available === false,
    node: <FolderTile key={grant.grant_id} grant={grant} onRevoke={folders.revoke} />,
  }));
}

export function FolderTile({ grant, onRevoke }) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const { confirm, dialog } = useConfirm();
  const name = grant.name;
  const found = grant.available !== false;
  const used = grant.last_used ? formatDate(new Date(grant.last_used * 1000), { locale: i18n.locale }) : "";
  const logo = <FolderOpen aria-hidden="true" />;
  const description = !found
    ? t`Moved or deleted since it was attached, so chats that had it cannot reach it.`
    : used
      ? t`Last used ${used}.`
      : t`On this computer. Attach it to a chat from the paperclip.`;
  const status = found ? t`On this computer` : t`Not found`;
  const tone = found ? "on" : "partial";

  async function revoke() {
    const ok = await confirm({
      title: t`Revoke ${name}?`,
      description: t`Every chat that has this folder loses it at once. The files stay where they are; Duct keeps no copy.`,
      action: t`Revoke`,
      destructive: true,
    });
    if (!ok) return;
    if (await onRevoke(grant.grant_id)) setOpen(false);
  }

  return (
    <>
      <ConnectorTile
        logo={logo}
        title={name}
        description={description}
        kind={t`Folder · this computer`}
        tone={tone}
        status={status}
        onClick={() => setOpen(true)}
      />
      <ConnectorDialog
        open={open}
        onOpenChange={setOpen}
        logo={logo}
        title={name}
        description={t`A folder on this computer. In a chat it is attached to, Duct reads the files here and saves what it makes beside them. Nothing uploads, and nothing outside this folder can be reached.`}
        status={<ConnectorDot tone={tone} label={status} />}
        footer={
          <Button variant="outline" onClick={revoke}>
            <Trans>Revoke</Trans>
          </Button>
        }
      >
        <p className="text-sm text-muted-foreground">
          {found ? (
            used ? (
              <Trans>Last used {used}. Add it to any chat from the paperclip, under Recent folders.</Trans>
            ) : (
              <Trans>Add it to any chat from the paperclip, under Recent folders.</Trans>
            )
          ) : (
            <Trans>
              Duct cannot find it where it was. Revoke it, then add the folder again from its new place.
            </Trans>
          )}
        </p>
      </ConnectorDialog>
      {dialog}
    </>
  );
}
