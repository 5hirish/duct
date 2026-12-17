"use client";

import { useMemo, useState } from "react";
import { Download, FileCode2, FileText, Printer, Table2 } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ARTIFACTS } from "@/artifacts/index.gen";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { artboardOf } from "@/lib/artboards";
import { ExportFormat, PRINTED, assetsIn, exportName, exportsFor, printable, sealedFile, standalonePage, tableCsv, tablesOf } from "@/lib/artifactExport";
import { frameFont, readHost } from "@/lib/artifactHost";
import { renderSanitizedMermaid } from "@/lib/assetHydration";
import { briefFile } from "@/lib/brief";
import { RUNTIME_ARTIFACT_ID, designedArtifact } from "@/lib/designedReport";
import { saveText } from "@/lib/download";
import { loadAssetBytes } from "@/lib/mediaAssets";
import { getActiveProject } from "@/lib/projects";
import { isDesktopShell } from "@/lib/shell";

// A print dialog can be left open for a while; the frame behind it goes when
// it says it is done, or after this.
const PRINT_FRAME_MS = 10 * 60 * 1000;

const dataUrl = ({ buffer, mimeType }) =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(new Blob([buffer], { type: mimeType || "application/octet-stream" }));
  });

/** Duct's colours in light, whatever theme the person works in: what they
 *  send is read on paper and on other people's screens. */
function inLight(read) {
  const root = document.documentElement;
  const dark = root.classList.contains("dark");
  root.classList.remove("dark");
  try {
    return read();
  } finally {
    if (dark) root.classList.add("dark");
  }
}

