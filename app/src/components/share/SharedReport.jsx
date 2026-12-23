"use client";

import { useEffect, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowRight } from "lucide-react";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import LanguageMenu from "@/components/LanguageMenu";
import MosaicPanel, { MOSAIC } from "@/components/MosaicPanel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { AnalyticsEvent, trackEvent } from "@/lib/analytics";
import { isSignedInUser } from "@/lib/guest";
import { pageLoadRouter as router } from "@/lib/pageLoadRouter";
import * as shareApi from "@/lib/shareLinks";
import { firstViewHere, rememberShare, sharedRow, sourcesRead } from "@/lib/shareLinks";

// The wordmark is a name, not copy (as on the invitation page).
const WORDMARK = "duct";
/** Where "Run this with your project" leads: the start page, never a sign-up form. */
const START_ROUTE = "/start";
/** And for someone already signed in to Duct, who has nothing to start: where reports are made. */
const CANVAS_ROUTE = "/canvas";
const State = { LOADING: "loading", SHOWN: "shown", GONE: "gone", FAILED: "failed" };
const REPORT_MAX_CHARS = 1000;

/**
 * The page behind a public link (#838), for someone with no account.
 *
 * It draws the copy the sharer published with the component every report in
 * the app is drawn by, so a shared report sorts, filters and redraws as it
 * does for its owner. An app in it has no host: nothing here answers a call
 * for live data, so the copy is all it can show (`sharedRow`).
 *
 * One action, said twice: "Run this with your project". It offers the report
 * the reader is already looking at, and never says "sign up". Pressing it
 * counts once for the sharer, remembers which link it was (its id, so a later
 * sign-up can name it) and opens the start page.
 *
 * A link that is off, taken down or mistyped is one screen (`GoneReport`):
 * the address says nothing about what it used to hold.
 *
 * `api` is injectable so /preview can show each state without a backend.
 */
export default function SharedReport({ token, api = shareApi }) {
  const [state, setState] = useState(State.LOADING);
  const [shared, setShared] = useState(null);

  useEffect(() => {
    let live = true;
    setState(State.LOADING);
    api
      .readSharedReport(token)
      .then((found) => {
        if (!live) return;
        setShared(found);
        setState(State.SHOWN);
        if (firstViewHere(found.id)) {
          api.countShare(token, "view");
          trackEvent(AnalyticsEvent.ShareViewed, { share_id: found.id });
        }
      })
      .catch((err) => live && setState(err?.status === 404 ? State.GONE : State.FAILED));
    return () => {
      live = false;
    };
  }, [token, api]);

  const run = () => {
    api.countShare(token, "run");
    trackEvent(AnalyticsEvent.ShareRunPressed, { share_id: shared.id });
    rememberShare(shared.id);
    router.push(isSignedInUser() ? CANVAS_ROUTE : START_ROUTE);
  };

  if (state === State.GONE) return <GoneReport />;

  const sources = state === State.SHOWN ? sourcesRead(shared.run) : [];
  return (
    <div className="@container flex min-h-dvh flex-col bg-background">
      <header className="front-header sticky top-0 z-20 border-b border-border/60 bg-background/90 backdrop-blur">
        <span className="logo">
          {WORDMARK}
          <span className="logo-mark" aria-hidden="true" />
        </span>
        <div className="flex-1" />
        {state === State.SHOWN && (
          <Button className="pointer-coarse:h-11" onClick={run}>
            <Trans>Run this with your project</Trans>
          </Button>
        )}
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 @2xl:px-6">
        {state === State.LOADING && <Skeleton className="h-[40rem] w-full" aria-hidden />}
        {state === State.FAILED && (
          <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
            <h1 className="text-xl font-semibold"><Trans>This report didn’t load</Trans></h1>
            <p className="text-muted-foreground"><Trans>The link may be fine and the connection not. Try once more.</Trans></p>
            <Button variant="outline" onClick={() => window.location.reload()}><Trans>Try again</Trans></Button>
          </div>
        )}
        {state === State.SHOWN && (
          <>
            {shared.sample && (
              <p className="self-start rounded-xl border bg-muted/60 px-3 py-1.5 text-sm text-muted-foreground">
                <Trans><b className="font-semibold text-foreground">Sample numbers.</b> The report is real; the business in it is made up.</Trans>
              </p>
            )}
            <StoredArtifactRun artifact={sharedRow(shared)} />
            <section className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-6 @2xl:flex-row @2xl:items-center @2xl:justify-between">
              <div className="flex flex-col gap-1">
                <h2 className="text-lg font-semibold"><Trans>Want this about your own business?</Trans></h2>
                <p className="max-w-prose text-muted-foreground">
                  <Trans>Duct builds the same report from your own accounts. It only reads: nothing in them changes.</Trans>
                </p>
              </div>
              <Button size="lg" className="pointer-coarse:h-11" onClick={run}>
                <Trans>Run this with your project</Trans>
                <ArrowRight data-icon="inline-end" />
              </Button>
            </section>
          </>
        )}
      </main>

      <footer className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2 text-sm text-muted-foreground @2xl:px-6">
        {sources.length > 0 && <Reads sources={sources} />}
        <span><Trans>Made with Duct, the open-source marketing analyst.</Trans></span>
        <div className="flex-1" />
        {state === State.SHOWN && <ReportPage token={token} api={api} />}
        <LanguageMenu compact />
      </footer>
    </div>
  );
}

