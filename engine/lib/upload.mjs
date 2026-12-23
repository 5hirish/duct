// Sending a finished video out: one PUT of one file to one address.
//
// This is the second place the helper reaches the network, and the only one whose address comes from a
// request. The page gets that address from a scheduler (a ticket: where to PUT the file, and which
// headers go with it), so a page that was lying could name any address at all. What holds whatever it
// names:
//
//   - https, on the usual port, to a name that resolves to public addresses only. Each address is looked
//     at before the connection is made and the connection goes to the address that was looked at, so a
//     name cannot answer "public" to the check and "127.0.0.1" to the socket.
//   - one PUT, with the file's real length. A redirect is an error, never followed: the next address
//     would be one nobody checked.
//   - the headers a storage service asks for on an upload (the content type, and its own `x-amz-`,
//     `x-goog-` or `x-ms-` ones) and no others. Never a cookie, never an authorization: the address
//     itself is the permission, and the helper holds no credential to add.
//   - what comes back is a status. The body is a stranger's text and is read to nowhere.
//
// Behind a proxy the file goes through the proxy's CONNECT tunnel, and the first line above changes. The
// proxy is read from the environment the way Bun's own `fetch` reads it (`https_proxy`, else `all_proxy`,
// unless `no_proxy` names the host), so `upload` leaves by the same door as `transcribe`. The proxy looks
// the name up again itself, so the connection can no longer be held to the address that was checked. Two
// things stand in for that hold:
//
//   - the name is still looked up here first and refused if any address is private, so a name this
//     machine knows as an office server is refused whichever way the file would leave. A machine that
//     cannot look the name up at all answers `offline`, even when the proxy could have found it.
//   - TLS runs end to end inside the tunnel, with the real name for SNI and for the certificate check. A
//     proxy, or a name that answers differently at the proxy, cannot stand in for the host without a
//     certificate for that name; whatever the proxy reaches gets a TLS greeting and nothing else.
//
// A proxy address may carry a name and a password. They go to the proxy on the CONNECT and nowhere else:
// never into an event, a log line or an error. An http:// proxy (the usual way one is written) sees
// them and the CONNECT line in the clear, the same as for every other program on the machine that uses
// it; the file, the address's path and its signature are inside the TLS.
//
// The scheduler's address is one presigned PUT (Zernio's and PostBridge's both), and a PUT that stops
// partway leaves nothing there to resume. So a dropped connection or a 5xx sends the whole file again,
// up to three tries in all. A 4xx is the service's answer, not a bad moment, and is not tried again.
//
// Which file may go is the helper's own question (`upload` in helper.mjs): a video inside the attached
// folder. Whether this folder may send to this address at all is the shell's, asked of the person.
import { createReadStream, statSync } from "node:fs";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";
import { PlanError } from "./guard.mjs";

export const UPLOAD_EXT = [".mp4", ".mov"];
const MAX_URL = 4096;
const MAX_HEADERS = 8;
const HEADER_NAME = /^(content-type|x-(amz|goog|ms)-[a-z0-9-]{1,64})$/;
const HEADER_VALUE = /^[\x20-\x7e]{1,512}$/;
/** A connection that has moved nothing for this long is not coming back. */
const IDLE_MS = 120_000;
const PROGRESS_EVERY_MS = 500;
/** Tries in all, and the wait before the second; each wait after it is longer by the same. */
const TRIES = 3;
const BACKOFF_MS = 2_000;
/** A proxy's answer to CONNECT is a status line and a few headers. Anything longer is not one. */
const MAX_PROXY_ANSWER = 16 * 1024;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The address a ticket names, held to https on 443 at a real host name. */
export function guardUploadUrl(value) {
  if (typeof value !== "string" || !value || value.length > MAX_URL) throw new PlanError("url", "must be an https address", "bad_plan");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new PlanError("url", "must be an https address", "bad_plan");
  }
  if (url.protocol !== "https:") throw new PlanError("url", "must be an https address", "bad_plan");
  if (url.username || url.password) throw new PlanError("url", "must not carry a name or a password", "bad_plan");
  if (url.port && url.port !== "443") throw new PlanError("url", "must use the usual https port", "bad_plan");
  const host = url.hostname.toLowerCase();
  // A bare word, an address written as numbers and the names a machine gives itself are never a
  // storage service. Letters, digits, dots and hyphens are all a storage host is written in, and all
  // that may go on a proxy's CONNECT line.
  if (net.isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".") || !/^[a-z0-9.-]+$/.test(host) || /(^|\.)(localhost|local|internal|lan|home|test|invalid)$/.test(host)) {
    throw new PlanError("url", "must name a public host", "bad_plan");
  }
  return url;
}

