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
// Which file may go is the helper's own question (`upload` in helper.mjs): a video inside the attached
// folder. Whether this folder may send to this address at all is the shell's, asked of the person.
import { createReadStream, statSync } from "node:fs";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import { PlanError } from "./guard.mjs";

export const UPLOAD_EXT = [".mp4", ".mov"];
const MAX_URL = 4096;
const MAX_HEADERS = 8;
const HEADER_NAME = /^(content-type|x-(amz|goog|ms)-[a-z0-9-]{1,64})$/;
const HEADER_VALUE = /^[\x20-\x7e]{1,512}$/;
/** A connection that has moved nothing for this long is not coming back. */
const IDLE_MS = 120_000;
const PROGRESS_EVERY_MS = 500;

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
  // storage service.
  if (net.isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".") || /(^|\.)(localhost|local|internal|lan|home|test|invalid)$/.test(host)) {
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

/** Every address the name has, refused if any one is private: the socket may pick any of them. */
async function publicAddress(host, lookup) {
  let found;
  try {
    found = await lookup(host, { all: true });
  } catch {
    throw new PlanError("upload", "could not find the upload address", "offline");
  }
  if (!found.length) throw new PlanError("upload", "could not find the upload address", "offline");
  if (found.some((entry) => isPrivateAddress(entry.address))) throw new PlanError("url", "must name a public host", "bad_plan");
  return found[0];
}

/**
 * PUT `file` to `url`. Resolves to `{ bytes, status }` on a 2xx, rejects with a `PlanError` otherwise:
 * `offline` (no route, a dropped connection, a stall), `upload_refused` (the address said no, with its
 * status) or `bad_plan` (a redirect, a private address).
 *
 * `request` and `lookup` are the two things a test swaps: the connection and the name lookup.
 */
export async function putFile({ file, url, headers, emit, request = https.request, lookup = dns.promises.lookup }) {
  const total = statSync(file).size;
  if (total < 1) throw new PlanError("path", "is an empty file", "bad_plan");
  const pinned = await publicAddress(url.hostname, lookup);
  return await new Promise((resolve, reject) => {
    let sent = 0;
    let told = 0;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      source.destroy();
      fn(value);
    };
    const req = request(
      {
        method: "PUT",
        host: url.hostname,
        servername: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        headers: { ...headers, "content-length": total },
        // The address that was checked, whatever the name says a moment later.
        lookup: (_host, options, callback) => (options?.all ? callback(null, [pinned]) : callback(null, pinned.address, pinned.family)),
      },
      (res) => {
        res.resume();
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status >= 200 && status < 300) finish(resolve, { bytes: total, status });
          else if (status >= 300 && status < 400) finish(reject, new PlanError("url", "the upload address answered with a redirect", "bad_plan"));
          else finish(reject, Object.assign(new PlanError("upload", `the upload address answered ${status}`, "upload_refused"), { status }));
        });
        res.on("error", () => finish(reject, new PlanError("upload", "the connection dropped", "offline")));
      },
    );
    req.setTimeout(IDLE_MS, () => req.destroy(new Error("stalled")));
    req.on("error", () => finish(reject, new PlanError("upload", "could not reach the upload address", "offline")));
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
