"use client";

// The first time someone presses Record (#701): macOS has to let Duct record
// the screen, and only the person can switch that on, in System Settings.
// The screen's job is to get them there and back without getting lost: one
// row per permission with its own Turn on, the one recording cannot do
// without first and filled, and a drawing of the pane they will land in.
//
// The page asks again when the window comes back to the front, so a person
// who switched Duct on and came back sees it ticked without pressing a thing.

import { useEffect, useState } from "react";
import { Check, Mic, Monitor, MousePointerClick, ShieldCheck, Video } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Access, AccessState, needsAccess } from "@/lib/recorder";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

// In the order they are asked for: the one that matters first.
const ROWS = [
  { kind: Access.SCREEN, Icon: Monitor, name: msg`Screen and computer sound`, why: msg`What you show and what your Mac plays` },
  { kind: Access.INPUT, Icon: MousePointerClick, name: msg`Clicks and typing`, why: msg`To zoom where you click. Optional` },
  { kind: Access.CAMERA, Icon: Video, name: msg`Camera`, why: msg`Your face in the corner. Optional` },
  { kind: Access.MIC, Icon: Mic, name: msg`Microphone`, why: msg`Your voice` },
];

/**
 * @param access      `recorder.access()`: an `AccessState` per `Access`.
 * @param folderName  Where recordings go, to say so; null before a folder is attached.
 * @param onAllow     (kind) => Promise: asks macOS, or opens the pane in System Settings.
 * @param onRecheck   Ask macOS again: called when the window comes back to the front.
 * @param onContinue  On to the set-up, once the screen is allowed.
 * @param onCancel    Not now.
 */
export default function RecordPermissions({ access, folderName, onAllow, onRecheck, onContinue, onCancel }) {
  const { i18n, t } = useLingui();
  const [asking, setAsking] = useState(null);
  const blocked = needsAccess(access);

  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "hidden") onRecheck();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [onRecheck]);

  async function allow(kind) {
    setAsking(kind);
    try {
      await onAllow(kind);
    } finally {
      setAsking(null);
      onRecheck();
    }
  }

  const privacy = t`Privacy & Security`;
  const pane = t`Screen & System Audio Recording`;
  const where = `${privacy} › ${pane}`;

  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>Let Duct record your screen</Trans></DialogTitle>
        <DialogDescription><Trans>You turn this on once, in System Settings. After that, Record starts in one click.</Trans></DialogDescription>
      </DialogHeader>

      <div className="@container">
        <div className="grid gap-4 @2xl:grid-cols-2">
          <div className="flex flex-col gap-3">
            <ol className="flex flex-col gap-2">
              {ROWS.map(({ kind, Icon, name, why }) => {
                const allowed = access?.[kind] === AccessState.ALLOWED;
                // The row to act on now: the screen, until it is allowed.
                const current = kind === Access.SCREEN && blocked;
                return (
                  <li key={kind} aria-current={current ? "step" : undefined}
                    className={cn("flex items-center gap-3 rounded-xl border px-3 py-2.5", current ? "border-primary bg-primary/5" : "border-border")}>
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{i18n._(name)}</span>
                      <span className="block text-xs text-muted-foreground">{i18n._(why)}</span>
                    </span>
                    {allowed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                        <Check className="size-3" aria-hidden="true" /> <Trans>Allowed</Trans>
                      </span>
                    ) : (
                      <Button size="sm" variant={current ? "default" : "outline"} disabled={Boolean(asking)} onClick={() => allow(kind)}>
                        {asking === kind && <Spinner />} <Trans>Turn on</Trans>
                      </Button>
                    )}
                  </li>
                );
              })}
            </ol>
            <section className="flex flex-col gap-1 rounded-xl border border-border p-3 text-xs">
              <p className="flex items-center gap-1.5 font-medium">
                <ShieldCheck className="size-3.5 text-success" aria-hidden="true" /> <Trans>Duct records only when you press Record</Trans>
              </p>
              <p className="text-muted-foreground">
                {folderName
                  ? <Trans>A stop button stays on top the whole time. Recordings stay on this Mac, in {folderName}.</Trans>
                  : <Trans>A stop button stays on top the whole time. Recordings stay on this Mac, in a folder you choose.</Trans>}
              </p>
            </section>
          </div>

          <div className="flex flex-col gap-3 rounded-xl bg-muted/40 p-3">
            <p className="text-xs font-medium"><Trans>Where to find it</Trans></p>
            <SettingsPane privacy={privacy} pane={pane} on={!blocked} />
            <ol className="flex flex-col gap-1 text-xs">
              <li className="flex gap-2">
                <span className="font-semibold tabular-nums text-brand">1</span>
                <span><Trans>Turn on opens <span className="font-medium">{where}</span></Trans></span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold tabular-nums text-brand">2</span>
                <span><Trans>Switch on <span className="font-medium">Duct</span>. Your Mac may ask for your password</Trans></span>
              </li>
              <li className="flex gap-2">
                <span className="font-semibold tabular-nums text-brand">3</span>
                <span><Trans>Come back here. If macOS asks, choose Quit & Reopen</Trans></span>
              </li>
            </ol>
          </div>
        </div>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onCancel}><Trans>Not now</Trans></Button>
        <Button variant={blocked ? "outline" : "default"} disabled={blocked} onClick={onContinue}><Trans>Continue</Trans></Button>
      </DialogFooter>
    </>
  );
}

