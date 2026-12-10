"use client";

// Switching clicks on (#701): the one permission the recorder cannot get with
// a prompt in place. macOS keeps it in System Settings, under a name that
// mentions the keyboard, and may restart Duct once it is switched on. So the
// screen's job is to get the person there and back without getting lost: a
// drawing of the pane they will land in, three steps, and what Duct does and
// does not listen to.
//
// It is reached only from the Clicks pill, never unprompted. The dialog asks
// macOS again when the window comes back to the front, and returns to the
// set-up by itself once the switch is on.

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * @param onAllow  () => Promise: opens the pane in System Settings.
 * @param onBack   Back to the set-up, with clicks left off: recording never needs them.
 */
export default function RecordClicksAccess({ onAllow, onBack }) {
  const { t } = useLingui();
  const [asking, setAsking] = useState(false);

  async function allow() {
    setAsking(true);
    try {
      await onAllow();
    } finally {
      setAsking(false);
    }
  }

  const privacy = t`Privacy & Security`;
  const pane = t`Input Monitoring`;
  const where = `${privacy} › ${pane}`;

  return (
    <>
      <DialogHeader>
        <DialogTitle><Trans>Let Duct see where you click</Trans></DialogTitle>
        <DialogDescription><Trans>Clicks are for zooms, and Duct doesn’t add zooms yet. Leave this off, or turn it on once in System Settings so this recording is ready for them.</Trans></DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-3">
        <SettingsPane privacy={privacy} pane={pane} />
        <ol className="flex flex-col gap-1 text-sm">
          <li className="flex gap-2">
            <span className="w-3 shrink-0 font-semibold tabular-nums text-brand">1</span>
            <span><Trans>Turn on opens <span className="font-medium">{where}</span></Trans></span>
          </li>
          <li className="flex gap-2">
            <span className="w-3 shrink-0 font-semibold tabular-nums text-brand">2</span>
            <span><Trans>Switch on <span className="font-medium">Duct</span>. Your Mac may ask for your password</Trans></span>
          </li>
          <li className="flex gap-2">
            <span className="w-3 shrink-0 font-semibold tabular-nums text-brand">3</span>
            <span><Trans>If macOS asks, choose Quit & Reopen. When Duct is back, press Record and choose again</Trans></span>
          </li>
        </ol>
        <p className="flex items-start gap-1.5 rounded-xl border border-border p-3 text-xs">
          <ShieldCheck className="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
          <span><Trans>Duct saves where and when you click, in a file beside the recording on this Mac, and never what you type. macOS words this switch as keyboard access.</Trans></span>
        </p>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onBack}><Trans>Record without clicks</Trans></Button>
        <Button autoFocus disabled={asking} onClick={allow}>
          {asking && <Spinner />} <Trans>Turn on</Trans>
        </Button>
      </DialogFooter>
    </>
  );
}

// The pane in System Settings, drawn small: where the person is about to be,
// so the switch they need is one they have already seen. Other apps' rows
// are blank on purpose. A drawing, so screen readers skip it.
function SettingsPane({ privacy, pane }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background shadow-md" aria-hidden="true">
      <div className="flex h-7 items-center gap-1.5 border-b border-border/60 bg-muted/40 px-3">
        {[0, 1, 2].map((n) => <span key={n} className="size-2.5 rounded-full bg-foreground/15" />)}
      </div>
      <div className="flex h-40">
        <div className="flex w-36 shrink-0 flex-col gap-2 border-r border-border/60 bg-muted/30 p-2">
          {[70, 85, 60].map((w) => <span key={w} className="h-2 rounded-sm bg-foreground/10" style={{ width: `${w}%` }} />)}
          <span className="truncate rounded bg-primary px-1.5 py-0.5 text-xs font-medium text-primary-foreground">{privacy}</span>
          {[75, 55].map((w) => <span key={w} className="h-2 rounded-sm bg-foreground/10" style={{ width: `${w}%` }} />)}
        </div>
        <div className="min-w-0 flex-1 p-3">
          <p className="truncate text-xs text-muted-foreground">{privacy} ›</p>
          <p className="pb-2 text-sm font-semibold leading-snug">{pane}</p>
          <div className="overflow-hidden rounded-lg border border-border text-xs">
            <PaneRow />
            <PaneRow name="Duct" mark="D" focus />
            <PaneRow />
          </div>
        </div>
      </div>
    </div>
  );
}

function PaneRow({ name, mark, focus = false }) {
  return (
    <div className={cn("flex items-center gap-2 border-b border-border/60 px-3 py-1.5 last:border-b-0", focus && "bg-primary/5")}>
      <span className={cn("inline-flex size-4.5 shrink-0 items-center justify-center rounded text-xs font-semibold", mark ? "bg-primary text-primary-foreground" : "bg-foreground/10")}>{mark}</span>
      {name ? <span className="flex-1 font-medium">{name}</span> : <span className="h-2 flex-1 rounded-sm bg-foreground/10" />}
      <span className={cn("relative inline-block h-4 w-7 shrink-0 rounded-full bg-muted-foreground/30", focus && "ring-2 ring-brand ring-offset-1")}>
        <span className="absolute left-0.5 top-0.5 size-3 rounded-full bg-white shadow-xs" />
      </span>
    </div>
  );
}
