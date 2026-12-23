"use client";

// How hard to cut: three settings and one line saying what the chosen one
// takes out. The same row serves any choice of a few with a sentence each
// (`options`): who can see a published video is the second. Said before the proposal, because a level is a promise about
// what cannot happen (at Light no sentence is dropped) and the backend holds
// the model to it after the call.

import { useLingui } from "@lingui/react/macro";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { LEVELS } from "./copy";

/**
 * @param value     A `CutLevel`, or one of `options`' values.
 * @param options   `[{ value, label, says }]` of `msg` descriptors; the cut levels unless given.
 * @param onChange  (level) => void.
 * @param label     The group's accessible name.
 * @param disabled  While a step is running.
 * @param layout    "stack" puts what the level does under the buttons; "row"
 *                  beside them, where there is the width (a dialog's row).
 */
export default function LevelPicker({ value, onChange, label, disabled, layout = "stack", options = LEVELS, className }) {
  const { i18n } = useLingui();
  const chosen = options.find((l) => l.value === value) || options[Math.min(1, options.length - 1)];
  return (
    <div className={cn("flex gap-2", layout === "row" ? "flex-wrap items-center gap-x-3" : "flex-col", className)}>
      <Segmented
        aria-label={label}
        value={chosen.value}
        onChange={onChange}
        disabled={disabled}
        options={options.map((o) => ({ value: o.value, label: i18n._(o.label) }))}
      />
      <p className="text-xs text-muted-foreground">{i18n._(chosen.says)}</p>
    </div>
  );
}
