"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Trans, useLingui } from "@lingui/react/macro";
import { Check, Copy, ExternalLink } from "lucide-react";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { ErrorCard } from "@/components/ui/error-card";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNumber } from "@/lib/format";
import * as shareApi from "@/lib/shareLinks";
import { ShareMode, ShareStatus, sharedRow, shareUrl } from "@/lib/shareLinks";
import { cn } from "@/lib/utils";

const Phase = { LOADING: "loading", MAKING: "making", EDIT: "edit", LIVE: "live", OFF: "off", FAILED: "failed", NONE: "none" };
const View = { PAGE: "page", CARD: "card" };
/** How long "Copied" stays before the button says "Copy link" again. */
const COPIED_MS = 2000;

/**
 * Share a report by a public link (#838): look at the exact page a stranger
 * will see, publish it, and turn it off again.
 *
 * The left side is the copy the link shows, drawn by the same component the
 * public page uses, so the preview cannot differ from the page. The right
 * side is the one choice (sample numbers, the default, or real ones), what
 * still stands in the way, and the one action.
 *
 * Sample numbers are written by a model on the sharer's own key when the
 * sheet opens, once: the draft is kept, so choosing real numbers and coming
 * back costs nothing. Whether a sample still holds something real is the
 * backend's verdict (`leaks`); this only shows it and offers the change.
 *
 * `api` is the calls it makes (lib/shareLinks.js by default), injectable so
 * /preview can show every state without a backend.
 */
