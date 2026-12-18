"use client";

/**
 * A file on the canvas's board, drawn as itself: a table, a PDF, a picture, a
 * clip, a sound, JSON, text, or a card to download it by
 * (lib/filePreview.js picks which and reads the bytes).
 *
 * The content is untrusted, so each kind keeps one rule:
 *  - a table is text in cells: nothing is evaluated, a formula is its text;
 *  - a picture, SVG included, is an <img>, which runs no script and loads
 *    nothing; a clip and a sound are the browser's own players;
 *  - a PDF is the browser's own viewer, framed from a blob of type
 *    application/pdf (the app's `frame-src` allows blob: for this alone,
 *    next.config.mjs); where the browser has no viewer it is a card;
 *  - JSON and text are text. Markdown and HTML are drawn by the board's
 *    own brief renderers (CanvasFrames.jsx FrameBody), HTML in the sealed frame.
 *
 * Every part carries `data-pin-block`, so a comment pin lands on a row of a
 * table, or on the file as a whole. A framed PDF swallows clicks, so a clear
 * layer covers it while the board is waiting for a pin.
 */

import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  AudioLines,
  Braces,
  ChevronRight,
  Download,
  File as FileIcon,
  FileCode,
  FileText,
  Film,
  Image as ImageIcon,
  Search,
  Sheet,
} from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatBytes, formatNumber } from "@/lib/format";
import { JSON_ITEMS_SHOWN, Preview, columnKinds, parseDelimited, readJson, sortRows } from "@/lib/filePreview";
import { FILTER_FROM, filterRows } from "@/lib/tableView";
import { cn } from "@/lib/utils";
import { FrameMode, ZoomBox, useFrameMode } from "./CanvasFrames";

// The board's document window (CanvasFrames.jsx WINDOW), and the focused view's whole box.
const WINDOW = "h-[32rem]";
const CLIP = "max-h-[32rem]";

const KIND_ICON = {
  [Preview.TABLE]: Sheet,
  [Preview.PDF]: FileText,
  [Preview.IMAGE]: ImageIcon,
  [Preview.VIDEO]: Film,
  [Preview.AUDIO]: AudioLines,
  [Preview.JSON]: Braces,
  [Preview.TEXT]: FileCode,
  [Preview.MARKDOWN]: FileText,
  [Preview.HTML]: FileCode,
  [Preview.CARD]: FileIcon,
};

export function fileIcon(kind) {
  return KIND_ICON[kind] || FileIcon;
}

/** "CSV", "PDF", "PNG": the extension, else the media subtype. */
export function fileLabel(name = "", type = "") {
  const dot = name.lastIndexOf(".");
  if (dot > 0 && dot < name.length - 1) return name.slice(dot + 1).toUpperCase();
  return ((type.split("/")[1] || "file").split(/[+;]/)[0] || "file").toUpperCase();
}

/** A blob as an address for this page, given up when the frame goes. */
function useObjectUrl(blob, type) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob) return undefined;
    // The type is the one the row says, so a file that claims to be a PDF
    // is opened by the PDF viewer and never parsed as a page.
    const typed = type && blob.type !== type ? new Blob([blob], { type }) : blob;
    const made = URL.createObjectURL(typed);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob, type]);
  return url;
}

export default function FilePreview({ file, onDownload }) {
  switch (file.kind) {
    case Preview.TABLE:
      return <TablePreview file={file} />;
    case Preview.PDF:
      return <PdfPreview file={file} onDownload={onDownload} />;
    case Preview.IMAGE:
      return <ImagePreview file={file} />;
    case Preview.VIDEO:
    case Preview.AUDIO:
      return <PlayerPreview file={file} />;
    case Preview.JSON:
      return <JsonPreview file={file} />;
    case Preview.TEXT:
      return <TextPreview file={file} />;
    default:
      return <FileCard file={file} onDownload={onDownload} />;
  }
}

/** A part of the file a pin can land on: the file as a whole, by default. */
function Whole({ file, className, children }) {
  return (
    <div data-pin-block="file" data-pin-label={file.name} className={cn("relative", className)}>
      {children}
    </div>
  );
}

