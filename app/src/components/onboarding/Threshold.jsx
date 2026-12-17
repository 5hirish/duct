import { Trans } from "@lingui/react/macro";
import MosaicPanel from "@/components/MosaicPanel";

/**
 * The story column: the left side of the signed-out frame, which the front
 * door and `/start` share so that pressing the front door's button changes
 * only the stage beside it.
 *
 * A panel, one headline, one line and three promises, then whatever the
 * caller hangs at the foot (the aqueduct). The promises stay put through the
 * steps on purpose: they are what does not change while the stage does. The
 * front door passes its own, which name what she came for (the ad, the
 * pages, her yes); the steps keep these, which say how the check works.
 *
 * Hidden below 64rem by `.start-threshold-inner`, where the frame is one
 * column and the stage has to be the first thing read.
 */
export default function Threshold({ panel, headline, lede, promises, children, className = "" }) {
  return (
    <aside className={`start-threshold ${className}`.trim()}>
      <div className="start-threshold-inner">
        <MosaicPanel name={panel} size={240} className="start-mosaic" />
        <h2 className="start-headline">{headline}</h2>
        <p className="start-lede">{lede}</p>
        <ul className="start-promises start-promises--tiles">
          {promises || (
            <>
              <li><Trans>Reads your site the way Google does</Trans></li>
              <li><Trans>Answers first, asks second</Trans></li>
              <li><Trans>The full audit in about three minutes</Trans></li>
            </>
          )}
        </ul>
      </div>
      {children}
    </aside>
  );
}
