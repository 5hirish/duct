"use client";

// Shared fetch helper for user-scoped backend APIs (Bearer JWT + X-API-Key).
// Reads BASE and the API key at call time — the desktop shell repoints both at
// boot (lib/localBackend.js), so callers must never copy them into constants.
//
// This module also owns what a 401 *means*, so that answer lives in one place
// rather than being re-decided per page. See `endSession`. A new user-scoped
// client goes through `authedRequest` / `authedFetch`, or calls
// `throwForStatus` / `endSessionIfUnauthorized` if it parses errors itself:
// one that hand-rolls `if (!res.ok) throw` puts the backend's 401 prose on the
// page and leaves the app believing it is signed in. The token's key lives
// only here (`check:design`'s `no-hardcoded-token-key`).

import { BASE, backendApiKey, backendIdentity } from "./api.js";
import { clearOfflineCache, setOfflineNamespaceProvider } from "./offlineCache.js";
import { isDesktopShell } from "./shell.js";

/** localStorage key holding the Google Sign-In JWT, in a browser. */
export const AUTH_TOKEN_KEY = "duct_auth_token";
/**
 * The desktop shell's own key. Same storage, deliberately different name.
 *
 * The dev shell loads `http://localhost:3003` and the production shell loads
 * `https://app.getduct.ai` — in both cases *the same origin a browser uses*,
 * so the shell and a browser tab are co-tenants of one `localStorage`. But the
 * shell repoints every API call at its bundled sidecar (`localBackend.js`),
 * which is a different server, with its own SQLite database and its own
 * per-install JWT secret (`backend/local_server.py`). Sharing one key across
 * those meant whichever signed in last overwrote the other's session, and the
 * damage landed on the *next* request rather than at sign-in: the token
 * verified or not depending on whether the two secrets happened to agree, so
 * the same root cause surfaced as either "Invalid token" or "User not found"
 * — a session naming a user that backend's database has never seen. Connecting
 * a data source is where it was usually noticed, because that is the first
 * thing that must be written server-side to be worth anything.
 *
 * Keyed on `isDesktopShell()` rather than on the backend URL because the
 * sidecar binds port 0 and gets a new port every launch, so the URL is not a
 * stable identity; and rather than on a `getShellInfo()` capability — which is
 * this file's usual rule — because that rule exists to keep old shells on the
 * plain web path, and here there is no feature to degrade. Partitioning is
 * total on purpose: a shell too old to run a sidecar keeps its own copy of a
 * hosted session, which is self-consistent and still cannot collide.
 */
export const DESKTOP_AUTH_TOKEN_KEY = "duct_auth_token__desktop";

/**
 * Which backend minted the stored token, recorded beside it.
 *
 * `DESKTOP_AUTH_TOKEN_KEY` partitions the shell from a browser tab, but inside
 * the shell one key still has to serve two backends: the bundled sidecar and
 * the hosted API, each with its own database and its own JWT secret. A token
 * from the wrong one is well-formed, correctly signed by *somebody*, and
 * unexpired — so nothing on the client could tell it apart, and it arrived as
 * a 401 that `endSession` read as "this session is dead". It was not dead; it
 * was addressed to a different server. This is the half that was missing.
 *
 * A second key rather than wrapping the token in JSON, so a session stored by
 * an older build still reads back as a token (see `reconcileStoredSession` for
 * what an unrecorded issuer means).
 */
export const AUTH_BACKEND_KEY = "duct_auth_backend";
export const DESKTOP_AUTH_BACKEND_KEY = "duct_auth_backend__desktop";

/**
 * sessionStorage key naming where to land once signed in. The invite page and
 * `endSession` both park a path here; the sign-in page consumes it and honours
 * same-origin paths only, so a parked value can never become an open redirect.
 */
export const POST_SIGNIN_REDIRECT_KEY = "duct_post_signin_redirect";

/** `/?signin=now`: a page that has already asked the person to sign in (an
 *  agent's consent page) sends them here to start Google's flow at once,
 *  rather than to a front door with a second sign-in button on it. */
export const SIGN_IN_NOW_PARAM = "signin";
export const SIGN_IN_NOW_VALUE = "now";

/** sessionStorage flag: the user was sent to sign-in, they did not choose it. */
export const SIGNIN_REASON_KEY = "duct_signin_reason";
export const SIGNIN_REASON_EXPIRED = "expired";

