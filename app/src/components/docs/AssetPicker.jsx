"use client";

/** The project's own pictures, to put one in a document. */

import { useEffect, useState } from "react";
import { Images } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import EmptyState from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { listAssets, mediaUrl } from "@/lib/contentApi";
import { mediaTitle } from "@/lib/mediaAssets";

const isPicture = (asset) => String(asset.mime_type || "").startsWith("image/") && asset.asset_type !== "font";

export function AssetPicker({ projectId, onPick, onClose, load = listAssets }) {
  const { t } = useLingui();
  const [assets, setAssets] = useState(null);
  useEffect(() => {
    let live = true;
    load(projectId).then((rows) => live && setAssets(rows.filter(isPicture)), () => live && setAssets([]));
    return () => { live = false; };
  }, [projectId, load]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-w-2xl flex-col gap-4">
        <DialogTitle><Trans>Your library</Trans></DialogTitle>
        {assets?.length === 0 ? (
          <EmptyState icon={Images} title={t`No pictures yet`}>
            <Trans>What Duct makes and what you add shows up here.</Trans>
          </EmptyState>
        ) : (
          <ul className="grid max-h-[60vh] grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-3 overflow-y-auto p-1">
            {assets
              ? assets.map((asset) => {
                  const name = mediaTitle(asset) || t`Picture`;
                  return (
                    <li key={asset.id}>
                      <button type="button" onClick={() => onPick(asset)} aria-label={name} title={name} className="block aspect-square w-full overflow-hidden rounded-lg bg-muted outline-none ring-offset-2 ring-offset-background hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-ring">
                        <img src={mediaUrl(asset.url)} alt="" loading="lazy" className="size-full object-cover" />
                      </button>
                    </li>
                  );
                })
              : Array.from({ length: 8 }, (_, i) => <li key={i}><Skeleton className="aspect-square w-full rounded-lg" /></li>)}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
