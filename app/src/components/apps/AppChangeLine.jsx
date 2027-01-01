"use client";

// The one line above an app that was changed for the person looking at it (#982).
//
// Which line is `changeLine`'s answer (lib/ownVersion.js); this draws it and
// holds its buttons. Every state of a person's own version is said here, in
// one place, at the app's own left edge:
//
//  - Duct is changing the page now: it still works as before until that is done.
//  - Changed when she asked, with what changed, and Undo the change.
//  - Her change waits for a yes to something the app did not use before.
//  - The app itself has a newer version since: see Duct's, or keep hers.
//  - She undid it on this visit: it is back as it was made, and kept.
//  - Her change failed as drawn, so the app is as it was made: ask Duct to
//    make it again, or leave it.
//
// The words of what changed are the agent's, in her language, kept from the
// card she said yes to. Everything else is Duct's.

import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AppSource } from "@/lib/appPins";
import { Line, NEED_WORDS, VersionAction, ownTool } from "@/lib/ownVersion";
import { relativeTime } from "@/lib/format";
import { toolWords } from "@/lib/appHost";
import { cn } from "@/lib/utils";

// A line of state, not a card: the app under it stays the heaviest thing on the page.
const ROW = "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm";
const ASKS = "border-warning/30 bg-warning/5";
const ACT = "pointer-coarse:h-11";

function useNeeds(needs) {
  const { t, i18n } = useLingui();
  const named = needs.map((need) => {
    const own = ownTool(need);
    if (own) {
      const what = toolWords(own.tool);
      const server = own.server;
      return t`${what} in ${server}`;
    }
    return NEED_WORDS[need] ? i18n._(NEED_WORDS[need]) : need;
  });
  return new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(named);
}

/**
 * @param line     Which line (`Line`), from `changeLine`.
 * @param app      The listed app, with `changed`.
 * @param onAnswer `(VersionAction) => Promise`: undo, allow, refuse, keep.
 * @param onFix    `(text)`: types a request to make a failed change again into the chat beside the app. Nothing is sent.
 */
export default function AppChangeLine({ line, app, onAnswer, onFix, className }) {
  const { t, i18n } = useLingui();
  const [busy, setBusy] = useState("");
  const changed = app.changed;
  const needs = useNeeds(changed?.needs || []);
  if (!line) return null;

  const title = app.title;
  const byDuct = app.source === AppSource.DUCT;
  const act = (action) => async () => {
    setBusy(action);
    try {
      await onAnswer(action);
    } finally {
      setBusy("");
    }
  };
  const button = (action, label, variant = "outline") => (
    <Button size="sm" variant={variant} className={ACT} disabled={Boolean(busy)} onClick={act(action)}>
      {busy === action && <Spinner />}
      {label}
    </Button>
  );

  if (line === Line.MAKING) {
    return (
      <p role="status" className={cn(ROW, className)}>
        <Spinner />
        <span className="min-w-0 flex-1 basis-56 text-pretty">
          <span className="font-medium"><Trans>Duct is changing how this page works.</Trans></span>{" "}
          <span className="text-muted-foreground"><Trans>It still works as before until that is done.</Trans></span>
        </span>
      </p>
    );
  }

  if (line === Line.WAITING) {
    return (
      <div role="group" className={cn(ROW, ASKS, className)}>
        <p className="min-w-0 flex-1 basis-56 text-pretty">
          <span className="font-medium"><Trans>Your change is ready, and it wants to use {needs}.</Trans></span>{" "}
          <span className="text-muted-foreground"><Trans>This app did not before. Say no and it stays as it is.</Trans></span>
        </p>
        <span className="flex flex-wrap gap-2">
          {button(VersionAction.ALLOW, <Trans>Allow</Trans>, "default")}
          {button(VersionAction.REFUSE, <Trans>Don’t allow</Trans>, "secondary")}
        </span>
      </div>
    );
  }

  if (line === Line.NEWER) {
    return (
      <div role="group" className={cn(ROW, className)}>
        <p className="min-w-0 flex-1 basis-56 text-pretty">
          <span className="font-medium">
            {byDuct ? <Trans>Duct has improved {title} since you changed it.</Trans> : <Trans>{title} has a newer version since you changed it.</Trans>}
          </span>{" "}
          <span className="text-muted-foreground"><Trans>You are seeing yours.</Trans></span>
        </p>
        <span className="flex flex-wrap gap-2">
          {button(VersionAction.UNDO, byDuct ? <Trans>See Duct’s</Trans> : <Trans>See the new one</Trans>)}
          {button(VersionAction.KEEP, <Trans>Keep mine</Trans>, "secondary")}
        </span>
      </div>
    );
  }

  if (line === Line.BROKEN) {
    // What the change that failed was to do; she may be back on an earlier one of hers, with words of its own.
    const asked = (changed.failed.length ? changed.failed : changed.what).join(" ");
    const said = changed.why;
    // Her own request, typed for her to read and send: what she asked for, and what the page reported.
    const request = [
      asked ? t`The change you made to this page did not work when I opened it: ${asked}` : t`The change you made to this page did not work when I opened it.`,
      said ? t`It reported: ${said}` : "",
      t`Make that change again so it works.`,
    ].filter(Boolean).join("\n");
    return (
      <div role="group" className={cn(ROW, ASKS, className)}>
        <p className="min-w-0 flex-1 basis-56 text-pretty">
          <span className="font-medium"><Trans>Your change didn’t work, so {title} is as it was.</Trans></span>{" "}
          <span className="text-muted-foreground"><Trans>Nothing in your project was touched.</Trans></span>
        </p>
        <span className="flex flex-wrap gap-2">
          {onFix && (
            <Button size="sm" variant="outline" className={ACT} disabled={Boolean(busy)} onClick={() => onFix(request)}>
              <Trans>Ask Duct to fix it</Trans>
            </Button>
          )}
          {button(VersionAction.UNDO, <Trans>Leave it</Trans>, "secondary")}
        </span>
      </div>
    );
  }

  if (line === Line.BACK) {
    return (
      <p role="status" className={cn(ROW, className)}>
        <span className="min-w-0 flex-1 basis-56 text-pretty">
          <span className="font-medium">
            {byDuct ? <Trans>{title} is back to how Duct made it.</Trans> : <Trans>{title} is back to how it was made.</Trans>}
          </span>{" "}
          <span className="text-muted-foreground"><Trans>Your change is kept: ask Duct to bring it back.</Trans></span>
        </span>
      </p>
    );
  }

  const when = relativeTime(changed.at, { fallbackAfterDays: 7, locale: i18n.locale });
  const what = changed.what.join(" ");
  return (
    <div role="group" className={cn(ROW, className)}>
      <p className="min-w-0 flex-1 basis-56 text-pretty">
        <span className="font-medium">{when ? <Trans>Changed when you asked, {when}:</Trans> : <Trans>Changed when you asked:</Trans>}</span>{" "}
        {/* Her agent's own words for the change, in her language. */}
        <span className="text-muted-foreground">{what}</span>
      </p>
      {button(VersionAction.UNDO, <Trans>Undo the change</Trans>)}
    </div>
  );
}
