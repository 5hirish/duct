"use client";

import { useLingui } from "@lingui/react/macro";
import { recordedAt } from "@/lib/editor";
import { formatDate, formatTime } from "@/lib/format";

/**
 * What a video is called on screen: its title, or, where the title is only
 * the name a recorder gave the file, when it was recorded. The stored title
 * is not touched, so a name the person gives later is shown as it is.
 *
 * @returns  (video) => string.
 */
export function useVideoName() {
  const { i18n, t } = useLingui();
  return (video) => {
    const title = video.title || video.path;
    const made = recordedAt(title);
    if (!made) return title;
    const locale = i18n.locale;
    const date = formatDate(made, { locale, withYear: made.getFullYear() !== new Date().getFullYear() });
    const time = formatTime(made, { locale });
    return t`Recorded ${date} at ${time}`;
  };
}