/** Over a frame inside the file, a clear layer that takes the click while
 *  the board is waiting for a pin (PinLayer marks itself `cursor-crosshair`). */
function PinCatcher() {
  return <div aria-hidden="true" className="absolute inset-0 hidden in-[.cursor-crosshair]:block" />;
}

function useWindow() {
  return useFrameMode() === FrameMode.FOCUS ? "h-full" : WINDOW;
}

/** A line under or over a preview: what is shown of how much. */
function Note({ children }) {
  return <p className="border-b border-border/60 px-4 py-2 text-xs text-muted-foreground tabular-nums">{children}</p>;
}

function TruncatedNote() {
  return <Trans>The file is longer than the board reads. Download it for all of it.</Trans>;
}

function TablePreview({ file }) {
  const { t, i18n } = useLingui();
  const focused = useFrameMode() === FrameMode.FOCUS;
  const table = useMemo(() => {
    const parsed = parseDelimited(file.text, { delimiter: /tab-separated/.test(file.type) || /\.tsv$/i.test(file.name) ? "\t" : "" });
    return { ...parsed, numbered: parsed.rows.map((cells, i) => ({ cells, n: i + 1 })), kinds: columnKinds(parsed.header, parsed.rows) };
  }, [file]);
  const [sort, setSort] = useState(null); // { col, descending }
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const found = filterRows(table.numbered, query, (r) => r.cells.join(" "));
    if (!sort) return found;
    const byCol = sortRows(found.map((r) => [...r.cells, r]), sort.col, { descending: sort.descending, kind: table.kinds[sort.col] });
    return byCol.map((r) => r[r.length - 1]);
  }, [table, sort, query]);

  const locale = i18n.locale;
  const all = formatNumber(table.total, { locale }) + (file.truncated ? "+" : "");
  const count = formatNumber(table.rows.length, { locale });
  const size = plural(table.total, { one: "# row", other: "# rows" });
  const width = plural(table.header.length, { one: "# column", other: "# columns" });
  const pressed = (col) => setSort((s) => (s?.col !== col ? { col, descending: false } : s.descending ? null : { col, descending: true }));

  if (!table.header.length) return <EmptyText file={file} />;
  return (
    <ZoomBox clip>
      <Whole file={file} className={focused ? "flex h-full flex-col" : undefined}>
        <Note>
          {table.rows.length < table.total || file.truncated ? t`Showing ${count} of ${all} rows` : t`${size}, ${width}`}
          {file.truncated && <> · <TruncatedNote /></>}
          {query.trim() && <> · {plural(shown.length, { one: "# match", other: "# matches" })}</>}
        </Note>
        {table.rows.length >= FILTER_FROM && (
          // Typing here is the table's, not the desk's: its keys stay put.
          <div className="relative border-b border-border/60 px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <Search className="pointer-events-none absolute left-4 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t`Filter rows`}
              aria-label={t`Filter the rows of ${file.name}`}
              className="h-7 pl-7 text-xs"
            />
          </div>
        )}
        <div className={cn("overflow-auto rounded-xl", focused ? "min-h-0 flex-1" : CLIP)}>
          <table className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th scope="col" className="sticky top-0 z-10 w-px border-b border-border bg-card px-2 py-1.5 text-right font-normal text-muted-foreground">
                  <span className="sr-only">
                    <Trans>Row</Trans>
                  </span>
                </th>
                {table.header.map((name, col) => {
                  const on = sort?.col === col;
                  const Icon = on ? (sort.descending ? ArrowDown : ArrowUp) : ArrowUpDown;
                  const number = table.kinds[col] === "number";
                  const place = col + 1;
                  const label = name || t`Column ${place}`;
                  return (
                    <th
                      key={col}
                      scope="col"
                      aria-sort={on ? (sort.descending ? "descending" : "ascending") : "none"}
                      className={cn("sticky top-0 z-10 border-b border-border bg-card p-0 font-medium", number ? "text-right" : "text-left")}
                    >
                      <button
                        type="button"
                        onClick={() => pressed(col)}
                        title={t`Sort by ${label}`}
                        className={cn(
                          "flex w-full items-center gap-1 whitespace-nowrap px-2 py-1.5 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring outline-none",
                          number && "flex-row-reverse",
                        )}
                      >
                        <span className="max-w-[16rem] truncate">{label}</span>
                        <Icon className={cn("size-3 shrink-0", on ? "text-foreground" : "text-muted-foreground")} aria-hidden="true" />
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ cells, n }) => {
                const first = cells[0] || "";
                return (
                <tr
                  key={n}
                  data-pin-block={`row-${n}`}
                  data-pin-label={t`Row ${n}: ${first}`.slice(0, 120)}
                  data-pin-pointer={`/rows/${n}`}
                  className="hover:bg-muted/50"
                >
                  <td className="border-b border-border/60 px-2 py-1 text-right tabular-nums text-muted-foreground">{n}</td>
                  {cells.map((value, col) => (
                    <td
                      key={col}
                      title={value.length > 40 ? value : undefined}
                      className={cn(
                        "max-w-[24rem] truncate border-b border-border/60 px-2 py-1",
                        table.kinds[col] === "number" && "text-right tabular-nums",
                      )}
                    >
                      {value}
                    </td>
                  ))}
                </tr>
                );
              })}
            </tbody>
          </table>
          {table.total === 0 && (
            <p className="px-4 py-6 text-sm text-muted-foreground">
              <Trans>Only a header row, no rows under it.</Trans>
            </p>
          )}
        </div>
      </Whole>
    </ZoomBox>
  );
}

