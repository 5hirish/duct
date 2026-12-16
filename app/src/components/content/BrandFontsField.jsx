"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Type, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { getAssetContent, uploadAsset } from "@/lib/contentApi";

/** Matches backend `agents.brand.fonts._FAMILY`. */
export const BRAND_FONT_FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const MAX_FONT_BYTES = 2_500_000;
const FONT_EXT_RE = /\.(woff2|woff|ttf)$/i;

export function defaultFontFamily(filename, fallback) {
  const stem = String(filename || "").replace(FONT_EXT_RE, "");
  const cleaned = stem
    .replace(/[^A-Za-z0-9 _-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 60)
    .trim();
  return BRAND_FONT_FAMILY_RE.test(cleaned) ? cleaned : fallback;
}

export function cleanBrandFonts(fonts) {
  if (!fonts || typeof fonts !== "object") return undefined;
  const out = {};
  for (const slot of ["heading", "body"]) {
    const entry = fonts[slot];
    const assetId = typeof entry?.asset_id === "string" ? entry.asset_id.trim() : "";
    const family = typeof entry?.family === "string" ? entry.family.trim() : "";
    if (assetId && family) {
      out[slot] = { asset_id: assetId, family };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function FontSlotControl({
  slot,
  title,
  fallbackFamily,
  sampleText,
  entry,
  projectId,
  loadFontBytes,
  onChangeEntry,
  onClearEntry,
}) {
  const { t } = useLingui();
  const inputId = useId();
  const familyId = useId();
  const fileRef = useRef(null);
  const loadedBufferRef = useRef({ assetId: "", buffer: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewLoaded, setPreviewLoaded] = useState(false);

  const assetId = entry?.asset_id || "";
  const family = entry?.family || "";
  const previewFamily = `duct-brand-preview-${slot}`;
  const trimmedFamily = family.trim();
  const invalidFamily = Boolean(assetId) && (!trimmedFamily || !BRAND_FONT_FAMILY_RE.test(trimmedFamily));

  useEffect(() => {
    if (!assetId || typeof FontFace === "undefined" || !document?.fonts) {
      setPreviewLoaded(false);
      return undefined;
    }
    let alive = true;
    let mountedFace = null;

    const mountBuffer = async (buf) => {
      if (!alive || !buf) return;
      try {
        const face = new FontFace(previewFamily, buf.slice(0));
        await face.load();
        if (!alive) return;
        document.fonts.add(face);
        mountedFace = face;
        setPreviewLoaded(true);
      } catch {
        if (alive) setPreviewLoaded(false);
      }
    };

    if (loadedBufferRef.current.assetId === assetId && loadedBufferRef.current.buffer) {
      mountBuffer(loadedBufferRef.current.buffer);
    } else {
      setPreviewLoaded(false);
      Promise.resolve(loadFontBytes(assetId))
        .then((res) => {
          if (!alive || !res?.buffer) return;
          loadedBufferRef.current = { assetId, buffer: res.buffer };
          return mountBuffer(res.buffer);
        })
        .catch(() => {
          if (alive) setPreviewLoaded(false);
        });
    }

    return () => {
      alive = false;
      if (mountedFace && document?.fonts) {
        try {
          document.fonts.delete(mountedFace);
        } catch {}
      }
    };
  }, [assetId, loadFontBytes, previewFamily]);

  async function onPickFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !projectId) return;
    setError("");
    if (file.size > MAX_FONT_BYTES) {
      setError(t`Font files must be 2.5 MB or smaller.`);
      return;
    }
    setBusy(true);
    try {
      const [buf, uploaded] = await Promise.all([
        file.arrayBuffer(),
        uploadAsset(projectId, "font", file),
      ]);
      if (!uploaded?.id) throw new Error(t`Font upload failed.`);
      loadedBufferRef.current = { assetId: uploaded.id, buffer: buf };
      const nextFamily = trimmedFamily && BRAND_FONT_FAMILY_RE.test(trimmedFamily)
        ? trimmedFamily
        : defaultFontFamily(file.name, fallbackFamily);
      onChangeEntry({ asset_id: uploaded.id, family: nextFamily });
    } catch (err) {
      setError(err?.message || t`Upload a valid WOFF2, WOFF, or TTF font file.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card size="sm" variant="quiet" className="gap-3 border border-border/70 bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={familyId} className="text-sm font-medium">
          {title}
        </Label>
        <div className="flex items-center gap-1.5">
          <input
            id={inputId}
            ref={fileRef}
            type="file"
            accept=".woff2,.woff,.ttf,font/woff2,font/woff,font/ttf"
            onChange={onPickFile}
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !projectId}
            onClick={() => fileRef.current?.click()}
            className="min-h-11 gap-1.5 px-3"
          >
            {busy ? <Spinner className="size-3.5" /> : <Upload className="size-3.5" />}
            {assetId ? <Trans>Replace font</Trans> : <Trans>Upload font</Trans>}
          </Button>
          {assetId && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={busy}
              onClick={() => {
                setError("");
                loadedBufferRef.current = { assetId: "", buffer: null };
                onClearEntry();
              }}
              aria-label={t`Remove font`}
              className="size-11 text-muted-foreground hover:text-destructive"
            >
              <X className="size-4" />
            </Button>
          )}
        </div>
      </div>

      {assetId && (
        <>
          <div className="flex flex-col gap-1">
            <Label htmlFor={familyId} className="text-xs font-medium text-muted-foreground">
              <Trans>Font family name</Trans>
            </Label>
            <Input
              id={familyId}
              value={family}
              maxLength={60}
              onChange={(e) => onChangeEntry({ asset_id: assetId, family: e.target.value })}
              placeholder={fallbackFamily}
              aria-invalid={invalidFamily}
              className="min-h-11"
            />
            {invalidFamily && (
              <span className="text-xs text-destructive">
                <Trans>Use 1-60 letters, numbers, spaces, hyphens, or underscores, starting with a letter or digit.</Trans>
              </span>
            )}
          </div>

          <div
            className="rounded-lg border border-border/60 bg-background px-3 py-2.5 text-foreground"
            style={previewLoaded ? { fontFamily: `"${previewFamily}", ui-sans-serif, system-ui, sans-serif` } : undefined}
          >
            <span className={slot === "heading" ? "block text-base font-semibold leading-snug" : "block text-sm leading-relaxed text-muted-foreground"}>
              {sampleText}
            </span>
          </div>
        </>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}
    </Card>
  );
}

/**
 * Custom WOFF2 / WOFF / TTF font uploads saved on `content_brand.fonts`
 * (`heading` and `body`) and embedded into briefs, pages, and Canvas apps.
 */
export default function BrandFontsField({
  projectId,
  value = {},
  onChange,
  loadFontBytes = getAssetContent,
}) {
  const { t } = useLingui();
  const fonts = value && typeof value === "object" ? value : {};

  function updateSlot(slot, entry) {
    onChange?.({ ...fonts, [slot]: entry });
  }

  function clearSlot(slot) {
    const next = { ...fonts };
    delete next[slot];
    onChange?.(next);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2.5">
        <Type className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-medium">
            <Trans>Brand fonts</Trans>
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <Trans>Upload WOFF2, WOFF, or TTF files (up to 2.5 MB) to style generated pages, briefs, and apps.</Trans>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
        <FontSlotControl
          slot="heading"
          title={t`Heading font`}
          fallbackFamily="Brand Heading"
          sampleText={t`Quarterly growth report`}
          entry={fonts.heading}
          projectId={projectId}
          loadFontBytes={loadFontBytes}
          onChangeEntry={(entry) => updateSlot("heading", entry)}
          onClearEntry={() => clearSlot("heading")}
        />
        <FontSlotControl
          slot="body"
          title={t`Body font`}
          fallbackFamily="Brand Body"
          sampleText={t`Conversion climbed cleanly across organic and referral channels.`}
          entry={fonts.body}
          projectId={projectId}
          loadFontBytes={loadFontBytes}
          onChangeEntry={(entry) => updateSlot("body", entry)}
          onClearEntry={() => clearSlot("body")}
        />
      </div>
    </div>
  );
}
