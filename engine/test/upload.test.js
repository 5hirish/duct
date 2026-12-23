import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasFfmpeg } from "../lib/ffmpeg.mjs";
import { guardUploadHeaders, guardUploadUrl, isPrivateAddress, proxyFor } from "../lib/upload.mjs";
import { JOBS, runJob } from "../helper.mjs";

// The helper answers `no_ffmpeg` to every job on a machine without one, so the job tests need it
// there even though an upload starts no ffmpeg. `make check-engine` fails without it.
const ffmpeg = hasFfmpeg();
const PUBLIC = { address: "93.184.216.34", family: 4 };
const HOST = "bucket.storage.example.com";
const URL_OK = `https://${HOST}/media/episode-5.mp4?X-Amz-Signature=abc&X-Amz-Expires=3600`;
const VIDEO = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
const OPEN = "HTTP/1.1 200 Connection established\r\n\r\n";

let root;
let outside;
let server;
let seen;
let arrived;
let answer;

beforeAll(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "upload-root-")));
  outside = realpathSync(mkdtempSync(path.join(tmpdir(), "upload-out-")));
  mkdirSync(path.join(root, "out"));
  writeFileSync(path.join(root, "out", "episode-5.mp4"), VIDEO);
  writeFileSync(path.join(root, "notes.txt"), "the plan for episode six");
  writeFileSync(path.join(outside, "private.mp4"), "someone else's video");
  symlinkSync(path.join(outside, "private.mp4"), path.join(root, "out", "linked.mp4"));
  // `answer` is one answer for every request, or a list taken one per request. `{ drop: true }` is a
  // line that goes dead partway through the file.
  server = http.createServer((req, res) => {
    arrived += 1;
    const now = Array.isArray(answer) ? answer.shift() : answer;
    if (now.drop) {
      req.once("data", () => req.socket.destroy());
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(now.status, now.headers ?? {});
      res.end(now.body ?? "");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  server?.close();
  for (const d of [root, outside]) if (d) rmSync(d, { recursive: true, force: true });
});

/**
 * What a test swaps. The lookup says what the name resolves to; the connection records what the helper
 * asked for and then goes to the local server, in the clear, in place of the real host. A connection
 * handed over from a proxy's tunnel is used as it is, and the TLS inside the tunnel is skipped the same
 * way, keeping the name it would have checked. `direct: false` is a network whose only way out is the
 * proxy. The environment is always the test's own: the one this runs in may name a real proxy.
 */
function transport({ resolves = [PUBLIC], env = {}, direct = true } = {}) {
  const asked = [];
  const secured = [];
  const paused = [];
  return {
    asked,
    secured,
    paused,
    env,
    lookup: async () => resolves,
    pause: async (ms) => {
      paused.push(ms);
    },
    secure: async ({ socket, servername }) => {
      secured.push(servername);
      return socket;
    },
    request: (options, onResponse) => {
      asked.push(options);
      const port = options.createConnection || direct ? server.address().port : 1;
      return http.request({ ...options, host: "127.0.0.1", port, lookup: undefined, servername: undefined }, onResponse);
    },
  };
}

/**
 * A CONNECT proxy on this machine. It writes down each request it is sent and answers in turn from
 * `answers` (the last one again once the list runs out); a 200 opens a tunnel to the port `to` gives.
 * Given a `certificate`, it is an https:// proxy that speaks TLS itself.
 */
async function fakeProxy({ answers = [OPEN], to = () => server.address().port, certificate = null } = {}) {
  const heard = [];
  const sockets = new Set();
  const onClient = (client) => {
    sockets.add(client);
    client.on("error", () => {});
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      client.off("data", onData);
      client.pause();
      heard.push(head.subarray(0, end).toString("latin1"));
      const reply = answers.length > 1 ? answers.shift() : answers[0];
      if (!reply.startsWith("HTTP/1.1 200")) return void client.end(reply);
      const upstream = net.connect(to(), "127.0.0.1", () => {
        client.write(reply);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      sockets.add(upstream);
      upstream.on("error", () => client.destroy());
    };
    client.on("data", onData);
  };
  const proxy = certificate ? tls.createServer(certificate, onClient) : net.createServer(onClient);
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  const port = proxy.address().port;
  return {
    heard,
    url: `${certificate ? "https" : "http"}://127.0.0.1:${port}`,
    port,
    close: () => {
      for (const s of sockets) s.destroy();
      proxy.close();
    },
  };
}

async function upload(request, wires = transport()) {
  seen = [];
  arrived = 0;
  const events = [];
  const code = await runJob(["upload", "--root", root], JSON.stringify(request), (e) => events.push(e), wires);
  const last = events.at(-1);
  return { code, events, result: last?.result, error: last?.event === "error" ? last : null, wires };
}
test("upload is one of the helper's jobs", () => {
  expect(JOBS).toContain("upload");
});

test.if(ffmpeg)("a finished video goes out as one PUT with its real length, and only a count comes back", async () => {
  answer = { status: 200, body: "<PutObjectResult>the storage service's own words</PutObjectResult>" };
  const { code, result, events, wires } = await upload({ path: "out/episode-5.mp4", url: URL_OK, headers: { "Content-Type": "video/mp4" } });

  expect(code).toBe(0);
  expect(result).toEqual({ path: "out/episode-5.mp4", bytes: VIDEO.length, host: "bucket.storage.example.com" });
  expect(JSON.stringify(events)).not.toContain("PutObjectResult");
  expect(seen).toHaveLength(1);
  expect(seen[0].method).toBe("PUT");
  expect(seen[0].url).toBe("/media/episode-5.mp4?X-Amz-Signature=abc&X-Amz-Expires=3600");
  expect(seen[0].headers["content-length"]).toBe(String(VIDEO.length));
  expect(seen[0].headers["content-type"]).toBe("video/mp4");
  expect(seen[0].headers.authorization).toBeUndefined();
  expect(seen[0].headers.cookie).toBeUndefined();
  // A presigned address signs the host, so it goes exactly as the address names it, without a port.
  expect(seen[0].headers.host).toBe(HOST);
  expect(seen[0].body.equals(VIDEO)).toBe(true);

  const progress = events.filter((e) => e.event === "progress");
  expect(progress.at(-1)).toEqual({ event: "progress", stage: "upload", done: VIDEO.length, total: VIDEO.length });

  // The connection goes to the address that was checked, whatever the name answers next.
  const [asked] = wires.asked;
  expect(asked.host).toBe("bucket.storage.example.com");
  expect(asked.port).toBe(443);
  const pinned = await new Promise((done) => asked.lookup("anything.example.com", {}, (_e, address, family) => done({ address, family })));
  expect(pinned).toEqual(PUBLIC);
});

test.if(ffmpeg)("a name that resolves to this machine or this network is refused before anything is sent", async () => {
  for (const address of ["127.0.0.1", "10.0.0.8", "169.254.169.254", "192.168.1.20", "::1", "fd00::1"]) {
    // One public address beside it changes nothing: the socket may pick either.
    const wires = transport({ resolves: [PUBLIC, { address, family: address.includes(":") ? 6 : 4 }] });
    const { code, error } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(code).toBe(1);
    expect(error).toMatchObject({ code: "bad_plan", where: "url" });
    expect(wires.asked).toHaveLength(0);
    expect(seen).toHaveLength(0);
  }
});

test.if(ffmpeg)("a redirect is an error and is not followed", async () => {
  answer = { status: 302, headers: { location: "https://elsewhere.example.com/take" } };
  const { code, error } = await upload({ path: "out/episode-5.mp4", url: URL_OK });
  expect(code).toBe(1);
  expect(error).toMatchObject({ code: "bad_plan", where: "url" });
  expect(seen).toHaveLength(1);
});

test.if(ffmpeg)("a no from the address is a code and a status, never its words, and is not asked again", async () => {
  answer = { status: 403, body: "<Error><Code>SignatureDoesNotMatch</Code></Error>" };
  const { code, error, events, wires } = await upload({ path: "out/episode-5.mp4", url: URL_OK });
  expect(code).toBe(1);
  expect(error).toMatchObject({ code: "upload_refused", where: "upload" });
  expect(error.message).toContain("403");
  expect(JSON.stringify(events)).not.toContain("SignatureDoesNotMatch");
  // A 4xx is the service's answer: the same PUT would get it again.
  expect(arrived).toBe(1);
  expect(wires.paused).toEqual([]);
  expect(events.filter((e) => e.event === "log")).toEqual([]);
});

test.if(ffmpeg)("no route to the address is offline", async () => {
  const wires = transport();
  wires.request = (options, onResponse) => http.request({ ...options, host: "127.0.0.1", port: 1, lookup: undefined }, onResponse);
  const { code, error } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
  expect(code).toBe(1);
  expect(error).toMatchObject({ code: "offline" });

  const lost = transport();
  lost.lookup = async () => {
    throw new Error("ENOTFOUND");
  };
  expect((await upload({ path: "out/episode-5.mp4", url: URL_OK }, lost)).error).toMatchObject({ code: "offline" });
});

test.if(ffmpeg)("only a video inside the folder goes: not a text file, not a link out, not a path above", async () => {
  answer = { status: 200 };
  for (const [request, code] of [
    [{ path: "notes.txt", url: URL_OK }, "bad_type"],
    [{ path: "out/linked.mp4", url: URL_OK }, "outside_folder"],
    [{ path: "../upload-out/private.mp4", url: URL_OK }, "outside_folder"],
    [{ path: "out/missing.mp4", url: URL_OK }, "not_found"],
    [{ path: "out/episode-5.mp4", url: URL_OK, method: "POST" }, "bad_plan"],
    [{ path: "out/episode-5.mp4", url: URL_OK, body: "x" }, "bad_plan"],
  ]) {
    const got = await upload(request);
    expect(got.code).toBe(1);
    expect(got.error.code).toBe(code);
    expect(seen).toHaveLength(0);
  }
});

test("the address must be https, on the usual port, at a public name", () => {
  expect(guardUploadUrl(URL_OK).hostname).toBe("bucket.storage.example.com");
  for (const url of [
    "http://bucket.storage.example.com/a.mp4",
    "https://127.0.0.1/a.mp4",
    "https://[::1]/a.mp4",
    "https://localhost/a.mp4",
    "https://printer.local/a.mp4",
    "https://intranet/a.mp4",
    "https://metadata.google.internal/a.mp4",
    "https://user:pass@bucket.storage.example.com/a.mp4",
    "https://bucket.storage.example.com:8443/a.mp4",
    "https://bucket_1.storage.example.com/a.mp4",
    "file:///etc/passwd",
    "ftp://bucket.storage.example.com/a.mp4",
    "",
    42,
    `https://bucket.storage.example.com/${"a".repeat(5000)}`,
  ]) {
    expect(() => guardUploadUrl(url)).toThrow();
  }
});

test("an upload carries the storage service's headers and no others", () => {
  expect(guardUploadHeaders(undefined)).toEqual({});
  expect(guardUploadHeaders({ "Content-Type": "video/mp4", "x-amz-acl": "private", "X-Ms-Blob-Type": "BlockBlob", "x-goog-content-length-range": "0,5368709120" })).toEqual({
    "content-type": "video/mp4",
    "x-amz-acl": "private",
    "x-ms-blob-type": "BlockBlob",
    "x-goog-content-length-range": "0,5368709120",
  });
  for (const headers of [
    { Authorization: "Bearer stolen" },
    { Cookie: "session=1" },
    { Host: "elsewhere.example.com" },
    { "Content-Length": "1" },
    { "Transfer-Encoding": "chunked" },
    { "Content-Type": "video/mp4\r\nX-Injected: 1" },
    { "Content-Type": 7 },
    ["Content-Type", "video/mp4"],
    Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`x-amz-meta-${i}`, "v"])),
  ]) {
    expect(() => guardUploadHeaders(headers)).toThrow();
  }
});

