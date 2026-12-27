/**
 * A provider's mark on the warm square, at the size its card calls for.
 *
 * One component because the mark is how a person recognises an account: the
 * card on Your AI, the choice on a job's page and the way to pay inside the
 * connect dialog are the same account, and three hand-sized squares drifted
 * into three sizes within a day.
 *
 * `md` is the tile every list uses. `lg` is the card where the account is the
 * subject: the name beside it is the largest text on the card, and a 40px mark
 * next to it read as a bullet.
 */

import { LOGOS } from "@/components/connections/logos";
import { PROVIDER_LOGO_KEY } from "@/lib/modelTiers";
import { cn } from "@/lib/utils";

const SIZES = {
  md: "size-10 rounded-lg [&_img]:size-6 [&_svg]:size-5",
  lg: "size-12 rounded-xl [&_img]:size-7 [&_svg]:size-7",
};

export default function SourceMark({ providerId, size = "md", className, children }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center bg-muted text-muted-foreground",
        SIZES[size],
        className
      )}
    >
      {children ?? LOGOS[PROVIDER_LOGO_KEY[providerId] || providerId]}
    </span>
  );
}