export default function ShareSheet({ doc, open, onOpenChange, api = shareApi }) {
  const { t } = useLingui();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const [phase, setPhase] = useState(Phase.LOADING);
  const [mode, setMode] = useState(ShareMode.SAMPLE);
  const [drafts, setDrafts] = useState({});
  const [live, setLive] = useState(null);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(View.PAGE);
  // The sheet a slow answer belongs to: one that comes back after the sheet
  // closed, or was opened on another report, is dropped.
  const visit = useRef(0);
  const docId = doc?.id || "";

  const make = useCallback(
    async (wanted) => {
      const mine = visit.current;
      setMode(wanted);
      setProblem(null);
      setPhase(Phase.MAKING);
      try {
        const draft = await api.previewShare(docId, wanted);
        if (mine !== visit.current) return;
        setDrafts((kept) => ({ ...kept, [wanted]: draft }));
        setPhase(Phase.EDIT);
      } catch (err) {
        if (mine !== visit.current) return;
        setProblem({ status: err?.status, retry: wanted });
        setPhase(Phase.FAILED);
      }
    },
    [api, docId],
  );

  useEffect(() => {
    if (!open || !docId) return undefined;
    const mine = ++visit.current;
    setPhase(Phase.LOADING);
    setDrafts({});
    setLive(null);
    setProblem(null);
    setView(View.PAGE);
    setMode(ShareMode.SAMPLE);
    (async () => {
      try {
        const { available, share } = await api.getShare(docId);
        if (mine !== visit.current) return;
        if (!available) return setPhase(Phase.NONE);
        if (share?.status === ShareStatus.LIVE) {
          setLive(share);
          return setPhase(Phase.LIVE);
        }
        // A draft of this very version, left from last time: looked at again, not made again.
        if (share?.status === ShareStatus.DRAFT && share.artifact_id === docId) {
          const draft = await api.readShare(share.id);
          if (mine !== visit.current) return;
          setDrafts({ [draft.mode]: draft });
          setMode(draft.mode);
          return setPhase(Phase.EDIT);
        }
        return make(ShareMode.SAMPLE);
      } catch (err) {
        if (mine === visit.current) {
          setProblem({ status: err?.status, retry: ShareMode.SAMPLE });
          setPhase(Phase.FAILED);
        }
      }
      return undefined;
    })();
    return () => {
      visit.current += 1;
    };
  }, [open, docId, api, make]);

  const draft = drafts[mode] || null;
  const leaks = draft?.leaks || [];
  const real = mode === ShareMode.REAL;

  const pick = (wanted) => {
    if (wanted === mode || busy) return;
    if (drafts[wanted]) setMode(wanted);
    else make(wanted);
  };

  const act = async (work) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      setProblem({ status: err?.status, reason: err?.reason });
    } finally {
      setBusy(false);
    }
  };

  // A name is changed; a figure that only happens to match is let through.
  const settle = (leak) =>
    act(async () => {
      const decided = leak.kind === "name" ? { replace: { [leak.text]: leak.suggestion } } : { keep: [leak.text] };
      const fixed = await api.fixShare(draft.id, decided);
      setDrafts((kept) => ({ ...kept, [mode]: fixed }));
    });

  const publish = async () => {
    if (real) {
      const sure = await confirm({
        title: t`Publish your real numbers?`,
        description: t`Anyone with the link will see your spend, your customers and your campaign names. You can turn the link off, but not take back what someone already saw.`,
        action: t`Publish my real numbers`,
      });
      if (!sure) return;
    }
    await act(async () => {
      setLive(await api.publishShare(draft.id, { confirmReal: real }));
      setPhase(Phase.LIVE);
    });
  };

  const turnOff = async () => {
    const sure = await confirm({
      title: t`Turn off this link?`,
      description: t`It stops opening straight away, and this address never works again. Sharing later makes a new one.`,
      action: t`Turn off link`,
      destructive: true,
    });
    if (!sure) return;
    await act(async () => {
      await api.turnOffShare(live.id);
      setLive(null);
      setPhase(Phase.OFF);
    });
  };

  const snapshot = phase === Phase.EDIT ? draft?.snapshot : null;
  const isLive = phase === Phase.LIVE;
  const wide = phase === Phase.EDIT || phase === Phase.MAKING;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("gap-0 overflow-hidden p-0", wide ? "h-[min(46rem,calc(100dvh-2rem))] max-w-5xl" : "max-w-md")}
      >
        <div className="@container flex min-h-0 flex-1 flex-col">
          <div className={cn("flex min-h-0 flex-1 flex-col", wide && "@3xl:flex-row")}>
            {wide && (
              <section aria-label={t`What the link shows`} className="flex min-h-0 flex-1 flex-col border-b bg-muted/40 @3xl:border-b-0 @3xl:border-r">
                <div className="flex shrink-0 items-center px-4 pt-4">
                  <Tabs value={view} onValueChange={setView}>
                    <TabsList>
                      <TabsTrigger value={View.PAGE}><Trans>The page</Trans></TabsTrigger>
                      <TabsTrigger value={View.CARD}><Trans>The link in a post</Trans></TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">
                  {phase === Phase.MAKING ? (
                    <div className="grid h-full min-h-48 place-items-center rounded-xl border bg-background p-6 text-center">
                      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                        <Spinner className="size-4" />
                        {real ? <Trans>Getting the page ready…</Trans> : <Trans>Swapping your numbers for samples…</Trans>}
                      </p>
                    </div>
                  ) : view === View.CARD ? (
                    <LinkCard snapshot={snapshot} sample={!real} />
                  ) : (
                    <div className="@container overflow-hidden rounded-xl border bg-background" inert>
                      <StoredArtifactRun artifact={sharedRow(snapshot)} className="p-4 @2xl:p-6" />
                    </div>
                  )}
                </div>
              </section>
            )}

            <section className={cn("flex min-h-0 shrink-0 flex-col gap-4 overflow-y-auto p-6", wide && "@3xl:w-88")}>
              <div className="flex flex-col gap-1 pr-8">
                <DialogTitle>
                  {isLive ? <Trans>Your link is on</Trans> : phase === Phase.OFF ? <Trans>The link is off</Trans> : <Trans>Share this report</Trans>}
                </DialogTitle>
                <DialogDescription>
                  {isLive ? (
                    live.mode === ShareMode.REAL ? (
                      <Trans>It shows your real numbers. It won’t change if your report does.</Trans>
                    ) : (
                      <Trans>It shows sample numbers. It won’t change if your report does.</Trans>
                    )
                  ) : phase === Phase.OFF ? (
                    <Trans>Its address no longer opens anything.</Trans>
                  ) : phase === Phase.NONE ? (
                    <Trans>Links are made by Duct’s hosted app. This copy of Duct runs on your own computer, so it has no address a stranger could open.</Trans>
                  ) : (
                    <Trans>Anyone with the link can open it, with no account. It stays out of Google, and you can turn it off any time.</Trans>
                  )}
                </DialogDescription>
              </div>

              {phase === Phase.LOADING && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner className="size-4" /><Trans>Checking for a link…</Trans></p>}

              {wide && (
                <fieldset className="flex flex-col gap-2" disabled={busy || phase === Phase.MAKING}>
                  <legend className="sr-only"><Trans>What the link shows</Trans></legend>
                  <Choice checked={!real} onPick={() => pick(ShareMode.SAMPLE)} title={<Trans>Sample numbers</Trans>}>
                    <Trans>Your figures and campaign names are swapped out.</Trans>
                  </Choice>
                  <Choice checked={real} onPick={() => pick(ShareMode.REAL)} title={<Trans>Your real numbers</Trans>}>
                    <Trans>Anyone with the link sees your spend and your customers.</Trans>
                  </Choice>
                </fieldset>
              )}

              {phase === Phase.EDIT && leaks.length > 0 && (
                <ul className="flex flex-col gap-2" aria-label={t`Still real in the sample`}>
                  {leaks.map((leak) => (
                    <Leak key={`${leak.kind}:${leak.text}`} leak={leak} busy={busy} onSettle={() => settle(leak)} />
                  ))}
                </ul>
              )}

              {isLive && <LiveLink share={live} stale={live.artifact_id !== docId} />}

              {problem && <Problem problem={problem} onRetry={problem.retry ? () => make(problem.retry) : null} />}

              <div className="mt-auto flex flex-wrap items-center justify-end gap-2 pt-2">
                {isLive ? (
                  <>
                    <Button variant="ghost" className="mr-auto text-destructive" disabled={busy} onClick={turnOff}><Trans>Turn off link</Trans></Button>
                    {live.artifact_id !== docId && (
                      <Button variant="outline" disabled={busy} onClick={() => make(ShareMode.SAMPLE)}><Trans>Share the new version</Trans></Button>
                    )}
                    {/* Copy link is the one filled button here. */}
                    <Button variant="outline" onClick={() => onOpenChange(false)}><Trans>Done</Trans></Button>
                  </>
                ) : phase === Phase.OFF ? (
                  <>
                    <Button variant="ghost" onClick={() => make(ShareMode.SAMPLE)}><Trans>Share again</Trans></Button>
                    <Button variant="outline" onClick={() => onOpenChange(false)}><Trans>Done</Trans></Button>
                  </>
                ) : wide ? (
                  <>
                    <Button variant="ghost" onClick={() => onOpenChange(false)}><Trans>Cancel</Trans></Button>
                    <Button disabled={busy || phase !== Phase.EDIT || leaks.length > 0} onClick={publish}>
                      {busy && <Spinner className="size-4" />}
                      {real ? <Trans>Publish my real numbers</Trans> : <Trans>Publish link</Trans>}
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => onOpenChange(false)}><Trans>Close</Trans></Button>
                )}
              </div>
            </section>
          </div>
        </div>
        {confirmDialog}
      </DialogContent>
    </Dialog>
  );
}