test("an address on this machine or this network is private, in either family", () => {
  for (const address of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "64:ff9b::a00:1", "not-an-address"]) {
    expect(isPrivateAddress(address)).toBe(true);
  }
  for (const address of ["93.184.216.34", "172.32.0.1", "100.63.0.1", "8.8.8.8", "2606:4700::6810:84e5", "::ffff:93.184.216.34"]) {
    expect(isPrivateAddress(address)).toBe(false);
  }
});

// ---- trying again --------------------------------------------------------------------------------

test.if(ffmpeg)("a dropped connection sends the file again from the first byte, and the bar starts over", async () => {
  answer = [{ drop: true }, { status: 200 }];
  const { code, result, events, wires } = await upload({ path: "out/episode-5.mp4", url: URL_OK });

  expect(code).toBe(0);
  expect(result.bytes).toBe(VIDEO.length);
  expect(arrived).toBe(2);
  expect(seen).toHaveLength(1);
  expect(seen[0].body.equals(VIDEO)).toBe(true);
  expect(wires.paused).toEqual([2000]);

  const log = events.filter((e) => e.event === "log");
  expect(log).toHaveLength(1);
  expect(log[0].message).toContain("try 2 of 3");
  // Progress goes back to nothing when the second try starts, and ends at the whole file.
  const progress = events.filter((e) => e.event === "progress");
  const reset = progress.findIndex((e) => e.done === 0);
  expect(reset).toBeGreaterThan(0);
  expect(events.indexOf(progress[reset])).toBeGreaterThan(events.indexOf(log[0]));
  expect(progress.at(-1)).toEqual({ event: "progress", stage: "upload", done: VIDEO.length, total: VIDEO.length });
});

