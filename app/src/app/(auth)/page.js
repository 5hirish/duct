"use client";

/**
 * The front door: the free check first, sign-in under it, on the same
 * two-column frame as `/start` (story on the left, stage on the right), so
 * pressing "Check my site" changes only the stage. It passes a guest's link
 * code to the authorize URL so the account keeps their work, and
 * `sources=onboarding` only when `lib/signInSources.js` has armed it.
 *
 * The stage holds two things in one column. First the offer (`FrontDoor`):
 * an address and the page's one filled button. Then the sign-in card, for
 * someone who already has an account. It was a dark half of its own on the
 * left, which made "Sign in" the first words a new visitor read. An ended
 * session swaps the two, because that visitor came back for exactly one
 * thing.
 *
 * The card is one heading, one line, one button, one checkbox and the legal
 * line. Notices under the button share one slot (`signInNotice()`), never a
 * stack. "Keep me signed in for 30 days" was removed once and put back on
 * request: a deliberate keep, so leave it.
 *
 * The aqueduct stands dry at the foot of the story column. `FrontDoor` once
 * cut it as "a progress bar with no progress"; it is back because the frame
 * is shared now: the arches are where the water arrives when the button is
 * pressed, and their labels name what she gets, not what she has to do.
 *
 * Turnstile renders `appearance: "interaction-only"`, so the box exists only
 * for a visitor actually challenged, and the button is never disabled waiting
 * for a token (`awaitTurnstileToken` holds the click): a disabled sign-in
 * button on first paint is indistinguishable from a broken one. Every colour
 * here is a semantic token; the story column's ground is `--start-ground`,
 * which flips with the theme.
 */

import { Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { Trans, useLingui } from "@lingui/react/macro";
import { BASE } from "../../lib/api";
import { isDesktopShell, getShellInfo, openExternal } from "../../lib/shell";
import { isLocalBackendActive } from "../../lib/localBackend.js";
import Aqueduct, { STEP_TODO } from "@/components/onboarding/Aqueduct";
import LanguageMenu from "@/components/LanguageMenu";
import FrontDoor from "@/components/onboarding/FrontDoor";
import SignInCard from "@/components/onboarding/SignInCard";
import Threshold from "@/components/onboarding/Threshold";
import { MOSAIC } from "@/components/MosaicPanel";
import {
  POST_SIGNIN_REDIRECT_KEY,
  SIGN_IN_NOW_PARAM,
  SIGN_IN_NOW_VALUE,
  SIGNIN_REASON_EXPIRED,
  SIGNIN_REASON_KEY,
  authToken,
  decodeJwtPayload,
  isTokenValid,
  setAuthToken,
} from "@/lib/authFetch";
import { analytics, trackEvent, AnalyticsEvent, AnalyticsParam } from "@/lib/analytics";
import { isGuestToken } from "@/lib/guest";
import { scrubPath } from "@/lib/analytics/scrub";
import { startPath } from "@/lib/startUrl";
import { getActiveProject } from "@/lib/projects";
import { guestLinkCode } from "@/lib/onboardingApi";
import { consumeSignInSources, peekSignInSources } from "@/lib/signInSources";
import { clearSessionHint } from "@/lib/sessionHint";
import { sharedFrom } from "@/lib/shareLinks";

const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
const DEFAULT_LANDING = "/insights/organic-growth";
// The wordmark is a name, not copy: the literal-string check lets "Duct"
// through by name and this is the same word set in the logo's lowercase.
const WORDMARK = "duct";

/**
 * Where to go once signed in. The invite page parks its own path here before
 * sending the recipient through Google, so an emailed invitation survives the
 * OAuth round trip; authFetch parks the page a rejected session was on, so
 * signing back in returns you to it. Only same-origin paths are honoured — an
 * attacker-supplied value must never turn sign-in into an open redirect.
 */
/**
 * True when the backend refused the last session and bounced the user here.
 * Read once and cleared: without it they arrive at a login screen with no idea
 * why they left the page they were on.
 *
 * Memoised because it is destructive and effects are not: StrictMode runs the
 * mount effect twice in dev, and the second read of an already-cleared key
 * would answer "no" and silently drop the notice.
 */
let expiredSessionFlag = null;

function consumeExpiredSessionFlag() {
  if (expiredSessionFlag !== null) return expiredSessionFlag;
  try {
    const reason = sessionStorage.getItem(SIGNIN_REASON_KEY);
    sessionStorage.removeItem(SIGNIN_REASON_KEY);
    expiredSessionFlag = reason === SIGNIN_REASON_EXPIRED;
  } catch {
    expiredSessionFlag = false;
  }
  return expiredSessionFlag;
}

function consumePostSignInRedirect() {
  let target = "";
  try {
    target = sessionStorage.getItem(POST_SIGNIN_REDIRECT_KEY) || "";
    sessionStorage.removeItem(POST_SIGNIN_REDIRECT_KEY);
  } catch {
    return DEFAULT_LANDING;
  }
  if (!target.startsWith("/") || target.startsWith("//")) return DEFAULT_LANDING;
  return target;
}

function SignInSuspenseFallback() {
  return (
    <div
      className="flex min-h-dvh items-center justify-center bg-background"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <p className="text-sm text-muted-foreground">
        <Trans>Loading…</Trans>
      </p>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={<SignInSuspenseFallback />}>
      <SignInContent />
    </Suspense>
  );
}

/**
 * On to where they were going. An invitation or a shared audit has a secret in
 * its path, and those pages are served without the edge's Google tag
 * (next.config.mjs). A client-side move would take the tag this page did load
 * along with it and report the path, so they get a page load of their own.
 */
function goOn(router, path) {
  if (scrubPath(path) !== path.split(/[?#]/)[0]) window.location.replace(path);
  else router.replace(path);
}

function SignInContent() {
  const { t } = useLingui();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { resolvedTheme } = useTheme();
  const [turnstileToken, setTurnstileToken] = useState("");
  // Whether to show the front door. The server renders it for everyone but an
  // OAuth callback, which it can see in the URL; a member on their way into
  // the app is hidden before paint by `lib/sessionHint.js` and taken off here
  // once the effect below confirms it.
  const [ready, setReady] = useState(() => !searchParams.get("auth_code"));
  // An exchange in flight. Clearing `auth_code` from the URL re-runs the
  // effect below with no code and, the token not stored yet, it used to show
  // the front door until the exchange answered and the redirect fired: the
  // sign-in page flashed back after a sign-in that had worked. React's dev
  // double-run also sent the single-use code twice (200, then 400).
  const exchangingRef = useRef(false);
  const autoStartedRef = useRef(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [awaitingBrowser, setAwaitingBrowser] = useState(false);
  // "" when fine; "outdated" or "browser" when the shell cannot carry a
  // sign-in and the user needs to be told rather than quietly stranded.
  const [shellBlocked, setShellBlocked] = useState("");
  // A flag rather than the sentence: the sentence is rendered through the
  // catalogue below, and keeping `t` out of the widget effect means a language
  // switch does not re-render Turnstile and discard a token already solved.
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  // A challenge the visitor has been given and has not solved yet. Distinct
  // from "failed": one says finish the box above, the other says there is no
  // box, and a content blocker produces the second without an error-callback.
  const [turnstilePending, setTurnstilePending] = useState(false);
  // The onboarding connector prompt armed the sign-in to also ask for Search
  // Console + Analytics (lib/signInSources.js). Shown so the extra consent
  // boxes at Google are expected, not a surprise.
  const [sourcesArmed, setSourcesArmed] = useState(false);
  // Read in an effect, not at render: it touches sessionStorage, and clearing
  // it during render would make the notice vanish on the next paint.
  const [sessionExpired, setSessionExpired] = useState(false);
  // A guest with work here came to keep it ("Sign in to keep this"): the name
  // of what they would keep, or "" for everyone else.
  const [guestWork, setGuestWork] = useState("");
  useEffect(() => setSessionExpired(consumeExpiredSessionFlag()), []);
  // Checked by default: the whole point of the box is fewer forced re-logins,
  // so someone who wants the shorter session has to opt out, not in.
  const [rememberMe, setRememberMe] = useState(true);
  // The audit entry, front and centre on this page: a website, nothing more.
  // Submitting hands off to /start, which does the actual work (mints a
  // guest, reads the site) — this page only decides where a visitor lands.
  const [startUrl, setStartUrl] = useState("");
  const [startError, setStartError] = useState("");
  const handleStartSubmit = useCallback(
    (event) => {
      event.preventDefault();
      const site = startUrl.trim();
      if (!site) {
        setStartError(t`Enter your website address.`);
        return;
      }
      trackEvent(AnalyticsEvent.OnboardingStarted, { [AnalyticsParam.Method]: "landing" });
      router.push(startPath(site));
    },
    [router, startUrl, t]
  );
  // Skipped only with a local sidecar. Nothing is lost there: the sidecar is
  // bound to 127.0.0.1 and gated by a per-install API key, so there is no bot
  // surface to protect, and `verify_turnstile` already no-ops when the sidecar
  // has no secret configured. Against the hosted API the widget renders in the
  // desktop shell too (the official build loads this page from its registered
  // hostname), so its iframe origin is on the shell's navigation allowlist
  // (`EMBEDDED_FRAME_ORIGINS` in `desktop/src-tauri/src/lib.rs`); without it
  // the shell bounces the frame to the browser and this page reports
  // "Security check failed to load".
  // State, corrected after mount: hydration has to render what the server did,
  // and the server never has a sidecar.
  const [requiresTurnstile, setRequiresTurnstile] = useState(Boolean(TURNSTILE_SITE_KEY));
  useEffect(() => {
    if (isLocalBackendActive()) setRequiresTurnstile(false);
  }, []);
  const turnstileContainerRef = useRef(null);
  const turnstileWidgetIdRef = useRef(null);
  const getTurnstileResponseToken = useCallback(() => {
    if (
      typeof window === "undefined" ||
      !window.turnstile ||
      turnstileWidgetIdRef.current === null
    ) {
      return "";
    }
    try {
      return window.turnstile.getResponse(turnstileWidgetIdRef.current) || "";
    } catch {
      return "";
    }
  }, []);

  useEffect(() => {
    // Handle auth_code from OAuth callback — exchange it for the JWT server-side
    // so the token itself never appears in the URL (browser history / Referer leak).
    const authCode = searchParams.get("auth_code");
    if (exchangingRef.current) return;
    if (authCode) {
      exchangingRef.current = true;
      window.history.replaceState({}, "", "/");
      const showFrontDoor = () => {
        exchangingRef.current = false;
        clearSessionHint();
        setReady(true);
      };
      fetch(`${BASE}/auth/exchange?code=${encodeURIComponent(authCode)}`)
        .then((r) => r.json())
        .then(({ token }) => {
          if (!token) {
            showFrontDoor();
            return;
          }
          setAuthToken(token);
          analytics.identify(decodeJwtPayload(token)?.uid);
          // `new_user` is true only on the sign-in that created the account
          // (routes/signin.py). Fired here rather than wherever the token is
          // read, because it is read on every load for a week.
          if (decodeJwtPayload(token)?.new_user) {
            // The shared report that sent them here, if one did (#838).
            const shareId = sharedFrom({ take: true });
            trackEvent(AnalyticsEvent.SignUp, { method: "google", ...(shareId ? { share_id: shareId } : {}) });
          }
          goOn(router, consumePostSignInRedirect());
        })
        .catch(showFrontDoor);
      return;
    }

    // Already authenticated? Redirect. A guest is not: this page is where a
    // guest comes to become an account, so their token must not bounce them.
    const existing = authToken();
    if (isTokenValid(existing) && !isGuestToken(existing)) {
      setReady(false);
      goOn(router, consumePostSignInRedirect());
      return;
    }

    clearSessionHint();
    setSourcesArmed(Boolean(peekSignInSources()));
    if (isTokenValid(existing)) setGuestWork(getActiveProject()?.name || "");
    setReady(true);
  }, [searchParams, router]);

  // Load and render Turnstile explicitly so remounts always work.
  useEffect(() => {
    // `resolvedTheme` is undefined until next-themes mounts. Waiting for it
    // costs a tick and saves rendering the widget twice; re-rendering it is
    // not free, because it throws away a token the visitor already solved.
    if (!requiresTurnstile || !ready || !resolvedTheme) return;
    let cancelled = false;

    const renderWidget = () => {
      if (cancelled || !window.turnstile || !turnstileContainerRef.current) return;
      try {
        if (turnstileWidgetIdRef.current !== null) {
          window.turnstile.remove(turnstileWidgetIdRef.current);
          turnstileWidgetIdRef.current = null;
        }
        setTurnstileFailed(false);
        setTurnstileToken("");
        turnstileWidgetIdRef.current = window.turnstile.render(
          turnstileContainerRef.current,
          {
            sitekey: TURNSTILE_SITE_KEY,
            callback: (token) => {
              setTurnstileToken(token);
              setTurnstileFailed(false);
              setTurnstilePending(false);
            },
            "expired-callback": () => setTurnstileToken(""),
            "error-callback": () => {
              setTurnstileToken("");
              setTurnstileFailed(true);
            },
            theme: resolvedTheme === "dark" ? "dark" : "light",
            // Not "always". The overwhelming majority of visitors pass
            // silently, and rendering a checkbox for all of them puts a
            // security ritual above the one button on the page — plus the
            // space it reserves shifts that button under a cursor already
            // moving towards it.
            appearance: "interaction-only",
          }
        );
      } catch {
        setTurnstileFailed(true);
      }
    };

    window.onTurnstileLoad = renderWidget;

    if (window.turnstile) {
      renderWidget();
    } else if (!document.getElementById("cf-turnstile-script")) {
      const script = document.createElement("script");
      script.id = "cf-turnstile-script";
      script.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
      script.async = true;
      script.defer = true;
      script.onerror = () => {
        setTurnstileFailed(true);
      };
      document.head.appendChild(script);
    }

    return () => {
      cancelled = true;
      setTurnstileToken("");
      if (window.turnstile && turnstileWidgetIdRef.current !== null) {
        window.turnstile.remove(turnstileWidgetIdRef.current);
        turnstileWidgetIdRef.current = null;
      }
      if (window.onTurnstileLoad === renderWidget) {
        delete window.onTurnstileLoad;
      }
    };
  }, [ready, requiresTurnstile, resolvedTheme]);

  /**
   * Hold the click until the bot check has an answer, rather than greying out
   * the button until it does. A disabled sign-in button on first paint is
   * indistinguishable from a broken one, and the check usually resolves inside
   * a second — so the wait belongs behind the press, where it reads as the
   * sign-in starting, not as the page refusing.
   */
  const awaitTurnstileToken = useCallback(
    async (timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const token = getTurnstileResponseToken();
        if (token) return token;
        if (Date.now() >= deadline) return "";
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    },
    [getTurnstileResponseToken]
  );

  const handleSignIn = useCallback(async () => {
    if (isSigningIn) return;
    if (!BASE) {
      // This page already has a place to say a sign-in cannot proceed, and it
      // is under the button the user just pressed. A `window.alert` put the
      // one misconfiguration message the operator needs into an OS modal that
      // reads like a browser warning and vanishes on OK.
      setShellBlocked("unconfigured");
      return;
    }
    setIsSigningIn(true);
    setShellBlocked("");
    setTurnstilePending(false);

    let resolvedTurnstileToken = turnstileToken || getTurnstileResponseToken();
    if (requiresTurnstile && !resolvedTurnstileToken) {
      resolvedTurnstileToken = await awaitTurnstileToken();
      if (!resolvedTurnstileToken) {
        // These are not the same failure and must not share a sentence. A
        // widget that rendered and has no token is a challenge still to solve;
        // one that never rendered was blocked or never loaded, and "finish the
        // check above" points at nothing — which is exactly what a content
        // blocker produces, silently and without an `error-callback`.
        if (turnstileWidgetIdRef.current === null) setTurnstileFailed(true);
        else setTurnstilePending(true);
        setIsSigningIn(false);
        return;
      }
    }
    if (resolvedTurnstileToken && resolvedTurnstileToken !== turnstileToken) {
      setTurnstileToken(resolvedTurnstileToken);
    }
    const params = new URLSearchParams();
    // A guest signing in keeps their work: the callback links the account it
    // creates to this guest, or merges the guest into an existing one. The
    // code travels in the URL instead of the token (lib/onboardingApi.js); a
    // code that fails to mint means an unlinked sign-in, never a blocked one.
    if (isGuestToken()) {
      try {
        params.set("link", await guestLinkCode());
      } catch {
        /* proceed unlinked */
      }
    }
    if (resolvedTurnstileToken) {
      params.set("turnstile_token", resolvedTurnstileToken);
    }
    // Consumed here, at the one point a sign-in actually starts, so a bundle
    // armed for a prompt that was abandoned never rides a later sign-in.
    const sources = consumeSignInSources();
    if (sources) params.set("sources", sources);
    if (rememberMe) params.set("remember", "1");
    // Desktop shell: Google disallows OAuth inside embedded webviews, so
    // capable shells run the flow in the system browser. The backend routes
    // the auth code back through the shell's deep link, which reloads this
    // page with ?auth_code=. Shells without the browserAuth capability (and
    // plain browsers) keep the in-page redirect below.
    if (isDesktopShell()) {
      const info = await getShellInfo();
      if (info?.capabilities?.browserAuth) {
        params.set("client", "desktop");
        try {
          await openExternal(
            `${BASE}/auth/signin/google/authorize?${params.toString()}`
          );
          setAwaitingBrowser(true);
          return;
        } catch {
          // The shell can do browser auth but would not open one. Retrying is
          // the only useful advice; falling through is not, for the reason below.
          setShellBlocked("browser");
          setIsSigningIn(false);
          return;
        }
      }
      // No `browserAuth`. Either an old shell, or one where `get_shell_info` is
      // not reachable at all — an unregistered command makes `getShellInfo()`
      // return null, which is indistinguishable from a build that predates the
      // flag, and means the same thing either way.
      //
      // The in-window redirect below is not a fallback for this. It runs Google's
      // consent inside the embedded webview, which Google refuses outright on
      // some platforms; where it does load, the request carries no
      // `client=desktop`, so `signin.py` records the plain web flow and the
      // callback hands the session to the *web* app. The shell never receives a
      // token and the user lands on the hosted app wondering why the desktop
      // window did nothing. Diagnosing that once meant reading strings out of an
      // installed binary. Say what is wrong instead.
      setShellBlocked("outdated");
      setIsSigningIn(false);
      return;
    }
    const query = params.toString();
    window.location.href = `${BASE}/auth/signin/google/authorize${query ? `?${query}` : ""}`;
  }, [
    awaitTurnstileToken,
    getTurnstileResponseToken,
    isSigningIn,
    rememberMe,
    requiresTurnstile,
    turnstileToken,
  ]);

  // `/?signin=now` (SIGN_IN_NOW_PARAM): the person already chose to sign in
  // on another page, so start the flow once the front door is ready rather
  // than show them a second button. handleSignIn still waits for the bot
  // check, and any failure lands on this page with its usual notice.
  useEffect(() => {
    if (!ready || autoStartedRef.current) return;
    if (searchParams.get(SIGN_IN_NOW_PARAM) !== SIGN_IN_NOW_VALUE) return;
    autoStartedRef.current = true;
    handleSignIn();
  }, [ready, searchParams, handleSignIn]);

  if (!ready) {
    return (
      <div
        className="flex min-h-dvh items-center justify-center bg-background"
        role="status"
        aria-live="polite"
        aria-busy="true"
      >
        <p className="text-sm text-muted-foreground">
          <Trans>Loading…</Trans>
        </p>
      </div>
    );
  }

  // The three steps ahead, none reached: the water starts on `/start`.
  const steps = [
    { key: "answer", label: t`Your answer`, state: STEP_TODO },
    { key: "ai", label: t`Your AI`, state: STEP_TODO },
    { key: "audit", label: t`The full audit`, state: STEP_TODO },
  ];

  const offer = (
    <FrontDoor
      key="offer"
      url={startUrl}
      onUrlChange={(value) => {
        setStartUrl(value);
        if (startError) setStartError("");
      }}
      error={startError}
      onSubmit={handleStartSubmit}
    />
  );

  const signIn = (
    <SignInCard
      key="signin"
      expired={sessionExpired}
      guestWork={guestWork}
      remember={rememberMe}
      onRemember={setRememberMe}
      onSignIn={handleSignIn}
      busy={isSigningIn}
      loadingLabel={awaitingBrowser ? t`Continue in your browser…` : t`Signing in...`}
      turnstile={
        requiresTurnstile ? (
          <div ref={turnstileContainerRef} className="cf-turnstile" aria-label={t`Security verification`} />
        ) : null
      }
      notice={signInNotice({
        shellBlocked,
        turnstileFailed,
        turnstilePending,
        awaitingBrowser,
        sourcesArmed,
      })}
    />
  );

  const or = (
    <p key="or" className="start-or">
      <span>
        <Trans>or</Trans>
      </span>
    </p>
  );

  return (
    <div className="front">
      {/* The same bar `/start` has, so the frame does not move when the button
          is pressed. */}
      <header className="front-header">
        <span className="logo">
          {WORDMARK}
          <span className="logo-mark" aria-hidden="true" />
        </span>
        <div className="flex-1" />
        <LanguageMenu compact />
        <a href="#signin-card" className="front-header-signin">
          <Trans>Sign in</Trans>
        </a>
      </header>
      <main id="main-content" className="start-frame" tabIndex={-1}>
        <Threshold
          panel={MOSAIC.fons}
          className="front-threshold"
          headline={<Trans>Find the ad wasting your money.</Trans>}
          lede={<Trans>Duct shows you. You decide.</Trans>}
          promises={
            <>
              <li><Trans>Ads that bring nobody</Trans></li>
              <li><Trans>Pages Google skips</Trans></li>
              <li><Trans>Nothing changes without your yes</Trans></li>
            </>
          }
        >
          <Aqueduct steps={steps} reached={0} className="start-aqueduct" />
        </Threshold>
        <section className="start-stage">
          {/* An ended session came back for one thing, and so did a guest with
              work to keep, so sign-in leads. In the DOM, not only on screen:
              the tab order has to follow. */}
          <div className="start-stage-inner front-stage">
            {sessionExpired || guestWork ? [signIn, or, offer] : [offer, or, signIn]}
          </div>
        </section>
      </main>
    </div>
  );
}

/**
 * The one thing worth saying under the button, in the order it matters: a
 * shell that cannot sign in at all, then a bot check in the way, then a flow
 * already running elsewhere, then the extra consent boxes to expect.
 *
 * One slot, never a stack. These were five sibling conditionals, and a panel
 * that can sprout five paragraphs under its only button is how a login screen
 * grows back into a wall of text.
 */
function signInNotice({
  shellBlocked,
  turnstileFailed,
  turnstilePending,
  awaitingBrowser,
  sourcesArmed,
}) {
  const error = (node) => <p className="front-signin-note front-signin-note-error">{node}</p>;

  if (shellBlocked === "outdated") {
    return error(
      <Trans>
        This version of Duct can&rsquo;t complete sign-in. Update the app from{" "}
        <a
          className="underline underline-offset-2"
          href="https://getduct.ai/download"
          target="_blank"
          rel="noopener noreferrer"
        >
          getduct.ai/download
        </a>{" "}
        and try again.
      </Trans>
    );
  }
  if (shellBlocked === "unconfigured") {
    return error(
      <Trans>
        Sign-in is unavailable on this deployment: no API endpoint is configured.
        If this is your install, set <code>NEXT_PUBLIC_API_BASE</code> and redeploy.
      </Trans>
    );
  }
  if (shellBlocked === "browser") {
    return error(
      <Trans>
        Duct couldn&rsquo;t open your browser to finish signing in. Check that you
        have a default browser set, then try again.
      </Trans>
    );
  }
  if (turnstileFailed) {
    return error(<Trans>Security check failed to load. Refresh and try again.</Trans>);
  }
  if (turnstilePending) {
    return error(<Trans>Finish the security check above, then try again.</Trans>);
  }
  if (awaitingBrowser) {
    return (
      <p className="front-signin-note">
        <Trans>
          Finish signing in with Google in your browser — this window will continue
          automatically.
        </Trans>{" "}
        <button
          type="button"
          className="underline underline-offset-2"
          onClick={() => window.location.reload()}
        >
          <Trans>Start over</Trans>
        </button>
      </p>
    );
  }
  if (sourcesArmed) {
    return (
      <p className="front-signin-note">
        <Trans>
          Google will also ask to share Search Console and Analytics with Duct
          &mdash; read-only, and either box can be left unticked.
        </Trans>
      </p>
    );
  }
  return null;
}