/** One of the two things a link can show. A radio in all but looks: one is always chosen. */
function Choice({ checked, onPick, title, children }) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
        checked ? "border-primary bg-primary/5" : "hover:bg-muted",
      )}
    >
      <input type="radio" name="share-mode" className="mt-1 size-4 accent-primary" checked={checked} onChange={onPick} />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground">{children}</span>
      </span>
    </label>
  );
}

/**
 * Something real the sample still holds, where it is, and the one press that
 * settles it. A name is changed to a stand-in. A figure typed into the page
 * may only happen to equal one of theirs (a "30" beside "days"), and only the
 * sharer knows, so they may say so; if it is theirs, the report has to read
 * it from its data before it can be shared as a sample.
 */
function Leak({ leak, busy, onSettle }) {
  const text = leak.text;
  const suggestion = leak.suggestion;
  const isName = leak.kind === "name";
  return (
    <li className="flex flex-col items-start gap-2 rounded-xl border border-warning/30 bg-warning/5 p-3">
      <p>
        {isName ? <Trans>A real name is still in there:</Trans> : <Trans>One of your figures may still be in there:</Trans>}{" "}
        <b className="font-semibold">{text}</b>
        {leak.where === "page" ? <Trans>, written into the page.</Trans> : leak.where === "data" ? <Trans>, in the report’s data.</Trans> : <Trans>, in a title or a label.</Trans>}
      </p>
      {isName ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={onSettle}>
          <Trans>Change it to “{suggestion}”</Trans>
        </Button>
      ) : (
        <>
          <p className="text-muted-foreground">
            <Trans>If it is yours, ask Duct to read it from the data, then share again.</Trans>
          </p>
          <Button variant="outline" size="sm" disabled={busy} onClick={onSettle}>
            <Trans>It’s not my number</Trans>
          </Button>
        </>
      )}
    </li>
  );
}