/** The browser's own PDF viewer, where it has one; a card where it does not. */
function PdfPreview({ file, onDownload }) {
  const { t } = useLingui();
  const height = useWindow();
  const url = useObjectUrl(file.blob, "application/pdf");
  // Read after mount: the server has no navigator, and the first render must match.
  const [viewer, setViewer] = useState(null);
  useEffect(() => setViewer(typeof navigator !== "undefined" && navigator.pdfViewerEnabled !== false), []);
  if (viewer === false) {
    return <FileCard file={file} onDownload={onDownload} reason={t`This window cannot show a PDF. Download it to read it.`} />;
  }
  return (
    <ZoomBox clip>
      <Whole file={file} className={height === "h-full" ? "h-full" : undefined}>
        {url && viewer ? (
          <iframe title={file.name} src={url} className={cn("block w-full rounded-xl border-0 bg-muted", height)} />
        ) : (
          <div className={cn("rounded-xl bg-muted/50", height)} />
        )}
        <PinCatcher />
      </Whole>
    </ZoomBox>
  );
}

function ImagePreview({ file }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  const url = useObjectUrl(file.blob, file.type);
  return (
    <ZoomBox>
      <Whole file={file} className={focused ? "flex h-full items-center justify-center p-6" : undefined}>
        {url ? (
          <img
            src={url}
            alt={file.name}
            className={cn("block object-contain", focused ? "mx-auto max-h-full max-w-full rounded-lg" : "h-auto w-full rounded-xl")}
          />
        ) : (
          <div className="min-h-32 rounded-lg bg-muted/50" />
        )}
      </Whole>
    </ZoomBox>
  );
}

function PlayerPreview({ file }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  const url = useObjectUrl(file.blob, file.type);
  const video = file.kind === Preview.VIDEO;
  return (
    <ZoomBox>
      <Whole file={file} className={focused ? "mx-auto w-full max-w-3xl p-6" : video ? undefined : "p-3"}>
        {url &&
          (video ? (
            // The fragment makes WebKit draw a first frame instead of black (see AssetMedia).
            <video src={`${url}#t=0.1`} controls playsInline preload="metadata" aria-label={file.name} className={cn("block bg-black", focused ? cn("mx-auto max-w-full rounded-lg", CLIP) : "h-auto w-full rounded-xl")} />
          ) : (
            <audio src={url} controls preload="metadata" aria-label={file.name} className="w-full" />
          ))}
      </Whole>
    </ZoomBox>
  );
}

function JsonPreview({ file }) {
  const height = useFrameMode() === FrameMode.FOCUS ? "h-full" : CLIP;
  const read = useMemo(() => readJson(file.text), [file]);
  if (read.error !== undefined) return <TextPreview file={file} problem={read.error} />;
  return (
    <ZoomBox clip>
      <Whole file={file}>
        {file.truncated && (
          <Note>
            <TruncatedNote />
          </Note>
        )}
        <div className={cn("overflow-auto rounded-xl px-4 py-3 font-mono text-xs leading-5", height)}>
          <JsonNode value={read.value} depth={0} />
        </div>
      </Whole>
    </ZoomBox>
  );
}

