//! "Continue with ChatGPT" — sign in to the user's own ChatGPT plan and run
//! Duct's OpenAI slot on it, no API key and no extra bill.
//!
//! The shell owns this flow because nobody else can. The hosted backend runs
//! on Railway and cannot bind the user's `localhost:1455`, which is the only
//! redirect the ChatGPT OAuth client accepts; the web page cannot hold a
//! refresh token anywhere safer than `localStorage`. So the shell runs the
//! PKCE flow in the system browser, catches the callback on the loopback
//! port, exchanges the code, and keeps the whole token bundle in the OS
//! keychain beside the provider keys.
//!
//! **The refresh token never leaves this machine.** It is the user's ChatGPT
//! account — history, workspace, everything — not a key they pasted. What the
//! web app gets from `chatgpt_credential` is the hour-long *access* token and
//! the account id, which it sends as request headers exactly the way an API
//! key travels (`app/src/lib/chatgpt.js`, `backend/agents/core/codex.py`).
//! The backend can spend that token for an hour and can never mint another.
//!
//! The endpoints, client id and redirect are the ones `langchain-openai`'s
//! `chatgpt_oauth.py` documents; the token bundle is stored under its own
//! keychain service so a stray `set_provider_key("openai", …)` can never
//! overwrite it, and it is deliberately *not* `~/.codex/auth.json` — rotating
//! a refresh token there signs the user out of the Codex CLI.

use std::io::{Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use keyring::{Entry, Error as KeyringError};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_opener::OpenerExt;

use crate::describe_keyring_error;

const CLIENT_ID: &str = "app_EMoamEEZ73f0CkXaXp7hrann";
const AUTHORIZE_URL: &str = "https://auth.openai.com/oauth/authorize";
const TOKEN_URL: &str = "https://auth.openai.com/oauth/token";
/// Where sign-out tells OpenAI the refresh token is finished with
/// (`codex-rs/login/src/auth/revoke.rs`).
const REVOKE_URL: &str = "https://auth.openai.com/oauth/revoke";
/// Sign-out waits on the revocation; past this the token is simply left to
/// lapse unused, which the keychain no longer holds anyway.
const REVOKE_TIMEOUT: Duration = Duration::from_secs(5);
const SCOPE: &str = "openid profile email offline_access";
/// The redirects the client is registered for. Ports and path are fixed by
/// OpenAI, not chosen here; `localhost` rather than `127.0.0.1` for the same
/// reason. 1457 is the client's registered fallback, the port the Codex CLI
/// moves to when 1455 is taken (`codex-rs/login/src/server.rs`).
const REDIRECT_HOST: &str = "localhost";
/// The address the listener actually binds: IPv4 loopback, as the Codex CLI
/// binds it. Binding `localhost` took whichever of `::1` and `127.0.0.1` was
/// free, so beside a Codex login holding `127.0.0.1:1455` the shell quietly
/// took `[::1]:1455` and the browser could land on either; a busy port was
/// never seen as busy. A browser that tries `::1` first is refused there and
/// falls back to `127.0.0.1`.
const LISTEN_HOST: &str = "127.0.0.1";
const REDIRECT_PORT: u16 = 1455;
const FALLBACK_PORT: u16 = 1457;

/// The ports a sign-in may listen on: `first`, and `fallback` when something
/// else holds it.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Ports {
    first: u16,
    fallback: u16,
}

/// The pair above, and the only one the shell ever listens on. `bind_listener`
/// takes its ports as an argument for its tests' sake: they run it on ports of
/// their own, so that no test run opens these two (why is in `mod tests`).
const REGISTERED: Ports = Ports { first: REDIRECT_PORT, fallback: FALLBACK_PORT };
const REDIRECT_PATH: &str = "/auth/callback";
/// The path a login server on these ports answers by giving the port up. The
/// Codex CLI and OpenCode both send it before taking 1455, and both serve it.
const CANCEL_PATH: &str = "/cancel";
/// Where OpenAI puts the ChatGPT account inside the id_token's claims.
const AUTH_CLAIMS: &str = "https://api.openai.com/auth";

/// How long the browser tab may sit open before the sign-in is abandoned.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);
/// Refresh this far ahead of expiry. The token is not spent by one request: it
/// rides into a backend agent run that cannot refresh it, and a turn can take
/// minutes. Five minutes (the Codex CLI's window, right for a client that
/// refreshes per call) let a run start on a token with six minutes left and
/// die mid-turn as `subscription_revoked`. Half the hour-long lifetime means a
/// run always starts with at least thirty minutes.
const REFRESH_SKEW_SECS: u64 = 1800;
const HTTP_TIMEOUT: Duration = Duration::from_secs(30);
/// What a pending login resolves with when it is abandoned on purpose. The
/// web app treats it as nothing to show, the way it treats `"revoked"`.
const CANCELLED: &str = "cancelled";
/// How often the listener looks for a connection or a cancellation.
const ACCEPT_POLL: Duration = Duration::from_millis(50);
/// How long one connection gets to deliver its request line, start to finish.
/// The listener serves one connection at a time, so this is also the longest a
/// peer that connects and says nothing can keep the real callback waiting.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(2);
/// The most of a request that is read. The request line is all that is parsed,
/// and an authorization callback is a few hundred bytes of it.
const REQUEST_LIMIT: usize = 8192;
/// How long a new sign-in waits for the one it replaced to let go of the
/// port. That one polls at `ACCEPT_POLL`, so this is generous.
const PORT_HANDOVER: Duration = Duration::from_secs(2);

