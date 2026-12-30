"use client";

import { Trans } from "@lingui/react/macro";
import { useAppBar } from "@/components/ui/app-bar";
import { PageHeader } from "@/components/ui/page";

/** Where Content Studio's own screens sit. */
export const STUDIO = "/content";

// The parents its workspaces name in the top bar, as PageHeader's `trail`.
// Posts and Plans are tabs of the hub, so each goes to its tab: as a folder
// of its own, "Posts" above a post was a 404 until 2026-11-09.
const studio = { href: STUDIO, label: <Trans>Content Studio</Trans> };
/** Above the plan board. */
export const STUDIO_TRAIL = [studio];
/** Above a post. */
export const POSTS_TRAIL = [studio, { href: `${STUDIO}?tab=posts`, label: <Trans>Posts</Trans> }];
/** Above a plan being made or revised. */
export const PLANS_TRAIL = [studio, { href: `${STUDIO}?tab=plans`, label: <Trans>Plans</Trans> }];

/**
 * Content Studio's header, drawn by the tab on screen. The name stays; the
 * line of state, the "?" and the buttons are the tab's, so the bar's buttons
 * change with the tab (Posts has New post, Library has New format). A tab
 * draws exactly one, in every state it has, loading and empty included.
 *
 * Nothing where there is no bar: a tab drawn alone (a /preview scene) is not
 * the page, and a title band over it would be one the app never draws.
 */
export default function StudioHeader(props) {
  const bar = useAppBar();
  if (!bar) return null;
  return <PageHeader title={<Trans>Content Studio</Trans>} {...props} />;
}
