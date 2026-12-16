/**
 * Persistent read cache (memory L1 + IndexedDB L2) for immutable artifacts,
 * binary assets, and offline fallback on mutable lists/conversations.
 *
 * Partitioned strictly per active backend + user subject via
 * `setOfflineNamespaceProvider` and wiped on sign-out (`clearOfflineCache`).
 * Transient failures (offline, DNS/TCP drop, 5xx) fall back to cached snapshots;
 * auth/permission/missing errors (401, 403, 404, SessionExpiredError) never do.
 */

const DB_NAME = "duct_offline_cache_v1";
const STORE_NAME = "entries";
const DB_VERSION = 1;
const MAX_L1_ENTRIES = 200;
const MAX_IDB_ENTRIES = 350;
const MAX_IDB_ENTRY_BYTES = 8 * 1024 * 1024;
const TRIM_EVERY = 25;

const l1 = new Map();
const inflight = new Map();
let namespaceProvider = () => "default";
let dbPromise = null;
let writeCount = 0;

/** Register `(issuer::subject)` namespace provider (`authFetch.js`). */
export function setOfflineNamespaceProvider(fn) {
  namespaceProvider = typeof fn === "function" ? fn : () => "default";
}

function scopedKey(key) {
  let ns = "default";
  try {
    ns = namespaceProvider() || "default";
  } catch {
    ns = "default";
  }
  return `${ns}::${key}`;
}

/** True for network/server errors where stale offline cache is safer than failing. */
export function isTransientError(err) {
  if (!err) return false;
  if (err.sessionExpired) return false;
  if (typeof err.status === "number") return err.status === 0 || err.status >= 500;
  return true;
}

function approxBytes(value) {
  if (value == null) return 0;
  if (typeof value === "string") return value.length * 2;
  if (value instanceof ArrayBuffer) return value.byteLength;
  if (value?.buffer instanceof ArrayBuffer) return value.buffer.byteLength + 256;
  try {
    return JSON.stringify(value).length * 2;
  } catch {
    return MAX_IDB_ENTRY_BYTES + 1;
  }
}

function setL1(sKey, value) {
  if (l1.has(sKey)) l1.delete(sKey);
  l1.set(sKey, value);
  while (l1.size > MAX_L1_ENTRIES) {
    l1.delete(l1.keys().next().value);
  }
}

function openDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "key" });
            store.createIndex("accessedAt", "accessedAt", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

async function idbGet(sKey) {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(sKey);
      req.onsuccess = () => resolve(req.result ? req.result.value : undefined);
      req.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function trimIdb(db) {
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const countReq = store.count();
    countReq.onsuccess = () => {
      const excess = countReq.result - MAX_IDB_ENTRIES;
      if (excess <= 0) return;
      let removed = 0;
      const cursorReq = store.index("accessedAt").openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor && removed < excess) {
          store.delete(cursor.primaryKey);
          removed += 1;
          cursor.continue();
        }
      };
    };
  } catch {
    /* quota/tx failure must never fail callers */
  }
}

async function idbPut(sKey, value) {
  if (approxBytes(value) > MAX_IDB_ENTRY_BYTES) return;
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({ key: sKey, value, accessedAt: Date.now() });
      tx.oncomplete = () => {
        writeCount += 1;
        if (writeCount % TRIM_EVERY === 0) void trimIdb(db);
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readCached(sKey) {
  if (l1.has(sKey)) {
    const hit = l1.get(sKey);
    setL1(sKey, hit);
    return { hit: true, value: hit };
  }
  const disk = await idbGet(sKey);
  if (disk !== undefined) {
    setL1(sKey, disk);
    return { hit: true, value: disk };
  }
  return { hit: false, value: undefined };
}

/**
 * Cache-first read for immutable resources (versioned artifact IDs and asset UUIDs).
 * Deduplicates concurrent callers in flight and persists hits to IndexedDB.
 */
export async function readThroughImmutable(key, fetcher) {
  const sKey = scopedKey(key);
  const existing = await readCached(sKey);
  if (existing.hit) return existing.value;

  if (inflight.has(sKey)) return inflight.get(sKey);
  const promise = (async () => {
    try {
      const value = await fetcher();
      if (value !== undefined) {
        setL1(sKey, value);
        void idbPut(sKey, value);
      }
      return value;
    } finally {
      inflight.delete(sKey);
    }
  })();
  inflight.set(sKey, promise);
  return promise;
}

/**
 * Network-first read with IndexedDB fallback for mutable lists, brand settings,
 * and conversation transcripts. Non-transient errors (401/403/404) are never masked.
 */
export async function readWithOfflineFallback(key, fetcher) {
  const sKey = scopedKey(key);
  try {
    const value = await fetcher();
    if (value !== undefined) {
      setL1(sKey, value);
      void idbPut(sKey, value);
    }
    return value;
  } catch (err) {
    if (!isTransientError(err)) throw err;
    const cached = await readCached(sKey);
    if (cached.hit) return cached.value;
    throw err;
  }
}

/** Remove matching cached keys in the current namespace (after delete/update). */
export async function invalidateOfflinePrefix(prefix) {
  const fullPrefix = scopedKey(prefix);
  for (const k of l1.keys()) if (k.startsWith(fullPrefix)) l1.delete(k);
  for (const k of inflight.keys()) if (k.startsWith(fullPrefix)) inflight.delete(k);
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === "string" && cursor.key.startsWith(fullPrefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Clear all L1 + IndexedDB entries (invoked on sign-out and session switches). */
export function clearOfflineCache() {
  l1.clear();
  inflight.clear();
  return openDb().then((db) => {
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}