/** The address, a way to copy it, and how many people it has reached. */
function LiveLink({ share, stale }) {
  const { t } = useLingui();
  const [copied, setCopied] = useState(false);
  const url = shareUrl(share.token);
  const views = share.views || 0;
  const runs = share.runs || 0;
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      /* no clipboard: the address is on screen to select */
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 rounded-xl border bg-muted/40 p-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={url}>{url}</span>
        <Button size="sm" onClick={copy} aria-live="polite">
          {copied ? <Check /> : <Copy />}
          {copied ? <Trans>Copied</Trans> : <Trans>Copy link</Trans>}
        </Button>
      </div>
      {stale && <p className="text-muted-foreground"><Trans>This link shows an earlier version of the report.</Trans></p>}
      {views === 0 ? (
        <p className="text-muted-foreground"><Trans>Nobody has opened it yet. When someone does, the count shows here.</Trans></p>
      ) : (
        <dl className="grid grid-cols-2 gap-2">
          <Count label={<Trans>Opened it</Trans>} value={views} />
          <Count label={<Trans>Asked for their own</Trans>} value={runs} />
        </dl>
      )}
      <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 self-start text-brand underline-offset-4 hover:underline" aria-label={t`See the page, in a new tab`}>
        <Trans>See the page</Trans>
        <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

function Count({ label, value }) {
  const { i18n } = useLingui();
  return (
    <div className="flex flex-col rounded-xl border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{formatNumber(value, { locale: i18n.locale })}</dd>
    </div>
  );
}

/** What the link looks like pasted into a post: the title and the verdict, as the page's own tags give them. */
function LinkCard({ snapshot, sample }) {
  const run = snapshot?.run || {};
  const host = typeof window === "undefined" ? "" : window.location.host;
  return (
    <div className="mx-auto flex max-w-md flex-col gap-3">
      <div className="overflow-hidden rounded-xl border bg-background">
        <div className="flex flex-col gap-1 p-4">
          <span className="text-xs text-muted-foreground">{host}</span>
          <span className="font-semibold">{snapshot?.title}</span>
          {typeof run.verdict === "string" && run.verdict && <span className="text-muted-foreground">{run.verdict}</span>}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {sample ? <Trans>The card quotes the sample, as the page does.</Trans> : <Trans>The card quotes your real verdict.</Trans>}
      </p>
    </div>
  );
}

/** Why a step failed, in the person's words, with the one thing to do. */
function Problem({ problem, onRetry }) {
  const retry = onRetry ? <Button variant="outline" size="sm" onClick={onRetry}><Trans>Try again</Trans></Button> : null;
  if (problem.status === 402) {
    return (
      <ErrorCard title={<Trans>A sample needs your AI key</Trans>} action={<Button asChild variant="outline" size="sm"><Link href="/settings/models"><Trans>Add a key</Trans></Link></Button>}>
        <Trans>Duct writes the sample numbers with your own AI provider. Add a key in Settings, or share your real numbers.</Trans>
      </ErrorCard>
    );
  }
  if (problem.status === 413) {
    return (
      <ErrorCard title={<Trans>This report is too big for a sample</Trans>}>
        <Trans>It holds more data than Duct can swap out in one go. Ask Duct for a shorter version, then share that.</Trans>
      </ErrorCard>
    );
  }
  if (problem.status === 429) {
    return (
      <ErrorCard title={<Trans>That’s a lot of previews in a row</Trans>} action={retry}>
        <Trans>Wait a few minutes, then try again. Nothing was published.</Trans>
      </ErrorCard>
    );
  }
  if (problem.reason === "leaks") {
    return (
      <ErrorCard title={<Trans>Something real is still in the sample</Trans>}>
        <Trans>Change what is listed above, then publish. Nothing was published.</Trans>
      </ErrorCard>
    );
  }
  return (
    <ErrorCard title={<Trans>That didn’t work</Trans>} action={retry}>
      <Trans>Duct could not finish this step. Nothing was published, and your report is unchanged.</Trans>
    </ErrorCard>
  );
}
