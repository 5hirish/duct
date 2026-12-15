"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Switchable views inside one section: keeps a multi-angle report compact
 * while each tab renders a real catalogue block (and keeps its own pin
 * pointer into the run).
 */
export default function Tabs({ block, ctx }) {
  const baseId = useId();
  const tabs = (Array.isArray(block.tabs) ? block.tabs : []).filter((t) => t?.child && (!ctx.shown || ctx.shown(t.child)));
  const [selected, setSelected] = useState(() => tabs[0]?.id || "");
  if (tabs.length === 0) return null;
  const active = tabs.find((t) => t.id === selected) || tabs[0];

  const onKeyDown = (e, index) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : (index + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
    setSelected(tabs[next].id);
  };

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {block.title && <h2 className="text-sm font-semibold">{block.title}</h2>}
        <div
          role="tablist"
          aria-label={block.title || undefined}
          className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-lg bg-muted p-1"
        >
          {tabs.map((tab, i) => {
            const on = tab.id === active.id;
            return (
              <button
                key={tab.id}
                id={`${baseId}-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={`${baseId}-panel-${tab.id}`}
                tabIndex={on ? 0 : -1}
                onClick={() => setSelected(tab.id)}
                onKeyDown={(e) => onKeyDown(e, i)}
                className={cn(
                  "min-h-8 rounded-md px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  on ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {ctx.text ? ctx.text(tab.label) : tab.label}
              </button>
            );
          })}
        </div>
      </div>
      <div
        id={`${baseId}-panel-${active.id}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${active.id}`}
        className="min-w-0"
      >
        {ctx.draw(active.child)}
      </div>
    </section>
  );
}
