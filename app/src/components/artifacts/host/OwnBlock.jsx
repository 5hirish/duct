"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { APPS_PROTOCOL, DUCT_WORKING, FAILURE, LOG, META_THEME, PICK, PROJECT_CHANGED, UI, clipLog } from "@/lib/artifactFormat";
import { readHost } from "@/lib/artifactHost";
import { HYDRATION_BOOT_SCRIPT, extractAssetIds, prepareHydratableHtml } from "@/lib/assetHydration";
import { withFramePolicy } from "@/lib/framePolicy";
import { kitSources } from "@/lib/reactApp";
import { resolveSandboxProxy } from "@/lib/sandboxProxy";
import { useBrandFontHead, useFrameMediaBridge } from "@/hooks/useFrameMedia";
import { cn } from "@/lib/utils";

// How long a block has to say it is ready. A page that has not shaken hands
// by then is not going to: the host stops waiting and says so.
const READY_WITHIN_MS = 5000;
// How long to wait for the cross-origin sandbox proxy to load before falling
// back to an in-process srcdoc sandbox (e.g. offline desktop or unreachable DNS).
const PROXY_WITHIN_MS = 2500;
// The watchdog (`watchdog`, an app's frame): a `ping` every PING_EVERY_MS once
// the page is ready, and a frame that leaves one unanswered for
// PING_WITHIN_MS is stopped. Long enough for a heavy redraw or a big table
// to finish, short enough that a frozen app does not sit there for a minute.
const PING_EVERY_MS = 4000;
const PING_WITHIN_MS = 10000;

/**
 * One of an artifact's own blocks: a page the artifact brought, in a frame.
 *
 * The page is written by whoever made the artifact, so it gets what a brief
 * gets: a sandbox with no origin, and the frame policy, which stops it
 * loading or sending anything (lib/framePolicy.js). It is handed nothing by
 * being pasted into; it talks to this host in MCP Apps messages
 * (lib/artifactFormat.js `UI`). It asks to initialise and is given the
 * host's context, says it is ready, and is then sent its data as a tool
 * result, again whenever the data or the theme changes. A page that brings
 * nothing else gets nothing else: any other request is refused by name.
 *
 * An app the agent built may call tools (`onCall`, from host/AppView.jsx and
 * lib/appHost.js): its `tools/call` and `tools/list` requests go to `onCall`,
 * which answers only for what its manifest declares, and the answer goes
 * back as the request's reply. The host says so at `ui/initialize`
 * (`hostCapabilities.serverTools`, MCP Apps' own word). Without `onCall` they
 * are refused like any request.
 *
 * `watchdog` (an app's frame, whose glue answers MCP's `ping`): the host pings
 * a ready frame and stops one that stops answering (`FAILURE.unresponsive`),
 * so the holder can put a line in its place. What it cannot do is stop a
 * loop while it runs: Chromium and WebKit run a sandboxed srcdoc frame on
 * the page's own thread (measured 2026-12-12: the host's timer ticked once
 * in two seconds while a frame spun), so the tab freezes until the loop lets
 * go, and the watchdog then closes the app so it cannot do it again. Only a
 * frame on another site, in a process of its own, could be stopped mid-loop.
 *
 * Not the spec's sandbox proxy on a second origin: the frame has no origin
 * at all and can request nothing, which is stricter than the proxy asks for.
 *
 * `onSize(height)` is told the height a page says it needs
 * (`ui/notifications/size-changed`), for a holder that lets the page set its
 * own height (`PageView`); a holder that sizes the frame itself ignores it.
 *
 * `onFailure(code, detail)` is told when the page never says it is ready
 * (`FAILURE.timeout`) or reports an error of its own (`FAILURE.block`).
 * `detail` is the page's own words, clipped: data to record, never to obey.
 */
