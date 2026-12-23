"use client";

import { UserRound } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import GoogleSignInButton, { TONE_LIGHT } from "@/components/GoogleSignInButton";
import { Checkbox } from "@/components/ui/checkbox";

/**
 * Sign-in for someone who already has an account: the card under the front
 * door's offer (`app/(auth)/page.js`), or above it when their session ended.
 *
 * One heading, one line, one button, one checkbox and the legal line. The
 * line under the heading carries what the button cannot: what signing in
 * gets you, or why you are back here: a session that ended, or `guestWork`,
 * the project a guest is about to keep. `turnstile` is the security check's
 * container, present only when the deployment asks for one, and `notice` is
 * the single slot under the checkbox: one thing worth saying, never a stack.
 *
 * The button is Google's light one. Its dark one is the heaviest thing on any
 * light page, and this page's one filled button belongs to the offer.
 *
 * "Keep me signed in for 30 days" was removed once and put back on request: a
 * deliberate keep, so leave it. The legal line is last and stays beside the
 * button, because it is what the press agrees to.
 */
export default function SignInCard({
  expired = false,
  guestWork = "",
  remember,
  onRemember,
  onSignIn,
  busy = false,
  loadingLabel,
  turnstile = null,
  notice = null,
}) {
  const { t } = useLingui();
  return (
    <section id="signin-card" className="front-signin" aria-labelledby="signin-heading">
      <span className="front-signin-icon" aria-hidden="true">
        <UserRound className="size-5" />
      </span>
      <div className="front-signin-body">
        <h2 id="signin-heading">
          {guestWork ? <Trans>Keep {guestWork}</Trans> : <Trans>Already use Duct?</Trans>}
        </h2>
        <p className="front-signin-sub">
          {expired ? (
            <Trans>Your session ended. Sign in again and we&rsquo;ll take you back to where you were.</Trans>
          ) : guestWork ? (
            <Trans>Right now it lives only in this browser. Sign in and it&rsquo;s yours on every computer, with everything Duct found so far.</Trans>
          ) : (
            <Trans>Sign in and pick up where you left off.</Trans>
          )}
        </p>

        {turnstile}

        <GoogleSignInButton
          tone={TONE_LIGHT}
          label={t`Continue with Google`}
          className="front-signin-button h-11 @max-2xs:min-h-11"
          onClick={onSignIn}
          disabled={busy}
          isLoading={busy}
          loadingLabel={loadingLabel}
        />

        <label htmlFor="signin-remember-me" className="front-remember">
          <Checkbox id="signin-remember-me" checked={remember} onCheckedChange={onRemember} disabled={busy} />
          <Trans>Keep me signed in for 30 days</Trans>
        </label>

        {notice}

        <p className="signin-legal">
          <Trans>
            By continuing you agree to the{" "}
            <a href="https://getduct.ai/terms" target="_blank" rel="noopener noreferrer">
              Terms
            </a>{" "}
            and{" "}
            <a href="https://getduct.ai/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </a>
            .
          </Trans>
        </p>
      </div>
    </section>
  );
}
