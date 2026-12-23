"use client";

/**
 * The Apps page (#915): every app listed in the project as a card, and which
 * of them this person keeps in their sidebar.
 *
 * Given its state, not reading it: `app/(app)/apps/page.jsx` hands it
 * `useApps()`, and /preview hands it fixtures, so the page at three pins, at
 * the cap and on day one are all reachable without a backend.
 *
 * The count in the header is the one piece of state that changes what a
 * click does: at the cap it says what to do about it, and the cards that are
 * not pinned stop offering Pin. The cap is the server's number. Until a
 * response has said it, nothing here names one.
 *
 * With no apps there is nothing to count or pin, so the header keeps only
 * its title and the page's body is the invitation onto Canvas (AppsInvite).
 * While every listed app is one Duct made, the invitation follows the grid
 * as a section, and the header's button is the filled one: asking for her
 * first is then the thing the page most wants done. Once one app is hers it
 * is an outline button again and the invitation is gone. Which of the three
 * is `invitationFor` in lib/appPins.js; a screen has one filled button.
 */

import Link from "next/link";
import { Trans, useLingui } from "@lingui/react/macro";
import LoadError from "@/components/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, TileGrid } from "@/components/ui/page";
import { Reveal } from "@/components/ui/reveal";
import { AppsInvitation, invitationFor, isPinned, pinCount } from "@/lib/appPins";
import { canvasHref } from "@/lib/canvasLinks";
import AppCard, { AppCardSkeleton } from "./AppCard";
import AppsInvite from "./AppsInvite";
import { PinRefusalNote } from "./PinToggle";

// A card reads best near 24rem wide: wider, and the look inside outgrows the
// two lines under it. Three columns stay close to that under the page's own
// cap; one column and two are held to it here, with the room left over on
// the right, where a left-aligned page keeps it.
const GRID = "max-w-sm @xl:max-w-195 @4xl:max-w-none";
const SKELETON_CARDS = 3;

/** The header's way onto a blank canvas, where an app is asked for. */
function MakeAppButton({ filled = false }) {
  return (
    <Button size="sm" variant={filled ? "default" : "outline"} className="pointer-coarse:h-11" asChild>
      <Link href={canvasHref()}><Trans>Ask Duct to make one</Trans></Link>
    </Button>
  );
}

/**
 * @param apps, pins, maxPins, members  As `useApps` returns them.
 * @param loading   The first read is out.
 * @param error     That read's message, when it failed.
 * @param refusal   A `PinRefusal` after a pin that did not stick, or "".
 * @param loadRow   Passed to every card (a fixture in /preview).
 */
export default function AppsView({
  apps = [],
  pins = [],
  maxPins = 0,
  members = 0,
  loading = false,
  error = "",
  refusal = "",
  onTogglePin,
  onRetry,
  loadRow,
}) {
  const { t } = useLingui();
  const { count, max, full } = pinCount(pins, maxPins);
  const settled = !loading && !error;
  const listed = settled && apps.length > 0;
  const invitation = settled ? invitationFor(apps) : AppsInvitation.NONE;

  return (
    <Page>
      <PageHeader
        title={<Trans>Apps</Trans>}
        status={<Trans>Small tools you open again and again.</Trans>}
        // The rule and its reason are how the page works, so they wait behind
        // the "?" (ui/page). On one line with the sentence above they are
        // wider than this column on a tablet and in the desktop app's window.
        help={listed && max > 0 && (
          <Trans>Pin up to {max}, so the sidebar stays short. Your pinned apps sit under Apps in the sidebar.</Trans>
        )}
        actions={listed && (
          <>
            {max > 0 && (
              <Badge variant="secondary" className="h-8 px-3 font-normal tabular-nums">
                {full
                  ? <Trans>{count} of {max} pinned · unpin one to pin another</Trans>
                  : <Trans>{count} of {max} pinned</Trans>}
              </Badge>
            )}
            <MakeAppButton filled={invitation === AppsInvitation.COMPACT} />
          </>
        )}
      />

      {loading && (
        <div className="@container" role="status" aria-label={t`Loading your apps`}>
          <TileGrid cols={3} className={GRID}>
            {Array.from({ length: SKELETON_CARDS }, (_, i) => <AppCardSkeleton key={i} />)}
          </TileGrid>
        </div>
      )}

      {!loading && error && <LoadError what={t`your apps`} detail={error} onRetry={onRetry} />}

      {invitation === AppsInvitation.FULL && <AppsInvite />}

      {listed && (
        <Reveal className="@container flex flex-col gap-3">
          <PinRefusalNote refusal={refusal} max={max} />
          <TileGrid cols={3} className={GRID}>
            {apps.map((app) => {
              const pinned = isPinned(pins, app.app_id);
              return (
                <AppCard
                  key={app.app_id}
                  app={app}
                  pinned={pinned}
                  full={full}
                  members={members}
                  onTogglePin={onTogglePin}
                  loadRow={loadRow}
                />
              );
            })}
          </TileGrid>
        </Reveal>
      )}

      {invitation === AppsInvitation.COMPACT && <AppsInvite compact />}
    </Page>
  );
}
