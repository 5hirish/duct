"use client";

// The connector is authorized but this project has not chosen which account,
// property or site to read. The agent only asks when there is a real choice —
// a single candidate is bound server-side without interrupting anyone — so if
// this card is on screen there are genuinely two or more answers.
//
// The choice persists as a project binding, which is why the card says so: the
// user is configuring the project, not answering a one-off question.
//
// With `answer` it is the same card after the pick: the chosen account still
// marked, the others dimmed and off, and a line saying whose choice it was. A
// reopened thread knows only the account that was chosen, so that is the one
// chip it draws.

import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { connectorLabel } from "@/components/connections/logos";
import { PauseDecision, UNPICKED, pauseFrame } from "../workspace/DecisionLine";
import { chipText, nameCounts } from "@/lib/accountChip";

export default function AccountSelect({ request, onAnswer, disabled, answer = null }) {
  const { i18n } = useLingui();
  const { candidates = [] } = request;
  const label = request.label || connectorLabel(i18n, request.connector_id);
  const answered = answer != null;
  const [selected, setSelected] = useState(answered ? answer.account_id || "" : "");

  const chosen = candidates.find((c) => c.account_id === selected);
  const chosenName = chosen?.account_name || answer?.account_name || selected;
  const counts = nameCounts(candidates);

  return (
    <div className={`${pauseFrame("border-primary/30 bg-primary/5", answered)} space-y-3`}>
      <div className="space-y-0.5">
        <p className="text-sm font-semibold">
          <Trans>Which {label} account should Duct use?</Trans>
        </p>
        {!answered && (
          <p className="text-xs text-muted-foreground">
            <Trans>Saved to this project, so you won’t be asked again.</Trans>
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {candidates.map((c) => {
          const active = selected === c.account_id;
          const text = chipText(c, { twin: counts.get(chipText(c).name) > 1 });
          const rest = answered ? `border-border bg-background ${UNPICKED}` : "border-border bg-background hover:bg-muted";
          return (
            <button
              key={c.account_id}
              type="button"
              disabled={answered}
              aria-pressed={active}
              onClick={() => setSelected(c.account_id)}
              // One line, cut with an ellipsis; the whole of it on hover.
              title={text.full}
              className={`flex min-w-0 max-w-full items-baseline gap-1 rounded-full border px-3 py-1 text-left text-xs transition-colors ${
                active ? "border-primary bg-primary text-primary-foreground" : rest
              }`}
            >
              <span className="truncate">{text.name}</span>
              {text.detail && <span className="min-w-0 shrink truncate opacity-60">{text.detail}</span>}
            </button>
          );
        })}
      </div>

      {answered ? (
        <PauseDecision declined={!selected}>
          {selected ? <Trans>You chose {chosenName}. It’s saved to this project.</Trans> : <Trans>You skipped this</Trans>}
        </PauseDecision>
      ) : (
        <div className="flex items-center gap-2 pt-1">
          <Button
            size="sm"
            disabled={disabled || !selected}
            onClick={() =>
              onAnswer({ account_id: selected, account_name: chosen?.account_name || "" })
            }
          >
            <Trans>Use this account →</Trans>
          </Button>
          <button
            type="button"
            onClick={() => onAnswer({})}
            disabled={disabled}
            className="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
          >
            <Trans>Skip</Trans>
          </button>
        </div>
      )}
    </div>
  );
}
