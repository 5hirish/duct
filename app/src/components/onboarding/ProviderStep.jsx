"use client";

// Step 2 of onboarding: connect a model, on the user's own account.
//
// Two ways, each a card. The ChatGPT plan the user already pays for: in the
// desktop app the shell signs them in and the token rides as the OpenAI
// credential (lib/chatgpt.js); in a browser that sign-in cannot run, so the
// card says where it does and links the download, rather than leaving the
// cheaper way unmentioned (#750). And an API key: one card, the providers as
// chips, OpenAI first.
//
// Either way the credential is verified by spending it — one tiny completion
// — because the common failure on a fresh account is not a wrong key but an
// unfunded one, and the person is about to wait three minutes for an audit
// that would end in that error. Every failure code maps to something they
// can act on, with the vendor's page linked; "try again" is the wrong advice
// for most of them.
//
// Skip is a first-class exit, not a dead end: `/start` lands on the free
// score of the same crawl, where the full-audit card asks again when the
// person is ready, and the SEO page's card simply closes.

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, CreditCard, ExternalLink, Eye, EyeOff, KeyRound, Monitor } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { LOGOS } from "@/components/connections/logos";
import { cn } from "@/lib/utils";
import { verifyProvider } from "../../lib/onboardingApi";
import { PROVIDERS, getProviderKey, keyAfterVerify, setProviderKey } from "../../lib/providerKeys";
import { rememberProviderKey } from "../../lib/providerKeysRemote";
import { fetchProviderStatus } from "../../lib/modelTiers";
import { chatgptAuthAvailable, chatgptLogin, chatgptLoginCancel, chatgptStatus, isChatgptCancelled } from "../../lib/chatgpt";
import { DESKTOP_DOWNLOAD_URL, isDesktopShell } from "../../lib/shell";
import { planLabel } from "../../lib/chatgpt";

const RECOMMENDED_ID = "openai";
const OPENAI_STATUS_ID = "openai";

// The recommended provider leads the list; the rest keep the settings
// page's order so the two surfaces still read as one catalogue.
const CHOICES = [...PROVIDERS].sort((a, b) => (a.id === RECOMMENDED_ID ? -1 : b.id === RECOMMENDED_ID ? 1 : 0));

// One sentence per provider, in the user's terms: what it costs them.
// `PROVIDERS[].description` talks about engines, which is the settings
// page's concern, not a first-run one.
const BLURBS = {
  openai: msg`About a cent an audit with OpenAI.`,
  anthropic: msg`A few cents an audit with Claude.`,
  gemini: msg`Gemini's free tier covers a first audit.`,
  openrouter: msg`One key for hundreds of models.`,
  xai: msg`A few cents an audit with Grok.`,
};

// Billing pages, because `no_billing` is the failure that needs one.
const BILLING_URLS = {
  openai: "https://platform.openai.com/settings/organization/billing/overview",
  anthropic: "https://console.anthropic.com/settings/billing",
  gemini: "https://aistudio.google.com/app/apikey",
  openrouter: "https://openrouter.ai/settings/credits",
  xai: "https://console.x.ai",
};

// One sentence of what happened and one of what to do, per verify code.
const FIXES = {
  invalid_key: {
    title: msg`That key was rejected`,
    body: msg`Copy the whole key again, with no spaces before or after. Most providers show a key only once, so you may need to create a new one.`,
    link: "console",
  },
  no_billing: {
    title: msg`The key works, but the account has no credit`,
    body: msg`New accounts start at $0. Add a small amount on the billing page — an audit costs cents — then verify again.`,
    link: "billing",
  },
  model_access: {
    title: msg`This account can't use that model yet`,
    body: msg`Some accounts need verification or a higher usage tier first. Try another provider, or come back once the account is verified.`,
    link: "console",
  },
  rate_limited: {
    title: msg`The provider is rate-limiting right now`,
    body: msg`Nothing is wrong with the key. Give it a moment and verify again.`,
  },
  unreachable: {
    title: msg`Can't reach the provider`,
    body: msg`Check the connection. Behind a corporate proxy, Duct respects HTTPS_PROXY.`,
    // Also what a failed ChatGPT sign-in lands on, and its reason is the detail.
    detail: true,
  },
  missing_key: {
    title: msg`Paste a key first`,
    body: null,
  },
  subscription_quota: {
    title: msg`Your ChatGPT plan's window is used up`,
    body: msg`Plus and Pro meter GPT usage in five-hour windows. Wait for it to reset, or use an API key to keep going.`,
  },
  subscription_revoked: {
    title: msg`The ChatGPT sign-in has lapsed`,
    body: msg`You signed out of ChatGPT or removed Duct from it. Sign in again and Duct picks up where it left off.`,
    relogin: true,
  },
  subscription_blocked: {
    title: msg`ChatGPT sign-in isn't available for this account right now`,
    body: msg`OpenAI has changed what third-party apps may do with this plan. An API key works regardless.`,
  },
  unknown: {
    title: msg`The provider returned something Duct didn't expect`,
    body: msg`The exact message is below. Try again, or use a different provider.`,
    // No sentence of its own, so the provider's is shown.
    detail: true,
  },
};

