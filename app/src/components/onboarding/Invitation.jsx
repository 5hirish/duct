"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import GoogleSignInButton from "@/components/GoogleSignInButton";
import MosaicPanel, { MOSAIC } from "@/components/MosaicPanel";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import InviteToken, { TokenState } from "./InviteToken";
import TesseraBurst from "./TesseraBurst";

/** What the page is showing. `app/invite/[token]/page.jsx` decides which. */
export const InviteState = Object.freeze({
  LOADING: "loading",
  GONE: "gone", // expired, used, or never was
  SIGNED_OUT: "signed_out",
  WRONG_ACCOUNT: "wrong_account",
  READY: "ready",
  JOINING: "joining",
  JOINED: "joined",
});

const TOKEN = {
  [InviteState.LOADING]: TokenState.WAITING,
  [InviteState.WRONG_ACCOUNT]: TokenState.WRONG,
  [InviteState.JOINED]: TokenState.JOINED,
};

/** "Maya" from "Maya Lindqvist"; "" when all we have is an address. */
function firstName(name = "") {
  return name.includes("@") ? "" : name.trim().split(/\s+/)[0];
}

/**
 * An invitation, opened. The token on one side; who, what and one button on
 * the other. The button signs in and joins: someone who pressed it has said
 * yes, so nobody is asked twice (the page finishes the job on the way back).
 */
export default function Invitation({ state, invitation, viewerEmail = "", error = "", onJoin, onSwitchAccount }) {
  const { t } = useLingui();

  if (state === InviteState.GONE) {
    return (
      <section className="invite">
        <MosaicPanel name={MOSAIC.fractum} size={320} className="invite-gone" />
        <div className="invite-words">
          <h1><Trans>This invitation has run out</Trans></h1>
          <p>
            {error || t`It expired, or someone already used it.`}{" "}
            <Trans>Ask whoever sent it for a new one; it takes them a moment.</Trans>
          </p>
          <Button asChild variant="outline" size="lg" className="invite-go">
            <a href="/"><Trans>I already have access</Trans></a>
          </Button>
        </div>
      </section>
    );
  }

  const inviter = invitation?.inviter_name || invitation?.inviter_email || "";
  const host = firstName(invitation?.inviter_name);
  const project = invitation?.project_name || t`a project`;
  const email = invitation?.invited_email || "";
  const joined = state === InviteState.JOINED;
  const joining = state === InviteState.JOINING;

  return (
    <section className="invite" aria-busy={state === InviteState.LOADING || joining}>
      <div className="invite-stage">
        <InviteToken
          state={TOKEN[state] || TokenState.APART}
          theirs={joined ? project : host ? t`${host}’s half` : t`Their half`}
          yours={joined ? "" : t`Your half`}
        />
        {joined && <TesseraBurst />}
      </div>

      {state === InviteState.LOADING ? (
        <div className="invite-words">
          <p className="flex items-center gap-2" role="status"><Spinner className="size-4" /> <Trans>Opening your invitation…</Trans></p>
        </div>
      ) : joined ? (
        <div className="invite-words" role="status">
          <h1><Trans>You&rsquo;re in</Trans></h1>
          <p><Trans>Opening {project}…</Trans></p>
        </div>
      ) : (
        <div className="invite-words">
          <h1>
            {inviter ? (
              <Trans>{inviter} invited you to <em>{project}</em></Trans>
            ) : (
              <Trans>You&rsquo;re invited to <em>{project}</em></Trans>
            )}
          </h1>
          <p>
            <Trans>See what Duct finds, run audits and write posts together, from the same numbers.</Trans>
          </p>

          {state === InviteState.WRONG_ACCOUNT ? (
            <>
              <p className="invite-note" role="alert">
                <Trans>The halves don&rsquo;t match. This one is for <strong>{email}</strong>, and you&rsquo;re signed in as <strong>{viewerEmail}</strong>.</Trans>
              </p>
              <Button type="button" size="lg" className="invite-go" onClick={onSwitchAccount}>
                <Trans>Switch account</Trans>
              </Button>
            </>
          ) : state === InviteState.SIGNED_OUT ? (
            <>
              <GoogleSignInButton label={t`Continue with Google`} className="invite-go" onClick={onJoin} />
              <p className="invite-small">
                <Trans>
                  Use <strong>{email}</strong>. New to Duct? This sets up your account too. By continuing you agree to
                  the{" "}
                  <a href="https://getduct.ai/terms" target="_blank" rel="noopener noreferrer">Terms</a> and{" "}
                  <a href="https://getduct.ai/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.
                </Trans>
              </p>
            </>
          ) : (
            <Button type="button" size="lg" className="invite-go" onClick={onJoin} disabled={joining}>
              {joining && <Spinner className="size-4" />}
              <Trans>Join {project}</Trans>
            </Button>
          )}
          {error && <p className="invite-error" role="alert">{error}</p>}
          <p className="invite-lore">
            <Trans>In Rome, a host broke a tile and gave the guest half. Matching halves meant you were expected.</Trans>
          </p>
        </div>
      )}
    </section>
  );
}
