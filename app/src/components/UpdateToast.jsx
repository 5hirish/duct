"use client";

// Desktop update prompt.
//
// A toast rather than a modal or a forced restart: an update is never urgent
// enough to interrupt what someone is in the middle of, and this app's sessions
// are long — an agent run in flight would be lost to a surprise relaunch. So it
// waits in the corner until the user chooses, and a dismissal sticks for that
// version.
//
// Renders nothing at all in the browser, and nothing in shells without the
// `autoUpdate` capability (the Mac App Store build, where self-update is
// grounds for rejection) — see lib/updater.js. The browser's counterpart is
// ReloadToast, which shares this component's chrome via ui/corner-notice.

import { useCallback, useEffect, useState } from "react";
import { ArrowUpCircle } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "@/components/ui/button";
import { CornerNotice } from "@/components/ui/corner-notice";
import {
  INITIAL_DELAY_MS,
  RECHECK_INTERVAL_MS,
  checkForUpdate,
  dismiss,
  installUpdate,
  isDismissed,
  unverifiedMacos,
} from "@/lib/updater";

export default function UpdateToast() {
  const [update, setUpdate] = useState(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let interval;

    async function look() {
      const found = await checkForUpdate();
      if (!alive || !found || isDismissed(found.version)) return;
      setUpdate(found);
    }

    // Deliberately not on mount: the sidecar is still booting and the first
    // paint matters more than an update check that can wait 20 seconds.
    const timer = setTimeout(() => {
      look();
      interval = setInterval(look, RECHECK_INTERVAL_MS);
    }, INITIAL_DELAY_MS);

    return () => {
      alive = false;
      clearTimeout(timer);
      if (interval) clearInterval(interval);
    };
  }, []);

  const onInstall = useCallback(async () => {
    setInstalling(true);
    setError("");
    try {
      // On success the shell relaunches and this never resolves.
      await installUpdate();
    } catch (err) {
      setError(String(err?.message || err));
      setInstalling(false);
    }
  }, []);

  const onDismiss = useCallback(() => {
    if (update) dismiss(update.version);
    setUpdate(null);
  }, [update]);

  if (!update) return null;
  return <UpdateNotice update={update} askMacos={unverifiedMacos(update)} installing={installing} error={error} onInstall={onInstall} onDismiss={onDismiss} />;
}

/**
 * The prompt itself, apart from when it appears, so /preview can show it.
 *
 * @param askMacos  The macOS this release needs, where nothing has checked that
 *                  this Mac has it (`unverifiedMacos`). Then the button is the answer.
 */
export function UpdateNotice({ update, askMacos: needsMacos = null, installing = false, error = "", onInstall, onDismiss }) {
  const { t } = useLingui();
  const version = update.version;
  return (
    <CornerNotice
      icon={ArrowUpCircle}
      title={t`Duct ${version} is available`}
      onDismiss={onDismiss}
      dismissDisabled={installing}
      dismissLabel={t`Dismiss update notification`}
      actions={
        <>
          <Button size="sm" onClick={onInstall} disabled={installing}>
            {installing ? (
              <>
                <Spinner className="size-3.5" />
                <Trans>Installing…</Trans>
              </>
            ) : needsMacos ? (
              <Trans>I have macOS {needsMacos} or later</Trans>
            ) : (
              <Trans>Restart to update</Trans>
            )}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDismiss} disabled={installing}>
            <Trans>Later</Trans>
          </Button>
        </>
      }
    >
      <p className="mt-0.5 text-xs text-muted-foreground">
        <Trans>You’re on {update.currentVersion}. Updating restarts the app.</Trans>
      </p>
      {needsMacos ? (
        <p className="mt-2 text-xs">
          <Trans>This version needs macOS {needsMacos} or later and will not open on an older one. To check yours: Apple menu, About This Mac.</Trans>
        </p>
      ) : null}
      {update.notes ? (
        <p className="mt-2 line-clamp-3 text-xs text-muted-foreground">{update.notes}</p>
      ) : null}
      {error ? (
        <p className="mt-2 text-xs text-destructive">
          <Trans>Update failed: {error}</Trans>
        </p>
      ) : null}
    </CornerNotice>
  );
}
