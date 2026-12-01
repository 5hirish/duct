"use client";

// PROTOTYPE, preview only: the SEO audit as an artifact. Nothing here is
// routed, translated or wired to the backend. The artifact is
// lib/__fixtures__/siteHealth.mjs (manifest, layout, own blocks, two runs);
// this file is the host that draws it.
//
// What this is testing:
//   1. A report that answers one question, "what do I do next and what do I
//      get for it": an overview, five actions, one proof row. Everything
//      else is behind a door. Today's report is thirteen screens; the first
//      pass of this prototype was nine blocks and still read as a report.
//   2. The data is the contract and the view is free: every number comes
//      from the run through a JSON Pointer, so a refresh writes data only
//      and "since last time" is two runs compared in code.
//   3. A layout that mixes Duct's blocks with the artifact's own. Own blocks
//      run in sandboxed frames and talk to this host in MCP Apps messages:
//      they are handed the theme and their slice of the data, and can only
//      say what the pointer is on. Their files are used exactly as written.
//   4. Motion that says something: the wheel fills to each score, the bar
//      grows fix by fix into the total, the line draws up to today.
//   5. The connect ask sitting in the picture it would fill.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUp, Check, ChevronRight, RefreshCw, Share2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { LOGOS } from "@/components/connections/logos";
import { compactNumber, formatDate } from "@/lib/format";
import { APPS_PROTOCOL, META_THEME, PICK, UI, hostContext } from "@/lib/artifactFormat";
import { withFramePolicy } from "@/lib/framePolicy";
import { cn } from "@/lib/utils";
import { FIRST_RUN, LAYOUT, MANIFEST, MOTION, OWN_BLOCKS, SECOND_RUN } from "@/lib/__fixtures__/siteHealth.mjs";

const BY_ID = Object.fromEntries(LAYOUT.components.map((c) => [c.id, c]));

/** RFC 6901: "/cost/kpis" into the run. Undefined when any step is missing. */
function pointer(data, path) {
  if (path === "" || path === "/") return data;
  return path
    .slice(1)
    .split("/")
    .reduce((at, key) => (at == null ? undefined : at[key.replace(/~1/g, "/").replace(/~0/g, "~")]), data);
}

/** A layout value with its bindings filled in from the run. */
function resolve(value, data) {
  if (Array.isArray(value)) return value.map((v) => resolve(v, data));
  if (value && typeof value === "object") {
    if (typeof value["@path"] === "string") return pointer(data, value["@path"]);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, data)]));
  }
  return value;
}

const connected = (block, data) => (block.needs || []).every((ref) => data.connected.includes(ref));

// --- The host ------------------------------------------------------------------

function Layout({ data, lens, picked, onPick }) {
  const draw = (id) => {
    const block = BY_ID[id];
    if (!block) return null;
    // A block that needs a source the project has not connected, or data the
    // run does not hold, is left out. The page closes up around it.
    if (!connected(block, data)) return null;
    if ("when" in block && resolve(block.when, data) == null) return null;
    const Part = BLOCKS[block.component];
    if (!Part) return null;
    const body = <Part key={id} block={resolve(block, data)} ctx={{ data, lens, picked, onPick, draw }} />;
    if (block.component === "Column" || block.component === "Row") return body;
    return (
      <Origin key={id} lens={lens} name={block.component}>
        {body}
      </Origin>
    );
  };
  return draw("root");
}

/** The lens: what draws each block. Off, it is only a wrapper. */
function Origin({ lens, own = false, name, children, className }) {
  if (!lens) return <div className={cn("min-w-0", className)}>{children}</div>;
  return (
    <div className={cn("relative min-w-0 rounded-2xl outline-dashed outline-1 outline-offset-4", own ? "outline-brand" : "outline-border", className)}>
      <span
        className={cn(
          "absolute -top-3.5 right-3 z-10 whitespace-nowrap rounded-full border bg-background px-2 py-0.5 font-mono text-2xs",
          own ? "border-brand text-brand" : "border-border text-muted-foreground",
        )}
      >
        {own ? "Own block" : "Duct block"} · {name}
      </span>
      {children}
    </div>
  );
}

