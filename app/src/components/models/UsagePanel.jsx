"use client";

/**
 * What Duct spent running your agents — the whole Usage view, minus a heading.
 *
 * Lifted out of `app/(app)/usage/page.jsx` rather than copied, because it now
 * has two homes: that route (reached from the sidebar) and the third tab on
 * Your AI. Two homes and two implementations is how one of them stops
 * matching the API — and this one reads a shape with six fields.
 *
 * Money first. This opened on four equal figures (spent, tokens, calls,
 * cached input), and three of them are units only someone tuning a prompt
 * reads. The person paying asks one thing, "what did this cost me", then
 * "which account" and "for what". So: one number, then the same money by
 * account and by Duct app. Tokens, calls and the per-model split answer a
 * different question (is the tier map right) and sit behind one disclosure.
 * Work on a ChatGPT plan reads "Included", never "$0": the plan's price is
 * flat, and zero says free.
 *
 * Breakdowns rather than one chart, because each answers a question people
 * arrive with, and a single stacked chart would answer none of them without
 * a legend nobody reads.
 *
 * It also does a second job quietly, and it is the reason this belongs beside
 * the tier pickers rather than only in the sidebar: seeing that the expensive
 * model was 2% of the month and wrote the brief is the entire argument for the
 * Heavy/Standard/Light split, made in numbers the user already trusts, without
 * the word "tier" appearing anywhere.
 *
 * ── On the empty states, which are most of what this file now is ──
 *
 * An empty window used to render one muted sentence and a "Run something"
 * button, and that button was wrong for half the people who saw it. "No model
 * calls in the last 30 days" covers two situations that want opposite actions:
 * somebody who has never run an agent, and somebody who ran plenty in March
 * and is looking at April. Telling the second one to go run something implies
 * their spending vanished. So the empty path spends one extra read of the
 * widest window to tell them apart, and says the true thing either way.
 *
 * The never-ran case then gets the sample below rather than a sentence,
 * because this page's whole argument is a shape — a tiny bar next to the
 * biggest number — and you cannot make that argument in prose to somebody who
 * has not seen the layout yet. `SAMPLE_USAGE` goes through `UsageReport`, the
 * same component the real data goes through, for the obvious reason: a sample
 * built out of its own markup is a sample that drifts.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Cpu, LockKeyhole, Wallet } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import { hasAuthToken } from "@/lib/authFetch";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BarSwitch, BarTool } from "@/components/ui/app-bar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fetchProjectsRemote } from "@/lib/projectsApi";
import EmptyState from "@/components/ui/empty-state";
import LoadError from "@/components/LoadError";
import {
  DEFAULT_WINDOW_DAYS,
  EMPTY_USAGE,
  WIDEST_WINDOW_DAYS,
  WINDOWS,
  agentLabel,
  fetchUsage,
  formatCost,
  formatTokens,
  providerLabel,
  share,
} from "@/lib/usageApi";
import { modelLabel } from "@/lib/modelTiers";

/**
 * A month that makes the tier argument by itself: the Heavy model is 2% of the
 * calls and 40% of the bill. Every column adds up — the rows sum to the total,
 * because somebody will check, and a sample that doesn't add up teaches the
 * reader to distrust the real one.
 *
 * The labels are spelled out rather than being model ids, since the catalogue
 * that turns an id into a name is the user's own and a first-run reader has
 * none. They are the only strings here the real path would not produce.
 */
const SAMPLE_USAGE = Object.freeze({
  window_days: 30,
  total: {
    calls: 1284,
    input_tokens: 3_600_000,
    output_tokens: 610_000,
    cached_tokens: 2_560_000,
    total_tokens: 4_210_000,
    cost_usd: 6.41,
  },
  by_agent: [
    { key: "insights", calls: 742, total_tokens: 2_450_000, cached_tokens: 1_690_000, cost_usd: 3.62 },
    { key: "audit", calls: 388, total_tokens: 1_180_000, cached_tokens: 640_000, cost_usd: 1.94 },
    { key: "content", calls: 154, total_tokens: 580_000, cached_tokens: 230_000, cost_usd: 0.85 },
  ],
  by_model: [
    { key: "standard", calls: 604, total_tokens: 2_690_000, cached_tokens: 1_980_000, cost_usd: 3.12 },
    { key: "light", calls: 649, total_tokens: 1_260_000, cached_tokens: 490_000, cost_usd: 0.71 },
    { key: "heavy", calls: 31, total_tokens: 260_000, cached_tokens: 90_000, cost_usd: 2.58 },
  ],
  by_provider: [
    { key: "anthropic", calls: 1190, total_tokens: 3_950_000, cached_tokens: 2_430_000, cost_usd: 6.02 },
    { key: "openai", calls: 94, total_tokens: 260_000, cached_tokens: 130_000, cost_usd: 0.39 },
  ],
  daily: [],
});

