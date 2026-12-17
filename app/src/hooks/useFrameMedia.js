"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { ASSETS_HYDRATE, ASSETS_REQUEST, DIAGRAM_RENDER, clipLog } from "@/lib/artifactFormat";
import { frameFont } from "@/lib/artifactHost";
import { ASSETS_PER_REQUEST, buildTransferPayload, renderSanitizedMermaid } from "@/lib/assetHydration";
import { getBrandContext } from "@/lib/contentApi";
import { assetIdOf, loadAssetHydration } from "@/lib/mediaAssets";
import { getActiveProject, getActiveProjectId } from "@/lib/projects";

/** Optional override for sandboxed previews (without live API access). */
export const BrandFontsContext = createContext(undefined);

/** Optional override for host binary asset loading (without live API access). */
export const AssetBytesLoader = createContext(loadAssetHydration);

const FONT_WITHIN_MS = 1500;

/**
 * Resolve host type CSS (`DM Sans` + project custom brand fonts) as an HTML
 * `<style>` head fragment ready for `withFramePolicy`.
 */
export function useBrandFontHead() {
  const overrideFonts = useContext(BrandFontsContext);
  const loadBytes = useContext(AssetBytesLoader);
  const customLoader = loadBytes && loadBytes !== loadAssetHydration ? loadBytes : undefined;
  // Both read and parse localStorage, so the fonts are a new object on every
  // render: keyed by what they say, or a frame that redraws asks again.
  const activeId = getActiveProjectId();
  const savedKey = JSON.stringify(getActiveProject()?.content_brand?.fonts || null);
  const savedFonts = useMemo(() => JSON.parse(savedKey), [savedKey]);
  const [fetchedFonts, setFetchedFonts] = useState(null);

  const effectiveFonts =
    overrideFonts !== undefined
      ? overrideFonts
      : savedFonts || fetchedFonts;

  useEffect(() => {
    if (overrideFonts !== undefined) return undefined;
    if (savedFonts || !activeId) return undefined;
    let alive = true;
    getBrandContext(activeId)
      .then((res) => {
        if (alive && res?.content_brand?.fonts) setFetchedFonts(res.content_brand.fonts);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [overrideFonts, savedFonts, activeId]);

  const [font, setFont] = useState(undefined);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => live && setFont((f) => (f === undefined ? "" : f)), FONT_WITHIN_MS);
    frameFont(effectiveFonts, customLoader ? { loadBytes: customLoader } : undefined).then((css) => {
      if (live) setFont(css);
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [effectiveFonts, customLoader]);

  return font;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve `duct://assets/<uuid>` IDs via `loadBytes` and push binary payloads
 * to the sandboxed frame over transferable `postMessage`.
 */
export async function hydrateFrameAssets(urisOrIds, post, loadBytes) {
  const ids = [...new Set(
    (Array.isArray(urisOrIds) ? urisOrIds : [])
      .map((u) => assetIdOf(u) || (UUID_RE.test(String(u || "").trim()) ? String(u).trim().toLowerCase() : ""))
      .filter(Boolean),
  )];
  if (!ids.length) return;

  const settled = await Promise.all(
    ids.map(async (id) => {
      try {
        return await loadBytes(id);
      } catch {
        return { uri: `duct://assets/${id}`, error: true };
      }
    }),
  );

  const { assets, transfer } = buildTransferPayload(settled.filter((r) => r && !r.error));
  for (const item of settled) {
    if (item?.error && item.uri) assets[item.uri] = { error: true };
  }
  if (Object.keys(assets).length > 0) {
    post({ method: ASSETS_HYDRATE, params: { assets } }, transfer);
  }
}

/**
 * Shared handler for `ai.getduct/assets/request` and `ai.getduct/diagrams/render`
 * messages from sandboxed frames (`OwnBlock` and `SealedHtmlFrame`).
 */
export function useFrameMediaBridge(post) {
  const loadBytes = useContext(AssetBytesLoader);

  const hydrate = useCallback(
    (urisOrIds) => hydrateFrameAssets(urisOrIds, post, loadBytes),
    [post, loadBytes],
  );

  const handleMessage = useCallback(
    (m) => {
      if (m?.method === ASSETS_REQUEST) {
        const uris = Array.isArray(m.params?.uris) ? m.params.uris.slice(0, ASSETS_PER_REQUEST) : [];
        hydrate(uris);
        return true;
      }
      if (m?.method === DIAGRAM_RENDER && m.id != null) {
        const id = m.id;
        const source = typeof m.params?.source === "string" ? m.params.source : "";
        const dark = Boolean(m.params?.dark);
        renderSanitizedMermaid(source, { dark })
          .then((svg) => post({ id, result: { svg } }))
          .catch((err) => post({ id, error: { code: -32603, message: clipLog(err?.message || "Diagram failed", 120) } }));
        return true;
      }
      return false;
    },
    [hydrate, post],
  );

  return { hydrate, handleMessage };
}