test.if(ffmpeg)("a 5xx is tried again, three times in all, and then answers with its status", async () => {
  answer = { status: 503, body: "<Error><Code>SlowDown</Code></Error>" };
  const { code, error, events, wires } = await upload({ path: "out/episode-5.mp4", url: URL_OK });
  expect(code).toBe(1);
  expect(error).toMatchObject({ code: "upload_refused", where: "upload" });
  expect(error.message).toContain("503");
  expect(arrived).toBe(3);
  expect(wires.paused).toEqual([2000, 4000]);
  expect(JSON.stringify(events)).not.toContain("SlowDown");
});

// ---- behind a proxy ------------------------------------------------------------------------------

test("the proxy is read as fetch reads it", () => {
  const proxy = (env, host = HOST) => proxyFor(host, env)?.href ?? null;
  expect(proxy({})).toBeNull();
  expect(proxy({ HTTPS_PROXY: "http://proxy.office.example:3128" })).toBe("http://proxy.office.example:3128/");
  expect(proxy({ https_proxy: "http://lower.example:1", HTTPS_PROXY: "http://upper.example:2" })).toBe("http://lower.example:1/");
  expect(proxy({ ALL_PROXY: "http://all.example:3" })).toBe("http://all.example:3/");
  expect(proxy({ HTTPS_PROXY: "http://https.example:4", ALL_PROXY: "http://all.example:3" })).toBe("http://https.example:4/");
  expect(proxy({ HTTPS_PROXY: "proxy.office.example:3128" })).toBe("http://proxy.office.example:3128/");
  expect(proxy({ HTTPS_PROXY: "https://proxy.office.example" })).toBe("https://proxy.office.example/");
  // Only HTTPS_PROXY is for https addresses; a SOCKS proxy is not one this speaks, and fetch passes it over too.
  expect(proxy({ HTTP_PROXY: "http://plain.example:8080" })).toBeNull();
  expect(proxy({ HTTPS_PROXY: "socks5://proxy.office.example:1080" })).toBeNull();

  const proxied = "http://proxy.office.example:3128";
  for (const list of [HOST, `.storage.example.com`, "example.com", "*.example.com", "*", `other.example.com, ${HOST}:443`, " other.example.com  storage.example.com "]) {
    expect(proxy({ HTTPS_PROXY: proxied, NO_PROXY: list })).toBeNull();
  }
  for (const list of ["other.example.com", `${HOST}:8443`, "torage.example.com", "10.0.0.0/8"]) {
    expect(proxy({ HTTPS_PROXY: proxied, NO_PROXY: list })).toBe(`${proxied}/`);
  }
  // An empty no_proxy is unset, so NO_PROXY is read.
  expect(proxy({ HTTPS_PROXY: proxied, no_proxy: "", NO_PROXY: "example.com" })).toBeNull();
});

