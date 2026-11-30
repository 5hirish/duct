"use client";

// PROTOTYPE, preview only: how far an applet block can go inside the sandbox.
//
// The flow applet (packs.jsx) is a 2D canvas that only plays. This one tests
// the three things a "three.js grade" report would need, with no library:
//   1. the GPU: WebGL in a frame with an opaque origin, under the host's
//      policy that blocks its requests (FRAME_POLICY in packs.jsx);
//   2. the pointer: moving across the picture turns it and picks a day;
//   3. a way out: the applet posts which day is picked, and the host draws
//      the numbers for it in its own type. The applet never draws a word.

import { useCallback, useMemo, useState } from "react";
import { Card, CardTitle } from "@/components/ui/card";
import { Page, PageHeader } from "@/components/ui/page";
import { PackApplet } from "./packs";

const TERRAIN_APPLET = `<!doctype html><html><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;overflow:hidden}canvas{display:block;width:100%;height:100%;touch-action:pan-y}</style>
</head><body><canvas id="c"></canvas><script>
const DATA = __DATA__;
const say = (m) => parent.postMessage(Object.assign({ duct: "applet" }, m), "*");
const cv = document.getElementById("c");
const gl = cv.getContext("webgl", { antialias: true, alpha: false });
if (!gl) { say({ type: "unsupported" }); throw new Error("no webgl"); }

// A theme colour arrives as CSS (oklch); the GPU wants three floats.
const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function rgb(css) {
  probe.fillStyle = css; probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data; return [d[0] / 255, d[1] / 255, d[2] / 255];
}
const C = DATA.colors, BG = rgb(C.card), INK = rgb(C.ink);
const N = DATA.days.length;
// Biggest series at the back, so a small one is never hidden behind it.
const order = DATA.series.map((s, i) => ({ i, sum: s.values.reduce((a, b) => a + b, 0) }))
  .sort((a, b) => b.sum - a.sum).map((o) => o.i);
const S = order.length, TOP = Math.max.apply(null, DATA.series.flatMap((s) => s.values));
const DZ = 0.3, HEIGHT = 0.82, SUB = 6;
const zOf = (k) => (k - (S - 1) / 2) * DZ;

const prog = gl.createProgram();
function shader(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(prog, s); }
shader(gl.VERTEX_SHADER, "attribute vec3 p;attribute float a;attribute float o;uniform mat4 m;uniform float grow;uniform float psize;varying float va;varying float vx;void main(){vec3 q=p;q.y=q.y*grow+o;gl_Position=m*vec4(q,1.);gl_PointSize=psize;va=a;vx=p.x;}");
shader(gl.FRAGMENT_SHADER, "precision mediump float;uniform vec3 c;uniform float k;uniform float scan;uniform float glow;uniform float pt;varying float va;varying float vx;void main(){if(pt>.5){vec2 d=gl_PointCoord-.5;if(dot(d,d)>.25)discard;}float g=exp(-pow((vx-scan)*11.,2.))*glow;gl_FragColor=vec4(mix(c,vec3(1.),g*.4),min(1.,va*k+g*.35*step(.01,va)));}");
gl.linkProgram(prog); gl.useProgram(prog);
const U = {}; ["m", "grow", "psize", "c", "k", "scan", "glow", "pt"].forEach((n) => { U[n] = gl.getUniformLocation(prog, n); });
const A = { p: gl.getAttribLocation(prog, "p"), a: gl.getAttribLocation(prog, "a"), o: gl.getAttribLocation(prog, "o") };
gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

let W = 0, H = 0, XW = 1, ridges = [], floor = null, dots = gl.createBuffer();
function buffer(list) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); return { b, n: list.length / 5 }; }
function bind(buf) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buf.b || buf);
  gl.enableVertexAttribArray(A.p); gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 20, 0);
  gl.enableVertexAttribArray(A.a); gl.vertexAttribPointer(A.a, 1, gl.FLOAT, false, 20, 12);
  gl.enableVertexAttribArray(A.o); gl.vertexAttribPointer(A.o, 1, gl.FLOAT, false, 20, 16);
}
const xOf = (i) => -XW + (2 * XW * i) / (N - 1);
// Catmull-Rom through the days, so a ridge is a curve and not thirty corners.
function curve(values) {
  const y = (i) => (values[Math.max(0, Math.min(N - 1, i))] / TOP) * HEIGHT, out = [];
  for (let i = 0; i < N - 1; i++) for (let s = 0; s < SUB; s++) {
    const t = s / SUB, a = y(i - 1), b = y(i), c = y(i + 1), d = y(i + 2);
    const v = 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    out.push([xOf(i + t), Math.max(0, v)]);
  }
  out.push([xOf(N - 1), y(N - 1)]); return out;
}
function build() {
  ridges = order.map((si, k) => {
    const pts = curve(DATA.series[si].values), z = zOf(k), area = [], line = [];
    for (const [x, y] of pts) { area.push(x, 0, z, 0.03, 0, x, y, z, 0.5, 0); line.push(x, y, z, 1, -0.007, x, y, z, 1, 0.007); }
    return { pts, z, area: buffer(area), line: buffer(line), color: rgb(C.series[si % C.series.length]) };
  });
  const f = [], z0 = zOf(0) - 0.12, z1 = zOf(S - 1) + 0.12;
  for (let k = 0; k < S; k++) f.push(-XW, 0, zOf(k), 1, 0, XW, 0, zOf(k), 1, 0);
  for (let i = 0; i < N; i += 7) f.push(xOf(i), 0, z0, 1, 0, xOf(i), 0, z1, 1, 0);
  floor = buffer(f);
}

function persp(fy, asp, n, f) { const t = 1 / Math.tan(fy / 2), nf = 1 / (n - f); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) * nf, -1, 0, 0, 2 * f * n * nf, 0]; }
function look(e, c) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = zz, xz = -zx; l = Math.hypot(xx, xz); xx /= l; xz /= l;
  const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx;
  return [xx, yx, zx, 0, 0, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1];
}
const FOV = 0.52, YAW = -0.36, PITCH = 0.36;
function camera(yaw, pitch, dist, cy, asp) {
  const e = [dist * Math.sin(yaw) * Math.cos(pitch), cy + dist * Math.sin(pitch), dist * Math.cos(yaw) * Math.cos(pitch)];
  return mul(persp(FOV, asp, 0.1, 30), look(e, [0, cy, 0]));
}
// The nearest corner of a wide landscape is far bigger than its far one, so
// the distance is found, not guessed: the closest camera from which all eight
// corners of the landscape's box are inside the frame, centred top to bottom.
function fit(asp) {
  const z0 = zOf(0) - 0.12, z1 = zOf(S - 1) + 0.12, box = [];
  for (const x of [-XW, XW]) for (const y of [0, HEIGHT]) for (const z of [z0, z1]) box.push([x, y, z]);
  let cy = 0.2;
  for (let dist = 2.4; dist < 12; dist += 0.1) {
    let lo, hi, wide;
    for (let pass = 0; pass < 4; pass++) {
      const m = camera(YAW, PITCH, dist, cy, asp); lo = 9; hi = -9; wide = 0;
      for (const [x, y, z] of box) {
        const w = m[3] * x + m[7] * y + m[11] * z + m[15];
        const ny = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, nx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
        lo = Math.min(lo, ny); hi = Math.max(hi, ny); wide = Math.max(wide, Math.abs(nx));
      }
      cy += ((lo + hi) / 2) * dist * Math.tan(FOV / 2);
    }
    if (hi - lo < 1.8 && wide < 0.94) return { dist, cy };
  }
  return { dist: 12, cy };
}
function mul(a, b) { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; }
const screenX = (M, x, y, z) => ((M[0] * x + M[4] * y + M[8] * z + M[12]) / (M[3] * x + M[7] * y + M[11] * z + M[15]) * 0.5 + 0.5) * W;

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let ptr = null, yaw = YAW, pitch = PITCH, scan = 0, picked = -1, M = null, cam = null, t0 = performance.now();
function size() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = cv.clientWidth; H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
  gl.viewport(0, 0, cv.width, cv.height);
  // A wide frame gets a wider landscape, not a small one in the middle.
  XW = Math.max(1, Math.min(1.7, 0.5 * (W / H))); build(); cam = fit(W / H);
}
function yAt(pts, x) {
  const u = Math.max(0, Math.min(1, (x + XW) / (2 * XW))) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(u));
  return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * (u - i);
}
function draw(buf, mode, color, k, grow, glow) {
  bind(buf); gl.uniform3fv(U.c, color); gl.uniform1f(U.k, k); gl.uniform1f(U.grow, grow); gl.uniform1f(U.glow, glow);
  gl.drawArrays(mode, 0, buf.n);
}
function frame(now) {
  const t = (now - t0) / 1000, asp = W / H;
  const wantYaw = YAW + (ptr ? (ptr.x / W - 0.5) * 0.3 : still ? 0 : 0.06 * Math.sin(t * 0.35));
  const wantPitch = PITCH + (ptr ? (0.5 - ptr.y / H) * 0.1 : 0);
  yaw += (wantYaw - yaw) * (still ? 1 : 0.08); pitch += (wantPitch - pitch) * (still ? 1 : 0.08);
  M = camera(yaw, pitch, cam.dist, cam.cy, asp);

  // The picked day: under the pointer, or a slow sweep when nobody is there.
  let day;
  if (ptr) {
    let best = 1e9; const zf = zOf(S - 1);
    for (let i = 0; i < N; i++) { const d = Math.abs(screenX(M, xOf(i), 0, zf) - ptr.x); if (d < best) { best = d; day = i; } }
  } else day = still ? N - 1 : Math.floor(((t / 9) % 1) * N);
  if (day !== picked) { picked = day; say({ type: "pick", index: day }); }
  scan += (xOf(day) - scan) * (still ? 1 : 0.18);

  gl.clearColor(BG[0], BG[1], BG[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.uniformMatrix4fv(U.m, false, new Float32Array(M)); gl.uniform1f(U.scan, scan); gl.uniform1f(U.pt, 0); gl.uniform1f(U.psize, 1);
  draw(floor, gl.LINES, INK, 0.13, 1, 0);
  const pts = [];
  ridges.forEach((r, k) => {
    const grow = still ? 1 : Math.min(1, Math.max(0, (t - 0.15 - k * 0.13) / 0.9)), g = grow * grow * (3 - 2 * grow);
    draw(r.area, gl.TRIANGLE_STRIP, r.color, 1, g, 1);
    draw(r.line, gl.TRIANGLE_STRIP, r.color, 1, g, 1);
    pts.push(scan, yAt(r.pts, scan) * g, r.z, 1, 0);
  });
  const z0 = zOf(0) - 0.12, z1 = zOf(S - 1) + 0.12;
  gl.bindBuffer(gl.ARRAY_BUFFER, dots);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([scan, 0, z0, 1, 0, scan, 0, z1, 1, 0].concat(pts)), gl.DYNAMIC_DRAW);
  bind(dots); gl.uniform1f(U.grow, 1); gl.uniform1f(U.glow, 0); gl.uniform3fv(U.c, INK); gl.uniform1f(U.k, 0.55);
  gl.drawArrays(gl.LINES, 0, 2);
  gl.uniform1f(U.pt, 1); gl.uniform1f(U.psize, 9 * Math.min(window.devicePixelRatio || 1, 2)); gl.uniform1f(U.k, 1);
  ridges.forEach((r, k) => { gl.uniform3fv(U.c, r.color); gl.drawArrays(gl.POINTS, 2 + k, 1); });
}
size(); addEventListener("resize", () => { size(); if (still) frame(performance.now()); });
cv.addEventListener("pointermove", (ev) => { ptr = { x: ev.offsetX, y: ev.offsetY }; if (still) frame(performance.now()); });
cv.addEventListener("pointerleave", () => { ptr = null; if (still) frame(performance.now()); });
if (still) frame(performance.now());
else (function tick(now) { if (!document.hidden) frame(now); requestAnimationFrame(tick); })(performance.now());
say({ type: "ready", renderer: "webgl" });
</script></body></html>`;

