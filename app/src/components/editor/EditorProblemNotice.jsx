"use client";

// A step that did not finish, said once, with the one thing to do about it.
// The helper's own words never reach here (a local path, an OS error): the
// page gets a code and these are its sentences.

import Link from "next/link";
import { KeyRound, RefreshCw, TriangleAlert } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { JobCode } from "@/lib/editorShell";
import { NEEDS_KEY, PROBLEM_SAYS, PROVIDERS_HREF } from "./copy";

/**
 * @param problem  `{ step, code, message? }` from `useEditorVideo`, or null.
 * @param onRetry  Runs the step again; omitted when trying again cannot help.
 */
export default function EditorProblemNotice({ problem, onRetry }) {
  const { i18n } = useLingui();
  if (!problem) return null;
  const says = PROBLEM_SAYS[problem.code] || PROBLEM_SAYS[JobCode.FAILED];
  const needsKey = NEEDS_KEY.includes(problem.code);
  const Icon = needsKey ? KeyRound : TriangleAlert;
  return (
    <div role="alert" className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm">{i18n._(says)}</p>
        {problem.message && <p className="break-words font-mono text-xs text-muted-foreground">{problem.message}</p>}
        <div className="flex flex-wrap gap-2">
          {needsKey && (
            <Button asChild size="sm" variant="outline">
              <Link href={PROVIDERS_HREF}><Trans>Open provider keys</Trans></Link>
            </Button>
          )}
          {onRetry && (
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw aria-hidden="true" /> <Trans>Try again</Trans>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