/** Fired on `window` when the backend refuses the session; AuthProvider signs out. */
export const SESSION_EXPIRED_EVENT = "duct:session-expired";

/** Which key this shell owns. The web key is unchanged, so no browser session is lost. */
export function authTokenKey() {
  return isDesktopShell() ? DESKTOP_AUTH_TOKEN_KEY : AUTH_TOKEN_KEY;
}

/** The issuer key beside it, partitioned the same way and for the same reason. */
export function authBackendKey() {
  return isDesktopShell() ? DESKTOP_AUTH_BACKEND_KEY : AUTH_BACKEND_KEY;
}

export function authToken() {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(authTokenKey()) || "";
  } catch {
    return "";
  }
}

/** Persist a freshly minted session token for this shell. */
export function setAuthToken(token) {
  // Signing in is what re-arms `endSession`. Its once-only guard is per page
  // load, and sign-in is a soft navigation: without this, a session that goes
  // bad after a re-login would be the one 401 nobody acts on.
  sessionEnded = false;
  try {
    window.localStorage.setItem(authTokenKey(), token);
    // Written in the same breath as the token: a token whose issuer went
    // unrecorded is indistinguishable from one minted by the other backend.
    const issuer = backendIdentity();
    if (issuer) window.localStorage.setItem(authBackendKey(), issuer);
    else window.localStorage.removeItem(authBackendKey());
  } catch {
    /* private mode / storage disabled — the session lasts this page load */
  }
}

export function clearAuthToken() {
  try {
    window.localStorage.removeItem(authTokenKey());
    window.localStorage.removeItem(authBackendKey());
  } catch {
    /* nothing stored is the state we wanted anyway */
  }
  void clearOfflineCache();
}

/** Current cache partition `(issuer::user)` so accounts & backends never collide. */
export function offlineCacheNamespace() {
  const token = authToken();
  const payload = token ? decodeJwtPayload(token) : null;
  const sub = payload?.sub || payload?.user_id || payload?.email || "guest";
  const issuer = backendIdentity() || "default";
  return `${issuer}::${sub}`;
}

setOfflineNamespaceProvider(offlineCacheNamespace);

export function hasAuthToken() {
  return Boolean(authToken());
}

/**
 * Drop a stored session that belongs to a different backend than the one this
 * page load will talk to. Returns what it decided, for tests and for callers
 * that want to say so.
 *
 * Called once, by `lib/localBackend.js` as it settles the backend: the only
 * moment the answer is knowable, since the base is settled and nothing below
 * `LocalBackendGate` has rendered, let alone made a request. The point
 * is that a mismatch is *not* an expired session. Left alone it becomes a 401,
 * `endSession` retires the session for real — clearing the token, parking a
 * redirect, telling the user their session ended — and the desktop app bounces
 * to the front door mid-use. Discarding it here is quiet: the app renders
 * signed out, which is the truth for the backend it is actually addressing.
 *
 * An unrecorded issuer is left alone rather than assumed foreign. Sessions
 * stored before this existed have none, and discarding those would sign
 * everybody out once — the exact thing this is here to stop. They keep the old
 * behaviour until the next sign-in pins them.
 */
export function reconcileStoredSession() {
  if (typeof window === "undefined") return "no-window";
  let recorded = "";
  try {
    recorded = window.localStorage.getItem(authBackendKey()) || "";
  } catch {
    return "no-storage";
  }
  if (!recorded) return "unpinned";

  const active = backendIdentity();
  // No configured base is "we do not know yet", not "everything is foreign".
  if (!active || recorded === active) return "match";

  clearAuthToken();
  return "discarded";
}

