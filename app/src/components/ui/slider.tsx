"use client"

import * as React from "react"
import { Slider as SliderPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * A stepped or continuous range. Keyboard: arrows move one `step`, Home and
 * End jump to the ends, Page Up/Down move ten. Give it an `aria-label` (or
 * `aria-labelledby`), and an `aria-valuetext` where the number alone says
 * little: all three go on the thumb, the focusable part, which has no text.
 *
 * `marks` draws a dot on the track at every step, which is how a stepped
 * slider says it is stepped without a row of words under it: the thumb
 * lands on a dot, and the dots the range has covered read as done. The
 * track grows to hold them.
 *
 * `tone="neutral"` is for a control that is moved all day and is never the
 * next step (a player's seek bar, its volume): ink, not the brand's orange.
 * `children` are drawn over the track and under the thumb, for marks at
 * places of the caller's own; `sliderAt` says where a value falls.
 */
// Half of the thumb used with `marks` (size-5), for the dots' inset.
const THUMB_HALF = "0.625rem"
// Half of the plain thumb (size-4), for the same inset.
const PLAIN_HALF = "0.5rem"

/** Where `share` (0 to 1) of the range falls, as a CSS `left`: Radix keeps the
 * thumb inside the track, so its centre runs from half a thumb in to half a
 * thumb short of the end. */
export function sliderAt(share: number, half = PLAIN_HALF) {
  return `calc(${half} + (100% - 2 * ${half}) * ${share})`
}

function Slider({
  className,
  defaultValue,
  value,
  min = 0,
  max = 100,
  step = 1,
  marks = false,
  tone = "primary",
  children,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  "aria-valuetext": valueText,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & {
  marks?: boolean
  tone?: "primary" | "neutral"
}) {
  const values = React.useMemo(
    () =>
      Array.isArray(value)
        ? value
        : Array.isArray(defaultValue)
          ? defaultValue
          : [min],
    [value, defaultValue, min]
  )
  const stops = marks ? Math.floor((max - min) / step) + 1 : 0
  const covered = values[values.length - 1]

  return (
    <SliderPrimitive.Root
      data-slot="slider"
      defaultValue={defaultValue}
      value={value}
      min={min}
      max={max}
      step={step}
      className={cn(
        "relative flex w-full touch-none items-center select-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track
        data-slot="slider-track"
        className={cn(
          "relative w-full grow overflow-hidden rounded-full",
          tone === "neutral" ? "bg-foreground/15" : "bg-muted",
          marks ? "h-4" : "h-1.5"
        )}
      >
        <SliderPrimitive.Range
          data-slot="slider-range"
          className={cn(
            "absolute h-full",
            tone === "neutral" ? "bg-foreground" : "bg-primary"
          )}
        />
        {marks &&
          Array.from({ length: stops }, (_, i) => {
            const at = min + i * step
            return (
              <span
                key={at}
                aria-hidden
                data-slot="slider-mark"
                data-covered={at <= covered || undefined}
                className="absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground data-covered:bg-primary-foreground"
                // The dots run the span the thumb does, or it misses the end ones.
                style={{ left: sliderAt((at - min) / (max - min), THUMB_HALF) }}
              />
            )
          })}
      </SliderPrimitive.Track>
      {children}
      {values.map((_, index) => (
        <SliderPrimitive.Thumb
          data-slot="slider-thumb"
          key={index}
          aria-label={label}
          aria-labelledby={labelledBy}
          aria-valuetext={valueText}
          className={cn(
            "block shrink-0 rounded-full shadow-sm ring-ring/40 transition-[box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden disabled:pointer-events-none",
            tone === "neutral"
              ? "border-2 border-background bg-foreground"
              : "border border-primary bg-background",
            marks ? "size-5" : "size-4"
          )}
        />
      ))}
    </SliderPrimitive.Root>
  )
}

export { Slider }