/** One value of a JSON tree. An object or a list folds; the first two
 *  levels open, and a closed one draws none of what is inside it. */
function JsonNode({ value, name = null, depth }) {
  const [open, setOpen] = useState(depth < 2);
  const key = name !== null && <span className="text-muted-foreground">{JSON.stringify(name)}: </span>;
  if (value === null || typeof value !== "object") {
    const tone = typeof value === "string" ? "text-success" : typeof value === "number" ? "text-info" : "text-muted-foreground";
    return (
      <div className="break-words pl-4">
        {key}
        <span className={tone}>{JSON.stringify(value)}</span>
      </div>
    );
  }
  const list = Array.isArray(value);
  const entries = list ? value.map((v, i) => [i, v]) : Object.entries(value);
  const more = entries.length - JSON_ITEMS_SHOWN;
  const summary = list
    ? plural(entries.length, { one: "# item", other: "# items" })
    : plural(entries.length, { one: "# key", other: "# keys" });
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="pl-4">
      <summary className="-ml-4 flex cursor-pointer list-none items-center gap-1 rounded hover:bg-muted [&::-webkit-details-marker]:hidden">
        <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden="true" />
        <span>
          {key}
          {list ? "[" : "{"}
          {!open && (
            <>
              <span className="text-muted-foreground"> {summary} </span>
              {list ? "]" : "}"}
            </>
          )}
        </span>
      </summary>
      {open && (
        <>
          {entries.slice(0, JSON_ITEMS_SHOWN).map(([k, v]) => (
            <JsonNode key={k} name={list ? null : k} value={v} depth={depth + 1} />
          ))}
          {more > 0 && (
            <div className="pl-4 text-muted-foreground">
              <Trans>and {more} more</Trans>
            </div>
          )}
          <div className="-ml-4 pl-4">{list ? "]" : "}"}</div>
        </>
      )}
    </details>
  );
}

function TextPreview({ file, problem = "" }) {
  const height = useFrameMode() === FrameMode.FOCUS ? "h-full" : CLIP;
  if (!file.text.trim()) return <EmptyText file={file} />;
  return (
    <ZoomBox clip>
      <Whole file={file}>
        {problem && (
          <Note>
            <Trans>This is not valid JSON ({problem}), so here it is as text.</Trans>
          </Note>
        )}
        {file.truncated && (
          <Note>
            <TruncatedNote />
          </Note>
        )}
        <pre className={cn("overflow-auto whitespace-pre-wrap break-words rounded-xl px-4 py-3 font-mono text-xs leading-5", height)}>
          {file.text}
        </pre>
      </Whole>
    </ZoomBox>
  );
}

function EmptyText({ file }) {
  return (
    <ZoomBox>
      <Whole file={file}>
        <p className="px-4 py-6 text-sm text-muted-foreground">
          <Trans>This file is empty.</Trans>
        </p>
      </Whole>
    </ZoomBox>
  );
}

/** What the board cannot draw: what it is, how big, and a way to take it. */
export function FileCard({ file, onDownload, reason = "" }) {
  const { t, i18n } = useLingui();
  const Icon = fileIcon(file.kind === Preview.CARD ? Preview.CARD : file.kind);
  const label = fileLabel(file.name, file.type);
  const size = formatBytes(file.size, { locale: i18n.locale });
  const why = reason || (file.tooBig ? t`Too big to show here.` : t`The board cannot show this kind of file.`);
  return (
    <ZoomBox>
      <Whole file={file} className="flex items-center gap-4 px-4 py-5">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
          <Icon className="size-6" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{file.name}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{[label, size].filter(Boolean).join(" · ")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{why}</p>
        </div>
        {onDownload && (
          <Button variant="outline" size="sm" onClick={onDownload}>
            <Download />
            <Trans>Download</Trans>
          </Button>
        )}
      </Whole>
    </ZoomBox>
  );
}
