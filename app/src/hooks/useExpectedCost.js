"use client";

import { useLingui } from "@lingui/react/macro";
import { expectedCost } from "@/lib/editor";
import { formatCost } from "@/lib/usageApi";

/**
 * About what a recording will cost on the person's own keys, as words to start
 * a sentence with: "About $0.06", "Less than a cent". Null where it is not
 * known, and where it costs nothing (a plan, a model of their own): there is
 * then nothing to warn about.
 *
 * @returns  (speech, seconds, { transcribed }) => string | null
 */
export function useExpectedCost() {
  const { t } = useLingui();
  return (speech, seconds, options) => {
    const usd = expectedCost(speech, seconds, options);
    if (!usd) return null;
    if (usd < 0.01) return t`Less than a cent`;
    const price = formatCost(usd);
    return t`About ${price}`;
  };
}
