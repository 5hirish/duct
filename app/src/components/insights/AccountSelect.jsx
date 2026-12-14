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
//
// Past five it is a list with a search box (`CHIPS_UP_TO`): an agency sees
// hundreds of Ads accounts, and a wall of chips hid the one they wanted. The
// list holds its height and scrolls; the search matches any word of a name
// or an id. `request.current` is the account it reads now, when the person
// is switching: marked, and first.

import { useState } from "react";
import { Check, Search } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { plural } from "@lingui/core/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { connectorLabel } from "@/components/connections/logos";
import { PauseDecision, UNPICKED, pauseFrame } from "../workspace/DecisionLine";
import { CHIPS_UP_TO, chipText, matchesAccount, nameCounts } from "@/lib/accountChip";
import { cn } from "@/lib/utils";

/** The long form: a search box over a scrolling list, one account a row. */
function AccountList({ candidates, counts, selected, onSelect, current, label }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const shown = candidates.filter((c) => matchesAccount(c, query));
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={plural(candidates.length, { one: "Search # account", other: "Search # accounts" })}
          aria-label={t`Search ${label} accounts`}
          className="h-8 bg-background pl-8 text-xs"
        />
      </div>
      <div role="listbox" aria-label={t`${label} accounts`} className="max-h-60 overflow-y-auto rounded-md border border-border bg-background">
        {shown.map((c) => {
          const active = selected === c.account_id;
          const text = chipText(c, { twin: counts.get(chipText(c).name) > 1 });
          return (
            <button
              key={c.account_id}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => onSelect(c.account_id)}
              title={text.full}
              className={cn(
                "flex w-full min-w-0 items-center gap-2 border-b border-border/60 px-3 py-2 text-left text-xs transition-colors last:border-b-0 [@media(pointer:coarse)]:min-h-11",
                active ? "bg-primary/10" : "hover:bg-muted",
              )}
            >
              <span className="min-w-0 flex-1 truncate">
                <span className={active ? "font-medium" : ""}>{text.name}</span>
                {text.detail && <span className="ml-1.5 text-muted-foreground">{text.detail}</span>}
              </span>
              {c.account_id === current && (
                <span className="shrink-0 text-2xs text-muted-foreground"><Trans>in use</Trans></span>
              )}
              <Check className={cn("size-3.5 shrink-0 text-brand", !active && "invisible")} aria-hidden="true" />
            </button>
          );
        })}
        {!shown.length && (
          <p className="px-3 py-4 text-center text-xs text-muted-foreground">
            <Trans>No account matches “{query}”.</Trans>
          </p>
        )}
      </div>
    </div>
  );
}

export default function AccountSelect({ request, onAnswer, disabled, answer = null }) {
  const { i18n } = useLingui();
  const { candidates = [], current = "" } = request;
  const label = request.label || connectorLabel(i18n, request.connector_id);
  const answered = answer != null;
  const [selected, setSelected] = useState(answered ? answer.account_id || "" : "");

  const chosen = candidates.find((c) => c.account_id === selected);
  const chosenName = chosen?.account_name || answer?.account_name || selected;
  const counts = nameCounts(candidates);
  const many = candidates.length > CHIPS_UP_TO;
  // Decided, a long list is the one it chose: the rest is history nobody rereads.
  const chips = answered && many ? candidates.filter((c) => c.account_id === selected) : candidates;

  return (
    <div className={`${pauseFrame("border-primary/30 bg-primary/5", answered)} space-y-3`}>
      <div className="space-y-0.5">
        <p className="text-sm font-semibold">
          {current ? <Trans>Which {label} account should Duct read?</Trans> : <Trans>Which {label} account should Duct use?</Trans>}
        </p>
        {!answered && (
          <p className="text-xs text-muted-foreground">
            <Trans>Saved to this project, so you won’t be asked again.</Trans>
          </p>
        )}
      </div>

      {many && !answered ? (
        <AccountList candidates={candidates} counts={counts} selected={selected} onSelect={setSelected} current={current} label={label} />
      ) : (
        <div className="flex flex-wrap gap-2">
          {chips.map((c) => {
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
      )}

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
