"use client";

/**
 * Setting this computer up for a job, in place: the one button, the download
 * as it runs with how long is left, and why it stopped.
 *
 * Wherever Duct says "this computer could do that", this is drawn there, so
 * she is never sent to another screen to start a download and left to find
 * her way back. The same component on the editor's card, the Your AI cards
 * and a job's page: one press, one name for it, one progress bar.
 *
 * It draws nothing once the model is ready: what "ready" means is the
 * screen's own sentence (a recording to cut, a card that is lit).
 */

import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { formatBytes } from "@/lib/format";
import { LocalState } from "@/lib/localModels";
import { isMac } from "@/lib/shell";
import { cn } from "@/lib/utils";
import { DOWNLOAD_STOPPED, sentenceFor } from "./localCopy";

const SECONDS_A_MINUTE = 60;

/** "about 2 minutes left", or nothing while there is too little to go on. */
function TimeLeft({ seconds }) {
  if (seconds == null) return null;
  if (seconds < SECONDS_A_MINUTE) return <Trans>less than a minute left</Trans>;
  const minutes = Math.round(seconds / SECONDS_A_MINUTE);
  return <Plural value={minutes} one="about # minute left" other="about # minutes left" />;
}

/**
 * @param model    the shell's row, or a model joined to it: `{ id, job, state, bytes, doneBytes, error }`.
 * @param left     seconds the download has left, or null.
 * @param lead     the button is the screen's one filled button.
 * @param size     the buttons' size (`ui/button`).
 * @param onSetUp  `(model)` start or resume.
 * @param onStop   `(model)` stop; omitted where stopping belongs to another control on the same screen.
 */
export default function LocalSetup({ model, left = null, lead = false, size, onSetUp, onStop, className }) {
  const { t, i18n } = useLingui();
  if (!model || model.state === LocalState.READY) return null;
  const total = formatBytes(model.bytes, { locale: i18n.locale });

  if (model.state === LocalState.DOWNLOADING) {
    const done = formatBytes(model.doneBytes, { locale: i18n.locale });
    return (
      <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2", className)}>
        <div className="min-w-40 flex-1">
          <Progress value={model.bytes ? Math.round((model.doneBytes / model.bytes) * 100) : 0} aria-label={t`Downloading what this computer needs`} />
          <p className="mt-1.5 text-xs text-muted-foreground tabular-nums" role="status">
            <Trans>
              {done} of {total}
            </Trans>
            {left != null && (
              <>
                {" · "}
                <TimeLeft seconds={left} />
              </>
            )}
          </p>
        </div>
        {onStop && (
          <Button type="button" variant="outline" size="sm" onClick={() => onStop(model)}>
            <Trans>Stop</Trans>
          </Button>
        )}
      </div>
    );
  }

  const failed = model.state === LocalState.FAILED;
  const here = formatBytes(model.doneBytes, { locale: i18n.locale });
  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      {failed && (
        <p className="text-sm text-destructive" role="alert">
          {i18n._(sentenceFor(DOWNLOAD_STOPPED, model.error))}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant={lead ? "default" : "outline"} size={size} onClick={() => onSetUp(model)}>
          {failed ? <Trans>Try again</Trans> : model.doneBytes > 0 ? <Trans>Resume</Trans> : isMac() ? <Trans>Set up this Mac</Trans> : <Trans>Set up this computer</Trans>}
        </Button>
        <span className="text-xs text-muted-foreground">
          {model.doneBytes > 0 ? (
            <Trans>
              {here} of {total} is here
            </Trans>
          ) : (
            <Trans>A {total} download, once</Trans>
          )}
        </span>
      </div>
    </div>
  );
}