/** The headers a ticket asks for, lower-cased, or a refusal naming the one that is not allowed. */
export function guardUploadHeaders(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new PlanError("headers", "must be an object", "bad_plan");
  const entries = Object.entries(value);
  if (entries.length > MAX_HEADERS) throw new PlanError("headers", `at most ${MAX_HEADERS}`, "bad_plan");
  const out = {};
  for (const [key, text] of entries) {
    const name = key.toLowerCase();
    if (!HEADER_NAME.test(name)) throw new PlanError(`headers.${key}`, "is not a header an upload carries", "bad_plan");
    if (typeof text !== "string" || !HEADER_VALUE.test(text)) throw new PlanError(`headers.${key}`, "must be a short line of plain text", "bad_plan");
    out[name] = text;
  }
  return out;
}

function v4Private(address) {
  const [a, b] = address.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, where cloud metadata lives
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0)) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

/** True for an address on this machine, this network, or nowhere a public service lives. */
export function isPrivateAddress(address) {
  if (net.isIPv4(address)) return v4Private(address);
  if (!net.isIPv6(address)) return true;
  const text = address.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (mapped) return v4Private(mapped[1]);
  // Unspecified and loopback, unique-local (fc00::/7), link-local (fe80::/10), multicast, and the
  // translation prefixes that wrap an IPv4 address this check has not seen.
  return text === "::" || text === "::1" || /^f[cd]/.test(text) || /^fe[89ab]/.test(text) || text.startsWith("ff") || text.startsWith("64:ff9b:") || text.startsWith("::ffff:");
}

/** A failure the next try may not meet: the line dropped, or the far end had a bad moment. */
const transient = (message) => Object.assign(new PlanError("upload", message, "offline"), { transient: true });

/** Every address the name has, refused if any one is private: the socket may pick any of them. */
async function publicAddress(host, lookup) {
  let found;
  try {
    found = await lookup(host, { all: true });
  } catch {
    throw transient("could not find the upload address");
  }
  if (!found.length) throw transient("could not find the upload address");
  if (found.some((entry) => isPrivateAddress(entry.address))) throw new PlanError("url", "must name a public host", "bad_plan");
  return found[0];
}

/** Whether a `no_proxy` list names `host`: `*`, the host itself or a domain above it, on any port or on 443. */
function bypasses(host, list) {
  const name = host.replace(/\.$/, "");
  for (const item of list.toLowerCase().split(/[\s,]+/)) {
    const [, domain, port] = /^(.*?)(?::(\d+))?$/.exec(item);
    if (!domain || (port && port !== "443")) continue;
    if (domain === "*") return true;
    const bare = domain.replace(/^\*?\./, "");
    if (name === bare || name.endsWith(`.${bare}`)) return true;
  }
  return false;
}

/**
 * The proxy an upload to `host` goes through, or null to connect straight. Lower case before upper, and
 * a value that is not an http:// or https:// proxy (a SOCKS one) is passed over, as `fetch` passes it.
 */
