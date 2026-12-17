"use client";

// The onboarding flow is one aqueduct: a channel along the top, one arch per
// step underneath. Water is the only blue on the page, the same rule the
// mosaic panels keep, and it advances one arch as each step is reached. On the
// front door the channel is dry: the water starts when the button is pressed.
//
// The strip is three pictures, drawn on the design canvas (#750), and not a
// drawing in code: dry, the first arch lit, the first two lit. They are laid
// over each other so the next one fades in over the last.
//
// The pictures are decorative and the list beneath them is the accessible
// truth: each step's label and state are real text, and the current one
// carries aria-current.

import { useLingui } from "@lingui/react/macro";
import { cn } from "@/lib/utils";

export const STEP_DONE = "done";
export const STEP_ACTIVE = "active";
export const STEP_TODO = "todo";
// A step that was skipped rather than finished.
export const STEP_DRY = "dry";

const PICTURES = ["/art/aqueduct/0.webp", "/art/aqueduct/1.webp", "/art/aqueduct/2.webp"];

/**
 * @param {{ key: string, label: string, state: string }[]} steps
 * @param {number} reached: how many arches the water has got to, 0 to 2. The
 *   third is the audit itself, which runs on the next page.
 */
export default function Aqueduct({ steps, reached = 0, className }) {
  const { t } = useLingui();

  return (
    <div className={cn("aqueduct", className)}>
      <div className="aqueduct-strip" aria-hidden="true">
        {PICTURES.slice(0, reached + 1).map((src) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={src} src={src} alt="" width="480" height="150" />
        ))}
      </div>
      <ol className="aqueduct-steps" aria-label={t`Setup steps`}>
        {steps.map((step, i) => {
          // Read after the label, so the screen reader hears "Your site — done".
          const note =
            step.state === STEP_DONE
              ? t`— done`
              : step.state === STEP_ACTIVE
                ? t`— current step`
                : step.state === STEP_DRY
                  ? t`— skipped`
                  : "";
          return (
            <li
              key={step.key}
              className={cn("aqueduct-step", `aqueduct-step-${step.state}`)}
              aria-current={step.state === STEP_ACTIVE ? "step" : undefined}
            >
              <span className="aqueduct-step-index" aria-hidden="true">
                {["I", "II", "III", "IV", "V"][i] || i + 1}
              </span>
              <span className="aqueduct-step-label">{step.label}</span>
              <span className="sr-only">{note ? ` ${note}` : null}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