function Column({ block, ctx }) {
  return <div className="flex min-w-0 flex-col gap-8">{block.children.map(ctx.draw)}</div>;
}

// A row stacks until its container has room for both, then splits by weight.
const SPLIT = { "3:2": "@4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" };
function Row({ block, ctx }) {
  const parts = block.children.map(ctx.draw).filter(Boolean);
  if (parts.length === 0) return null;
  return <div className={cn("grid min-w-0 items-stretch gap-4 [&>*]:flex [&>*]:flex-col [&>*>*]:flex-1", SPLIT[block.weights?.join(":")])}>{parts}</div>;
}

// --- An own block, framed ---------------------------------------------------------

/** What the host knows that a sandboxed page cannot read: the theme, as MCP Apps passes it. */
function readHost() {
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
    // The artifact names no colours of its own, so it takes Duct's.
    accents: { primary: token("--primary"), onPrimary: token("--primary-foreground"), secondary: token("--chart-5") },
  };
}

/**
 * One of the artifact's own blocks, framed, with the host's end of MCP Apps
 * (lib/artifactFormat.js UI). The page asks to initialise and is given the
 * host's context; once it says it is ready it is sent its data as a tool
 * result, and again whenever the data or the theme changes. It has no
 * permissions here, so any request it makes beyond that is refused.
 *
 * Not the spec's sandbox proxy: the frame has no origin at all and the frame
 * policy blocks every request, which is stricter than the proxy asks for.
 */
function OwnFrame({ id, input, className, style, onPick }) {
  const block = BY_ID[id];
  const frame = useRef(null);
  // Counts handshakes, not a flag: a frame that reloads shakes hands again.
  const [ready, setReady] = useState(0);
  // The theme is a class on <html> that can change under a mounted frame.
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme((n) => n + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, []);
  const doc = useMemo(() => withFramePolicy(OWN_BLOCKS[block.src]), [block.src]);
  // A sandboxed frame has an opaque origin, so "*" is the only target that reaches it.
  const post = useCallback((message) => frame.current?.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, "*"), []);
  // The page speaks first, the moment it loads, so the host has to be
  // listening before the frame exists. A frame in the server's markup loads
  // before this component has hydrated and its first message is lost: the
  // frame is created only once mounted, and the listener is attached in a
  // layout effect, which runs before the browser can load it.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useLayoutEffect(() => {
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data;
      if (m?.jsonrpc !== "2.0" || typeof m.method !== "string") return;
      if (m.method === UI.initialize) {
        post({ id: m.id, result: { protocolVersion: APPS_PROTOCOL, hostInfo: { name: "Duct", version: "prototype" }, hostCapabilities: {}, hostContext: readHost().context } });
      } else if (m.method === UI.initialized) {
        post({ method: UI.toolInput, params: { arguments: {} } });
        setReady((n) => n + 1);
      } else if (m.method === PICK) {
        onPick?.(typeof m.params?.id === "string" ? m.params.id : null);
      } else if (m.id != null) {
        post({ id: m.id, error: { code: -32601, message: "Method not found" } });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onPick, post]);
  const json = JSON.stringify(input);
  useEffect(() => {
    if (!ready) return;
    const host = readHost();
    post({ method: UI.contextChanged, params: host.context });
    post({ method: UI.toolResult, params: { content: [], structuredContent: JSON.parse(json), _meta: { [META_THEME]: host.accents } } });
  }, [ready, json, theme, post]);
  useEffect(() => () => post({ id: "teardown", method: UI.teardown, params: { reason: "unmounted" } }), [post]);
  if (!mounted) return <div className={className} style={style} aria-hidden />;
  return (
    <iframe ref={frame} title={block.label} srcDoc={doc} sandbox="allow-scripts" data-own={id} className={cn("block w-full border-0 bg-transparent", className)} style={style} />
  );
}

// --- Duct's blocks -----------------------------------------------------------------

