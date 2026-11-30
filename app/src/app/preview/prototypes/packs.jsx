"use client";

// PROTOTYPE, preview only: Home that opens on three visual reports, and one
// report pack opened. Nothing here is routed, translated or wired to the
// backend; it exists to judge the idea before a spec is written. The shape
// under test is lib/__fixtures__/packs.mjs, which says why each field exists.
//
// Three things this is testing:
//   1. A report tile whose cover is drawn from data, not a screenshot, so it
//      takes the theme and shows example numbers until the real ones exist.
//   2. The connect ask sitting on the report it unlocks, in place of a
//      separate "connect a source" card.
//   3. An applet block: a picture that runs in a sandboxed frame from a data
//      contract, while the host keeps every word around it.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardFooter, CardTitle } from "@/components/ui/card";
import { Page, PageHeader, Section, TileGrid } from "@/components/ui/page";
import { LOGOS } from "@/components/connections/logos";
import DeskComposer from "@/components/insights/desk/DeskComposer";
import { DeskNotes, DeskRows } from "@/components/insights/desk/DeskQueue";
import GrowthReportView from "@/components/content/report/GrowthReportView";
import { arrangeDesk } from "@/lib/desk";
import { AUTONOMY_ASK } from "@/lib/projectsApi";
import { cn } from "@/lib/utils";
import { GROWTH_REPORT } from "@/lib/__fixtures__/growthReport.mjs";
import { FLOW_STAGES, GOALS, PACKS, packsForGoal } from "@/lib/__fixtures__/packs.mjs";

const NAMES = { gsc: "Search Console", ga4: "Analytics", google_ads: "Google Ads", stripe: "Stripe" };

// --- The applet tier ---------------------------------------------------------
//
// What a pack author would ship as `applet.html`: a page that draws one
// picture from `DATA` and nothing else. It gets no storage and no reach into
// the app (sandbox without same-origin). The host passes the data and the
// theme's colours in.
//
// The host also writes FRAME_POLICY into every applet page, first thing in
// <head>, so an applet cannot leave it out: the page may run its own inline
// script and style and nothing else, and it may not request anything.
// Checked inside both applets: inline script, WebGL and canvas readback work
// under it. What the page that holds the frame must add before an applet from
// anyone but Duct is shown to a signed-in person is a decision for the spec.
const FRAME_POLICY =
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ` +
  `script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:">`;