/// Its own service, not `KEYCHAIN_SERVICE`: a provider key is one string
/// keyed by provider id, and this is a bundle that must not be readable or
/// clobberable through that door.
const KEYCHAIN_SERVICE: &str = "ai.getduct.desktop.chatgpt";
const KEYCHAIN_ACCOUNT: &str = "session";

/// The token bundle, serialised as JSON into one keychain item.
#[derive(Clone, Debug, Serialize, Deserialize)]
struct Session {
    access_token: String,
    refresh_token: String,
    /// Unix seconds.
    expires_at: u64,
    #[serde(default)]
    account_id: String,
    #[serde(default)]
    plan_type: String,
    #[serde(default)]
    email: String,
}

/// What the web app may know. Never a token.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Status {
    pub connected: bool,
    pub plan_type: String,
    pub email: String,
    pub account_id: String,
}

/// The two request headers, and nothing else.
#[derive(Clone, Debug, Serialize)]
pub struct Credential {
    pub access_token: String,
    pub account_id: String,
}

impl Session {
    fn status(&self) -> Status {
        Status {
            connected: true,
            plan_type: self.plan_type.clone(),
            email: self.email.clone(),
            account_id: self.account_id.clone(),
        }
    }

    fn needs_refresh(&self) -> bool {
        now_secs() + REFRESH_SKEW_SECS >= self.expires_at
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Keychain
// ---------------------------------------------------------------------------

fn entry() -> Result<Entry, String> {
    Entry::new(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT).map_err(describe_keyring_error)
}

fn load() -> Result<Option<Session>, String> {
    match entry()?.get_password() {
        Ok(raw) => match serde_json::from_str::<Session>(&raw) {
            Ok(session) => Ok(Some(session)),
            // A bundle this build cannot read is treated as absent: the fix
            // is a fresh sign-in, and telling the user to "repair" a keychain
            // item is not a thing they can do.
            Err(_) => Ok(None),
        },
        Err(KeyringError::NoEntry) => Ok(None),
        Err(e) => Err(describe_keyring_error(e)),
    }
}

/// Save the bundle, replacing an item this build cannot touch if it has to.
///
/// macOS scopes an item's ACL to the app that wrote it, so an item left behind
/// by a differently-signed build — every rebuild of an ad-hoc signed dev app —
/// can refuse both the read *and* the overwrite. Refusing the overwrite is the
/// worse half: the sign-in that would repair the situation fails, and the user
/// is stuck with a credential they can neither use nor replace. Deleting first
/// costs nothing (the item was already unusable) and turns a dead end into a
/// retry.
fn store(session: &Session) -> Result<(), String> {
    let raw = serde_json::to_string(session).map_err(|e| e.to_string())?;
    // `item`, not `entry`: the local would shadow the `entry()` constructor the
    // retry below needs.
    let item = entry()?;
    match item.set_password(&raw) {
        Ok(()) => Ok(()),
        Err(first) => {
            if item.delete_credential().is_err() {
                return Err(describe_keyring_error(first));
            }
            // Report the original failure if the retry fails too: the delete
            // succeeding tells the user nothing about why the save did not.
            entry()?
                .set_password(&raw)
                .map_err(|_| describe_keyring_error(first))
        }
    }
}

fn clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(KeyringError::NoEntry) => Ok(()),
        Err(e) => Err(describe_keyring_error(e)),
    }
}

/// Run a keychain call off the async runtime.
///
/// `load`, `store` and `clear` block, and on macOS they block behind a modal
/// prompt whenever the app's signature changed. An async command runs on the
/// runtime's worker threads, and a blocked worker stalls every other command
/// in flight there; `spawn_blocking` gives the call a thread of its own. The
/// synchronous commands below use `#[tauri::command(async)]` for the same
/// reason, which does this for the whole function.
async fn off_runtime<T: Send + 'static>(
    call: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(call)
        .await
        .map_err(|e| format!("keychain task stopped: {e}"))?
}

// ---------------------------------------------------------------------------
// PKCE
// ---------------------------------------------------------------------------

fn random_urlsafe(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("could not gather randomness: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn pkce_pair() -> Result<(String, String), String> {
    let verifier = random_urlsafe(64)?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    Ok((verifier, challenge))
}

fn redirect_uri(port: u16) -> String {
    format!("http://{REDIRECT_HOST}:{port}{REDIRECT_PATH}")
}

fn authorize_url(state: &str, challenge: &str, port: u16) -> Result<Url, String> {
    let mut url = Url::parse(AUTHORIZE_URL).map_err(|e| e.to_string())?;
    url.query_pairs_mut()
        .append_pair("client_id", CLIENT_ID)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", &redirect_uri(port))
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state);
    Ok(url)
}

// ---------------------------------------------------------------------------
// The loopback callback
// ---------------------------------------------------------------------------