function Overview({ block, ctx }) {
  const { score, value, changes } = block;
  const wheel = resolve(BY_ID[block.wheel].data, ctx.data);
  const bar = resolve(BY_ID[block.bar].data, ctx.data);
  const [area, setArea] = useState(null);
  const shown = wheel.areas.find((a) => a.id === area);
  const weakest = [...wheel.areas].sort((a, b) => a.score - b.score)[0];
  const moved = typeof score.previous === "number" ? score.value - score.previous : null;
  return (
    <Card className="gap-6 p-6 @3xl:flex-row @3xl:items-center @3xl:gap-6">
      <div className="mx-auto flex w-full max-w-[28.75rem] shrink-0 flex-col items-center gap-1 @3xl:mx-0 @3xl:w-[26rem] @5xl:w-[28.75rem]">
        <Origin lens={ctx.lens} own name={BY_ID[block.wheel].src} className="w-full">
          <div className="relative mx-auto aspect-square w-60 @md:aspect-[460/300] @md:w-full">
            <OwnFrame id={block.wheel} input={wheel} className="h-full" onPick={setArea} />
            {/* The number is the host's: it is text, it is read out, it takes the type. */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <p className="text-5xl font-semibold leading-none tracking-tight tabular-nums">{score.value}</p>
              <p className="mt-1 text-xs text-muted-foreground">out of 100</p>
              {moved !== null && (
                <p className="mt-1 inline-flex items-center gap-0.5 text-xs font-medium text-success tabular-nums">
                  <ArrowUp className="size-3" aria-label="up" />
                  {moved}
                </p>
              )}
            </div>
          </div>
        </Origin>
        <p className="h-4 text-center text-xs text-muted-foreground @md:sr-only" aria-live="polite">
          {shown ? `${shown.label} · ${shown.score}` : `Nine areas. Weakest: ${weakest.label}, ${weakest.score}`}
        </p>
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-5">
        <div className="flex flex-col gap-2.5">
          <Badge variant="outline" className="w-fit font-normal">{score.band}</Badge>
          <p className="max-w-[26ch] text-2xl font-semibold leading-tight tracking-tight text-balance @5xl:text-3xl">{score.verdict}</p>
        </div>

        <div className="flex flex-col gap-2.5">
          {value ? (
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-4xl font-semibold leading-none tracking-tight text-success tabular-nums">+{value.recoverable}</span>
              <span className="text-sm text-muted-foreground">{block.worth}</span>
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="flex size-6 shrink-0 items-center justify-center [&_img]:size-5">{LOGOS.gsc}</span>
              <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">{block.empty}</p>
              <Button variant="outline" size="sm">Connect Search Console</Button>
            </div>
          )}
          <Origin lens={ctx.lens} own name={BY_ID[block.bar].src}>
            <OwnFrame id={block.bar} input={bar} style={{ height: 50 }} onPick={ctx.onPick} />
          </Origin>
        </div>

        {changes && (
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-4 text-sm">
            <span className="font-medium">Since {formatDate(changes.since, { withYear: false })}</span>
            <span className="tabular-nums text-muted-foreground">
              Score {changes.score_from} <ArrowRight className="inline size-3.5 align-[-2px]" aria-label="to" /> <span className="font-medium text-foreground">{score.value}</span>
            </span>
            <span className="inline-flex items-center gap-1 text-success">
              <Check className="size-3.5" aria-hidden /> {changes.fixed.length} fixed
            </span>
            {value && <span className="tabular-nums text-success">+{value.recovered} clicks won back</span>}
          </p>
        )}
      </div>
    </Card>
  );
}

const IMPACT_WORD = { high: "High impact", medium: "Medium impact", low: "Low impact" };
const EFFORT_STEPS = { low: 1, medium: 2, high: 3 };

/** How long it takes, as three bars and the words. */
function Effort({ item }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn("w-1 rounded-full", n <= EFFORT_STEPS[item.effort] ? "bg-foreground/70" : "bg-border")} style={{ height: 4 + n * 3 }} />
        ))}
      </span>
      {item.takes}
    </span>
  );
}

function Gain({ item, big = false }) {
  if (item.gain == null) return <span className={cn("font-semibold", big ? "text-2xl" : "text-base")}>{IMPACT_WORD[item.impact]}</span>;
  return (
    <span className={cn("flex", big ? "items-baseline gap-1.5" : "flex-col gap-1")}>
      <span className={cn("font-semibold leading-none tracking-tight text-success tabular-nums", big ? "text-5xl" : "text-3xl")}>+{item.gain}</span>
      <span className="whitespace-nowrap text-xs text-muted-foreground">clicks a month</span>
    </span>
  );
}

