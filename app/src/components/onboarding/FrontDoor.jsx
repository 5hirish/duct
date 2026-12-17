"use client";

import { ArrowRight, Globe } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * The front door's offer: one headline, one field, one filled button.
 *
 * It sits first on the stage of the signed-out frame (`app/(auth)/page.js`),
 * above the sign-in card. Its whole job is to get an address typed, so
 * everything that is not that is cut. Two things were cut on purpose and
 * should not come back without a better reason than "it is true":
 *
 * The **connector pills** ("Reads from Google Ads · GA4 · Search Console · Meta
 * Ads") sat directly under the field, which put a list of ad and analytics
 * accounts between a stranger and their first click. Read in order it does not
 * say "Duct is well connected", it says *give me a URL and I will read your
 * accounts*, and it is not what this step does, which is fetch one public web
 * page. What comes after the website is one line in the story column beside
 * this, where it is a promise and not a demand.
 *
 * The **"Free, and no account needed" hint** under the field is the eyebrow
 * above the headline now ("No sign-up", not "No account": the check makes a
 * guest record, but she never signs up or types an email): read before the field, it removes the reason not to
 * type; read after, it was a footnote. The slot under the field is the
 * error's alone.
 *
 * The headline starts where the app starts, her website, and stops there.
 * The second line it used to carry in orange italics is gone: the page has
 * one accent and the button is spending it.
 */
export default function FrontDoor({ url, onUrlChange, error, onSubmit }) {
  const { t } = useLingui();
  return (
    <div className="front-offer">
      <p className="start-eyebrow" id="landing-site-url-hint">
        <Trans>Free · No sign-up</Trans>
      </p>
      <h1 className="landing-start-headline">
        <Trans>Start with your website.</Trans>
      </h1>

      {/* The one thing the headline does not say: how, and how long. */}
      <p className="landing-start-sub">
        <Trans>Duct reads it the way Google does and shows what to fix first.</Trans> <Trans>About ten seconds.</Trans>
      </p>

      <form onSubmit={onSubmit} className="landing-start-form">
        <Label htmlFor="landing-site-url" className="sr-only">
          <Trans>Your website</Trans>
        </Label>
        <div className="start-url">
          <Globe className="start-url-icon size-5" aria-hidden />
          <Input
            id="landing-site-url"
            inputMode="url"
            autoComplete="url"
            placeholder={t`yoursite.com`}
            value={url}
            onChange={(e) => onUrlChange(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "landing-site-url-error" : "landing-site-url-hint"}
            className="start-url-input"
          />
        </div>
        <Button type="submit" size="lg">
          <Trans>Check my site</Trans> <ArrowRight className="size-4" aria-hidden />
        </Button>
      </form>

      {error && (
        <p id="landing-site-url-error" className="landing-start-hint landing-start-hint-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
