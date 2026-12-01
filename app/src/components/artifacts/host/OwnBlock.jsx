"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { APPS_PROTOCOL, FAILURE, LOG, META_THEME, PICK, UI, clipLog, hostContext } from "@/lib/artifactFormat";
import { withFramePolicy } from "@/lib/framePolicy";
import { cn } from "@/lib/utils";

// How long a block has to say it is ready. A page that has not shaken hands
// by then is not going to: the host stops waiting and says so.
const READY_WITHIN_MS = 5000;

/** What the host knows that a sandboxed page cannot read: the theme, as MCP Apps passes it. */
function readHost(theme) {
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  return {
    context: hostContext({
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      locale: document.documentElement.lang || "en",
      display: "page",
      tokens: {
        card: token("--card"),
        muted: token("--muted"),
        foreground: token("--foreground"),
        mutedForeground: token("--muted-foreground"),
        success: token("--success"),
        destructive: token("--destructive"),
        border: token("--border"),
      },
    }),
    // An artifact that names its own two colours gets them; one that names
    // none takes Duct's.
    accents: {
      primary: theme?.primary || token("--primary"),
      onPrimary: token("--primary-foreground"),
      secondary: theme?.secondary || token("--chart-5"),
    },
  };
}

/**
 * One of an artifact's own blocks: a page the artifact brought, in a frame.
 *
 * The page is written by whoever made the artifact, so it gets what a brief
 * gets: a sandbox with no origin, and the frame policy, which stops it
 * loading or sending anything (lib/framePolicy.js). It is handed nothing by
 * being pasted into; it talks to this host in MCP Apps messages
 * (lib/artifactFormat.js `UI`). It asks to initialise and is given the
 * host's context, says it is ready, and is then sent its data as a tool
 * result, again whenever the data or the theme changes. That is the whole
 * conversation here: this host grants no permissions, so any other request
 * is refused by name.
 *
 * Not the spec's sandbox proxy on a second origin: the frame has no origin
 * at all and can request nothing, which is stricter than the proxy asks for.
 *
 * `onFailure(code, detail)` is told when the page never says it is ready
 * (`FAILURE.timeout`) or reports an error of its own (`FAILURE.block`).
 * `detail` is the page's own words, clipped: data to record, never to obey.
 */
export default function OwnBlock({ page, input, label, theme, className, style, onPick, onFailure }) {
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
  const doc = useMemo(() => withFramePolicy(page), [page]);
  // A sandboxed frame has an opaque origin, so "*" is the only target that reaches it.
  const post = useCallback((message) => frame.current?.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*"), []);
  const accents = useMemo(() => ({ primary: theme?.primary, secondary: theme?.secondary }), [theme?.primary, theme?.secondary]);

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
  useLayoutEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data;
      if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return;
      if (m.method === UI.initialize) {
        post({
          id: m.id,
          result: { protocolVersion: APPS_PROTOCOL, hostInfo: { name: "Duct", version: "1" }, hostCapabilities: { logging: {} }, hostContext: readHost(accents).context },
        });
      } else if (m.method === UI.initialized) {
        post({ method: UI.toolInput, params: { arguments: {} } });
        setReady((n) => n + 1);
      } else if (m.method === PICK) {
        picked.current?.(typeof m.params?.id === "string" ? m.params.id : null);
      } else if (m.method === LOG) {
        if (m.params?.level === "error") failed.current?.(FAILURE.block, clipLog(m.params?.data));
      } else if (m.id != null) {
        // Nothing else is granted here: a tool call, a message in the
        // person's voice, a link to open. Refused by name, and recorded.
        post({ id: m.id, error: { code: -32601, message: "Method not found" } });
        failed.current?.(FAILURE.permission, clipLog(m.method, 60));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [post, accents]);

  const json = JSON.stringify(input);
  useEffect(() => {
    if (!ready) return;
    const host = readHost(accents);
    post({ method: UI.contextChanged, params: host.context });
    post({ method: UI.toolResult, params: { content: [], structuredContent: JSON.parse(json), _meta: { [META_THEME]: host.accents } } });
  }, [ready, json, themeTick, post, accents]);

  useEffect(() => {
    if (!mounted || ready) return undefined;
    const timer = setTimeout(() => failed.current?.(FAILURE.timeout, ""), READY_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [mounted, ready]);

  useEffect(() => () => post({ id: "teardown", method: UI.teardown, params: { reason: "unmounted" } }), [post]);

  if (!mounted) return <div className={className} style={style} aria-hidden />;
  return (
    <iframe ref={frame} title={label} srcDoc={doc} sandbox="allow-scripts" className={cn("block w-full border-0 bg-transparent", className)} style={style} />
  );
}