// The pane in System Settings, drawn small: where the person is about to be,
// so the switch they need is one they have already seen. Other apps' rows
// are blank on purpose. A drawing, so screen readers skip it.
function SettingsPane({ privacy, pane, on }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background shadow-md" aria-hidden="true">
      <div className="flex h-7 items-center gap-1.5 border-b border-border/60 bg-muted/40 px-3">
        {[0, 1, 2].map((n) => <span key={n} className="size-2.5 rounded-full bg-foreground/15" />)}
      </div>
      <div className="flex h-44">
        <div className="flex w-24 shrink-0 flex-col gap-2 border-r border-border/60 bg-muted/30 p-2">
          {[70, 85, 60].map((w) => <span key={w} className="h-2 rounded-sm bg-foreground/10" style={{ width: `${w}%` }} />)}
          <span className="truncate rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">{privacy}</span>
          {[75, 55].map((w) => <span key={w} className="h-2 rounded-sm bg-foreground/10" style={{ width: `${w}%` }} />)}
        </div>
        <div className="min-w-0 flex-1 p-3">
          <p className="truncate text-xs text-muted-foreground">{privacy} ›</p>
          <p className="pb-2 text-sm font-semibold leading-snug">{pane}</p>
          <div className="overflow-hidden rounded-lg border border-border text-xs">
            <PaneRow />
            <PaneRow name="Duct" mark="D" on={on} focus />
            <PaneRow />
          </div>
        </div>
      </div>
    </div>
  );
}

function PaneRow({ name, mark, on = false, focus = false }) {
  return (
    <div className={cn("flex items-center gap-2 border-b border-border/60 px-3 py-1.5 last:border-b-0", focus && "bg-primary/5")}>
      <span className={cn("inline-flex size-4.5 shrink-0 items-center justify-center rounded text-xs font-semibold", mark ? "bg-primary text-primary-foreground" : "bg-foreground/10")}>{mark}</span>
      {name ? <span className="flex-1 font-medium">{name}</span> : <span className="h-2 flex-1 rounded-sm bg-foreground/10" />}
      <span className={cn("relative inline-block h-4 w-7 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-muted-foreground/30", focus && !on && "ring-2 ring-brand ring-offset-1")}>
        <span className={cn("absolute top-0.5 size-3 rounded-full bg-white shadow-xs transition-[left]", on ? "left-3.5" : "left-0.5")} />
      </span>
    </div>
  );
}