/** Claims from a JWT without verifying it — display only, never a trust decision. */
export function decodeJwtPayload(token) {
  try {
    const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

/** True when `token` parses and its `exp` is still in the future. */
export function isTokenValid(token) {
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload || !payload.exp) return false;
  return payload.exp * 1000 > Date.now();
}

export function authedHeaders(extra = {}) {
  const headers = { ...extra };
  const apiKey = backendApiKey();
  if (apiKey) headers["X-API-Key"] = apiKey;
  const token = authToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

/**
 * The backend refused our identity. Pages must not render this as copy: the
 * user is already on their way to sign-in, and a red string where their empty
 * state belongs is both wrong and the least useful thing to show them. Test
 * for it with `isSessionExpired` rather than matching on the message.
 */
export class SessionExpiredError extends Error {
  constructor(detail, status) {
    super(detail || "Your session has ended.");
    this.name = "SessionExpiredError";
    this.sessionExpired = true;
    this.status = status;
  }
}

/** True for the error a 401 raises once the session has been retired. */
export function isSessionExpired(err) {
  return Boolean(err && err.sessionExpired);
}

// One 401 is enough. A page that loads four panels in parallel gets four of
// them, and each would otherwise re-park the redirect and re-dispatch.
let sessionEnded = false;

/**
 * Retire a session the backend has already refused.
 *
 * 401 is never ambiguous here: the shared X-API-Key fails with 403, so a 401
 * always means the *user* half of the credential is bad — missing, expired, or
 * (the case this was written for) well-formed, correctly signed and unexpired,
 * naming a user the answering backend's database has never seen, which the API
 * words as "User not found". `AuthGuard` cannot see any of that: it checks
 * `exp` on a token it never verifies against a server. Without this the app
 * stays convinced it is signed in and every user-scoped page paints the
 * backend's 401 detail where its own empty state belongs.
 *
 * The token goes through `clearAuthToken`, not a hardcoded key: the desktop
 * shell stores its session under a different name (see DESKTOP_AUTH_TOKEN_KEY)
 * and removing the browser's would leave the offending token in place.
 */
function endSession() {
  if (sessionEnded || typeof window === "undefined") return;
  sessionEnded = true;
  clearAuthToken();
  try {
    window.sessionStorage.setItem(
      POST_SIGNIN_REDIRECT_KEY,
      window.location.pathname + window.location.search
    );
    window.sessionStorage.setItem(SIGNIN_REASON_KEY, SIGNIN_REASON_EXPIRED);
  } catch {
    /* Storage can be denied (private mode); the sign-out below still happens. */
  }
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
}

/**
 * Retire the session when `res` is a 401. Returns true when it did.
 *
 * Exported for the callers that deliberately degrade instead of throwing — the
 * project list falls back to its local cache rather than emptying the sidebar
 * — so a dead session still ends even where its response is swallowed.
 */
export function endSessionIfUnauthorized(res) {
  if (res.status !== 401) return false;
  endSession();
  return true;
}

/**
 * Backend error detail, or a status-shaped fallback when the body is not ours.
 *
 * A refusal the page can act on names itself: `detail` is then an object with
 * a sentence and a code (`{reason, message}` from the editor's 409s, `{code,
 * error}` from a failed model call). The sentence becomes the message and the
 * code rides beside it as `reason`, so a caller branches on a name and never
 * on the status alone or on the words.
 */
async function errorDetail(res) {
  try {
    const detail = (await res.json())?.detail;
    if (typeof detail === "string" && detail) return { message: detail };
    if (detail && typeof detail === "object") {
      const message = [detail.message, detail.error].find((m) => typeof m === "string" && m);
      const reason = [detail.reason, detail.code].find((r) => typeof r === "string" && r);
      if (message) return { message, reason };
    }
  } catch {
    /* non-JSON error body */
  }
  return { message: `Server error ${res.status}` };
}

/**
 * Always throws. Callers get `error.status` either way (and `error.reason`
 * when the backend named the refusal): a 401 means the stored
 * session no longer resolves to a user on THIS backend, which is a different
 * problem from the request being wrong and has a different fix.
 *
 * `retireSession` is how a caller opts out of the automatic sign-out. The
 * connections page does, and is the reason the flag exists: its 401 lands the
 * moment the user returns from Google, where bouncing them to sign-in would
 * discard the connection they just approved. It explains instead.
 */
export async function throwForStatus(res, { retireSession = true } = {}) {
  const { message, reason } = await errorDetail(res);
  if (retireSession && endSessionIfUnauthorized(res)) {
    throw new SessionExpiredError(message, res.status);
  }
  const error = new Error(message);
  error.status = res.status;
  if (reason) error.reason = reason;
  throw error;
}

/**
 * `fetch` against the backend with auth headers attached and failures funnelled
 * through `throwForStatus`. Returns the raw Response — for callers that want
 * bytes (artifact downloads) rather than JSON.
 */
export async function authedFetch(path, { method = "GET", body, headers, retireSession } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: authedHeaders({
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    }),
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) await throwForStatus(res, { retireSession });
  return res;
}

/** JSON request against the backend; throws Error(detail) on non-2xx. */
export async function authedRequest(path, { method = "GET", body, retireSession } = {}) {
  const res = await authedFetch(path, { method, body, retireSession });
  return res.status === 204 ? null : res.json();
}