/** The page's `data-mermaid` diagrams, drawn: a file has no host to draw them. */
async function withDiagrams(page) {
  if (!page.includes("data-mermaid")) return page;
  // Parsed, never run: a DOMParser document has no window.
  const doc = new DOMParser().parseFromString(page, "text/html");
  for (const el of doc.querySelectorAll("[data-mermaid]")) {
    el.innerHTML = await renderSanitizedMermaid(el.getAttribute("data-mermaid")).catch(() => "");
    el.removeAttribute("data-mermaid");
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

async function buildPage({ page, run, theme }, loadBytes) {
  const ids = assetsIn(page, run);
  const [drawn, head, loaded] = await Promise.all([
    withDiagrams(page),
    frameFont(getActiveProject()?.content_brand?.fonts || null).catch(() => ""),
    Promise.all(ids.map((id) => loadBytes(id).then(dataUrl).catch(() => ""))),
  ]);
  const { context, accents } = inLight(() => readHost(theme));
  const fills = `<style>:root{--duct-primary:${accents.primary};--duct-on-primary:${accents.onPrimary}}</style>`;
  return standalonePage({ page: drawn, run, head: head + fills, context, accents, urls: Object.fromEntries(ids.map((id, i) => [id, loaded[i]])) });
}

/** Print a model's page from a sandboxed frame, which prints itself: the app
 *  cannot reach into it, and it cannot reach the app. */
function printPage(html, artboard, title) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-modals");
  frame.title = title;
  frame.setAttribute("aria-hidden", "true");
  // Off screen and not `display: none`, which lays nothing out. As wide as the
  // piece, so a page that measures itself gets the width it was drawn for.
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1280px;height:800px;border:0";
  frame.srcdoc = printable(html, artboard);
  const gone = () => {
    clearTimeout(timer);
    window.removeEventListener("message", onMessage);
    frame.remove();
  };
  const onMessage = (e) => {
    if (e.source === frame.contentWindow && e.data === PRINTED) gone();
  };
  const timer = setTimeout(gone, PRINT_FRAME_MS);
  window.addEventListener("message", onMessage);
  document.body.appendChild(frame);
}

/** Print what is on screen, by itself (styles/print.css): a copy, because the
 *  document sits inside panes that scroll and clip. */
function printDocument(root) {
  const copy = document.createElement("div");
  copy.className = "print-sheet";
  copy.appendChild(root.cloneNode(true));
  copy.querySelectorAll("details").forEach((d) => (d.open = true));
  document.body.appendChild(copy);
  const html = document.documentElement;
  const dark = html.classList.contains("dark");
  html.classList.remove("dark");
  html.dataset.printing = "document";
  window.addEventListener(
    "afterprint",
    () => {
      copy.remove();
      delete html.dataset.printing;
      if (dark) html.classList.add("dark");
    },
    { once: true },
  );
  window.print();
}

/** What a stored version is made of, for exporting. */
function partsOf(brief) {
  if (brief?.format !== "run") return { format: brief?.format };
  const row = brief.row;
  const id = row?.meta?.artifact_id || "";
  const artifact = id === RUNTIME_ARTIFACT_ID ? designedArtifact(row) : ARTIFACTS[id];
  const run = row?.structured_json || {};
  const kind = artifact?.manifest?.app?.kind;
  return {
    format: "run",
    // A stage (a carousel, a short) has its own export, and an artifact this
    // build cannot draw has nothing to print.
    isApp: !artifact || Boolean(artifact.broken || artifact.manifest?.stage) || kind === "react",
    page: typeof row?.meta?.page === "string" ? row.meta.page : "",
    run,
    theme: artifact?.manifest?.theme,
    artboard: artboardOf(row),
    tables: tablesOf(artifact?.layout, run),
  };
}

/**
 * The document pane's download control: what this document can leave Duct as
 * (lib/artifactExport.js), in a menu. Nothing at all for one that can leave as
 * nothing. `brief` is a stored version as the pane holds it.
 *
 * Printing what is on screen needs to know which part of the screen: the
 * `data-export-root` inside the nearest `data-export-scope` around this button.
 */
export default function ExportMenu({ brief, className, loadBytes = loadAssetBytes }) {
  const { t } = useLingui();
  const parts = useMemo(() => partsOf(brief), [brief]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // The desktop shell prints its window and nothing inside it, so a page in a
  // frame would come out as the app. Its HTML opens in a browser, which prints.
  const formats = exportsFor(parts).filter((f) => !(f === ExportFormat.PDF && isDesktopShell() && (parts.page || parts.format === "html")));
  if (!brief || formats.length === 0) return null;
  const has = (format) => formats.includes(format);
  const source = parts.format === "html" ? brief.content : parts.page;

  const build = async (finish) => {
    setBusy(true);
    setFailed(false);
    try {
      finish(await buildPage({ page: source, run: parts.format === "run" ? parts.run : null, theme: parts.theme }, loadBytes));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const saveSource = () => {
    const file = briefFile(brief, t`Growth brief`);
    saveText(brief.content, file.name, file.type);
  };
  const savePage = () => build((html) => saveText(sealedFile(html, brief.title), exportName(brief, "html"), "text/html"));
  const print = (scope) => {
    if (source) build((html) => printPage(html, parts.artboard, brief.title || ""));
    else if (scope) printDocument(scope);
  };
  const saveTable = (table) => saveText(tableCsv(table), exportName(brief, "csv", parts.tables.length > 1 ? table.title : ""), "text/csv");

  const [scope, setScope] = useState(null);
  return (
    <span className="flex items-center gap-1" ref={(el) => setScope(el?.closest("[data-export-scope]") || null)}>
      {failed && (
        <span role="alert" className="text-2xs text-destructive">
          <Trans>That did not work. Try again.</Trans>
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" disabled={busy} title={t`Download this document`} aria-label={t`Download this document`} className={className}>
            {busy ? <Spinner className="size-3.5" /> : <Download className="size-3.5" aria-hidden="true" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {has(ExportFormat.SOURCE) && (
            <DropdownMenuItem onSelect={saveSource}>
              <FileText aria-hidden="true" />
              <Trans>Markdown file</Trans>
            </DropdownMenuItem>
          )}
          {has(ExportFormat.HTML) && (
            <DropdownMenuItem onSelect={savePage}>
              <FileCode2 aria-hidden="true" />
              <Trans>Web page (.html)</Trans>
            </DropdownMenuItem>
          )}
          {has(ExportFormat.PDF) && (
            <DropdownMenuItem onSelect={() => setTimeout(() => print(scope?.querySelector("[data-export-root]")))}>
              <Printer aria-hidden="true" />
              <Trans>Print or save as PDF</Trans>
            </DropdownMenuItem>
          )}
          {has(ExportFormat.CSV) && (
            <>
              <DropdownMenuSeparator />
              {parts.tables.map((table) => {
                const name = table.title || t`Table`;
                return (
                  <DropdownMenuItem key={table.id} onSelect={() => saveTable(table)}>
                    <Table2 aria-hidden="true" />
                    <span className="min-w-0 truncate">{t`${name} (.csv)`}</span>
                  </DropdownMenuItem>
                );
              })}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}
