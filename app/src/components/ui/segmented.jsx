"use client";

// One of a few, picked in place and applied at once: List / Kanban / Calendar,
// 30 / 90 days, Light / Medium / Heavy. It looks like ui/tabs, which is for
// moving between panels; this one is a set of radio buttons, because it
// changes how the same thing is shown or done.
//
// It fits its space by itself. The row wraps when it runs out of width, and a
// label breaks only in a space too narrow for it alone (button.tsx says when),
// so no caller sets a width, a height or a wrap.

import { cva } from "class-variance-authority";
import { RadioGroup } from "radix-ui";

import { cn } from "@/lib/utils";

// Under a finger each choice answers across 44px by an invisible ring: the row
// keeps its height, and the ring stays inside the 8px gap a toolbar leaves. The
// width is in px because a finger does not grow with the reader's text.
const segmentVariants = cva(
  "relative inline-flex min-w-0 items-center justify-center gap-1.5 rounded-md border border-transparent font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-70 disabled:hover:text-muted-foreground data-[state=checked]:bg-background data-[state=checked]:text-foreground data-[state=checked]:shadow-xs dark:data-[state=checked]:border-input dark:data-[state=checked]:bg-input/30 @max-2xs:px-2 @max-2xs:text-center @max-2xs:whitespace-normal pointer-coarse:min-w-[44px] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      size: {
        // 32px with the track, the height of a small Button beside it.
        default: "min-h-7 px-3 text-sm pointer-coarse:after:-inset-y-2.25",
        sm: "min-h-6 px-2.5 text-xs pointer-coarse:after:-inset-y-2.75",
      },
    },
    defaultVariants: { size: "default" },
  }
);

/**
 * Name it with `aria-label` or `aria-labelledby`: a radio group with no name
 * is read out as loose choices.
 *
 * @param value     The chosen option's `value`.
 * @param onChange  (value) => void, called only when the choice changes.
 * @param options   `[{ value, label, icon?, title? }]`. A value may be a number.
 * @param size      "default" beside controls, "sm" inside a dense tool.
 * @param disabled  While a change is being saved or a step runs.
 */
export function Segmented({ value, onChange, options, size, className, ...props }) {
  return (
    <RadioGroup.Root
      data-slot="segmented"
      // Radix compares text, so the caller's own value is looked up again.
      value={String(value)}
      onValueChange={(next) => onChange(options.find((o) => String(o.value) === next).value)}
      // The row has two ends: one press past the first must not pick the last.
      loop={false}
      className={cn("relative inline-flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5", className)}
      {...props}
    >
      {options.map(({ value: own, label, icon: Icon, title }) => (
        <RadioGroup.Item key={own} value={String(own)} title={title} className={segmentVariants({ size })}>
          {Icon && <Icon aria-hidden />}
          {label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
