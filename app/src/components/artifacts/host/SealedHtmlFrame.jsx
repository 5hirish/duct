"use client";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { HYDRATION_BOOT_SCRIPT, extractAssetIds, prepareHydratableHtml } from "@/lib/assetHydration";
import { withFramePolicy } from "@/lib/framePolicy";
import { useBrandFontHead, useFrameMediaBridge } from "@/hooks/useFrameMedia";

/**
 * Sealed `srcDoc` frame for HTML briefs and standalone HTML artifacts:
 * enforces `FRAME_POLICY`, injects host/project brand fonts, and hydrates
 * `duct://assets/<uuid>` media/SVGs and `[data-mermaid]` diagrams over
 * transferable postMessage with zero outside network access.
 */
export default function SealedHtmlFrame({
  html,
  title,
  className,
  style,
  sandbox = "allow-scripts allow-modals",
}) {
  const frame = useRef(null);
  const font = useBrandFontHead();
  const [loaded, setLoaded] = useState(0);

  const post = useCallback((message, transfer = []) => {
    const target = frame.current?.contentWindow;
    if (!target) return;
    if (transfer.length) target.postMessage({ jsonrpc: "2.0", ...message }, "*", transfer);
    else target.postMessage({ jsonrpc: "2.0", ...message }, "*");
  }, []);

  const { hydrate, handleMessage } = useFrameMediaBridge(post);

  useLayoutEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data;
      if (m?.jsonrpc === "2.0") handleMessage(m);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [handleMessage]);

  const doc = useMemo(
    () => withFramePolicy(prepareHydratableHtml(html), (font || "") + HYDRATION_BOOT_SCRIPT),
    [html, font],
  );

  // Hydrate referenced assets once the iframe loads its document.
  const ids = useMemo(() => extractAssetIds(html), [html]);
  useLayoutEffect(() => {
    if (!loaded || !ids.length) return;
    hydrate(ids);
  }, [loaded, ids, hydrate]);

  if (font === undefined) {
    return <div className={className} style={style} aria-hidden />;
  }

  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={doc}
      sandbox={sandbox}
      onLoad={() => setLoaded((n) => n + 1)}
      className={className}
      style={style}
    />
  );
}