/// The sign-in currently waiting on the loopback port, if any.
///
/// One at a time, because the port is fixed by OpenAI: a second attempt can
/// only ever fail to bind behind the first. By the time anyone clicks again,
/// the first is a browser tab they closed — a closed tab tells this process
/// nothing, and the listener would otherwise sit on the port for the rest of
/// `LOGIN_TIMEOUT` reporting "address in use" to every retry. So a new sign-in
/// replaces the pending one, and `chatgpt_login_cancel` ends it on demand.
static PENDING: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn pending() -> std::sync::MutexGuard<'static, Option<Arc<AtomicBool>>> {
    // A poisoned lock holds an `Option` that is valid either way.
    PENDING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Tell the pending sign-in, if any, to stop. Returns at once; the listener
/// notices within one poll and releases the port as it returns.
fn cancel_pending() {
    if let Some(flag) = pending().take() {
        flag.store(true, Ordering::Relaxed);
    }
}

fn register_pending() -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    *pending() = Some(flag.clone());
    flag
}

/// Forget `flag` once its sign-in has ended — unless a newer sign-in has
/// registered since, in which case the slot is theirs.
fn clear_pending(flag: &Arc<AtomicBool>) {
    let mut slot = pending();
    if slot.as_ref().is_some_and(|current| Arc::ptr_eq(current, flag)) {
        *slot = None;
    }
}

/// What the browser brought back: an authorization code, or OpenAI's error.
/// The `state` has already been checked — a callback carrying someone else's
/// never gets this far.
#[derive(Debug)]
struct Callback {
    code: Option<String>,
    error: Option<String>,
}

/// Bind one port, waiting up to `patience` for whoever holds it to let go.
fn try_bind(port: u16, patience: Duration) -> std::io::Result<TcpListener> {
    let give_up = Instant::now() + patience;
    loop {
        match TcpListener::bind((LISTEN_HOST, port)) {
            Ok(listener) => return Ok(listener),
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && Instant::now() < give_up => {
                std::thread::sleep(ACCEPT_POLL);
            }
            Err(e) => return Err(e),
        }
    }
}

/// Ask the login server on `port` to give it up. Fire and forget: a holder
/// that is not a login server ignores it, and the bind that follows says
/// whether it worked.
fn send_cancel(port: u16) {
    let Ok(mut stream) = TcpStream::connect((LISTEN_HOST, port)) else {
        return;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    // Built whole and sent in one write. `write!` onto the socket makes a write
    // per format argument, five here, and a holder that parses only its first
    // read sees "GET " and no path. Released Duct shells are such a holder.
    let request = format!("GET {CANCEL_PATH} HTTP/1.1\r\nHost: {REDIRECT_HOST}:{port}\r\nConnection: close\r\n\r\n");
    let _ = stream.write_all(request.as_bytes());
    let mut sink = [0u8; 64];
    let _ = stream.read(&mut sink);
}

/// Take one of `ports`, and say which.
///
/// In order, least disruptive first, with the registered pair's numbers:
/// 1. 1455, giving a sign-in this one replaced a moment to release it.
/// 2. 1457, the registered fallback. Taken when something else holds 1455,
///    most often a Codex CLI or OpenCode login left waiting in a terminal.
/// 3. 1455 again after asking its holder to cancel. Only when both are held:
///    it ends another app's pending login, which by now has sat long enough
///    to hold two ports, and the user is signing in here.
fn bind_listener(ports: Ports) -> Result<(TcpListener, u16), String> {
    let Ports { first, fallback } = ports;
    let listener = try_bind(first, PORT_HANDOVER)
        .or_else(|_| try_bind(fallback, Duration::ZERO))
        .or_else(|_| {
            send_cancel(first);
            try_bind(first, PORT_HANDOVER)
        })
        .map_err(|e| {
            format!(
                "could not listen on {REDIRECT_HOST}:{first} or {fallback} for the ChatGPT \
                 sign-in ({e}). Other apps are holding both ports, most likely a Codex CLI or OpenCode \
                 sign-in. Finish or close it, then try again."
            )
        })?;
    let unusable = |e: std::io::Error| format!("could not configure the sign-in listener: {e}");
    listener.set_nonblocking(true).map_err(unusable)?;
    // Read off the listener, not remembered from whichever attempt won: the
    // redirect has to name the port the browser will actually find open.
    let port = listener.local_addr().map_err(unusable)?.port();
    Ok((listener, port))
}

/// Serve callbacks on the bound port until ours arrives, the deadline passes,
/// or `cancel` is raised; the port is released as this returns.
///
/// Hand-rolled on `TcpListener` rather than pulling in an HTTP server crate:
/// one GET, one response, and the request line is the only thing parsed. The
/// query string carries the auth code, so nothing here ever logs a request.
fn wait_for_callback(
    listener: TcpListener,
    deadline: Instant,
    cancel: Arc<AtomicBool>,
    expected_state: &str,
) -> Result<Callback, String> {
    while Instant::now() < deadline {
        if cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.into());
        }
        match listener.accept() {
            Ok((stream, _)) => match handle_request(stream, expected_state) {
                Handled::Callback(callback) => return Ok(callback),
                Handled::Cancel => return Err(CANCELLED.into()),
                Handled::Ignored => {}
            },
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(ACCEPT_POLL);
            }
            Err(e) => return Err(format!("sign-in listener failed: {e}")),
        }
    }
    Err("Timed out waiting for the ChatGPT sign-in to finish in your browser.".into())
}

