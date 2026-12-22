"use client";

/**
 * The invitation, as the thing Rome used for one. A host broke a token in two
 * and gave the guest half (a *tessera hospitalis*); matching halves meant you
 * were expected. So the panel is cut down the middle: theirs and yours, apart
 * until you accept, and then the water runs across.
 *
 * One picture, cut twice by `clip-path` along the same crack, so the halves
 * can only fit each other. The crack keeps clear of the two beaks.
 *
 * `state` moves it (styles/invite.css): "apart" waits, "wrong" will not line
 * up (someone else's account), "joined" closes. The picture is decoration and
 * hidden from a screen reader; the two names under it are real text, and the
 * heading beside it says the same thing in words.
 */
export const TokenState = Object.freeze({ WAITING: "waiting", APART: "apart", WRONG: "wrong", JOINED: "joined" });

const SRC = "/art/mosaic/hospes.webp";
// The crack, top to bottom, as [x%, y%]: steps, because stone breaks along its tiles.
const CRACK = [
  [51.4, 0], [51.4, 6], [48.8, 6], [48.8, 13], [50, 13], [50, 24], [51.8, 24], [51.8, 31], [49, 31], [49, 38.4],
  [50.9, 38.4], [50.9, 44], [48.2, 44], [48.2, 51], [51.2, 51], [51.2, 58], [49.1, 58], [49.1, 67], [51.6, 67],
  [51.6, 76], [48.7, 76], [48.7, 85], [50.6, 85], [50.6, 93], [49.2, 93], [49.2, 100],
];
const crack = CRACK.map(([x, y]) => `${x}% ${y}%`).join(", ");
const LEFT = `polygon(0% 0%, ${crack}, 0% 100%)`;
const RIGHT = `polygon(100% 0%, ${crack}, 100% 100%)`;

export default function InviteToken({ state = TokenState.APART, theirs, yours }) {
  return (
    <figure className="invite-token" data-state={state}>
      <div className="invite-token-stone" aria-hidden="true">
        {[["theirs", LEFT], ["yours", RIGHT]].map(([side, clip]) => (
          <span key={side} className="invite-token-half" data-side={side}>
            <span style={{ backgroundImage: `url(${SRC})`, clipPath: clip }} />
          </span>
        ))}
        <span className="invite-token-water" />
      </div>
      <figcaption className="invite-token-names">
        <span>{theirs}</span>
        <span>{yours}</span>
      </figcaption>
    </figure>
  );
}
