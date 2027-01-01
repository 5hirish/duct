"use client";

// Duct asks before it changes how an app works (#982).
//
// The chat beside an app can rewrite that app for the person asking. Nothing
// is rewritten until they say yes here (backend app_change_tools.py). The
// card is the approval card every other yes uses (insights/ToolApproval.jsx
// hands it over by its `why`), with what this decision needs:
//
//  - what will change, in the agent's one or two lines, in her language;
//  - three facts in Duct's words, none of them the agent's: only this page
//    changes, it is for her alone, and what it will cost;
//  - Change the page, and Not now.
//
// The cost is arithmetic the backend did from the app's size and her model's
// price. A model with no known price has no figure, and the card says so; it
// never shows a number somebody typed.
//
// With `answer` it is the card after the yes or the no: the lines still
// readable, no buttons, and a line saying which it was.

import { AppWindow } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { estimateOf } from "@/lib/ownVersion";
import { formatCost } from "@/lib/usageApi";
import { ASK_TINT, AskHeading } from "../workspace/AskCard";
import { PauseDecision, pauseFrame } from "../workspace/DecisionLine";

const MARK = (
  <span className="conn-entity-avatar grid place-items-center text-muted-foreground" aria-hidden="true">
    <AppWindow className="size-3.5" />
  </span>
);

function Cost({ usd }) {
  const estimate = estimateOf(usd);
  if (estimate.kind === "free") return <Trans>No charge: it runs on this computer’s model.</Trans>;
  if (estimate.kind === "unknown") return <Trans>It runs on your AI account. Duct has no price for this model, so it can’t say how much.</Trans>;
  const amount = formatCost(estimate.usd);
  return <Trans>About {amount} on your AI account, worked out from your model’s price.</Trans>;
}

export default function AppChangeCard({ request, onAnswer, disabled = false, answer = null }) {
  const answered = answer != null;
  const title = request.title || "";
  const lines = Array.isArray(request.lines) ? request.lines.filter((line) => typeof line === "string" && line) : [];
  return (
    <div className={`${pauseFrame(ASK_TINT, answered)} space-y-3`}>
      <AskHeading mark={MARK}>
        {title ? <Trans>Change how {title} works?</Trans> : <Trans>Change how this app works?</Trans>}
      </AskHeading>
      {/* The agent's own lines, in the language it writes to her in. Not translated: they were never ours. */}
      <ul className="space-y-1 pl-7.5 text-sm text-pretty">
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
      {answered ? (
        <PauseDecision declined={!answer.approved}>
          {answer.approved ? <Trans>You said yes to this change</Trans> : <Trans>You said not now</Trans>}
        </PauseDecision>
      ) : (
        <>
          <ul className="space-y-1 pl-7.5 text-xs text-pretty text-muted-foreground">
            <li><Trans>Only this page changes. Nothing in your project is touched.</Trans></li>
            <li>
              {request.made_by_duct
                ? <Trans>Just for you. Undo it any time, and it is back as Duct made it.</Trans>
                : <Trans>Just for you. Everyone else keeps it as it was made.</Trans>}
            </li>
            <li><Cost usd={request.estimate_usd} /></li>
          </ul>
          <div className="flex flex-wrap items-center gap-2 pl-7.5">
            <Button size="sm" className="pointer-coarse:h-11" onClick={() => onAnswer({ approved: true })} disabled={disabled}>
              <Trans>Change the page</Trans>
            </Button>
            <Button size="sm" variant="secondary" className="pointer-coarse:h-11" onClick={() => onAnswer({ approved: false })} disabled={disabled}>
              <Trans>Not now</Trans>
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
