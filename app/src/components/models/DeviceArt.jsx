/**
 * This computer, drawn: a laptop with one light on its screen.
 *
 * The light is the state. Lit, in the brand's orange, a model is on this
 * computer and ready; a dashed ring, nothing is yet. It stands where a
 * provider's logo would on a card, at the size of a subject and not a bullet,
 * because the computer is the one "account" with no logo of its own.
 *
 * `small` is the row's mark: the same idea at 16px, where a drawing would be
 * a smudge, so it is the icon set's laptop.
 */

import { Laptop } from "lucide-react";
import { cn } from "@/lib/utils";

export default function DeviceArt({ lit = false, small = false, className }) {
  if (small) {
    return <Laptop aria-hidden="true" className={cn(lit ? "text-foreground" : "text-muted-foreground", className)} strokeWidth={1.75} />;
  }
  return (
    <svg
      viewBox="0 0 96 64"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("h-12 w-[4.5rem] shrink-0 text-foreground/80", className)}
    >
      <rect x="18" y="6" width="60" height="40" rx="4" />
      <path d="M8 50h80v2a5 5 0 0 1-5 5H13a5 5 0 0 1-5-5z" />
      <path d="M42 50v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
      {lit ? (
        <circle cx="48" cy="26" r="6.5" className="fill-brand stroke-none" />
      ) : (
        <circle cx="48" cy="26" r="6.5" className="stroke-control" strokeDasharray="2.5 2.5" />
      )}
    </svg>
  );
}
