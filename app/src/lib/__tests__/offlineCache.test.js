import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api.js", () => ({
  BASE: "http://test.local",
  backendApiKey: vi.fn(() => ""),
  backendIdentity: vi.fn(() => "https://api.test.local"),
}));

import {
  CACHED_ENTRY_MAX_BYTES,
  clearOfflineCache,
  invalidateOfflinePrefix,
  isTransientError,
  readThroughImmutable,
  readWithOfflineFallback,
  setOfflineNamespaceProvider,
} from "../offlineCache.js";
import { SessionExpiredError, clearAuthToken, setAuthToken } from "../authFetch.js";
import { onConnectionRecovered } from "../connection.js";

function fakeJwt(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64");
  return `header.${body}.signature`;
}

function fakeWindow() {
  const local = new Map();
  const session = new Map();
  const listeners = new Map();
  return {
    localStorage: {
      getItem: (k) => (local.has(k) ? local.get(k) : null),
      setItem: (k, v) => local.set(k, String(v)),
      removeItem: (k) => local.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (session.has(k) ? session.get(k) : null),
      setItem: (k, v) => session.set(k, String(v)),
      removeItem: (k) => session.delete(k),
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (event) => {
      for (const fn of listeners.get(event.type) || []) fn(event);
    },
    location: { pathname: "/canvas", search: "" },
  };
}

describe("offlineCache", () => {
  let ns = "issuerA::user1";

  beforeEach(async () => {
    setOfflineNamespaceProvider(() => ns);
    await clearOfflineCache();
  });

  afterEach(async () => {
    await clearOfflineCache();
    delete globalThis.window;
  });

  it("never hands the next person what a read in flight at sign-out brings back", async () => {
    let finish;
    const reading = readThroughImmutable("artifact:row:1", () => new Promise((resolve) => { finish = resolve; }));
    await Promise.resolve();
    await Promise.resolve();
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await clearOfflineCache();
    finish({ title: "Private" });
    expect(await reading).toEqual({ title: "Private" });

    const again = vi.fn(async () => ({ title: "Asked again" }));
    expect(await readThroughImmutable("artifact:row:1", again)).toEqual({ title: "Asked again" });
    expect(again).toHaveBeenCalledTimes(1);
  });

  it("keeps a bounded number of bytes in memory, oldest out first", async () => {
    const mb = (n) => async () => ({ buffer: new ArrayBuffer(n * 1024 * 1024), mimeType: "video/mp4" });
    for (let i = 0; i < 8; i += 1) await readThroughImmutable(`asset-content:${i}`, mb(7));
    const first = vi.fn(mb(7));
    await readThroughImmutable("asset-content:0", first);
    expect(first).toHaveBeenCalledTimes(1);

    const last = vi.fn(mb(7));
    await readThroughImmutable("asset-content:7", last);
    expect(last).not.toHaveBeenCalled();
  });

  it("holds nothing too large to be kept on disk", async () => {
    const big = vi.fn(async () => ({ buffer: new ArrayBuffer(CACHED_ENTRY_MAX_BYTES + 1), mimeType: "video/mp4" }));
    await readThroughImmutable("asset-content:big", big);
    await readThroughImmutable("asset-content:big", big);
    expect(big).toHaveBeenCalledTimes(2);
  });

  it("classifies network and 5xx errors as transient, never 401/403/404 or SessionExpiredError", () => {
    expect(isTransientError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isTransientError(Object.assign(new Error("Down"), { status: 503 }))).toBe(true);
    expect(isTransientError(Object.assign(new Error("Timeout"), { status: 0 }))).toBe(true);
    expect(isTransientError(Object.assign(new Error("Forbidden"), { status: 403 }))).toBe(false);
    expect(isTransientError(Object.assign(new Error("Missing"), { status: 404 }))).toBe(false);
    expect(isTransientError(new SessionExpiredError())).toBe(false);
  });

  it("readThroughImmutable serves cache hits and deduplicates concurrent in-flight requests", async () => {
    let calls = 0;
    const fetcher = vi.fn(async () => {
      calls += 1;
      await Promise.resolve();
      return { id: "art-1", title: "Growth brief" };
    });

    const [a, b] = await Promise.all([
      readThroughImmutable("artifact:art-1", fetcher),
      readThroughImmutable("artifact:art-1", fetcher),
    ]);
    expect(a).toEqual({ id: "art-1", title: "Growth brief" });
    expect(b).toEqual({ id: "art-1", title: "Growth brief" });
    expect(calls).toBe(1);

    const c = await readThroughImmutable("artifact:art-1", fetcher);
    expect(c).toEqual({ id: "art-1", title: "Growth brief" });
    expect(calls).toBe(1);
  });

  it("partitions entries by namespace and wipes on clearOfflineCache / invalidateOfflinePrefix", async () => {
    await readThroughImmutable("artifact:v1", async () => ({ owner: "user1" }));
    ns = "issuerA::user2";
    const other = await readThroughImmutable("artifact:v1", async () => ({ owner: "user2" }));
    expect(other).toEqual({ owner: "user2" });

    ns = "issuerA::user1";
    const back = await readThroughImmutable("artifact:v1", async () => ({ owner: "refetched" }));
    expect(back).toEqual({ owner: "user1" });

    await invalidateOfflinePrefix("artifact:");
    const invalidated = await readThroughImmutable("artifact:v1", async () => ({ owner: "fresh" }));
    expect(invalidated).toEqual({ owner: "fresh" });
  });

  it("readWithOfflineFallback falls back on transient failure and rethrows auth/404 errors", async () => {
    const live = [{ id: "g1", title: "Cached board" }];
    expect(await readWithOfflineFallback("artifacts:c1", async () => live)).toEqual(live);

    const offline = await readWithOfflineFallback("artifacts:c1", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(offline).toEqual(live);

    const badGateway = await readWithOfflineFallback("artifacts:c1", async () => {
      const err = new Error("HTTP 503");
      err.status = 503;
      throw err;
    });
    expect(badGateway).toEqual(live);

    await expect(
      readWithOfflineFallback("artifacts:c1", async () => {
        throw new SessionExpiredError("Expired");
      }),
    ).rejects.toThrow(SessionExpiredError);

    await expect(
      readWithOfflineFallback("artifacts:c1", async () => {
        const err = new Error("Forbidden");
        err.status = 403;
        throw err;
      }),
    ).rejects.toThrow("Forbidden");
  });

  it("clearAuthToken wipes offline cache so another session cannot read stale tenant data", async () => {
    globalThis.window = fakeWindow();
    setAuthToken(fakeJwt({ sub: "ana@acme.com", exp: 9999999999 }));

    let calls = 0;
    await readThroughImmutable("brand:p1", async () => {
      calls += 1;
      return { name: "Acme" };
    });
    expect(calls).toBe(1);

    clearAuthToken();
    setAuthToken(fakeJwt({ sub: "bob@other.com", exp: 9999999999 }));
    const next = await readThroughImmutable("brand:p1", async () => {
      calls += 1;
      return { name: "Other" };
    });
    expect(next).toEqual({ name: "Other" });
    expect(calls).toBe(2);
  });

  it("onConnectionRecovered triggers callbacks when status becomes ok or browser goes online", () => {
    const win = fakeWindow();
    globalThis.window = win;
    const CustomEventBackup = globalThis.CustomEvent;
    globalThis.CustomEvent = class {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    };

    try {
      const hits = [];
      const stop = onConnectionRecovered(() => hits.push("recovered"));
      win.dispatchEvent({ type: "duct:connection", detail: { status: "offline" } });
      expect(hits).toEqual([]);
      win.dispatchEvent({ type: "duct:connection", detail: { status: "ok" } });
      win.dispatchEvent({ type: "online" });
      expect(hits).toEqual(["recovered", "recovered"]);
      stop();
      win.dispatchEvent({ type: "online" });
      expect(hits).toEqual(["recovered", "recovered"]);
    } finally {
      globalThis.CustomEvent = CustomEventBackup;
    }
  });
});