test.if(ffmpeg)("behind a proxy the file goes through its tunnel, with TLS to the real name inside", async () => {
  const proxy = await fakeProxy();
  try {
    answer = { status: 200 };
    const wires = transport({ env: { HTTPS_PROXY: proxy.url }, direct: false });
    const { code, result } = await upload({ path: "out/episode-5.mp4", url: URL_OK, headers: { "Content-Type": "video/mp4" } }, wires);

    expect(code).toBe(0);
    expect(result).toEqual({ path: "out/episode-5.mp4", bytes: VIDEO.length, host: HOST });
    expect(proxy.heard).toHaveLength(1);
    expect(proxy.heard[0].split("\r\n")).toEqual([`CONNECT ${HOST}:443 HTTP/1.1`, `Host: ${HOST}:443`]);
    expect(wires.secured).toEqual([HOST]);
    // The connection is the tunnel; there is no address of its own to pin.
    expect(wires.asked[0].createConnection).toBeFunction();
    expect(wires.asked[0].lookup).toBeUndefined();

    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe("PUT");
    expect(seen[0].url).toBe("/media/episode-5.mp4?X-Amz-Signature=abc&X-Amz-Expires=3600");
    expect(seen[0].headers.host).toBe(HOST);
    expect(seen[0].headers["content-type"]).toBe("video/mp4");
    expect(seen[0].body.equals(VIDEO)).toBe(true);
  } finally {
    proxy.close();
  }
});