/**
 * `startLabel` and `skipLabel` name the two exits where the caller knows what
 * they lead to (`/start`: the full audit, or the answer kept). `loadProviders`
 * is the backend's provider status, injectable so a preview scene can stub it.
 *
 * `leaving` is true once the way out has been taken and the caller is on its
 * way to the next page: the button that was pressed shows it is working and
 * neither can be pressed twice. `/start` waits a beat and then loads a route,
 * about three seconds in which a tap on "Not now" changed nothing on screen.
 *
 * `keepPlace` is for a caller that has already put the window where the step
 * should be read from (`/start`, at its top). The key field takes the caret
 * as it mounts, and a focus scrolls its field into view: right for the score
 * page's card, which opens below the fold, and wrong on `/start`, where on a
 * phone the step opened 750px down, past its own heading and the ChatGPT
 * card. With `keepPlace` the caret arrives without moving the page, and on a
 * touch screen it does not arrive at all, since a focus there is a keyboard
 * over a step nobody has read yet.
 */
export default function ProviderStep({
  onVerified,
  onSkip,
  className,
  startLabel,
  skipLabel,
  leaving = false,
  keepPlace = false,
  loadProviders = fetchProviderStatus,
}) {
  const { t, i18n } = useLingui();
  const focusKeyField = useCallback(
    (field) => {
      if (!field) return;
      if (!keepPlace) field.focus();
      else if (window.matchMedia("(pointer: fine)").matches) field.focus({ preventScroll: true });
    },
    [keepPlace],
  );
  const [providerId, setProviderId] = useState(RECOMMENDED_ID);
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null); // { ok, code, model, detail, latency_ms }
  const [remember, setRemember] = useState(true);
  // The ChatGPT path: null until the shell and the backend have both answered.
  const [chatgpt, setChatgpt] = useState(null); // { status } | null
  const [chatgptBusy, setChatgptBusy] = useState(false);
  // A browser, where the backend allows the plan: the card that points at
  // the desktop app.
  const [planElsewhere, setPlanElsewhere] = useState(false);
  const desktop = isDesktopShell();

  const provider = useMemo(() => PROVIDERS.find((p) => p.id === providerId) || PROVIDERS[0], [providerId]);

  // Offered only when the shell can run the sign-in AND the backend allows
  // the path. An older shell has no command; a backend with the switch off
  // has no reason to let the button exist, here or as a pointer to the app.
  useEffect(() => {
    let cancelled = false;
    chatgptAuthAvailable().then(async (available) => {
      if (cancelled || (!available && desktop)) return;
      const [status, providers] = await Promise.all([available ? chatgptStatus() : null, loadProviders()]);
      if (cancelled || !providers.chatgptAuthEnabled) return;
      if (available) setChatgpt({ status });
      else setPlanElsewhere(true);
    });
    return () => {
      cancelled = true;
    };
  }, [desktop, loadProviders]);

  // A key already in this browser (or the keychain) pre-fills, so someone who
  // came back does not paste it twice.
  useEffect(() => {
    let cancelled = false;
    getProviderKey(provider.id).then((existing) => {
      if (!cancelled) setValue(existing || "");
    });
    setResult(null);
    return () => {
      cancelled = true;
    };
  }, [provider.id]);

  function report(verdict, extra) {
    setResult(verdict);
    onVerified?.({
      providerId: extra.providerId,
      statusId: extra.statusId,
      model: verdict.model,
      latencyMs: verdict.latency_ms,
      ok: verdict.ok !== false,
      code: verdict.ok ? "" : verdict.code,
      ...extra,
    });
  }

  async function verify() {
    const trimmed = value.trim();
    if (!trimmed) {
      setResult({ ok: false, code: "missing_key" });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const previous = await getProviderKey(provider.id);
      await setProviderKey(provider.id, trimmed);
      const verdict = await verifyProvider(provider.statusId);
      // A rejected key does not stay behind as "a model is connected".
      const keep = keyAfterVerify({ previous, tried: trimmed, ok: verdict.ok, code: verdict.code });
      if (keep !== trimmed) await setProviderKey(provider.id, keep);
      if (verdict.ok && remember && !desktop) {
        // A guest is a real user, so remembering works before sign-in; on
        // the desktop the keychain already has it and the server copy is
        // not offered.
        try {
          await rememberProviderKey(provider.statusId, trimmed);
        } catch {
          /* the session copy still funds this run */
        }
      }
      report(verdict, { providerId: provider.id, statusId: provider.statusId });
    } catch (err) {
      setResult({ ok: false, code: "unreachable", detail: err?.message || "" });
    } finally {
      setBusy(false);
    }
  }

  // Sign in (if needed), then verify exactly as a key is verified: the
  // access token is already in the OpenAI header by the time the call goes
  // out (lib/providerKeys.js), so the backend sees a credential, not a path.
  async function continueWithChatgpt() {
    setChatgptBusy(true);
    setResult(null);
    try {
      let status = chatgpt?.status;
      if (!status?.connected) {
        status = await chatgptLogin();
        setChatgpt({ status });
      }
      // A pasted key would win over the sign-in; the user just chose the plan.
      await setProviderKey(RECOMMENDED_ID, "");
      setValue("");
      const verdict = await verifyProvider(OPENAI_STATUS_ID);
      report(verdict, { providerId: RECOMMENDED_ID, statusId: OPENAI_STATUS_ID, subscription: true });
    } catch (err) {
      // Cancelled is the user's own Cancel below, not a failure to explain.
      if (!isChatgptCancelled(err)) {
        setResult({ ok: false, code: "unreachable", detail: String(err?.message || err) });
      }
    } finally {
      setChatgptBusy(false);
    }
  }

  const fix = result && !result.ok ? FIXES[result.code] || FIXES.unknown : null;
  const verifiedModel = result?.model;
  const verifiedLatencyMs = result?.latency_ms;
  const fixHref = fix?.link === "billing" ? BILLING_URLS[provider.id] : fix?.link === "console" ? provider.consoleUrl : "";
  const connectedPlan = chatgpt?.status?.connected ? chatgpt.status : null;
  const planName = connectedPlan ? planLabel(connectedPlan.plan_type) : "";
  const planAccount = connectedPlan?.email || t`Your ChatGPT account`;
  const anyBusy = busy || chatgptBusy;
  const label = provider.label;

  return (
    <div className={cn("grid gap-5", className)}>
      {chatgpt && (
        <div className="start-plan">
          <div className="start-plan-text">
            <p className="text-sm font-semibold">
              <CreditCard className="mr-1.5 inline size-4 text-brand" aria-hidden />
              {connectedPlan ? (
                <Trans>Signed in to {planName}</Trans>
              ) : (
                <Trans>Use the plan you already pay for</Trans>
              )}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {connectedPlan ? (
                <Trans>{planAccount} — no API key, no extra bill.</Trans>
              ) : (
                <Trans>Runs on your ChatGPT Plus or Pro plan. Duct never sees your ChatGPT password or history.</Trans>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="lg" onClick={continueWithChatgpt} disabled={anyBusy}>
              {chatgptBusy && <Spinner className="size-4" />}
              {chatgptBusy ? (
                connectedPlan ? (
                  <Trans>Checking…</Trans>
                ) : (
                  <Trans>Finish in your browser…</Trans>
                )
              ) : connectedPlan ? (
                <Trans>Use this plan</Trans>
              ) : (
                <Trans>Continue with ChatGPT</Trans>
              )}
            </Button>
            {/* A closed browser tab tells the shell nothing; this is the way
                back short of the sign-in's own five-minute timeout. */}
            {chatgptBusy && !connectedPlan && (
              <Button type="button" variant="ghost" size="lg" onClick={() => chatgptLoginCancel()}>
                <Trans>Cancel</Trans>
              </Button>
            )}
          </div>
        </div>
      )}

      {planElsewhere && (
        <div className="start-way">
          <span className="start-way-mark" aria-hidden="true">
            <Monitor className="size-5" />
          </span>
          <div className="start-way-main">
            <p className="start-way-title"><Trans>Use your ChatGPT plan</Trans></p>
            <p className="start-way-sub">
              <Trans>
                ChatGPT sign-in works in the free desktop app, for Mac, Windows and Linux. No API key, no extra bill.
              </Trans>
            </p>
            <Button asChild variant="outline" className="mt-3">
              <a href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                <Trans>Get the desktop app</Trans>
              </a>
            </Button>
          </div>
        </div>
      )}

      {(chatgpt || planElsewhere) && (
        <div className="start-or" aria-hidden="true">
          <span>{chatgpt ? <Trans>or paste an API key</Trans> : <Trans>or, here in your browser</Trans>}</span>
        </div>
      )}

      <div className="start-way">
        <span className="start-way-mark" aria-hidden="true">
          <KeyRound className="size-5" />
        </span>
        <div className="start-way-main">
          <p className="start-way-title"><Trans>Paste an API key</Trans></p>
          <p className="start-way-sub">
            {BLURBS[provider.id] ? i18n._(BLURBS[provider.id]) : provider.description} <Trans>No bill from Duct.</Trans>
          </p>
          <div className="start-chips" role="radiogroup" aria-label={t`Model provider`}>
            {CHOICES.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.id === provider.id}
                className="start-chip"
                onClick={() => setProviderId(p.id)}
              >
                {/* Hidden from a screen reader: the mark's name is the word beside it. */}
                <span className="start-chip-mark" aria-hidden="true">{LOGOS[p.id]}</span>
                {p.label}
              </button>
            ))}
          </div>
          <Label htmlFor="provider-key" className="sr-only">
            <Trans>{label} API key</Trans>
          </Label>
          <div className="flex gap-2">
            <Input
              id="provider-key"
              className="start-key-input"
              type={revealed ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              ref={focusKeyField}
              placeholder={provider.placeholder || t`Paste your key`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") verify();
              }}
              aria-invalid={result && !result.ok ? true : undefined}
              aria-describedby="provider-key-hint"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label={revealed ? t`Hide key` : t`Show key`}
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </Button>
          </div>
          <p id="provider-key-hint" className="mt-2 text-xs text-muted-foreground">
            {/* In a browser the box under this line is ticked as it opens, so
                "never stored unless you ask" read as a promise already broken.
                The line says what the box does; the desktop app has no box
                (the key goes to this computer's keychain) and keeps its own. */}
            {desktop ? (
              <Trans>Sent with each request, never stored by Duct unless you ask.</Trans>
            ) : (
              <Trans>Sent with each request. Duct keeps it only if the box below is ticked.</Trans>
            )}{" "}
            <a
              href={provider.consoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-foreground underline underline-offset-2"
            >
              <Trans>Get a key</Trans> <ExternalLink className="size-3" aria-hidden />
            </a>
          </p>
          {!desktop && (
            <label className="mt-3 flex items-start gap-2 text-sm text-foreground">
              <Checkbox checked={remember} onCheckedChange={(on) => setRemember(on === true)} />
              <span>
                <Trans>Remember it on Duct, encrypted, so the next audit doesn&rsquo;t ask again.</Trans>
              </span>
            </label>
          )}
        </div>
      </div>

      {fix && (
        <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">
          <p className="font-semibold">{i18n._(fix.title)}</p>
          {fix.body && <p className="mt-1 text-muted-foreground">{i18n._(fix.body)}</p>}
          {fixHref && (
            <a
              href={fixHref}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1 font-medium underline underline-offset-2"
            >
              {fix.link === "billing" ? <Trans>Open billing</Trans> : <Trans>Open your {label} keys</Trans>}{" "}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
          {fix.relogin && chatgpt && (
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={continueWithChatgpt} disabled={anyBusy}>
              <Trans>Sign in with ChatGPT again</Trans>
            </Button>
          )}
          {/* Only for the failures marked `detail`. A key or account problem
              has its own sentence, and the provider's raw reply under it (a
              401 body, cut off mid-word) read as Duct breaking. */}
          {fix.detail && result?.detail && (
            <p className="mt-2 break-words font-mono text-xs text-muted-foreground">{result.detail}</p>
          )}
        </div>
      )}

      {result?.ok && (
        <p className="flex items-center gap-2 text-sm text-foreground" role="status">
          <Check className="size-4 text-success" aria-hidden />
          <Trans>
            Connected · {verifiedModel} · {verifiedLatencyMs} ms
          </Trans>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={verify} disabled={anyBusy || leaving}>
          {busy && <Spinner className="size-4" />}
          {busy ? <Trans>Checking…</Trans> : startLabel || <Trans>Verify & continue</Trans>}
          {!busy && <ArrowRight className="size-4" aria-hidden />}
        </Button>
        <Button type="button" variant="ghost" onClick={onSkip} disabled={anyBusy || leaving}>
          {leaving && <Spinner className="size-4" />}
          {skipLabel || <Trans>Skip for now</Trans>}
        </Button>
      </div>
    </div>
  );
}
