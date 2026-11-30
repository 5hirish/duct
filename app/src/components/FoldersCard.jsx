"use client";

/**
 * The folders Duct can reach on this computer (issue #603), each with Revoke.
 *
 * A folder is granted the first time someone picks it from a chat's
 * paperclip, and the grant lives in the desktop shell, on this computer only.
 * This card is the one place to see them all and take one away; revoking
 * takes effect at once, in every chat that had it, at the agent's next file
 * call. It sits with the telemetry switch because both answer "what can
 * leave, or be reached on, my machine".
 *
 * Renders nothing outside a desktop shell that has folders (0.8.0 and later).
 * `FoldersPanel` is the card without the shell, exported for `/preview`.
 */

import { useCallback, useEffect, useState } from "react";
import { FolderLock, FolderOpen } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";

import { Button } from "@/components/ui/button";
import { foldersSupported, listGrants, revokeGrant } from "@/lib/folders";
import { formatDate } from "@/lib/format";

export default function FoldersCard() {
  const [supported, setSupported] = useState(false);
  const [grants, setGrants] = useState(null);
  const [revoking, setRevoking] = useState("");
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      setGrants(await listGrants());
    } catch {
      // Unknown, not empty: "None yet" would be false.
      setGrants(null);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    foldersSupported().then((ok) => {
      if (!alive) return;
      setSupported(ok);
      if (ok) load();
    });
    return () => {
      alive = false;
    };
  }, [load]);

  const revoke = useCallback(
    async (grantId) => {
      setRevoking(grantId);
      setError(false);
      try {
        await revokeGrant(grantId);
        await load();
      } catch {
        setError(true);
      } finally {
        setRevoking("");
      }
    },
    [load],
  );

  if (!supported) return null;
  return <FoldersPanel grants={grants} revoking={revoking} error={error} onRevoke={revoke} />;
}

export function FoldersPanel({ grants, revoking = "", error = false, onRevoke }) {
  const { t, i18n } = useLingui();
  return (
    <article className="conn-panel">
      <span className="conn-tile-logo" aria-hidden="true">
        <FolderLock size={20} strokeWidth={1.7} />
      </span>
      <div className="conn-tile-body">
        <div className="conn-tile-top">
          <span className="conn-tile-title">
            <Trans>Folders on this computer</Trans>
          </span>
        </div>
        <p className="conn-tile-desc">
          <Trans>
            Duct can work only in the folders you attached to a chat. The files stay here; revoking one takes effect at
            once, in every chat.
          </Trans>
        </p>

        {grants === null ? null : grants.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            <Trans>None yet. Attach one from the paperclip in a chat.</Trans>
          </p>
        ) : (
          <ul className="mt-2.5 flex flex-col divide-y divide-border/60 rounded-lg border border-border/60">
            {grants.map((grant) => {
              const name = grant.name;
              const used = grant.last_used
                ? formatDate(new Date(grant.last_used * 1000), { locale: i18n.locale })
                : "";
              return (
                <li key={grant.grant_id} className="flex items-center gap-2.5 px-3 py-2">
                  <FolderOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium break-words">{name}</span>
                    <span className="block text-2xs text-muted-foreground">
                      {!grant.available ? (
                        <Trans>Moved or deleted since it was attached</Trans>
                      ) : used ? (
                        <Trans>Last used {used}</Trans>
                      ) : null}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={Boolean(revoking)}
                    onClick={() => onRevoke?.(grant.grant_id)}
                    aria-label={t`Revoke ${name}`}
                  >
                    {revoking === grant.grant_id ? <Trans>Revoking…</Trans> : <Trans>Revoke</Trans>}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}

        {error && (
          <p role="alert" className="mt-1.5 text-xs text-destructive">
            <Trans>That folder could not be revoked. Try again.</Trans>
          </p>
        )}
      </div>
    </article>
  );
}
