"use client";

/**
 * The SEO page's free score, in four parts the page composes: the stones
 * while it reads (`QuickCheckScan`), the score (`QuickCheckScore`), what each
 * check found (`QuickCheckGroups`) and the way on to the full audit
 * (`DeepAuditCard`). Facts arrive from `agents/audit/quick_check.py` as codes
 * and numbers; every word is here, so the score reads in the person's
 * language. The arithmetic is `lib/quickCheck.js`.
 *
 * Reader: `solo`. Plain words ("Search snippet", not "meta description"),
 * each problem with one sentence that fixes it, and the full audit offered
 * by what the score could not see rather than by a promise.
 */

import { useEffect, useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import { AlertTriangle, ArrowRight, BookOpen, Check, Search, Share2, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import ProviderStep from "@/components/onboarding/ProviderStep";
import { formatNumber } from "@/lib/format";
import { CheckStatus, HEADLINE_MINOR, ScoreBand, groupChecks, headlineCode, tally } from "@/lib/quickCheck";
import { cn } from "@/lib/utils";

const CHECK_NAMES = {
  indexable: msg`Open to search engines`,
  https: msg`Secure address`,
  sitemap: msg`Sitemap`,
  rendered: msg`Readable without scripts`,
  title: msg`Page title`,
  description: msg`Search snippet`,
  heading: msg`One main heading`,
  structured: msg`Structured data`,
  speed: msg`First response`,
  redirects: msg`Redirects`,
  share: msg`Share preview`,
  alt: msg`Image descriptions`,
};

// What the scan says while each stone is being read.
const CHECK_DOING = {
  indexable: msg`Asking whether search engines are welcome…`,
  https: msg`Checking the address is secure…`,
  sitemap: msg`Reading your sitemap…`,
  rendered: msg`Reading the page the way a crawler does…`,
  title: msg`Reading your title…`,
  description: msg`Looking for the snippet under your link…`,
  heading: msg`Counting main headings…`,
  structured: msg`Looking for structured data…`,
  speed: msg`Timing the first response…`,
  redirects: msg`Following redirects…`,
  share: msg`Building the share preview…`,
  alt: msg`Checking image descriptions…`,
};

const GROUP_QUESTIONS = {
  found: msg`Can Google find it?`,
  understood: msg`Does Google understand it?`,
  fast: msg`Is it fast?`,
  shared: msg`Does it look good when shared?`,
};

// A mark per question for the chips under the field. A plain stone there
// read as an empty checkbox, which is a promise the chip does not make.
const GROUP_ICONS = { found: Search, understood: BookOpen, fast: Zap, shared: Share2 };

const GROUP_SHORT = {
  found: msg`Found`,
  understood: msg`Understood`,
  fast: msg`Fast`,
  shared: msg`Shared`,
};

const BAND_LABELS = {
  [ScoreBand.HEALTHY]: msg`Healthy`,
  [ScoreBand.GOOD]: msg`Good`,
  [ScoreBand.NEEDS_WORK]: msg`Needs work`,
  [ScoreBand.CRITICAL]: msg`Critical`,
};

// Ring geometry: r=52 in a 120 box.
const RING_LENGTH = 2 * Math.PI * 52;
const COUNT_UP_MS = 900;

/** The four questions the check answers, as chips under the field. */
export function QuickCheckQuestions() {
  const { i18n, t } = useLingui();
  return (
    <ul aria-label={t`What the check answers`} className="flex flex-wrap justify-center gap-2">
      {Object.entries(GROUP_QUESTIONS).map(([id, question]) => {
        const Icon = GROUP_ICONS[id];
        return (
          <li key={id} className="inline-flex items-center gap-2 rounded-full bg-muted px-3.5 py-2 text-sm">
            <Icon className="size-4 text-muted-foreground" aria-hidden />
            {i18n._(question)}
          </li>
        );
      })}
    </ul>
  );
}

function Glyph({ status, className }) {
  if (status === CheckStatus.PASS) return <Check className={cn("size-4", className)} strokeWidth={3} aria-hidden />;
  if (status === CheckStatus.WARN) return <AlertTriangle className={cn("size-4", className)} strokeWidth={2.5} aria-hidden />;
  if (status === CheckStatus.FAIL) return <X className={cn("size-4", className)} strokeWidth={3} aria-hidden />;
  return null;
}

/**
 * The twelve stones filling in. `revealed` is how many the animation has
 * reached; a stone whose check is still waiting on the crawl stays the
 * breathing outline until its answer arrives.
 */
export function QuickCheckScan({ checks, revealed }) {
  const { i18n, t } = useLingui();
  const current = checks[Math.min(revealed, checks.length - 1)];
  const waiting = checks.find((c, i) => i < revealed && c.status === CheckStatus.PENDING);
  const doing = waiting || current;
  const done = Math.min(revealed, checks.length);
  return (
    <div className="flex flex-col items-center gap-5">
      <div
        role="img"
        aria-label={t`${done} of 12 checks done`}
        className="grid grid-cols-6 gap-2"
      >
        {checks.map((check, i) => {
          const shown = i < revealed;
          const settled = shown && check.status !== CheckStatus.PENDING && check.status !== CheckStatus.UNKNOWN;
          const status = settled ? check.status : (shown && check.status === CheckStatus.PENDING) || i === revealed ? "active" : undefined;
          return (
            <span
              key={check.id}
              className="qc-stone"
              data-status={status}
              data-arrived={settled ? "" : undefined}
            >
              {settled && <Glyph status={check.status} />}
            </span>
          );
        })}
      </div>
      <p className="min-h-6 text-sm text-muted-foreground" aria-live="polite">
        {doing && CHECK_DOING[doing.id] ? i18n._(CHECK_DOING[doing.id]) : null}
      </p>
    </div>
  );
}

function useCountUp(target) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      return undefined;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / COUNT_UP_MS);
      // Ease out: fast at first, settling onto the number.
      setValue(Math.round(target * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return value;
}

export function Headline({ code, host }) {
  switch (code) {
    case "found": return <Trans>Search engines may struggle to reach {host}.</Trans>;
    case "understood": return <Trans>Google can reach {host}, but can&apos;t quite read it yet.</Trans>;
    case "fast": return <Trans>{host} is slow to answer, and that costs visitors.</Trans>;
    case "shared": return <Trans>{host} looks plain when someone shares it.</Trans>;
    // Warnings only: say what is true, and let the list under it say the rest.
    case HEADLINE_MINOR: return <Trans>Google can find and read {host}.</Trans>;
    default: return <Trans>{host} passes every check Duct can run from here.</Trans>;
  }
}

/** The score: a ring that counts up, the headline, and a bar per question. */
export function QuickCheckScore({ result, host }) {
  const { i18n } = useLingui();
  const { checks = [], score = 0, band = ScoreBand.GOOD } = result || {};
  const shown = useCountUp(score);
  const counts = tally(checks);
  const groups = groupChecks(checks);
  const passing = counts.pass;
  const answered = counts.answered;
  const fails = counts.fail;
  const warns = counts.warn;
  return (
    <Card size="lg" data-band={band} className="@container">
      <div className="flex flex-col items-center gap-8 @xl:flex-row @xl:items-center">
        <div className="relative size-36 shrink-0">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
            <circle cx="60" cy="60" r="52" fill="none" strokeWidth="10" className="qc-ring-track" />
            <circle
              cx="60" cy="60" r="52" fill="none" strokeWidth="10" strokeLinecap="round"
              className="qc-ring-arc"
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={RING_LENGTH * (1 - shown / 100)}
            />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-display text-4xl leading-none tabular-nums">{shown}</span>
            <span className="mt-1 text-xs text-muted-foreground"><Trans>out of 100</Trans></span>
          </div>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-center @xl:text-left">
          <div>
            <span className="qc-band inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold">
              {i18n._(BAND_LABELS[band] || BAND_LABELS[ScoreBand.GOOD])}
            </span>
          </div>
          <h2 className="text-balance text-xl font-semibold leading-snug tracking-tight">
            <Headline code={headlineCode(checks)} host={host} />
          </h2>
          <p className="text-sm text-muted-foreground">
            <Trans>{passing} of {answered} checks pass.</Trans>{" "}
            {fails > 0 && <Plural value={fails} one="One needs fixing now." other="# need fixing now." />}{" "}
            {warns > 0 && <Plural value={warns} one="One more is worth a look." other="# more are worth a look." />}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 @2xl:grid-cols-4">
            {groups.map((group) => {
              const pass = group.pass;
              const total = group.total;
              return (
                <div key={group.id} className="text-left">
                  <p className="text-sm font-medium">{i18n._(GROUP_SHORT[group.id])}</p>
                  <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                    <div
                      className="qc-meter-fill h-full rounded-full transition-[width] duration-700"
                      data-tone={group.tone}
                      style={{ width: `${Math.max(6, Math.round((group.share ?? 0) * 100))}%` }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground"><Trans>{pass} of {total} pass</Trans></p>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}

/** What one check found, in a sentence. */
export function useFoundWords() {
  const { t, i18n } = useLingui();
  return (check) => {
    const f = check.facts || {};
    const s = check.status;
    if (s === CheckStatus.PENDING) return t`Still reading…`;
    if (s === CheckStatus.UNKNOWN) return t`Couldn't read this one; the full audit tries again`;
    switch (check.id) {
      case "indexable":
        if (f.reason === "noindex") return t`The page asks search engines not to list it`;
        if (f.reason === "robots") return t`robots.txt shuts every crawler out`;
        return t`Nothing tells search engines to stay away`;
      case "https":
        return s === CheckStatus.PASS ? t`Served over HTTPS` : t`Served without HTTPS`;
      case "sitemap": {
        const pages = f.pages ?? 0;
        if (s === CheckStatus.PASS) return plural(pages, { one: "# page listed", other: "# pages listed" });
        return f.empty ? t`Found, but it lists no pages` : t`No sitemap found`;
      }
      case "rendered": {
        const words = formatNumber(f.words ?? 0, { locale: i18n.locale });
        if (s === CheckStatus.FAIL) return t`The page is empty until scripts run`;
        if (s === CheckStatus.WARN && f.scripted) return t`Most of the page appears only after scripts run`;
        if (s === CheckStatus.WARN) return t`Only ${words} words in the first response`;
        return t`${words} words in the first response`;
      }
      case "title": {
        const length = f.length ?? 0;
        const text = f.text || "";
        if (!length) return t`No title`;
        if (s === CheckStatus.WARN && f.bound === "short") return t`“${text}” · ${length} characters, too short to say much`;
        if (s === CheckStatus.WARN) return t`“${text}” · ${length} characters, Google cuts it near 60`;
        return t`“${text}” · ${length} characters`;
      }
      case "description": {
        const length = f.length ?? 0;
        if (!length) return t`Missing, so Google writes its own`;
        if (s === CheckStatus.WARN && f.bound === "short") return t`${length} characters, room to say more`;
        if (s === CheckStatus.WARN) return t`${length} characters, Google cuts it near 155`;
        return t`${length} characters`;
      }
      case "heading": {
        const count = f.count ?? 0;
        const text = f.text || "";
        if (!count) return t`No main heading`;
        if (count > 1) return t`${count} main headings on the page`;
        return t`“${text}”`;
      }
      case "structured": {
        const types = (f.types || []).join(", ");
        if (s !== CheckStatus.PASS) return t`None found`;
        return types || t`Found`;
      }
      case "speed": {
        const ms = formatNumber(f.ms ?? 0, { locale: i18n.locale });
        return t`${ms} ms to the first byte`;
      }
      case "redirects": {
        const hops = f.hops ?? 0;
        if (!hops) return t`None on the way in`;
        return plural(hops, { one: "One hop on the way in", other: "# hops on the way in" });
      }
      case "share":
        if (s === CheckStatus.PASS) return t`A picture shows when the link is shared`;
        if (s === CheckStatus.WARN) return t`Shares as a plain card with no picture`;
        return t`Nothing set, so each site guesses what to show`;
      case "alt": {
        const images = f.images ?? 0;
        const missing = f.missing ?? 0;
        if (!images) return t`No images on the page`;
        if (!missing) return t`Every image is described`;
        return t`${missing} of ${images} images have no description`;
      }
      default:
        return "";
    }
  };
}

/** One sentence that fixes a check that warned or failed. */
export function useFixWords() {
  const { t } = useLingui();
  return (check) => {
    const f = check.facts || {};
    switch (check.id) {
      case "indexable":
        return f.reason === "robots"
          ? t`Change robots.txt so it stops blocking the whole site.`
          : t`Remove the noindex tag if this page should show up in search.`;
      case "https": return t`Serve the site over HTTPS and send plain HTTP there.`;
      case "sitemap":
        return f.empty
          ? t`List your pages in the sitemap, and name it in robots.txt.`
          : t`Publish a sitemap.xml and name it in robots.txt.`;
      case "rendered": return t`Put the main text in the page itself, so crawlers see it without running scripts.`;
      case "title": return t`Write a title of 30 to 60 characters that names what you offer.`;
      case "description": return t`Write one sentence of 120 to 155 characters that says who it's for.`;
      case "heading":
        return (f.count ?? 0) > 1
          ? t`Keep one H1 that names what you do and make the others H2.`
          : t`Give the page one H1 that names what you do.`;
      case "structured": return t`Add Organization markup so results can show your name and logo.`;
      case "speed": return t`Cache the homepage or serve it from a CDN so the first byte arrives sooner.`;
      case "redirects": return t`Link straight to the final address so visitors skip the extra hops.`;
      case "share": return t`Add an og:image at 1200 × 630 so shared links carry a picture.`;
      case "alt": return t`Describe each image in a few words. Screen readers and image search read them.`;
      default: return "";
    }
  };
}

/** Each question with its checks: what was found and, where it fell short, the fix. */
export function QuickCheckGroups({ checks }) {
  const { i18n, t } = useLingui();
  const found = useFoundWords();
  const fix = useFixWords();
  return (
    <section aria-label={t`All twelve checks`} className="grid items-start gap-3 @2xl:grid-cols-2">
      {groupChecks(checks).map((group) => {
        const pass = group.pass;
        const total = group.total;
        return (
          <Card key={group.id} className="gap-2">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-sm font-semibold">{i18n._(GROUP_QUESTIONS[group.id])}</h2>
              <span className="text-xs text-muted-foreground"><Trans>{pass} of {total}</Trans></span>
            </div>
            <ul className="divide-y divide-border">
              {group.checks.map((check) => {
                const settled = check.status === CheckStatus.PASS || check.status === CheckStatus.WARN || check.status === CheckStatus.FAIL;
                const short = check.status === CheckStatus.WARN || check.status === CheckStatus.FAIL;
                return (
                  <li key={check.id} className="flex gap-3 py-2.5">
                    <span className="qc-stone mt-0.5 shrink-0" data-size="sm" data-status={settled ? check.status : undefined}>
                      {settled ? <Glyph status={check.status} className="size-3" /> : check.status === CheckStatus.PENDING ? <Spinner className="size-3" /> : null}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{i18n._(CHECK_NAMES[check.id] || msg`Check`)}</p>
                      <p className="mt-0.5 break-words text-sm text-muted-foreground">{found(check)}</p>
                      {short && (
                        <p className="mt-1.5 text-sm">
                          <span className="font-medium"><Trans>Fix:</Trans></span> {fix(check)}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
    </section>
  );
}

// The page stones beside the full-audit offer: enough to read as "many", few
// enough to stay a picture rather than a count.
const PAGE_STONES_MAX = 48;
const PAGE_STONES_UNKNOWN = 24;

/**
 * The way on: what the score could not see, then the button. With no model
 * connected, the button opens the provider list right here, the same one
 * `/start` uses, so the key is asked for at the moment it is needed.
 *
 * Two counts, kept apart: `pages` is what the sitemap lists, `read` is how
 * many the crawl fetched, which is what the audit goes through (null until
 * the crawl has finished). The card used to promise "every page" beside a
 * sitemap of 187 when the audit reads the 35 the crawl did.
 */
export function DeepAuditCard({ pages, read = null, competitors = [], hasModel, onRun, starting = false, onConnected, defaultConnecting = false }) {
  const [connecting, setConnecting] = useState(defaultConnecting);
  const [connected, setConnected] = useState(null);
  const stones = Math.min(PAGE_STONES_MAX, pages > 0 ? pages : PAGE_STONES_UNKNOWN);
  const rivals = competitors.slice(0, 2).join(", ");
  const listed = pages ?? 0;
  // A crawl that only got the homepage has no second number worth saying.
  const audited = read > 1 ? read : 0;
  const ready = hasModel !== false || connected;
  // Still asking whether a model is connected: the button shows, but waits.
  const checking = hasModel == null && !connected;

  return (
    <Card variant="hero" size="lg" className="@container">
      <div className="flex flex-col gap-8 @2xl:flex-row @2xl:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand"><Trans>The full audit</Trans></p>
          <h2 className="text-balance text-xl font-semibold leading-snug tracking-tight">
            {pages == null ? (
              <Trans>That was 1 page. Duct is still counting the rest.</Trans>
            ) : pages > 1 ? (
              <Trans>That was 1 page. Your sitemap lists {listed}.</Trans>
            ) : (
              <Trans>That was your homepage. The full audit follows its links to the rest.</Trans>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {audited ? (
              <Trans>The full audit goes through the {audited} pages Duct has read, then hands you the fixes in the order they move traffic.</Trans>
            ) : (
              <Trans>The full audit goes through your main pages, then hands you the fixes in the order they move traffic.</Trans>
            )}
          </p>
          <ul className="my-1 grid gap-2 text-sm">
            <li className="flex gap-2.5">
              <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
              {audited ? <Trans>{audited} pages checked, not only the homepage</Trans> : <Trans>Your main pages checked, not only the homepage</Trans>}
            </li>
            <li className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden /><Trans>Searches you could win, and the page to write for each</Trans></li>
            <li className="flex gap-2.5">
              <Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
              {rivals ? <Trans>Where you stand against {rivals}</Trans> : <Trans>Where you stand against your competitors</Trans>}
            </li>
            <li className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden /><Trans>A fix list ranked by impact, with the change written for you</Trans></li>
          </ul>
          {ready ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button type="button" size="lg" onClick={onRun} disabled={starting || checking}>
                {starting ? <Spinner className="size-4" /> : null}
                {starting ? <Trans>Starting…</Trans> : <Trans>Run the full audit</Trans>}
                {!starting && <ArrowRight aria-hidden />}
              </Button>
              <span className="text-sm text-muted-foreground"><Trans>About three minutes</Trans></span>
            </div>
          ) : !connecting ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button type="button" size="lg" onClick={() => setConnecting(true)}>
                <Trans>Connect a model to go deeper</Trans>
              </Button>
              <span className="text-sm text-muted-foreground"><Trans>Takes a minute · most audits cost about a cent</Trans></span>
            </div>
          ) : null}
        </div>
        {/* A picture of the count, not the count: on a phone it pushed the
            groups a screen further down and said nothing the headline doesn't. */}
        <div className="mx-auto hidden shrink-0 flex-col items-center gap-3 @xl:flex" aria-hidden>
          <div className="grid grid-cols-8 gap-1.5">
            {Array.from({ length: stones }, (_, i) => (
              <span key={i} className="qc-page-stone" data-checked={i === 0 ? "" : undefined} />
            ))}
          </div>
          {pages > 1 && (
            <p className="text-xs text-muted-foreground"><Trans>1 of {listed} checked</Trans></p>
          )}
        </div>
      </div>

      {!ready && connecting && (
        <div className="mt-2 grid gap-4 border-t border-primary/20 pt-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Trans>One-time setup</Trans></p>
            <p className="mt-1 text-base font-semibold"><Trans>Pick the AI that does the reading</Trans></p>
            <p className="mt-1 text-sm text-muted-foreground">
              <Trans>Duct runs on your own account, so an audit costs you cents. The same model writes your briefs and posts later.</Trans>
            </p>
          </div>
          <ProviderStep
            onVerified={(verdict) => {
              if (verdict?.ok === false) return;
              setConnected(verdict);
              onConnected?.(verdict);
            }}
            onSkip={() => setConnecting(false)}
          />
        </div>
      )}
      {connected && (
        <p className="mt-2 flex items-center gap-2 text-sm" role="status">
          <Check className="size-4 text-success" aria-hidden />
          <span><Trans>Connected. The full audit is ready to run.</Trans></span>
        </p>
      )}
    </Card>
  );
}
