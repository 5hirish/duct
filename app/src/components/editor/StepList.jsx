"use client";

// What a wait is made of, ticking off: done, now, still to come. The state is
// a mark and a weight, never colour alone.

import { Check, Circle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** @param steps  `[{ key, label, detail?, state: "done" | "now" | "next" }]` */
export default function StepList({ steps, className }) {
  return (
    <ol className={cn("flex flex-col gap-1.5 text-xs", className)}>
      {steps.map(({ key, label, detail, state }) => (
        <li key={key} aria-current={state === "now" ? "step" : undefined} className={cn("flex items-start gap-2", state === "now" ? "font-medium" : "text-muted-foreground")}>
          {state === "done" ? (
            <Check className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
          ) : state === "now" ? (
            <Spinner className="mt-0.5 size-3.5 shrink-0 text-info" />
          ) : (
            <Circle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">{label}</span>
          {detail && <span className="shrink-0 font-normal tabular-nums text-muted-foreground">{detail}</span>}
        </li>
      ))}
    </ol>
  );
}