test.if(ffmpeg)("no_proxy naming the host connects straight to the checked address", async () => {
  const proxy = await fakeProxy();
  try {
    answer = { status: 200 };
    const wires = transport({ env: { HTTPS_PROXY: proxy.url, NO_PROXY: "localhost,.storage.example.com" } });
    const { code } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(code).toBe(0);
    expect(proxy.heard).toHaveLength(0);
    expect(wires.secured).toHaveLength(0);
    const pinned = await new Promise((done) => wires.asked[0].lookup(HOST, {}, (_e, address, family) => done({ address, family })));
    expect(pinned).toEqual(PUBLIC);
  } finally {
    proxy.close();
  }
});

test.if(ffmpeg)("behind a proxy a name that resolves to this network is still refused, before the proxy hears of it", async () => {
  const proxy = await fakeProxy();
  try {
    const wires = transport({ resolves: [PUBLIC, { address: "10.0.0.8", family: 4 }], env: { HTTPS_PROXY: proxy.url }, direct: false });
    const { code, error } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(code).toBe(1);
    expect(error).toMatchObject({ code: "bad_plan", where: "url" });
    expect(proxy.heard).toHaveLength(0);
  } finally {
    proxy.close();
  }
});

test.if(ffmpeg)("a proxy that will not open the tunnel is a code and a status, never its words, and its no is final", async () => {
  const proxy = await fakeProxy({ answers: ["HTTP/1.1 403 Forbidden\r\nContent-Type: text/html\r\n\r\n<html>Blocked by Acme web policy</html>"] });
  try {
    const wires = transport({ env: { HTTPS_PROXY: proxy.url }, direct: false });
    const { code, error, events } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(code).toBe(1);
    expect(error).toMatchObject({ code: "offline", where: "upload" });
    expect(error.message).toContain("403");
    expect(JSON.stringify(events)).not.toContain("Acme");
    expect(JSON.stringify(events)).not.toContain("Forbidden");
    expect(proxy.heard).toHaveLength(1);
    expect(wires.paused).toEqual([]);
    expect(seen).toHaveLength(0);
  } finally {
    proxy.close();
  }
});

test.if(ffmpeg)("the proxy's name and password go to the proxy on CONNECT and nowhere else", async () => {
  // The name is written escaped in the address, as it must be, and goes to the proxy unescaped.
  const user = "duct@office";
  const password = "fake-proxy-pass";
  const basic = Buffer.from(`${user}:${password}`).toString("base64");
  const secrets = [user, encodeURIComponent(user), "office", password, basic];
  const env = { HTTPS_PROXY: `http://${encodeURIComponent(user)}:${password}@127.0.0.1:PORT` };

  // A proxy that fails to reach the host once (a 502 is tried again) and then opens the tunnel: every
  // event, the retry's log line included, is looked through.
  const proxy = await fakeProxy({ answers: ["HTTP/1.1 502 Bad Gateway\r\n\r\n", OPEN] });
  try {
    answer = { status: 200 };
    const wires = transport({ env: { HTTPS_PROXY: env.HTTPS_PROXY.replace("PORT", proxy.port) }, direct: false });
    const { code, events } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(code).toBe(0);
    expect(proxy.heard).toHaveLength(2);
    for (const asked of proxy.heard) expect(asked).toContain(`\r\nProxy-Authorization: Basic ${basic}`);
    expect(seen[0].headers["proxy-authorization"]).toBeUndefined();
    expect(events.filter((e) => e.event === "log")).toHaveLength(1);
    for (const secret of secrets) expect(JSON.stringify(events)).not.toContain(secret);
  } finally {
    proxy.close();
  }

  // And when the proxy turns the password down.
  const refusing = await fakeProxy({ answers: [`HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="${user}"\r\n\r\n`] });
  try {
    const wires = transport({ env: { HTTPS_PROXY: env.HTTPS_PROXY.replace("PORT", refusing.port) }, direct: false });
    const { error, events } = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(error).toMatchObject({ code: "offline" });
    expect(error.message).toContain("407");
    for (const secret of secrets) expect(JSON.stringify(events)).not.toContain(secret);
  } finally {
    refusing.close();
  }
});