export function proxyFor(host, env = process.env) {
  const read = (name) => (env[name] || env[name.toUpperCase()] || "").trim();
  const value = read("https_proxy") || read("all_proxy");
  if (!value || bypasses(host, read("no_proxy"))) return null;
  let proxy;
  try {
    proxy = new URL(value.includes("://") ? value : `http://${value}`);
  } catch {
    // Not a word of why: the parser's message repeats the value, and the value may hold a password.
    return null;
  }
  return proxy.protocol === "http:" || proxy.protocol === "https:" ? proxy : null;
}

/** The proxy said no. A 5xx is the proxy failing to reach the host, which may pass; anything else is its rule. */
function refusedByProxy(status) {
  const message = status ? `the proxy would not open a way to the upload address (${status})` : "the proxy did not answer as a proxy";
  return Object.assign(new PlanError("upload", message, "offline"), { transient: status >= 500 });
}

function proxyAuthorization(proxy) {
  if (!proxy.username && !proxy.password) return [];
  const plain = (text) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  return [`Proxy-Authorization: Basic ${Buffer.from(`${plain(proxy.username)}:${plain(proxy.password)}`).toString("base64")}`];
}

/** A connection to the proxy itself: plain for an http:// one, TLS to the proxy's own name for https://. */
function openProxy(proxy) {
  const host = proxy.hostname.replace(/^\[|\]$/g, "");
  const secure = proxy.protocol === "https:";
  const port = Number(proxy.port) || (secure ? 443 : 80);
  return new Promise((resolve, reject) => {
    const socket = secure ? tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }) }) : net.connect({ host, port });
    const fail = () => reject(transient("could not reach the proxy"));
    // Once the connection is up, an error is heard as its close by whoever is using it by then.
    socket.on("error", () => socket.destroy());
    socket.once("close", fail);
    socket.setTimeout(IDLE_MS, () => socket.destroy());
    socket.once(secure ? "secureConnect" : "connect", () => {
      socket.off("close", fail);
      resolve(socket);
    });
  });
}

/** Ask the proxy for a tunnel to `host` on 443. Its answer is read for the status and nothing else. */
function askForTunnel(socket, proxy, host) {
  return new Promise((resolve, reject) => {
    let head = Buffer.alloc(0);
    const settle = (fn, value) => {
      socket.off("data", onData);
      socket.off("close", onClose);
      fn(value);
    };
    const onClose = () => settle(reject, transient("the proxy closed the connection"));
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length > MAX_PROXY_ANSWER) settle(reject, refusedByProxy(0));
        return;
      }
      const status = Number(/^HTTP\/1\.[01] (\d{3})\b/.exec(head.toString("latin1", 0, end))?.[1] ?? 0);
      if (status < 200 || status >= 300) settle(reject, refusedByProxy(status));
      // Nothing comes through a tunnel before this side's TLS greeting, so bytes after the answer mean
      // this is not one.
      else if (end + 4 !== head.length) settle(reject, refusedByProxy(0));
      else settle(resolve, socket);
    };
    socket.on("data", onData);
    socket.once("close", onClose);
    socket.write([`CONNECT ${host}:443 HTTP/1.1`, `Host: ${host}:443`, ...proxyAuthorization(proxy), "", ""].join("\r\n"));
  });
}

/**
 * TLS to `servername` inside the tunnel, checked against that name with the machine's own trust, plus
 * `NODE_EXTRA_CA_CERTS`, which the shell passes on for an office proxy that reads TLS with its own
 * certificate authority.
 */
function startTls({ socket, servername }) {
  return new Promise((resolve, reject) => {
    const secured = tls.connect({ socket, servername });
    const fail = () => reject(transient("could not reach the upload address"));
    secured.on("error", () => secured.destroy());
    // A tunnel that closes during the handshake is not always an error, only a close.
    secured.once("close", fail);
    secured.once("secureConnect", () => {
      secured.off("close", fail);
      resolve(secured);
    });
  });
}