/** `<style>` with the fill colours as variables, from the host's accents. */
function fillVariables({ primary, onPrimary }) {
  const safe = (v) => (typeof v === "string" && /^[#a-zA-Z0-9(). ,%/-]+$/.test(v) ? v : "");
  const vars = [["--duct-primary", safe(primary)], ["--duct-on-primary", safe(onPrimary)]].filter(([, v]) => v);
  return vars.length ? `<style>:root{${vars.map(([k, v]) => `${k}:${v}`).join(";")}}</style>` : "";
}

export default function OwnBlock({ page, input, label, theme, className, style, onPick, onFailure, onSize, onCall, watchdog = false, changed = 0, working = null }) {
  const frame = useRef(null);
  // Counts handshakes, not a flag: a frame that reloads shakes hands again.
  const [ready, setReady] = useState(0);
  // The theme is a class on <html> that can change under a mounted frame.
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeTick((n) => n + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, []);
  // Host font CSS (DM Sans + optional project custom brand fonts), read and cached.
  const font = useBrandFontHead();
  // Cross-origin MCP Apps sandbox proxy (lib/sandboxProxy.js), resolved
  // after mount so SSR and first render match. Falls back to srcDoc if unset,
  // same-origin, or unreachable offline.
  const [proxy, setProxy] = useState(null);
  const [proxyReady, setProxyReady] = useState(false);
  const [proxyFailed, setProxyFailed] = useState(false);
  useEffect(() => {
    setProxy(resolveSandboxProxy(process.env.NEXT_PUBLIC_SANDBOX_URL, window.location.origin));
  }, []);
  const activeProxy = proxy && !proxyFailed ? proxy : null;

  // Target the verified proxy origin when running cross-origin; a null-origin
  // srcdoc frame only accepts "*".
  const post = useCallback(
    (message, transfer = []) => {
      const target = frame.current?.contentWindow;
      if (!target) return;
      const origin = activeProxy ? activeProxy.origin : "*";
      if (transfer.length) target.postMessage({ jsonrpc: "2.0", ...message }, origin, transfer);
      else target.postMessage({ jsonrpc: "2.0", ...message }, origin);
    },
    [activeProxy],
  );
  const { hydrate, handleMessage: handleMediaMessage } = useFrameMediaBridge(post);
  const accents = useMemo(() => ({ primary: theme?.primary, secondary: theme?.secondary }), [theme?.primary, theme?.secondary]);
  // The orange fill and the colour of words on it, the same in light and
  // dark, as variables any page can use before its first message arrives:
  // ink on the fill measures 3.5:1 and fails, the on-colour 5.2:1.
  const [fills, setFills] = useState("");
  useEffect(() => setFills(fillVariables(readHost(accents).accents)), [accents]);
  // An app's page links the kit's files on this origin (lib/reactApp.js);
  // the policy allows exactly those, by address, and nothing else.
  const doc = useMemo(
    () => withFramePolicy(prepareHydratableHtml(page), (font || "") + fills + HYDRATION_BOOT_SCRIPT, typeof window === "undefined" ? [] : kitSources(window.location.origin)),
    [page, font, fills],
  );

  // The page speaks first, the moment it loads, so the host has to be
  // listening before the frame exists. A frame in the server's markup loads
  // before this component has hydrated and its first message is lost: the
  // frame is created only once mounted, and the listener is attached in a
  // layout effect, which runs before the browser can load it.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const failed = useRef(onFailure);
  failed.current = onFailure;
  const picked = useRef(onPick);
  picked.current = onPick;
  const sized = useRef(onSize);
  sized.current = onSize;
  const calls = useRef(onCall);
  calls.current = onCall;
  const canCall = Boolean(onCall);
  // When the frame last answered a ping, or showed it was alive by speaking.
  const heard = useRef(0);
  useLayoutEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      if (activeProxy && e.origin !== activeProxy.origin) return;
      const m = e.data;
      if (m?.jsonrpc !== "2.0") return;
      heard.current = Date.now();
      if (typeof m.method !== "string") return;
      if (m.method === UI.sandboxProxyReady && activeProxy) {
        setProxyReady(true);
      } else if (m.method === UI.initialize) {
        post({
          id: m.id,
          result: {
            protocolVersion: APPS_PROTOCOL,
            hostInfo: { name: "Duct", version: "1" },
            hostCapabilities: { logging: {}, ...(canCall ? { serverTools: {} } : {}) },
            hostContext: readHost(accents, frame.current).context,
          },
        });
      } else if ((m.method === "tools/call" || m.method === "tools/list") && m.id != null && calls.current) {
        // An app's call: answered by the caller, which holds it to the
        // manifest and the limits. Whatever it throws is a JSON-RPC error.
        const id = m.id;
        Promise.resolve()
          .then(() => calls.current(m.method, m.params))
          .then(
            (result) => post({ id, result }),
            (err) => post({ id, error: { code: typeof err?.code === "number" ? err.code : -32603, message: clipLog(err?.message || "The call failed", 120) } }),
          );
      } else if (m.method === UI.initialized) {
        post({ method: UI.toolInput, params: { arguments: {} } });
        setReady((n) => n + 1);
      } else if (m.method === UI.sizeChanged) {
        const height = Number(m.params?.height);
        if (Number.isFinite(height) && height > 0) sized.current?.(height);
      } else if (m.method === PICK) {
        picked.current?.(typeof m.params?.id === "string" ? m.params.id : null);
      } else if (m.method === LOG) {
        if (m.params?.level === "error") failed.current?.(FAILURE.block, clipLog(m.params?.data));
      } else if (handleMediaMessage(m)) {
        return;
      } else if (m.id != null) {
        // Nothing else is granted here: a tool call, a message in the
        // person's voice, a link to open. Refused by name, and recorded.
        post({ id: m.id, error: { code: -32601, message: "Method not found" } });
        failed.current?.(FAILURE.permission, clipLog(m.method, 60));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [post, accents, canCall, activeProxy, handleMediaMessage]);

  useEffect(() => {
    if (!activeProxy || !proxyReady) return;
    setReady(0);
    post({ method: UI.sandboxResourceReady, params: { html: doc } });
  }, [activeProxy, proxyReady, doc, post]);

  // The watchdog: ping a ready frame, stop one that has gone quiet. A reply
  // (or anything the frame says) counts; the frame is stopped by its holder
  // unmounting it, which ends its document.
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    if (!watchdog || !ready || stopped) return undefined;
    heard.current = Date.now();
    let n = 0;
    const timer = setInterval(() => {
      if (Date.now() - heard.current > PING_WITHIN_MS) {
        clearInterval(timer);
        setStopped(true);
        failed.current?.(FAILURE.unresponsive, "");
        return;
      }
      n += 1;
      post({ id: `ping-${n}`, method: "ping" });
    }, PING_EVERY_MS);
    return () => clearInterval(timer);
  }, [watchdog, ready, stopped, post]);

  const json = JSON.stringify(input);
  useEffect(() => {
    if (!ready) return;
    const host = readHost(accents, frame.current);
    post({ method: UI.contextChanged, params: host.context });
    post({ method: UI.toolResult, params: { content: [], structuredContent: JSON.parse(json), _meta: { [META_THEME]: host.accents } } });
    const ids = [...new Set([...extractAssetIds(page), ...extractAssetIds(json)])];
    if (ids.length) hydrate(ids);
  }, [ready, json, page, themeTick, post, accents, hydrate]);

  // `changed` counts up each time the project changed under the app (Duct
  // finished a job in the chat beside it): the app is told, and reads again
  // itself. Nothing rides on the message, and a frame not yet ready has
  // nothing stale to refresh.
  const told = useRef(changed);
  useEffect(() => {
    if (!ready || changed === told.current) return;
    told.current = changed;
    post({ method: PROJECT_CHANGED });
  }, [ready, changed, post]);

  // What Duct is doing in the chat beside the app, said when it changes and
  // again to a frame that just became ready. Null where there is no such chat.
  const beside = Boolean(working);
  const busy = Boolean(working?.on);
  const held = (busy && working?.post) || "";
  useEffect(() => {
    if (!ready || !beside) return;
    post({ method: DUCT_WORKING, params: { working: busy, post: held } });
  }, [ready, beside, busy, held, post]);

  const open = mounted && font !== undefined;
  useEffect(() => {
    if (!open || !activeProxy || proxyReady) return undefined;
    const timer = setTimeout(() => setProxyFailed(true), PROXY_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [open, activeProxy, proxyReady]);

  useEffect(() => {
    if (!open || ready || (activeProxy && !proxyReady)) return undefined;
    const timer = setTimeout(() => failed.current?.(FAILURE.timeout, ""), READY_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [open, ready, activeProxy, proxyReady]);

  useEffect(() => () => post({ id: "teardown", method: UI.teardown, params: { reason: "unmounted" } }), [post]);

  if (!open || stopped) return <div className={className} style={style} aria-hidden />;
  return (
    <iframe
      ref={frame}
      title={label}
      {...(activeProxy
        ? { src: activeProxy.url, sandbox: "allow-scripts allow-same-origin" }
        : { srcDoc: doc, sandbox: "allow-scripts" })}
      className={cn("block w-full border-0 bg-transparent", className)}
      // A frame whose colour scheme differs from its page's gets an opaque
      // canvas: in dark mode, white under a page that never set its own, and
      // the page's light text on it (QA run, 2026-12-12). "light" is what a
      // page that sets nothing has, so such a page stays transparent; one
      // that follows the theme to dark gets a dark canvas, which also reads.
      style={{ colorScheme: "light", ...style }}
    />
  );
}