const FLOW_APPLET = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas id="c"></canvas><script>
const DATA = __DATA__;
const cv = document.getElementById("c"), ctx = cv.getContext("2d");
const st = DATA.stages, n = st.length, C = DATA.colors;
// Square-root scale: on a linear one the last stage is a hairline.
const frac = st.map((s) => Math.sqrt(s.value / st[0].value));
let W = 0, H = 0, parts = [];
const xs = (i) => (W * (i + 0.5)) / n;
const half = (i) => Math.max(2.5, frac[i] * H * 0.4);
const mid = () => H * 0.5;
const ease = (t) => t * t * (3 - 2 * t);
function halfAt(x) {
  if (x <= xs(0)) return half(0);
  if (x >= xs(n - 1)) return half(n - 1);
  const seg = W / n, i = Math.min(n - 2, Math.floor((x - xs(0)) / seg));
  return half(i) + (half(i + 1) - half(i)) * ease((x - xs(i)) / seg);
}
// One number decides both a particle's lane and how far it gets: a lane
// further from the centre meets the narrowing edge sooner, and leaves there.
function spawn(p, anywhere) {
  p.x = anywhere ? Math.random() * W : -8;
  p.r = Math.random() * (anywhere ? halfAt(p.x) / half(0) : 1);
  p.side = Math.random() < 0.5 ? -1 : 1;
  p.v = (38 + Math.random() * 46) * Math.max(0.7, W / 640);
  p.size = 1.1 + Math.random() * 1.1;
  p.out = 0; p.y = mid() + p.side * p.r * half(0);
  return p;
}
function size() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const want = Math.round(Math.min(240, Math.max(70, W / 4)));
  parts = Array.from({ length: want }, () => spawn({}, true));
}
function band() {
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, "transparent"); g.addColorStop(0.06, C.water);
  g.addColorStop(0.94, C.water); g.addColorStop(1, "transparent");
  ctx.beginPath();
  for (let x = 0; x <= W; x += 4) ctx.lineTo(x, mid() - halfAt(x));
  for (let x = W; x >= 0; x -= 4) ctx.lineTo(x, mid() + halfAt(x));
  ctx.closePath(); ctx.globalAlpha = 0.16; ctx.fillStyle = g; ctx.fill();
  ctx.globalAlpha = 0.5; ctx.strokeStyle = C.ink; ctx.lineWidth = 1;
  for (let i = 0; i < n; i++) {
    ctx.beginPath(); ctx.setLineDash([2, 3]);
    ctx.moveTo(xs(i) + 0.5, mid() - half(0) - 6); ctx.lineTo(xs(i) + 0.5, mid() + half(0) + 6);
    ctx.globalAlpha = 0.22; ctx.stroke();
  }
  ctx.setLineDash([]);
}
function frame(dt) {
  ctx.clearRect(0, 0, W, H); band();
  for (const p of parts) {
    p.x += p.v * dt;
    const reach = p.r * half(0), edge = halfAt(p.x);
    if (!p.out && reach > edge) p.out = 0.001;
    if (p.out) {
      // Leaving: slows, drifts off the edge it met, and fades over a second.
      p.out += dt; p.y += p.side * (10 + 34 * p.out) * dt; p.x -= p.v * dt * 0.55;
      ctx.globalAlpha = Math.max(0, 0.85 * (1 - p.out / 1.1)); ctx.fillStyle = C.mute;
    } else {
      p.y = mid() + p.side * reach; ctx.globalAlpha = 0.9; ctx.fillStyle = C.water;
    }
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.2832); ctx.fill();
    if (p.x > W + 8 || p.out > 1.1) spawn(p, false);
  }
  ctx.globalAlpha = 1;
}
size(); addEventListener("resize", size);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
if (still) frame(0);
else {
  let last = performance.now();
  (function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!document.hidden) frame(dt);
    requestAnimationFrame(tick);
  })(last);
}
</script></body></html>`;

const APPLETS = { flow: FLOW_APPLET };

/**
 * One applet, framed. The host reads the theme's colours and hands them in
 * with the data, because a sandboxed page cannot see the app's CSS.
 *
 * `source` is the applet's page when it is not one of the built-ins.
 * `onEvent` receives what the applet posts back (`{ duct: "applet", type,
 * ... }`): the one channel out of the frame, and it carries data, never
 * markup. A message from any other window is dropped.
 */
export function PackApplet({ applet, source, data, title, className, onEvent }) {
  const [doc, setDoc] = useState("");
  const frame = useRef(null);
  // The theme is a class on <html> that can change under a mounted applet
  // (the theme switch, or a parent's effect that runs after this one, which
  // drew a light picture on a dark page). Counting the changes re-reads the
  // colours and rebuilds the page, since the frame cannot see them itself.
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme((n) => n + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const token = (name) => css.getPropertyValue(name).trim();
    const payload = {
      ...data,
      colors: {
        water: token("--info"),
        ink: token("--foreground"),
        mute: token("--muted-foreground"),
        card: token("--card"),
        series: [1, 2, 3, 4, 5].map((n) => token(`--chart-${n}`)),
      },
    };
    // "<" escaped so no value can close the script element it is written into.
    const json = JSON.stringify(payload).replace(/</g, "\\u003c");
    // The policy goes first in <head>: it governs only what comes after it.
    setDoc((source || APPLETS[applet]).replace("<head>", `<head>${FRAME_POLICY}`).replace("__DATA__", json));
  }, [applet, source, data, theme]);
  useEffect(() => {
    if (!onEvent) return undefined;
    const onMessage = (e) => {
      if (e.source !== frame.current?.contentWindow) return;
      if (e.data?.duct === "applet" && typeof e.data.type === "string") onEvent(e.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onEvent]);
  if (!doc) return <div className={className} aria-hidden />;
  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={doc}
      sandbox="allow-scripts"
      loading="lazy"
      className={cn("block w-full border-0 bg-transparent", className)}
    />
  );
}

// --- Covers: a tile's picture, drawn from the pack's sample data -------------

function ScoreCover({ cover }) {
  const r = 30, c = 2 * Math.PI * r;
  return (
    <div className="flex h-full items-center gap-5 px-5">
      <svg viewBox="0 0 80 80" className="size-20 shrink-0 -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--border)" strokeWidth="7" />
        <circle
          cx="40" cy="40" r={r} fill="none" stroke="var(--primary)" strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${(cover.score / 100) * c} ${c}`}
        />
      </svg>
      <div className="min-w-0">
        <p className="text-3xl font-semibold leading-none tabular-nums">
          {cover.score}
          <span className="text-sm font-normal text-muted-foreground"> / 100</span>
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {cover.problems} problems · {cover.notes} notes
        </p>
      </div>
    </div>
  );
}

