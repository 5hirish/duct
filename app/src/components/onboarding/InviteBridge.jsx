"use client";

/**
 * The invitation, as a scene: a bridge, whoever invited you waiting on it, and
 * you arriving. The bird on the left is theirs, the one on the right is yours.
 *
 * The panel is always whole. An earlier version cut it in two, after the
 * broken token a Roman host gave a guest, and a torn picture on a page someone
 * has never seen reads as a page that failed to load.
 *
 * `state` moves the birds (styles/invite.css): "waiting" has only the host,
 * "apart" brings yours in from the edge, "near" is a step closer while the
 * join is on its way, with the host's wing held out, "away" turns yours round
 * (this invitation is for someone else), "met" is a wing-shake, with light
 * running down the channel. They keep a wing's length apart: beak to beak
 * reads as a kiss. One bird and one wing, drawn once and mirrored. The picture is hidden from a screen reader, names
 * included: the heading beside it says the same thing in words.
 */
export const BridgeState = Object.freeze({ WAITING: "waiting", APART: "apart", NEAR: "near", AWAY: "away", MET: "met" });

function Bird({ side, name }) {
  return (
    <span className="invite-bird" data-side={side}>
      {name && <span className="invite-bird-name">{name}</span>}
      <span className="invite-bird-hop">
        <span className="invite-bird-body">
          <img className="invite-wing" src="/art/mosaic/hospes-wing.webp" alt="" width={197} height={98} />
          <img src="/art/mosaic/hospes-bird.webp" alt="" width={261} height={226} />
        </span>
      </span>
    </span>
  );
}

export default function InviteBridge({ state = BridgeState.APART, host, guest }) {
  return (
    <div className="invite-bridge" data-state={state} aria-hidden="true">
      <img className="invite-bridge-panel" src="/art/mosaic/hospes.webp" alt="" width={640} height={640} />
      <span className="invite-bridge-water" />
      <span className="invite-bridge-walk">
        <Bird side="host" name={host} />
        <Bird side="guest" name={guest} />
      </span>
    </div>
  );
}