/// What one request to the listener amounted to.
#[derive(Debug)]
enum Handled {
    /// Ours: the browser came back with a code or an error.
    Callback(Callback),
    /// Another login wants the port (`CANCEL_PATH`). This sign-in gives it up,
    /// as the Codex CLI's and OpenCode's do, so a Duct tab the user walked
    /// away from never locks them out of signing in there.
    Cancel,
    /// Anything else: answered, and the wait goes on.
    Ignored,
}

/// Parse one request; answer it; say what it was.
///
/// Browsers also fetch `/favicon.ico` and the like while the tab is open —
/// those get a 404, and the listener keeps waiting. So does a callback whose
/// `state` is not the one this sign-in minted: anything on this machine can
/// hit the port, and a stray hit must not end the wait for the tab we
/// actually opened.
///
/// Every path out of here goes through `respond`, including a request that
/// could not be read at all. Returning without answering drops a socket that
/// may still have bytes arriving, and the peer gets a reset (see `respond`).
fn handle_request(mut stream: TcpStream, expected_state: &str) -> Handled {
    let stream = &mut stream;
    let Some(url) = read_request_line(stream).as_deref().and_then(request_url) else {
        respond(stream, 400, "Bad request");
        return Handled::Ignored;
    };
    if url.path() == CANCEL_PATH {
        respond(stream, 200, "Sign-in cancelled");
        return Handled::Cancel;
    }
    if url.path() != REDIRECT_PATH {
        respond(stream, 404, "Not found");
        return Handled::Ignored;
    }
    let param = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.into_owned());
    if param("state").as_deref() != Some(expected_state) {
        let body = page(
            "Sign-in failed",
            "This sign-in was not started by the Duct that is open now. Go back to Duct and try again.",
        );
        respond(stream, 200, &body);
        return Handled::Ignored;
    }
    let callback = Callback { code: param("code"), error: param("error").or_else(|| param("error_description")) };
    let body = if callback.error.is_some() {
        page("Sign-in failed", "ChatGPT did not complete the sign-in. Go back to Duct and try again.")
    } else {
        page("You're signed in", "Duct will run on your ChatGPT plan. You can close this tab.")
    };
    respond(stream, 200, &body);
    Handled::Callback(callback)
}

/// The first line of the request, once all of it has arrived.
///
/// TCP delivers a stream, not messages: one `read` returns whatever has landed
/// so far, which can be "GET " with the target still on the wire. Parsing that
/// first read found no target and dropped the connection unanswered, which
/// reset it (2026-12-06, a CI run on a commit that only touched docs). So read
/// until the line's newline is in hand, the peer stops sending, or the request
/// outgrows `REQUEST_LIMIT`. `None` is a request line that never completed.
fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    // The listener is non-blocking so it can poll for cancellation. Linux hands
    // back a blocking socket from `accept` regardless, but macOS and Windows
    // let it inherit the listener's mode, and there a read with nothing in the
    // queue yet fails at once instead of waiting out the timeout.
    stream.set_nonblocking(false).ok()?;
    let give_up = Instant::now() + REQUEST_TIMEOUT;
    let mut buf = [0u8; REQUEST_LIMIT];
    let mut filled = 0;
    while !buf[..filled].contains(&b'\n') {
        // One deadline for the whole line, not one per read: a peer sending a
        // byte at a time would otherwise hold the listener for hours.
        let left = give_up.saturating_duration_since(Instant::now());
        if left.is_zero() || filled == buf.len() {
            return None;
        }
        stream.set_read_timeout(Some(left)).ok()?;
        match stream.read(&mut buf[filled..]) {
            // The peer has finished sending: what is here is the request.
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => return None,
        }
    }
    String::from_utf8_lossy(&buf[..filled]).lines().next().map(str::to_owned)
}

/// The URL a request line asks for: `GET /auth/callback?code=… HTTP/1.1`.
fn request_url(request_line: &str) -> Option<Url> {
    let target = request_line.split_whitespace().nth(1)?;
    Url::parse(&format!("http://{REDIRECT_HOST}{target}")).ok()
}

fn respond(stream: &mut TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        _ => "Not Found",
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();

    // Say we are done writing, then read the rest of what the peer sent before
    // letting the socket drop. Closing a socket that still has unread bytes in
    // its receive queue makes the OS send RST rather than FIN, and an RST
    // discards the response we just wrote even though it was already on the
    // wire — the browser lands on "connection reset" instead of "You're signed
    // in", and the test that drives this path failed on exactly that in CI.
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    let mut sink = [0u8; 1024];
    while matches!(stream.read(&mut sink), Ok(n) if n > 0) {}
}