function SparkCover({ cover }) {
  const { series } = cover;
  const max = Math.max(...series), min = Math.min(...series);
  const pts = series.map((v, i) => [(i / (series.length - 1)) * 300, 70 - ((v - min) / (max - min)) * 58]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <div className="flex h-full flex-col justify-between">
      <p className="flex items-baseline gap-2 px-5 pt-4">
        <span className="text-2xl font-semibold leading-none tabular-nums">{cover.value}</span>
        <span className="text-xs text-muted-foreground">{cover.unit}</span>
        <span className="text-xs font-medium text-success">{cover.delta}</span>
      </p>
      <svg viewBox="0 0 300 76" preserveAspectRatio="none" className="h-20 w-full" aria-hidden>
        <defs>
          <linearGradient id="spark-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--chart-1)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--chart-1)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={`${line} L300 76 L0 76 Z`} fill="url(#spark-fill)" />
        <path d={line} fill="none" stroke="var(--chart-1)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

function PairsCover({ cover }) {
  const max = Math.max(...cover.pairs.flatMap((p) => [p.claimed, p.settled]));
  return (
    <div className="flex h-full flex-col justify-center gap-2.5 px-5">
      {cover.pairs.map((p) => (
        <div key={p.label} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-2">
          <span className="truncate text-2xs text-muted-foreground">{p.label}</span>
          <div className="flex flex-col gap-0.5">
            <span className="h-1.5 rounded-full bg-foreground/20" style={{ width: `${(p.claimed / max) * 100}%` }} />
            <span className="h-1.5 rounded-full bg-primary" style={{ width: `${(p.settled / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function RankCover({ cover }) {
  return (
    <div className="flex h-full flex-col justify-center gap-1.5 px-5">
      {cover.rows.map((v, i) => (
        <span
          key={i}
          className="h-2 rounded-full bg-primary"
          style={{ width: `${v}%`, opacity: 1 - i * 0.13 }}
        />
      ))}
    </div>
  );
}

function Cover({ pack }) {
  const { cover } = pack;
  if (cover.type === "score") return <ScoreCover cover={cover} />;
  if (cover.type === "spark") return <SparkCover cover={cover} />;
  if (cover.type === "pairs") return <PairsCover cover={cover} />;
  if (cover.type === "rank") return <RankCover cover={cover} />;
  return <PackApplet applet={cover.applet} data={cover.data} title={pack.title} className="h-full" />;
}

// --- The tile ----------------------------------------------------------------

function ReportTile({ pack }) {
  const missing = pack.missing[0];
  return (
    <Card size="sm" className="gap-3">
      {/* Kept out of the accessibility tree while it is an example, as
          DeskDayOne does: nobody is read an invented figure as fact. */}
      <div className="relative h-36 overflow-hidden rounded-lg bg-muted/50" aria-hidden={!pack.ready}>
        <Cover pack={pack} />
        {!pack.ready && (
          <span className="absolute right-2 top-2 rounded-full border bg-background/80 px-2 text-2xs font-medium leading-5 text-muted-foreground">
            Example
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <CardTitle>{pack.title}</CardTitle>
        <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{pack.promise}</p>
      </div>
      <CardFooter className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
          {pack.needs.length > 0 && (
            <span className="flex shrink-0 -space-x-1" aria-hidden>
              {pack.needs.map((id) => (
                <span key={id} className="flex size-5 items-center justify-center rounded-full border bg-background [&_img]:size-3 [&_svg]:size-3">
                  {LOGOS[id]}
                </span>
              ))}
            </span>
          )}
          <span className="truncate">by {pack.author.name}</span>
        </span>
        {pack.ready ? (
          <Button size="sm">Open report</Button>
        ) : pack.buildable ? (
          <Button size="sm" variant="outline">
            Build it <ArrowRight data-icon="inline-end" />
          </Button>
        ) : (
          <Button size="sm" variant="outline">Connect {NAMES[missing]}</Button>
        )}
      </CardFooter>
    </Card>
  );
}

// --- Scene 1: Home, right after onboarding -----------------------------------

const NOW = Date.now();
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const finding = (over) => ({
  kind: "conclusion", body: "", status: "proposed", confidence: "medium", importance: 6,
  recorded_at: ago(14), valid_to: null, superseded_by: null, entity_key: "", attribute: "", period: "",
  value: {}, source_refs: [{ artifact_id: "a-audit", slug: "seo-audit", version: 1, section: "Technical" }],
  ...over,
});
const AUDIT_FINDINGS = [
  finding({ id: "f1", kind: "incident", importance: 8, title: "Twelve product pages share one meta description, so Google rewrites their snippets" }),
  finding({ id: "f2", kind: "incident", importance: 7, title: "The blog is blocked by robots.txt and none of its 40 posts can rank" }),
  finding({ id: "f3", title: "The homepage targets 'workflow tool', a term the site never uses again" }),
  finding({ id: "f4", title: "Pricing and comparison pages are the strongest commercial pages and have no internal links from the blog" }),
  finding({ id: "f5", kind: "watch", importance: 5, title: "Core Web Vitals: LCP on mobile is 3.8s, driven by the hero image" }),
];

/** The composer's hint, cycling through what the picked reports answer. */
function useRotatingHint(hints, ms = 3800) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const timer = setInterval(() => setI((n) => n + 1), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return hints[i % hints.length];
}

export function PackHomeScene({ connected = [] }) {
  const [goal, setGoal] = useState("signups");
  const [autonomy, setAutonomy] = useState(AUTONOMY_ASK);
  const packs = useMemo(() => packsForGoal(goal, connected), [goal, connected]);
  const hint = useRotatingHint(packs.map((p) => p.ask));
  const desk = useMemo(
    () => arrangeDesk({ memories: AUDIT_FINDINGS, sourceCount: Math.max(1, connected.length) }),
    [connected]
  );
  // With sources connected the desk leads with its worst problem; here every
  // open problem is a plain row, because the reports are the lead.
  const rows = [desk.lead, ...desk.rows].filter(Boolean);
  const sources = connected.length;

  return (
    <div className="flex min-h-[calc(100svh-160px)] flex-col">
      <Page className="flex-1">
        <PageHeader
          size="hero"
          eyebrow="Good evening"
          title="Your audit is ready."
          status={`${rows.length} problems found · ${sources} ${sources === 1 ? "source" : "sources"} connected`}
        />

        <Section title="Start with a report">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-sm text-muted-foreground">What are you growing?</span>
            {GOALS.map((g) => (
              <Button
                key={g.id}
                type="button"
                size="xs"
                variant={g.id === goal ? "secondary" : "ghost"}
                aria-pressed={g.id === goal}
                onClick={() => setGoal(g.id)}
              >
                {g.id === goal && <Check data-icon="inline-start" />}
                {g.label}
              </Button>
            ))}
          </div>
          <TileGrid cols={3}>
            {packs.map((pack) => (
              <ReportTile key={pack.id} pack={pack} />
            ))}
          </TileGrid>
        </Section>

        {rows.length > 0 && <DeskRows rows={rows} more={desk.more} filed={desk.filed} title="Found in your audit" />}
        {desk.notes.length > 0 && <DeskNotes notes={desk.notes} total={desk.notesTotal} projectId="preview" />}
      </Page>

      <div className="sticky bottom-0 z-10 mt-auto bg-gradient-to-t from-background from-60% pb-4 pt-8">
        <DeskComposer
          project={{ id: "preview", name: "Brightloom" }}
          autonomy={autonomy}
          onAutonomyChange={setAutonomy}
          placeholder={hint}
        />
      </div>
    </div>
  );
}

// --- Scene 2: one pack, opened ------------------------------------------------

const PACK = PACKS.find((p) => p.id === "search-to-signup");
const REPORT = {
  ...GROWTH_REPORT,
  title: PACK.title,
  verdict: "Search sends 4,210 visitors a month and 61 sign up. Most of the loss is on the pricing page, before the form.",
  summary: "Three in four search visitors never reach pricing. Of those who do, one in five starts the form, and a quarter of those finish it.",
  takeaway: "Fix the step from pricing to the form before buying more traffic.",
  blocks: GROWTH_REPORT.blocks.filter((b) => b.block_type !== "kpi_strip").slice(0, 3),
};

function FlowBlock({ stages }) {
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <CardTitle>Where search visitors drop out</CardTitle>
        <span className="text-xs text-muted-foreground">Search Console · Analytics · 1–30 Oct 2026</span>
      </div>
      <div>
        {/* The words are the host's: same columns as the picture's stages. */}
        <ol className="grid" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
          {stages.map((s, i) => (
            <li key={s.label} className="flex min-w-0 flex-col items-center gap-0.5 px-1 text-center">
              <span className="text-xl font-semibold leading-tight tabular-nums @xl:text-2xl">
                {s.value.toLocaleString("en")}
              </span>
              <span className="truncate text-xs text-muted-foreground">{s.label}</span>
              <span className="text-2xs tabular-nums text-muted-foreground">
                {i === 0 ? "start" : `${Math.round((s.value / stages[i - 1].value) * 100)}% continue`}
              </span>
            </li>
          ))}
        </ol>
        <PackApplet applet="flow" data={{ stages }} title="Visitors flowing from search to signup" className="mt-2 h-44" />
      </div>
      <p className="text-sm text-muted-foreground">
        The biggest loss is the first step: 73% of search visitors leave before pricing. Band widths use a
        square-root scale so the last stage stays visible.
      </p>
    </Card>
  );
}

export function PackReportScene() {
  return (
    <Page>
      <PageHeader
        title={PACK.title}
        status={`Example data · by ${PACK.author.name} · v${PACK.version}`}
        actions={
          <>
            <Button variant="outline">Remix</Button>
            <Button>Build on my data</Button>
          </>
        }
      />
      <FlowBlock stages={FLOW_STAGES} />
      <GrowthReportView report={REPORT} />
      <Card variant="quiet">
        <CardTitle>In this pack</CardTitle>
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Skill</dt>
          <dd className="font-mono text-xs leading-5">{PACK.skill}</dd>
          <dt className="text-muted-foreground">Reads</dt>
          <dd className="flex flex-wrap gap-1.5">
            {PACK.needs.map((id) => <Badge key={id} variant="secondary" className="font-normal">{NAMES[id]}</Badge>)}
          </dd>
          <dt className="text-muted-foreground">Report</dt>
          <dd>One applet block and three built-in blocks</dd>
          <dt className="text-muted-foreground">Sends data</dt>
          <dd>Nowhere. The frame it runs in blocks requests.</dd>
        </dl>
      </Card>
    </Page>
  );
}
