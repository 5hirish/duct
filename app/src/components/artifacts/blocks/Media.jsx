"use client";

import AssetMedia from "@/components/media/AssetMedia";
import { cn } from "@/lib/utils";

/**
 * Pictures and clips in a report: what a thing looks like, beside the numbers
 * about it. The run names each by id and the app asks Duct for the file
 * (lib/mediaAssets.js). One takes the width; more stand side by side.
 */
export default function Media({ block }) {
  const items = block.items || [];
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <div className={cn("grid items-start gap-4", items.length > 1 && "@lg:grid-cols-2")}>
        {items.map((item, i) => (
          <figure key={`${item.asset}-${i}`} className="flex min-w-0 flex-col gap-1.5">
            <AssetMedia id={item.asset} alt={item.caption} zoom className="mx-0" />
            {item.caption && <figcaption className="text-xs text-muted-foreground">{item.caption}</figcaption>}
          </figure>
        ))}
      </div>
      {block.note && <p className="text-xs text-muted-foreground">{block.note}</p>}
    </section>
  );
}
