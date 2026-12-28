"use client";

import { useLingui } from "@lingui/react/macro";
import { platformMeta } from "@/components/content/platformGlyphs";
import { SlotReason } from "@/lib/contentEnums";

/**
 * Why Duct suggests the hour it does, as one sentence: `(slot, channel)`,
 * with `slot` as `getBestSlot` answers it. The drafts queue shows it on a
 * card, and it stands beside the time in the publish dialog wherever that
 * dialog opens on a suggestion (the queue, and an app through `publish_post`).
 */
export function useSlotLine() {
  const { t } = useLingui();
  return (slot, channel) => {
    const channelLabel = platformMeta(channel).label;
    const posts = slot?.posts || 0;
    return slot?.reason === SlotReason.HISTORY
      ? t`Your best hour on ${channelLabel}, from ${posts} posts with numbers.`
      : t`A good default for ${channelLabel} until five posts have numbers.`;
  };
}