// The tests above skip TLS the way the direct ones always have. This one does it for real, through the
// proxy, with the runtime's own TLS and connection: a certificate made here for the host (and for
// 127.0.0.1, so it can serve an https:// proxy too), trusted for the length of the test. It needs
// `openssl` to make the certificate.
const certificate = (() => {
  const dir = mkdtempSync(path.join(tmpdir(), "upload-tls-"));
  try {
    const made = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1", "-subj", `/CN=${HOST}`, "-addext", `subjectAltName=DNS:${HOST},IP:127.0.0.1`, "-keyout", path.join(dir, "key"), "-out", path.join(dir, "cert")], { stdio: "ignore" });
    return made.status === 0 ? { key: readFileSync(path.join(dir, "key")), cert: readFileSync(path.join(dir, "cert"), "utf8") } : null;
  } catch {
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();

test.if(ffmpeg && certificate !== null)("through a proxy, real TLS reaches the host that holds the name, and refuses one that does not", async () => {
  const reached = [];
  const target = https.createServer({ key: certificate.key, cert: certificate.cert }, (req, res) => {
    let bytes = 0;
    req.on("data", (c) => (bytes += c.length));
    req.on("end", () => {
      reached.push({ method: req.method, host: req.headers.host, bytes });
      res.writeHead(200);
      res.end("<PutObjectResult/>");
    });
  });
  await new Promise((done) => target.listen(0, "127.0.0.1", done));
  const proxy = await fakeProxy({ to: () => target.address().port });
  const tlsProxy = await fakeProxy({ to: () => target.address().port, certificate });
  const trusted = tls.getCACertificates("default");
  tls.setDefaultCACertificates([...trusted, certificate.cert]);
  try {
    // The real connection and TLS; only the lookup, the environment and the wait are the test's. A
    // connection that is not the tunnel would go to the real host, so it is refused here.
    const wires = {
      env: { HTTPS_PROXY: proxy.url },
      lookup: async () => [PUBLIC],
      pause: async () => {},
      request: (options, onResponse) => {
        if (!options.createConnection) throw new Error("tried to connect straight");
        return https.request(options, onResponse);
      },
    };
    const good = await upload({ path: "out/episode-5.mp4", url: URL_OK }, wires);
    expect(good.code).toBe(0);
    expect(reached).toEqual([{ method: "PUT", host: HOST, bytes: VIDEO.length }]);

    // Another name, sent to the same server: its certificate is not for that name, so nothing is sent.
    const other = await upload({ path: "out/episode-5.mp4", url: "https://other.storage.example.com/a.mp4" }, wires);
    expect(other.error).toMatchObject({ code: "offline" });
    expect(reached).toHaveLength(1);

    // An https:// proxy: TLS to the proxy, and the host's own TLS inside that.
    const inside = await upload({ path: "out/episode-5.mp4", url: URL_OK }, { ...wires, env: { HTTPS_PROXY: tlsProxy.url } });
    expect(inside.code).toBe(0);
    expect(tlsProxy.heard).toHaveLength(1);
    expect(reached).toHaveLength(2);
    expect(reached[1]).toEqual({ method: "PUT", host: HOST, bytes: VIDEO.length });
  } finally {
    tls.setDefaultCACertificates(trusted);
    proxy.close();
    tlsProxy.close();
    target.close();
  }
});