function ActionCards({ block, ctx }) {
  const [first, ...rest] = block.items;
  const lit = (id) => ctx.picked === id && "ring-2 ring-primary/50";
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <ol className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-4">
        <li className="@xl:col-span-2 @4xl:row-span-2">
          <Card className={cn("h-full gap-5 border-primary/40 p-6 transition-shadow", lit(first.id))}>
            <p className="flex items-center gap-2.5">
              <span className="flex size-7 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground" aria-hidden>{first.rank}</span>
              <span className="text-sm font-medium text-brand">Start here</span>
            </p>
            <div className="flex flex-col gap-2">
              <h3 className="max-w-[24ch] text-2xl font-semibold leading-tight tracking-tight text-balance">{first.title}</h3>
              <p className="max-w-prose text-sm text-muted-foreground">{first.why}</p>
            </div>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
              <div className="flex flex-col gap-2.5">
                <Gain item={first} big />
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Effort item={first} />
                  {first.pages > 0 && <span className="text-xs text-muted-foreground">{first.pages} pages</span>}
                </p>
              </div>
              <Button size="lg">
                Fix it with Duct
                <ArrowRight data-icon="inline-end" />
              </Button>
            </div>
          </Card>
        </li>
        {rest.map((item) => (
          <li key={item.id}>
            <Card className={cn("h-full gap-3 p-4 transition-shadow", lit(item.id))}>
              <p className="flex items-center justify-between gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden>{item.rank}</span>
                <Effort item={item} />
              </p>
              <h3 className="line-clamp-3 text-sm font-medium leading-snug">{item.title}</h3>
              <div className="mt-auto flex items-end justify-between gap-2 pt-1">
                <Gain item={item} />
                <Button size="sm" variant="outline" className="shrink-0">
                  Fix it
                  <ArrowRight data-icon="inline-end" />
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** A line over time, from the block's `spec` (mark and encoding) and its rows. */
function Chart({ block }) {
  const rows = block.data || [];
  const { x, y } = block.spec.encoding;
  const W = 480, H = 150;
  const values = rows.map((r) => r[y.field]);
  const max = Math.max(...values), min = Math.min(...values) * 0.8;
  const px = (i) => (i / (rows.length - 1)) * W;
  const py = (v) => 6 + (1 - (v - min) / (max - min)) * (H - 6);
  const line = rows.map((r, i) => `${i ? "L" : "M"}${px(i).toFixed(1)} ${py(r[y.field]).toFixed(1)}`).join(" ");
  const at = block.mark ? rows.findIndex((r) => r[x.field] === block.mark.date) : -1;
  const last = rows.length - 1;
  const pct = (n, of) => `${((n / of) * 100).toFixed(2)}%`;
  return (
    <Card className="gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <div className="pt-6">
        <div className="relative h-40" role="img" aria-label={`${block.title} ${values[0]} clicks on the first day, ${values[last]} on the last`}>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block size-full overflow-visible" aria-hidden>
            <defs>
              <linearGradient id="health-trend" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="var(--primary)" stopOpacity="0.2" />
                <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {/* The line is uncovered left to right: a dash trick breaks under a stroke that does not scale. */}
            <clipPath id="health-reveal">
              <rect className="dh-reveal" x="0" y="-10" width={W} height={H + 20} />
            </clipPath>
            <g clipPath="url(#health-reveal)">
              <path d={`${line} L${W} ${H} L0 ${H} Z`} fill="url(#health-trend)" />
              <path d={line} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          {at >= 0 && (
            <div className="dh-fade absolute -top-6 bottom-0 border-l border-dashed border-chart-5" style={{ left: pct(px(at), W), animationDelay: "1100ms" }}>
              <span className="absolute right-1.5 top-0 whitespace-nowrap text-xs font-medium">{block.mark.label}</span>
            </div>
          )}
          <span className="dh-fade absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-card" style={{ left: "100%", top: pct(py(values[last]), H), animationDelay: "1300ms" }} />
        </div>
        <div className="mt-1.5 flex justify-between border-t border-border pt-1.5 text-xs text-muted-foreground">
          <span>{formatDate(rows[0][x.field], { withYear: false })}</span>
          <span>{formatDate(rows[last][x.field], { withYear: false })}</span>
        </div>
      </div>
      {block.note && <p className="text-xs text-muted-foreground">{block.note}</p>}
    </Card>
  );
}

function DoneList({ block }) {
  return (
    <Card variant="quiet" className="gap-4">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <ul className="flex flex-col gap-3.5">
        {block.items.map((d) => (
          <li key={d.id} className="flex items-start gap-3 text-sm">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-success/15 text-success" aria-hidden>
              <Check className="size-3.5" />
            </span>
            <div className="min-w-0">
              <p className="font-medium">{d.title}</p>
              <p className="text-success">{d.effect}</p>
            </div>
          </li>
        ))}
      </ul>
      {block.fresh?.length > 0 && (
        <p className="mt-auto border-t border-border/60 pt-3 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{block.fresh.length} new since then:</span> {block.fresh.map((n) => n.title).join("; ")}
        </p>
      )}
    </Card>
  );
}

/** Everything else, one click away: the page says it exists and how much. */
function Details({ block }) {
  const atRisk = (block.pages || []).reduce((n, p) => n + p.at_risk, 0);
  const doors = [
    { label: "Everything found", count: `${block.findings.length} findings across ${block.areas.length} areas` },
    block.pages && { label: "Pages losing the most", count: `${block.pages.length} pages, ${compactNumber(atRisk)} clicks at risk` },
    { label: "Already working", count: `${block.wins.length} things to leave alone` },
  ].filter(Boolean);
  return (
    <ul className={cn("grid gap-3", doors.length === 3 ? "@2xl:grid-cols-3" : "@2xl:grid-cols-2")}>
      {doors.map((d) => (
        <li key={d.label} className="min-w-0">
          {/* The card is the box; the button's hit area is stretched over all of it. */}
          <Card size="sm" className="flex-row items-center gap-3 py-3 transition-colors hover:bg-muted/50">
            <button type="button" aria-expanded="false" className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
              <span className="block text-sm font-medium">{d.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{d.count}</span>
            </button>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Card>
        </li>
      ))}
    </ul>
  );
}

const BLOCKS = { Column, Row, Overview, ActionCards, Chart, DoneList, Details };

// --- The scene ---------------------------------------------------------------------

const RUNS = { first: FIRST_RUN, refreshed: SECOND_RUN };

export function SiteHealthScene({ run = "first", lens = false }) {
  const data = RUNS[run];
  const [picked, setPicked] = useState(null);
  const onPick = useCallback((id) => setPicked(id), []);
  const counts = useMemo(() => {
    const own = LAYOUT.components.filter((c) => c.component === "Own").length;
    const boxes = LAYOUT.components.filter((c) => c.component === "Column" || c.component === "Row").length;
    return { own, duct: LAYOUT.components.length - own - boxes };
  }, []);
  const status = [
    data.site,
    `${data.run.pages_read} pages read`,
    data.changes ? `Refreshed ${formatDate(data.run.at)}` : formatDate(data.run.at),
  ].join(" · ");
  return (
    <div>
      {/* The host's half of the motion: the same keyframes the own blocks carry. */}
      <style>{MOTION}</style>
      <Page>
        <PageHeader
          title={MANIFEST.title}
          status={status}
          actions={
            <>
              <Button variant="outline">
                <Share2 data-icon="inline-start" />
                Share
              </Button>
              <Button variant="outline">
                <RefreshCw data-icon="inline-start" />
                Refresh
              </Button>
            </>
          }
        />
        <Layout data={data} lens={lens} picked={picked} onPick={onPick} />
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>By {MANIFEST.author.name} · v{MANIFEST.version}</span>
          <span aria-hidden>·</span>
          <span>{counts.duct} Duct blocks, {counts.own} of its own</span>
          <span aria-hidden>·</span>
          <span>Reads your site{data.connected.length > 0 ? " and Search Console" : ""}. Sends nothing anywhere.</span>
        </p>
      </Page>
    </div>
  );
}