// Invented traffic for an invented product: five channels, thirty days.
const DAYS = Array.from({ length: 30 }, (_, i) => `Oct ${i + 1}`);
const weekend = (i) => (i % 7 === 5 || i % 7 === 6 ? 0.72 : 1);
const SERIES = [
  { label: "Organic search", values: DAYS.map((_, i) => Math.round((i < 11 ? 150 + i * 4 : 290 + (i - 11) * 6) * weekend(i))) },
  { label: "Direct", values: DAYS.map((_, i) => Math.round((118 + 14 * Math.sin(i / 2.2)) * weekend(i))) },
  { label: "Social", values: DAYS.map((_, i) => Math.round(96 * Math.exp(-i / 16) + 22 + (i === 8 ? 90 : i === 9 ? 40 : 0))) },
  { label: "Referral", values: DAYS.map((_, i) => Math.round(34 + (i > 17 && i < 23 ? 58 - Math.abs(20 - i) * 16 : 0))) },
  { label: "Email", values: DAYS.map((_, i) => Math.round(12 + (i === 5 || i === 19 ? 96 : i === 6 || i === 20 ? 38 : 0))) },
];

function TerrainBlock() {
  const data = useMemo(() => ({ days: DAYS, series: SERIES }), []);
  const [day, setDay] = useState(DAYS.length - 1);
  const [unsupported, setUnsupported] = useState(false);
  const onEvent = useCallback((m) => {
    if (m.type === "unsupported") setUnsupported(true);
    // The index is the applet's; the bounds are the host's to hold.
    if (m.type === "pick" && Number.isInteger(m.index) && m.index >= 0 && m.index < DAYS.length) setDay(m.index);
  }, []);
  return (
    <Card>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <CardTitle>Sessions by channel, day by day</CardTitle>
        <span className="text-xs text-muted-foreground">Analytics · 1–30 Oct 2026</span>
      </div>
      {/* The readout is the host's: the applet says which day, never what to print. */}
      <dl className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-sm" aria-live="off">
        <div className="w-14 font-semibold tabular-nums">{DAYS[day]}</div>
        {SERIES.map((s, i) => (
          <div key={s.label} className="flex items-baseline gap-1.5">
            <span className="size-2 shrink-0 translate-y-[-1px] rounded-full" style={{ background: `var(--chart-${i + 1})` }} aria-hidden />
            <dt className="text-muted-foreground">{s.label}</dt>
            <dd className="w-8 font-medium tabular-nums">{s.values[day]}</dd>
          </div>
        ))}
      </dl>
      {unsupported ? (
        <p className="rounded-lg bg-muted/60 p-6 text-sm text-muted-foreground">
          This picture needs WebGL, which this browser has switched off. The numbers above are complete without it.
        </p>
      ) : (
        <PackApplet
          source={TERRAIN_APPLET}
          data={data}
          onEvent={onEvent}
          title="Sessions by channel as a landscape, one ridge per channel"
          className="aspect-[3/2] rounded-lg @2xl:aspect-auto @2xl:h-96"
        />
      )}
      <p className="text-sm text-muted-foreground">
        Organic search steps up on Oct 12 and holds. The two email spikes are the newsletters; social fades after the
        launch post. Move across the picture to read any day.
      </p>
    </Card>
  );
}

export function PackTerrainScene() {
  return (
    <Page>
      <PageHeader title="Where traffic came from" status="Example data · by Duct · v0.1" />
      <TerrainBlock />
    </Page>
  );
}