/// The page the browser tab is left on. Plain and self-contained: it is served
/// from the user's own machine with no assets to fetch.
fn page(heading: &str, message: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <title>{heading} · Duct</title>\
         <style>body{{margin:0;min-height:100vh;display:grid;place-items:center;\
         font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f7f7f6;color:#0d0f1a}}\
         main{{width:min(420px,calc(100vw - 40px));padding:32px;border:1px solid #e6e6e3;border-radius:16px;background:#fff}}\
         .mark{{display:inline-block;width:10px;height:10px;border-radius:50%;background:#ff5c00;margin-bottom:18px}}\
         h1{{font-size:22px;margin:0 0 8px}}p{{margin:0;color:#5c6174;line-height:1.5}}</style></head>\
         <body><main><span class=\"mark\"></span><h1>{heading}</h1><p>{message}</p></main></body></html>"
    )
}

// ---------------------------------------------------------------------------
// Token endpoint
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
    #[serde(default)]
    id_token: Option<String>,
}

/// Codes that mean the refresh token is spent for good. The last three are the
/// ones the Codex CLI classifies (`codex-rs/login`, `classify_refresh_token_failure`).
const PERMANENT_REFUSALS: [&str; 4] =
    ["invalid_grant", "refresh_token_expired", "refresh_token_reused", "refresh_token_invalidated"];

/// Why the token endpoint said no, and whether asking again could help.
#[derive(Debug)]
struct TokenRefusal {
    permanent: bool,
    detail: String,
}

/// Read a refused token request. OpenAI answers in two shapes: the OAuth one,
/// `{"error": "invalid_grant", "error_description": …}`, and the API one,
/// `{"error": {"code": "refresh_token_reused", "message": …}}`, which is what a
/// spent refresh token gets. This used to deserialize only the first, so the
/// second fell back to an empty code: a dead sign-in was reported as a
/// transient failure, never cleared, and the card said "connected" forever
/// while every run went out without an OpenAI credential.
fn read_refusal(status: u16, body: &str) -> TokenRefusal {
    let json: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
    let error = &json["error"];
    let code = error
        .as_str()
        .or_else(|| error["code"].as_str())
        .or_else(|| json["code"].as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let message = json["error_description"]
        .as_str()
        .or_else(|| error["message"].as_str())
        .unwrap_or("");
    // A 401 from the token endpoint is about the token itself, whatever the
    // body says; the Codex CLI treats it as permanent too.
    let permanent = status == 401 || PERMANENT_REFUSALS.contains(&code.as_str());
    let said = if message.is_empty() { code.as_str() } else { message };
    TokenRefusal { permanent, detail: format!("auth.openai.com answered {status}: {said}") }
}

async fn post_form(form: &[(&str, &str)]) -> Result<TokenResponse, TokenRefusal> {
    let transient = |detail: String| TokenRefusal { permanent: false, detail };
    let client = reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| transient(e.to_string()))?;
    let response = client
        .post(TOKEN_URL)
        .form(form)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| transient(format!("could not reach auth.openai.com: {e}")))?;
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(read_refusal(status.as_u16(), &body));
    }
    response
        .json::<TokenResponse>()
        .await
        .map_err(|e| transient(format!("unexpected token response: {e}")))
}

/// Decode a JWT's payload without verifying it. Local claim extraction only —
/// the account id and plan for a status line; never an authorisation decision.
fn jwt_claims(token: &str) -> serde_json::Value {
    let Some(payload) = token.split('.').nth(1) else {
        return serde_json::Value::Null;
    };
    URL_SAFE_NO_PAD
        .decode(payload)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(serde_json::Value::Null)
}

fn session_from(response: TokenResponse, previous_refresh: Option<String>) -> Result<Session, String> {
    let refresh_token = response
        .refresh_token
        .or(previous_refresh)
        .ok_or("the sign-in returned no refresh token; try again")?;
    let expires_in = response.expires_in.filter(|s| *s > 0).ok_or("the sign-in returned no expiry")?;
    let claims = response.id_token.as_deref().map(jwt_claims).unwrap_or(serde_json::Value::Null);
    let auth = &claims[AUTH_CLAIMS];
    let text = |v: &serde_json::Value| v.as_str().unwrap_or("").to_string();
    Ok(Session {
        access_token: response.access_token,
        refresh_token,
        expires_at: now_secs() + expires_in,
        account_id: text(&auth["chatgpt_account_id"]),
        plan_type: text(&auth["chatgpt_plan_type"]),
        email: text(&claims["email"]),
    })
}

async fn refresh(existing: Session) -> Result<Session, String> {
    let response = post_form(&[
        ("grant_type", "refresh_token"),
        ("refresh_token", &existing.refresh_token),
        ("client_id", CLIENT_ID),
    ])
    .await;
    match response {
        Ok(fresh) => {
            let mut session = session_from(fresh, Some(existing.refresh_token))?;
            // A refresh carries no id_token; keep what the login learned.
            if session.account_id.is_empty() {
                session.account_id = existing.account_id;
            }
            if session.plan_type.is_empty() {
                session.plan_type = existing.plan_type;
            }
            if session.email.is_empty() {
                session.email = existing.email;
            }
            off_runtime(move || store(&session).map(|()| session)).await
        }
        Err(refusal) if refusal.permanent => {
            // The user signed out of ChatGPT, revoked the app, or the refresh
            // token was already spent. A dead bundle in the keychain would
            // keep reporting "connected" forever.
            let _ = off_runtime(clear).await;
            Err("revoked".into())
        }
        Err(refusal) => Err(refusal.detail),
    }
}

/// One refresh at a time.
///
/// OpenAI rotates the refresh token on every use and refuses a used one
/// (`refresh_token_reused`). The web app asks for a credential once per
/// request and fires several requests at once on a page load, so near expiry
/// two calls would both load the same bundle and both spend its refresh
/// token: the second is refused as permanent and clears the keychain, signing
/// the user out, possibly after the first had stored the fresh bundle. The
/// Codex CLI holds a lock across its refresh for the same reason.
static REFRESH_LOCK: LazyLock<tauri::async_runtime::Mutex<()>> = LazyLock::new(Default::default);

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Whether a ChatGPT sign-in is held, and for whom. Reads the keychain only,
/// off the main thread (see `off_runtime`).
#[tauri::command(async)]
pub fn chatgpt_status() -> Result<Status, String> {
    Ok(load()?.map(|s| s.status()).unwrap_or_default())
}

/// Run the sign-in: system browser → loopback callback → token exchange →
/// keychain. Resolves once the bundle is stored, or with why it was not:
/// `"cancelled"` when this sign-in was abandoned by the button or replaced by
/// a newer click, and a sentence for everything else.
#[tauri::command]
pub async fn chatgpt_login(app: AppHandle) -> Result<Status, String> {
    let (verifier, challenge) = pkce_pair()?;
    let state = random_urlsafe(32)?;

    // Whatever was waiting is a tab the user gave up on; this click is the
    // retry. Replace it rather than reporting its port as taken.
    cancel_pending();

    // Bind *before* opening the browser, and on this task rather than on the
    // listener's thread: a fast redirect would otherwise race the bind, and a
    // bind that fails must fail here — not after a tab is open with nowhere
    // to land. The port it lands on is the one the redirect names, so the
    // authorize URL is built after it.
    let (listener, port) = tauri::async_runtime::spawn_blocking(|| bind_listener(REGISTERED))
        .await
        .map_err(|e| format!("sign-in listener stopped: {e}"))??;
    let url = authorize_url(&state, &challenge, port)?;
    let cancel = register_pending();
    let deadline = Instant::now() + LOGIN_TIMEOUT;
    let waiter = {
        let cancel = cancel.clone();
        let state = state.clone();
        tauri::async_runtime::spawn_blocking(move || wait_for_callback(listener, deadline, cancel, &state))
    };

    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        cancel.store(true, Ordering::Relaxed);
        clear_pending(&cancel);
        return Err(format!("could not open the browser: {e}"));
    }

    let waited = waiter.await;
    clear_pending(&cancel);
    let callback = waited.map_err(|e| format!("sign-in listener stopped: {e}"))??;
    if let Some(error) = callback.error {
        return Err(format!("ChatGPT declined the sign-in: {error}"));
    }
    let code = callback.code.ok_or("the sign-in returned no authorization code")?;

    let response = post_form(&[
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", &redirect_uri(port)),
        ("client_id", CLIENT_ID),
        ("code_verifier", &verifier),
    ])
    .await
    .map_err(|refusal| refusal.detail)?;
    let session = session_from(response, None)?;
    let session = off_runtime(move || store(&session).map(|()| session)).await?;

    // The user is looking at a browser tab; bring them back.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    Ok(session.status())
}

/// Abandon the sign-in waiting on the port, if any. The pending
/// `chatgpt_login` resolves with `"cancelled"` and the port is released. A
/// sign-in that already finished is untouched — that is `chatgpt_logout`.
#[tauri::command]
pub fn chatgpt_login_cancel() {
    cancel_pending();
}

/// The headers for one request: a live access token and the account id.
/// Refreshes first when the token is within `REFRESH_SKEW_SECS` of expiry. `None`
/// when there is no sign-in; `Err("revoked")` when there was one and ChatGPT
/// no longer honours it — the web app answers both by offering the button.
#[tauri::command]
pub async fn chatgpt_credential() -> Result<Option<Credential>, String> {
    let Some(session) = off_runtime(load).await? else {
        return Ok(None);
    };
    let session = if session.needs_refresh() {
        let _refreshing = REFRESH_LOCK.lock().await;
        // Whoever held the lock before us may have refreshed already, or found
        // the sign-in dead and cleared it: read again rather than spend the
        // refresh token this call loaded before it waited.
        match off_runtime(load).await? {
            Some(current) if current.needs_refresh() => refresh(current).await?,
            Some(current) => current,
            None => return Ok(None),
        }
    } else {
        session
    };
    Ok(Some(Credential {
        access_token: session.access_token,
        account_id: session.account_id,
    }))
}

/// Sign out: forget the sign-in here, then tell OpenAI the refresh token is
/// finished with.
///
/// The keychain is cleared first and the revocation is best effort, because
/// sign-out has to work offline and the user is waiting on it: a token OpenAI
/// never heard about simply lapses, and nothing on this machine holds it any
/// more. Without the revocation, a refresh token copied off the machine before
/// sign-out would keep minting access tokens on the user's plan for up to its
/// thirty days. Holds `REFRESH_LOCK`, so a refresh in flight cannot store a
/// fresh bundle after the clear and leave the user signed in.
#[tauri::command]
pub async fn chatgpt_logout() -> Result<(), String> {
    let _refreshing = REFRESH_LOCK.lock().await;
    let session = off_runtime(load).await.ok().flatten();
    off_runtime(clear).await?;
    if let Some(session) = session {
        if let Err(e) = revoke(&session.refresh_token).await {
            eprintln!("duct: sign-out could not revoke the ChatGPT refresh token: {e}");
        }
    }
    Ok(())
}

/// The revocation request, shaped as the Codex CLI sends it for this client.
fn revoke_body(refresh_token: &str) -> serde_json::Value {
    serde_json::json!({
        "token": refresh_token,
        "token_type_hint": "refresh_token",
        "client_id": CLIENT_ID,
    })
}

async fn revoke(refresh_token: &str) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(REVOKE_TIMEOUT)
        .build()
        .map_err(|e| e.to_string())?;
    let response = client
        .post(REVOKE_URL)
        .json(&revoke_body(refresh_token))
        .send()
        .await
        .map_err(|e| format!("could not reach auth.openai.com: {e}"))?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = response.text().await.unwrap_or_default();
    Err(read_refusal(status.as_u16(), &body).detail)
}


#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::thread;

    /// Port 0: the OS picks a free port as it binds, and no test opens 1455 or
    /// 1457.
    ///
    /// They all did once, one at a time behind a mutex. A mutex is nothing to
    /// another process, and the two ports are the same two on the whole
    /// machine: a second copy of this test binary (another checkout, another
    /// agent), a Codex CLI login, a Duct with a sign-in open. Whichever held
    /// one, the test that wanted it failed. With both held `bind_listener`
    /// sends the holder `/cancel`, so two runs at once ended each other's
    /// waits, and a run would end a real sign-in the same way.
    ///
    /// A port the OS hands out is one test's alone, and it is bound in the same
    /// call that picks it, so nothing can take it in between. That the shell
    /// itself listens on the registered pair, which these tests used to show
    /// by opening it, is `the_shell_listens_on_the_ports_openai_registered`.
    const ANY_PORT: u16 = 0;

    /// Something that is not a sign-in, holding a port: the holder, the port.
    fn squatter() -> (TcpListener, u16) {
        let listener = TcpListener::bind((LISTEN_HOST, ANY_PORT)).expect("the OS has a port to give");
        let port = listener.local_addr().expect("a bound listener has an address").port();
        (listener, port)
    }

    /// Whether `port` can be had again, by a taker as patient as the real ones.
    ///
    /// Not one bare `bind`: a port can outlive its listener by a moment. A
    /// child process holds a copy of every socket its parent had open until it
    /// has started its own program, and other tests in this binary start
    /// children on other threads. The bare bind failed in CI on 2026-12-27,
    /// and locally in one run of 200 beside those tests and none of 400
    /// without them. Nothing that wants the port takes it that way: the next
    /// sign-in here polls for `PORT_HANDOVER`, and the Codex CLI retries for
    /// two seconds after its `/cancel`.
    fn let_go(port: u16) -> bool {
        try_bind(port, PORT_HANDOVER).is_ok()
    }

    /// Longer than `ACCEPT_POLL`, so the listener has accepted the connection
    /// and is already reading when the next piece of a request is sent.
    const BETWEEN_WRITES: Duration = Duration::from_millis(150);

    /// Send a request in the pieces given, one write each, and read the answer.
    ///
    /// One piece is one `write_all`, never `write!` onto the socket: that makes
    /// a write per format argument, so "GET " could leave before the target
    /// did, which is how these tests came to fail in CI on a commit that only
    /// touched docs. The test that wants a split request asks for one here.
    fn exchange(port: u16, pieces: &[&str]) -> String {
        let mut stream = TcpStream::connect((LISTEN_HOST, port)).expect("listener up");
        for (i, piece) in pieces.iter().enumerate() {
            if i > 0 {
                thread::sleep(BETWEEN_WRITES);
            }
            stream.write_all(piece.as_bytes()).unwrap();
        }
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        answer
    }

    fn request(port: u16, target: &str) -> String {
        exchange(port, &[&format!("GET {target} HTTP/1.1\r\nHost: localhost\r\n\r\n")])
    }

    fn get(port: u16, query: &str) -> String {
        request(port, &format!("{REDIRECT_PATH}?{query}"))
    }

    /// A sign-in waiting on its own thread, the way `chatgpt_login` runs one.
    ///
    /// Dropping it ends the wait and joins the thread: a failed assertion
    /// unwinds through here, and without this the thread waited out the rest
    /// of `LOGIN_TIMEOUT` on its port.
    struct Waiter {
        port: u16,
        cancel: Arc<AtomicBool>,
        thread: Option<thread::JoinHandle<Result<Callback, String>>>,
    }

    impl Waiter {
        fn start(expected_state: &'static str) -> Self {
            let ports = Ports { first: ANY_PORT, fallback: ANY_PORT };
            let (listener, port) = bind_listener(ports).expect("the OS has a port to give");
            let cancel = Arc::new(AtomicBool::new(false));
            let thread = {
                let cancel = cancel.clone();
                thread::spawn(move || {
                    wait_for_callback(listener, Instant::now() + LOGIN_TIMEOUT, cancel, expected_state)
                })
            };
            Self { port, cancel, thread: Some(thread) }
        }

        /// What the wait ended with, once it has ended.
        fn outcome(mut self) -> Result<Callback, String> {
            self.thread.take().expect("joined once").join().expect("the listener thread did not panic")
        }
    }

    impl Drop for Waiter {
        fn drop(&mut self) {
            self.cancel.store(true, Ordering::Relaxed);
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    #[test]
    fn the_shell_listens_on_the_ports_openai_registered() {
        // Not ours to choose: OpenAI's client accepts these two redirects and
        // no other, so a sign-in on any other port never comes back.
        // `REGISTERED` is the one pair `chatgpt_login` binds.
        assert_eq!(REGISTERED, Ports { first: 1455, fallback: 1457 });
        assert_eq!(redirect_uri(REGISTERED.first), "http://localhost:1455/auth/callback");
        assert_eq!(redirect_uri(REGISTERED.fallback), "http://localhost:1457/auth/callback");
    }

    #[test]
    fn a_held_port_falls_back_to_the_other_of_the_pair() {
        // Something that is not a login server sits on the first port and will
        // not leave.
        let (_squatter, held) = squatter();
        let began = Instant::now();
        let (_listener, port) =
            bind_listener(Ports { first: held, fallback: ANY_PORT }).expect("the fallback port is free");
        assert_ne!(port, held);
        // Second choice, not first: the held port had its handover wait before
        // the fallback was taken.
        assert!(began.elapsed() >= PORT_HANDOVER);
        // The port it reports is the one the redirect will name, so a browser
        // sent there must find it open.
        assert!(TcpStream::connect((LISTEN_HOST, port)).is_ok());
    }

    #[test]
    fn another_login_asking_for_the_port_ends_the_wait() {
        let waiter = Waiter::start("s");
        let port = waiter.port;
        assert!(request(port, CANCEL_PATH).contains("cancelled"));
        assert_eq!(waiter.outcome().unwrap_err(), CANCELLED);
        // And the port is free for whoever asked.
        assert!(let_go(port));
    }

    #[test]
    fn revocation_names_the_refresh_token_and_the_client() {
        let body = revoke_body("rt_123");
        assert_eq!(body["token"], "rt_123");
        assert_eq!(body["token_type_hint"], "refresh_token");
        assert_eq!(body["client_id"], CLIENT_ID);
    }

    #[test]
    fn a_spent_refresh_token_is_permanent_in_either_error_shape() {
        // The API shape, verbatim from the Codex CLI's tests.
        let reused = r#"{"error":{"message":"Your refresh token has already been used to generate a new access token. Please try signing in again.","type":"invalid_request_error","param":null,"code":"refresh_token_reused"}}"#;
        let refusal = read_refusal(401, reused);
        assert!(refusal.permanent);
        assert!(refusal.detail.contains("already been used"));
        // The OAuth shape, and the API shape on a 400.
        assert!(read_refusal(400, r#"{"error":"invalid_grant","error_description":"bad"}"#).permanent);
        assert!(read_refusal(400, r#"{"error":{"code":"refresh_token_expired"}}"#).permanent);
        assert!(read_refusal(400, r#"{"code":"refresh_token_invalidated"}"#).permanent);
        // Any 401 is about the token, whatever the body.
        assert!(read_refusal(401, "not json").permanent);
    }

    #[test]
    fn an_outage_is_not_a_sign_out() {
        assert!(!read_refusal(500, "").permanent);
        assert!(!read_refusal(503, r#"{"error":"temporarily_unavailable"}"#).permanent);
        assert!(!read_refusal(429, r#"{"error":{"code":"rate_limit_exceeded","message":"slow down"}}"#).permanent);
    }

    #[test]
    fn cancel_ends_the_wait_and_frees_the_port() {
        let waiter = Waiter::start("s");
        let port = waiter.port;
        waiter.cancel.store(true, Ordering::Relaxed);
        assert_eq!(waiter.outcome().unwrap_err(), CANCELLED);
        // The next sign-in must be able to take that port, not settle for the
        // fallback.
        assert!(let_go(port));
    }

    #[test]
    fn a_callback_with_someone_elses_state_does_not_end_the_wait() {
        let waiter = Waiter::start("ours");
        assert!(get(waiter.port, "code=stray&state=theirs").contains("Sign-in failed"));
        assert!(get(waiter.port, "code=abc&state=ours").contains("signed in"));
        let callback = waiter.outcome().expect("our callback ends the wait");
        assert_eq!(callback.code.as_deref(), Some("abc"));
        assert!(callback.error.is_none());
    }

    #[test]
    fn a_request_that_arrives_in_two_pieces_is_read_whole() {
        let waiter = Waiter::start("ours");
        // Nothing makes a browser send the request line in one segment. The
        // first read here sees "GET " and no target.
        let rest = format!("{REDIRECT_PATH}?code=abc&state=ours HTTP/1.1\r\nHost: localhost\r\n\r\n");
        assert!(exchange(waiter.port, &["GET ", &rest]).contains("signed in"));
        let callback = waiter.outcome().expect("the split callback ends the wait");
        assert_eq!(callback.code.as_deref(), Some("abc"));
    }

    #[test]
    fn a_request_that_cannot_be_parsed_is_answered_and_the_wait_goes_on() {
        let waiter = Waiter::start("ours");
        // Unanswered, this connection was dropped: reset when bytes were still
        // arriving, and an empty reply otherwise.
        assert!(exchange(waiter.port, &["nonsense\r\n\r\n"]).starts_with("HTTP/1.1 400 "));
        assert!(get(waiter.port, "code=abc&state=ours").contains("signed in"));
        assert!(waiter.outcome().is_ok());
    }
}
