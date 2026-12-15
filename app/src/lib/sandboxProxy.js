// Cross-origin sandbox proxy resolution for OwnBlock (MCP Apps sandbox pattern).
//
// Plain module, no imports: both `next.config.mjs` (at build/server boot) and
// `vitest` import it directly alongside `OwnBlock.jsx`.

/**
 * Parse a configured sandbox proxy URL (`NEXT_PUBLIC_SANDBOX_URL`) and return
 * `{ url, origin }` ONLY when it points to a strictly different http(s) origin
 * than `appOrigin`.
 *
 * Security invariant: an outer frame using `sandbox="allow-scripts allow-same-origin"`
 * must NEVER load on the same origin as the host app, or untrusted code inside
 * could reach the host's storage/DOM if the inner iframe were bypassed.
 */
export function resolveSandboxProxy(configuredUrl, appOrigin = "") {
  if (typeof configuredUrl !== "string") return null;
  const trimmed = configuredUrl.trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (appOrigin && parsed.origin === appOrigin) return null;
  return { url: parsed.toString(), origin: parsed.origin };
}

/**
 * Origin to add to `frame-src` in `next.config.mjs` when a cross-origin
 * sandbox proxy URL is configured, or `""` when unset/invalid.
 */
export function sandboxFrameOrigin(configuredUrl) {
  return resolveSandboxProxy(configuredUrl)?.origin || "";
}