/** "Reads Google Ads and Stripe." The names are the report's own, joined the reader's way. */
function Reads({ sources }) {
  const { i18n } = useLingui();
  const names = new Intl.ListFormat(i18n.locale, { style: "long", type: "conjunction" }).format(sources);
  return <span><Trans>Reads {names}. Changes nothing there.</Trans></span>;
}

/** A link that is off, taken down or mistyped. One screen for all three. */
export function GoneReport() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="front-header">
        <span className="logo">
          {WORDMARK}
          <span className="logo-mark" aria-hidden="true" />
        </span>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
        <MosaicPanel name={MOSAIC.nihil} size={240} className="mb-4" />
        <h1 className="text-2xl font-semibold tracking-tight"><Trans>This report isn’t here any more.</Trans></h1>
        <p className="text-muted-foreground">
          <Trans>Whoever shared it turned the link off, or the address has a typo. Ask them for a new one, or see what Duct finds on your own site.</Trans>
        </p>
        <Button asChild size="lg" className="mt-2">
          {/* A page load, not a client-side move: this address is served
              under a policy that lets the browser reach nobody but us
              (next.config.mjs), and it must not follow them into the app. */}
          <a href={START_ROUTE}><Trans>Check my site</Trans></a>
        </Button>
      </main>
    </div>
  );
}

/** "Report this page": a note to whoever runs Duct, who reads it and decides. */
function ReportPage({ token, api }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [step, setStep] = useState("write"); // write | sending | sent | failed
  const send = async () => {
    setStep("sending");
    try {
      await api.reportSharedPage(token, note);
      setStep("sent");
    } catch {
      setStep("failed");
    }
  };
  return (
    <>
      <button type="button" className="inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:text-foreground hover:underline pointer-coarse:min-h-11" onClick={() => { setStep("write"); setOpen(true); }}>
        <Trans>Report this page</Trans>
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{step === "sent" ? <Trans>Thank you. We’ll look at it.</Trans> : <Trans>Report this page</Trans>}</DialogTitle>
            <DialogDescription>
              {step === "sent" ? (
                <Trans>The page stays up while someone reads your note.</Trans>
              ) : (
                <Trans>Anyone can make a page like this one. If it pretends to be someone else, or shows something it shouldn’t, tell us what is wrong.</Trans>
              )}
            </DialogDescription>
          </DialogHeader>
          {step !== "sent" && (
            <Textarea
              value={note}
              maxLength={REPORT_MAX_CHARS}
              onChange={(e) => setNote(e.target.value)}
              aria-label={t`What is wrong with this page`}
              placeholder={t`What is wrong with it?`}
              rows={4}
            />
          )}
          {step === "failed" && <p role="alert" className="text-destructive"><Trans>That didn’t send. Try once more.</Trans></p>}
          <DialogFooter>
            {step === "sent" ? (
              <Button onClick={() => setOpen(false)}><Trans>Close</Trans></Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setOpen(false)}><Trans>Cancel</Trans></Button>
                <Button disabled={step === "sending" || !note.trim()} onClick={send}><Trans>Send report</Trans></Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