async function tunnel({ proxy, host, connect, secure }) {
  const socket = await connect(proxy);
  try {
    await askForTunnel(socket, proxy, host);
    const secured = await secure({ socket, servername: host });
    // Closing the TLS does not always close the connection to the proxy beneath it, and an open socket
    // keeps the helper from exiting.
    secured.once("close", () => socket.destroy());
    return secured;
  } catch (err) {
    socket.destroy();
    throw err;
  }
}

/**
 * PUT `file` to `url`, again from the first byte when the connection drops or the address has a bad
 * moment (a 5xx), up to `TRIES` in all. Resolves to `{ bytes, status }` on a 2xx, rejects with a
 * `PlanError` otherwise: `offline` (no route, a dropped connection, a stall, a proxy that said no),
 * `upload_refused` (the address said no, with its status) or `bad_plan` (a redirect, a private address).
 *
 * Past `emit`, each is something a test swaps: the connection, the name lookup, the environment a proxy
 * is read from, the connection to the proxy, the TLS inside its tunnel, and the wait between tries.
 */
export async function putFile({ file, url, headers, emit, request = https.request, lookup = dns.promises.lookup, env = process.env, connect = openProxy, secure = startTls, pause = sleep }) {
  const total = statSync(file).size;
  if (total < 1) throw new PlanError("path", "is an empty file", "bad_plan");
  const proxy = proxyFor(url.hostname, env);
  for (let attempt = 1; ; attempt++) {
    try {
      return await putOnce({ file, total, url, headers, emit, proxy, request, lookup, connect, secure });
    } catch (err) {
      if (!err?.transient || attempt >= TRIES) throw err;
      // The bar goes back to the start with the file, rather than sitting where the last try stopped.
      emit({ event: "log", message: `${err.message}; sending the file again from the start (try ${attempt + 1} of ${TRIES})` });
      emit({ event: "progress", stage: "upload", done: 0, total });
      await pause(BACKOFF_MS * attempt);
    }
  }
}

async function putOnce({ file, total, url, headers, emit, proxy, request, lookup, connect, secure }) {
  const host = url.hostname;
  const pinned = await publicAddress(host, lookup);
  const tunnelled = proxy ? await tunnel({ proxy, host, connect, secure }) : null;
  return await new Promise((resolve, reject) => {
    let sent = 0;
    let told = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      source.destroy();
      tunnelled?.destroy();
      fn(value);
    };
    const req = request(
      {
        method: "PUT",
        host,
        port: 443,
        path: `${url.pathname}${url.search}`,
        // Written here rather than left to the client: a presigned address signs the host, and a client
        // handed a ready-made connection writes the port into it.
        headers: { ...headers, host, "content-length": total },
        ...(tunnelled
          ? { createConnection: () => tunnelled }
          : {
              servername: host,
              // The address that was checked, whatever the name says a moment later.
              lookup: (_host, options, callback) => (options?.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family)),
            }),
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) finish(resolve, { bytes: total, status });
          else if (status >= 300 && status < 400) finish(reject, new PlanError("url", "the upload address answered with a redirect", "bad_plan"));
          // A 5xx is the service having a bad moment, which may pass; a 4xx is its answer and will not.
          else finish(reject, Object.assign(new PlanError("upload", `the upload address answered ${status}`, "upload_refused"), { status, transient: status >= 500 }));
        });
        res.on("error", () => finish(reject, transient("the connection dropped")));
      },
    );
    req.setTimeout(IDLE_MS, () => req.destroy(new Error("stalled")));
    req.on("error", () => finish(reject, transient("could not reach the upload address")));
    const source = createReadStream(file, { highWaterMark: 1 << 20 });
    source.on("data", (chunk) => {
      sent += chunk.length;
      const now = Date.now();
      if (now - told >= PROGRESS_EVERY_MS || sent === total) {
        told = now;
        emit({ event: "progress", stage: "upload", done: sent, total });
      }
    });
    source.on("error", () => {
      req.destroy();
      finish(reject, new PlanError("path", "could not read the file", "unreadable"));
    });
    source.pipe(req);
  });
}