const SAMPLE_MODEL_NAMES = {
  heavy: msg`Heavy — the deep model`,
  standard: msg`Standard — the everyday model`,
  light: msg`Light — the cheap one`,
};

/** One number, said plainly. */
function Stat({ label, value, hint }) {
  return (
    <div className="usage-stat">
      <span className="usage-stat-label">{label}</span>
      <strong className="usage-stat-value">{value}</strong>
      {hint ? <span className="usage-stat-hint">{hint}</span> : null}
    </div>
  );
}

/**
 * A breakdown. The bar is the share of the window's total, so the eye gets the
 * proportion before it reads any number — which is the whole point of showing
 * a breakdown rather than a list.
 */
function Breakdown({ title, icon: Icon, rows, total, labelFor, empty }) {
  const { t } = useLingui();
  return (
    <section className="usage-panel">
      <h2 className="usage-panel-title">
        <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="app-subtle usage-empty-line">{empty}</p>
      ) : (
        <ul className="usage-rows">
          {rows.map((row) => {
            const cost = formatCost(row.cost_usd);
            // Served wholly on the ChatGPT plan: no key was charged, and the
            // plan's price does not move with use, so it names the plan
            // rather than a dollar figure or a bare token count.
            const onPlan = row.plan_calls > 0 && row.plan_calls === row.calls;
            const planCalls = row.plan_calls || 0;
            const percent = Math.round(share(row.total_tokens, total) * 100);
            const tokens = formatTokens(row.total_tokens);
            const cached = formatTokens(row.cached_tokens);
            const calls = row.calls;
            return (
              <li key={row.key} className="usage-row">
                <div className="usage-row-head">
                  <span className="usage-row-name">{labelFor(row.key)}</span>
                  {/* No dollar figure rather than a made-up one: the price
                      table does not know every model, and $0.00 would read as
                      free. */}
                  <span className="usage-row-cost">
                    {onPlan ? t`ChatGPT plan` : cost ?? formatTokens(row.total_tokens)}
                  </span>
                </div>
                <div
                  className="usage-bar"
                  role="img"
                  aria-label={t`${percent}% of tokens`}
                >
                  <span style={{ width: `${share(row.total_tokens, total) * 100}%` }} />
                </div>
                <div className="usage-row-foot app-subtle">
                  {row.cached_tokens > 0 ? (
                    <Trans>
                      {tokens} tokens ·{" "}
                      <Plural value={calls} one="# call" other="# calls" /> · {cached} cached
                    </Trans>
                  ) : (
                    <Trans>
                      {tokens} tokens · <Plural value={calls} one="# call" other="# calls" />
                    </Trans>
                  )}
                  {planCalls > 0 && !onPlan ? (
                    <>
                      {" · "}
                      <Trans>{planCalls} on your ChatGPT plan</Trans>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * One breakdown of the money: where it went, or what it paid for. The bar is
 * the row's share of what was spent, so the eye gets the proportion before it
 * reads a number. A row served wholly on the ChatGPT plan has no bar and
 * says "Included": no key was charged for it.
 */
function Money({ title, rows, total, labelFor, empty }) {
  const { t } = useLingui();
  // By money when any was spent, else by tokens: a window served on models
  // Duct has no price for still has a shape worth showing.
  const priced = (total.cost_usd || 0) > 0;
  const of = (row) => share(priced ? row.cost_usd : row.total_tokens, priced ? total.cost_usd : total.total_tokens);
  return (
    <Card className="gap-0 p-0">
      <h2 className="border-b border-border px-4 py-3 text-sm font-semibold @md:px-6">{title}</h2>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground @md:px-6">{empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => {
            const onPlan = row.plan_calls > 0 && row.plan_calls === row.calls;
            const cost = formatCost(row.cost_usd);
            const tokens = formatTokens(row.total_tokens);
            const percent = Math.round(of(row) * 100);
            return (
              <li key={row.key} className="flex flex-col gap-2 px-4 py-3 @md:px-6">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate text-sm font-medium">{labelFor(row.key)}</span>
                  {/* No dollar figure rather than a made-up one: the price
                      table does not know every model, and $0.00 reads as free. */}
                  <span className="shrink-0 text-sm tabular-nums">
                    {onPlan ? t`Included` : cost ?? t`${tokens} tokens`}
                  </span>
                </div>
                {onPlan ? (
                  <p className="text-xs text-muted-foreground">
                    <Trans>On your ChatGPT plan</Trans>
                  </p>
                ) : (
                  <div className="usage-bar" role="img" aria-label={priced ? t`${percent}% of spending` : t`${percent}% of tokens`}>
                    <span style={{ width: `${of(row) * 100}%` }} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/**
 * The filled view. Split out from the panel so the empty state can render it
 * over invented numbers — the sample and the real thing are the same
 * component or the sample is a lie about the product.
 */
export function UsageReport({ usage, modelName }) {
  const { t, i18n } = useLingui();
  const total = usage.total || EMPTY_USAGE.total;
  const cost = formatCost(total.cost_usd);
  const cachedShare = total.input_tokens
    ? Math.round((total.cached_tokens / total.input_tokens) * 100)
    : 0;
  const windowDays = usage.window_days;
  const tokensIn = formatTokens(total.input_tokens);
  const tokensOut = formatTokens(total.output_tokens);
  // Calls on the ChatGPT plan are usage, never spend: Spent is what the
  // person's keys were charged, and the plan's price is flat.
  const planCalls = total.plan_calls || 0;
  const allOnPlan = planCalls > 0 && planCalls === total.calls;
  let spentHint = cost
    ? t`Charged to your keys in the last ${windowDays} days. Duct never bills them.`
    : t`Duct has no price for these models, so it cannot add them up.`;
  if (allOnPlan) spentHint = t`All of it ran on your ChatGPT plan. No key was charged.`;
  else if (planCalls > 0) {
    spentHint = plural(planCalls, {
      one: "Charged to your keys. # more call ran on your ChatGPT plan.",
      other: "Charged to your keys. # more calls ran on your ChatGPT plan.",
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-2xl font-semibold tabular-nums tracking-tight" data-usage-total>
          {allOnPlan ? t`Included` : cost ?? "—"}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">{spentHint}</p>
      </div>

      <div className="grid grid-cols-1 items-start gap-3 @2xl:grid-cols-2">
        <Money
          title={t`Where it went`}
          rows={usage.by_provider}
          total={total}
          labelFor={(key) => i18n._(providerLabel(key))}
          empty={t`No account recorded.`}
        />
        <Money
          title={t`What it paid for`}
          rows={usage.by_agent}
          total={total}
          labelFor={(key) => i18n._(agentLabel(key))}
          empty={t`Nothing ran in this window.`}
        />
      </div>

      {/* `<details>`: a disclosure, the element exists, and it works before
          the page's JavaScript does (AdvancedSettings draws the same line). */}
      <details className="mt-advanced">
        <summary>
          <span className="mt-advanced-title">
            <Trans>Tokens and models</Trans>
          </span>
          <span className="mt-advanced-hint">
            <Trans>What the money bought, in the provider&rsquo;s units</Trans>
          </span>
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          <div className="usage-stats">
            <Stat
              label={t`Tokens`}
              value={formatTokens(total.total_tokens)}
              hint={t`${tokensIn} in · ${tokensOut} out`}
            />
            <Stat label={t`Model calls`} value={total.calls.toLocaleString()} />
            {/* Cached input is the one number here a user can act on without
                changing anything: it is the discount prompt caching already
                won them, and it goes down when a prompt churns. */}
            <Stat
              label={t`Cached input`}
              value={`${cachedShare}%`}
              hint={t`charged at a fraction of the rate`}
            />
          </div>
          <Breakdown
            title={t`By model`}
            icon={Cpu}
            rows={usage.by_model}
            total={total.total_tokens}
            labelFor={modelName}
            empty={t`No model calls in this window.`}
          />
        </div>
      </details>
    </div>
  );
}

/**
 * The empty window, in its two meanings.
 *
 * Exported because `/preview` renders fixtures and never the API, and this
 * panel's first paint is a fetch — without a seam here the two states most
 * worth reviewing would be the two nobody could open. `earlier` is the widest
 * window's totals when there is earlier spending to point at, and null when
 * there is not; that one prop is the whole difference between the two
 * readings, so it is the whole prop list.
 */
export function UsageEmpty({ windowDays, earlier = null, onWiden }) {
  const { t, i18n } = useLingui();
  const widest = WIDEST_WINDOW_DAYS;
  if (earlier) {
    const cost = formatCost(earlier.cost_usd);
    const earlierTokens = formatTokens(earlier.total_tokens);
    const earlierCalls = earlier.calls;
    // What the key was charged: a dollar figure, or the tokens when no price
    // is known for these models (the same rule `Breakdown` follows).
    const charged = cost ?? t`${earlierTokens} tokens`;
    return (
      // Ran before, just not lately. The action is a wider window, not a nudge
      // to go and spend money they have already spent.
      <EmptyState
        icon={Wallet}
        title={t`Nothing ran in the last ${windowDays} days`}
        actions={
          <>
            <Button size="sm" onClick={onWiden}>
              <Trans>Show {widest} days</Trans>
            </Button>
            <Button size="sm" variant="ghost" asChild>
              <Link href="/insights/organic-growth">
                <Trans>Ask a question</Trans>
              </Link>
            </Button>
          </>
        }
      >
        <Trans>
          Your key was charged {charged} across{" "}
          <Plural value={earlierCalls} one="# model call" other="# model calls" /> in the last{" "}
          {widest} days. This window is just a quiet one.
        </Trans>
      </EmptyState>
    );
  }

  return (
    // Nothing has ever run. Show the page working rather than describing it:
    // the point this page exists to make is a shape, and a shape does not
    // survive being put into a sentence.
    <EmptyState
      icon={Wallet}
      title={t`Nothing has run on your key yet`}
      exampleLabel={t`Example month`}
      example={
        <UsageReport usage={SAMPLE_USAGE} modelName={(key) => i18n._(SAMPLE_MODEL_NAMES[key])} />
      }
      actions={
        <>
          <Button size="sm" asChild>
            <Link href="/insights/organic-growth">
              <Trans>Ask a question</Trans>
            </Link>
          </Button>
          <Button size="sm" variant="ghost" asChild>
            <Link href="/start">
              <Trans>Audit a site</Trans>
            </Link>
          </Button>
        </>
      }
    >
      <Trans>Your first agent run fills this in. Below is a normal month.</Trans>
    </EmptyState>
  );
}

/**
 * `catalogue` is optional and only makes the "by model" rows read in the same
 * words the pickers use. Usage rows carry the id the *provider* answered with,
 * which can be a model the catalogue never listed — an alias, or a fallback
 * step — so an unknown id renders as itself rather than being dropped.
 *
 * `standalone` adds the pointer back to this page's own settings. Inside the
 * tab that link would land on the tab it was clicked from.
 */
// The picker's value for "no filter". Radix refuses an empty string as an item.
const ALL_PROJECTS = "all";

/**
 * `loadUsage`, `loadProjects` and `isSignedIn` are the seams `/preview`
 * stubs: this panel's first paint is two fetches behind a sign-in, and a
 * scene has neither.
 */
export default function UsagePanel({
  catalogue = null,
  standalone = false,
  loadUsage = fetchUsage,
  loadProjects = fetchProjectsRemote,
  isSignedIn = hasAuthToken,
}) {
  const { t, i18n } = useLingui();
  const [usage, setUsage] = useState(EMPTY_USAGE);
  // Offered only to someone with more than one: a filter with one option is
  // a control that does nothing.
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState("");
  // What the widest window holds, read only when the chosen one came back
  // empty. Null means "not asked, or asked and it was empty too" — either way
  // there is no earlier spending to point at.
  const [earlier, setEarlier] = useState(null);
  const [windowDays, setWindowDays] = useState(DEFAULT_WINDOW_DAYS);
  const [state, setState] = useState("loading"); // loading | ready | error | signed-out
  const [error, setError] = useState("");

  const load = useCallback(async (days, project) => {
    if (!isSignedIn()) {
      setState("signed-out");
      return;
    }
    setState("loading");
    setError("");
    setEarlier(null);
    try {
      const data = await loadUsage({ windowDays: days, projectId: project });
      setUsage(data);
      if (!data.total?.calls && days < WIDEST_WINDOW_DAYS) {
        try {
          const wide = await loadUsage({ windowDays: WIDEST_WINDOW_DAYS, projectId: project });
          if (wide.total?.calls) setEarlier(wide);
        } catch {
          // A failed probe is not a failed page. Falling through leaves the
          // first-run copy, which is wrong for one reader rather than broken
          // for every reader.
        }
      }
      // Flipped after the probe on purpose: resolving it later would show the
      // first-run sample for a beat and then yank it away.
      setState("ready");
    } catch (err) {
      setError(String(err?.message || err));
      setState("error");
    }
  }, [loadUsage, isSignedIn]);

  useEffect(() => {
    load(windowDays, projectId);
  }, [load, windowDays, projectId]);

  useEffect(() => {
    let alive = true;
    loadProjects().then((rows) => {
      if (alive) setProjects(Array.isArray(rows) ? rows : []);
    });
    return () => {
      alive = false;
    };
  }, [loadProjects]);

  const total = usage.total || EMPTY_USAGE.total;

  const modelName = (id) => {
    const model = (catalogue?.models ?? []).find((entry) => entry.id === id);
    return model ? modelLabel(model) : id || t`Other`;
  };

  return (
    <>
      {/* The window is the screen's, so it sits in the bar; which project is a filter on what is below. */}
      <BarTool>
        <BarSwitch
          aria-label={t`Time window`}
          value={windowDays}
          onChange={setWindowDays}
          options={WINDOWS.map((w) => ({ value: w.days, label: i18n._(w.label) }))}
        />
      </BarTool>
      {projects.length > 1 && (
        <div className="usage-head">
          <Select
            value={projectId || ALL_PROJECTS}
            onValueChange={(next) => setProjectId(next === ALL_PROJECTS ? "" : next)}
          >
            <SelectTrigger aria-label={t`Project`} className="max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" align="start" sideOffset={4}>
              <SelectItem value={ALL_PROJECTS}>
                <Trans>All projects</Trans>
              </SelectItem>
              {projects.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {state === "signed-out" ? (
        <EmptyState
          icon={LockKeyhole}
          title={t`Sign in to see what your runs cost`}
          actions={
            <Button size="sm" asChild>
              <Link href="/">
                <Trans>Sign in</Trans>
              </Link>
            </Button>
          }
        >
          <Trans>
            Spending is per account, and every figure on this page is a charge on your own
            provider key.
          </Trans>
        </EmptyState>
      ) : state === "error" ? (
        <LoadError what={t`your usage`} detail={error} onRetry={() => load(windowDays, projectId)} />
      ) : state === "loading" ? (
        <p className="app-subtle usage-empty-line">
          <Trans>Adding it up…</Trans>
        </p>
      ) : total.calls === 0 ? (
        <UsageEmpty
          windowDays={usage.window_days}
          earlier={earlier?.total ?? null}
          onWiden={() => setWindowDays(WIDEST_WINDOW_DAYS)}
        />
      ) : (
        <>
          <UsageReport usage={usage} modelName={modelName} />

          {standalone && (
            <p className="app-subtle usage-foot">
              <Trans>
                Which model runs which job is set in <Link href="/settings/models">Your AI</Link>.
              </Trans>
            </p>
          )}
        </>
      )}
    </>
  );
}
