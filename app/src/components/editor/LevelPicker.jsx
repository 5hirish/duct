"use client";

// How hard to cut: three settings and one line saying what the chosen one
// takes out. Said before the proposal, because a level is a promise about
// what cannot happen (at Light no sentence is dropped) and the backend holds
// the model to it after the call.

import { useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LEVELS } from "./copy";

/**
 * @param value     A `CutLevel`.
 * @param onChange  (level) => void.
 * @param label     The group's accessible name.
 * @param disabled  While a step is running.
 * @param layout    "stack" puts what the level does under the buttons; "row"
 *                  beside them, where there is the width (a dialog's row).
 */
export default function LevelPicker({ value, onChange, label, disabled, layout = "stack", className }) {
  const { i18n } = useLingui();
  const chosen = LEVELS.find((l) => l.value === value) || LEVELS[1];
  return (
    <div className={cn("flex gap-2", layout === "row" ? "flex-wrap items-center gap-x-3" : "flex-col", className)}>
      <div role="radiogroup" aria-label={label} className="inline-flex w-fit gap-0.5 rounded-lg border p-0.5">
        {LEVELS.map((level) => (
          <Button
            key={level.value}
            type="button"
            role="radio"
            aria-checked={level.value === chosen.value}
            size="sm"
            variant={level.value === chosen.value ? "secondary" : "ghost"}
            disabled={disabled}
            onClick={() => onChange(level.value)}
          >
            {i18n._(level.label)}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{i18n._(chosen.says)}</p>
    </div>
  );
}
