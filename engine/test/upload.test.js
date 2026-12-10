import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasFfmpeg } from "../lib/ffmpeg.mjs";
import { guardUploadHeaders, guardUploadUrl, isPrivateAddress } from "../lib/upload.mjs";
import { JOBS, runJob } from "../helper.mjs";

// The helper answers `no_ffmpeg` to every job on a machine without one, so the job tests need it
// there even though an upload starts no ffmpeg. `make check-engine` fails without it.
const ffmpeg = hasFfmpeg();
const PUBLIC = { address: "93.184.216.34", family: 4 };
const URL_OK = "https://bucket.storage.example.com/media/episode-5.mp4?X-Amz-Signature=abc&X-Amz-Expires=3600";
const VIDEO = Buffer.alloc(3 * 1024 * 1024 + 17, 7);

let root;
let outside;
let server;
let seen;
let answer;

beforeAll(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "upload-root-")));
  outside = realpathSync(mkdtempSync(path.join(tmpdir(), "upload-out-")));
  mkdirSync(path.join(root, "out"));
  writeFileSync(path.join(root, "out", "episode-5.mp4"), VIDEO);
  writeFileSync(path.join(root, "notes.txt"), "the plan for episode six");
  writeFileSync(path.join(outside, "private.mp4"), "someone else's video");
  symlinkSync(path.join(outside, "private.mp4"), path.join(root, "out", "linked.mp4"));
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(answer.status, answer.headers ?? {});
      res.end(answer.body ?? "");
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
});
afterAll(() => {
  server?.close();
  for (const d of [root, outside]) if (d) rmSync(d, { recursive: true, force: true });
});

/**
 * The two things a test swaps. The lookup says what the name resolves to; the connection records what
 * the helper asked for and then goes to the local server, in the clear, in place of the real host.
 */
function transport({ resolves = [PUBLIC] } = {}) {
  const asked = [];
  return {
    asked,
    lookup: async () => resolves,
    request: (options, onResponse) => {
      asked.push(options);
      return http.request({ ...options, host: "127.0.0.1", port: server.address().port, lookup: undefined, servername: undefined }, onResponse);
    },
  };
}

async function upload(request, wires = transport()) {
  seen = [];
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

test.if(ffmpeg)("a no from the address is a code and a status, never its words", async () => {
  answer = { status: 403, body: "<Error><Code>SignatureDoesNotMatch</Code></Error>" };
  const { code, error, events } = await upload({ path: "out/episode-5.mp4", url: URL_OK });
  expect(code).toBe(1);
  expect(error).toMatchObject({ code: "upload_refused", where: "upload" });
  expect(error.message).toContain("403");
  expect(JSON.stringify(events)).not.toContain("SignatureDoesNotMatch");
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
