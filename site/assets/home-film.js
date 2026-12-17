/* The homepage film: the six beats of the story as one mosaic world, drawn by a WebGL shader and
 * walked by the page's own scroll. Generated into site/assets/home-film.js by design/home-film/build.py;
 * edit this file and world.py, then run the build.
 *
 * What it does: the six `.hb` sections are the page without this script (with reduced motion, without WebGL,
 * or in a window too short for a picture and its words). This script moves their words into one sticky stage,
 * draws the world behind them, and maps the scroll position inside `.story` to a point on the 30 second film.
 *
 * A narrow screen (a phone, a tablet held upright) gets the same film in its own cut, marked `phone` below: one
 * beat a screen, words above a close picture, and one swipe from each beat to the next. There the browser's own
 * scroll snapping does the settling, and the story waits for Approve to be pressed, or for the next swipe.
 *
 * The scroll is the browser's own, with two things added. A wheel, key or touch scroll that comes to rest between
 * two beats, where no line can be read, glides on to the beat it was heading for (`settle`). And a wheel or a
 * finger that outruns the film has its extra momentum let go (`holdBack`), so a hard swipe cannot skip the story;
 * keys, the scrollbar, links and assistive tools are never held. The pace is the storyboard (`STORY`), and what
 * a moment causes plays on the clock (`ACTS`). A rail of buttons goes to each beat, past the story, or stops all
 * motion. Zoomed in, turned on its side, or with reduced motion turned on later, the stills come back; once the
 * window has room again the film is built afresh, where the reader is (`waitToReturn`). `was` is what it is told
 * then: the place to open at, and whether the motion was paused.
 */
(function film(was) {
  'use strict';
  var GW = 1600, GH = 360, PRESS = 55.5;
  var PAL = [[255,255,255],[210,164,95],[230,198,144],[181,163,140],[28,32,38],[30,88,95],[30,88,95],[255,92,0],[227,217,200],[30,88,95],[189,145,80],[156,139,118],[236,187,76],[189,138,43],[107,71,18],[125,139,78],[85,101,58],[157,171,106]];
  var BEATS = [[343,622,1.5,0,13],[2450,770,0.45,18,28],[1900,1000,1.0,33,45],[2050,1030,1.3,50,66],[4790,880,0.56,71,82],[4740,900,0.8,87,97]];
  var FRAG = "\nprecision highp float;\nuniform vec2 uRes; uniform vec2 uView; uniform float uT; uniform vec3 uCam; uniform sampler2D uArt; uniform float uLeak; uniform float uFill; uniform float uFill2; uniform vec2 uGlow; uniform float uHaze;\nconst vec2 GRID = vec2(1600.0, 360.0); const vec2 ORG = vec2(-400.0, 0.0); const float TILE = 5.0; const float PI = 3.14159265;\nconst vec4 FALL = vec4(1885.0, 860.0, 1915.0, 1190.0); const vec4 PUDDLE = vec4(1820.0, 1185.0, 1980.0, 1200.0);\nconst vec4 LOW = vec4(1930.0, 740.0, 3900.0, 750.0);\n/* the tile under this pixel: its stone, a key for its own shade, where the pixel sits in it, how near its edge,\n   and how near the pixel is to a drawn outline (in world px) */\nfloat gId; vec2 gKey; vec2 gOff; float gEdge; float gCut; float gCutDark; float gMul; vec3 gAdd; float gWet; float gPx; float gCoin; float gFade;\nfloat hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\nvec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.7)); }\nfloat noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }\nbool inside(vec2 p, vec4 r){ return p.x >= r.x && p.x < r.z && p.y >= r.y && p.y < r.w; }\nvec3 pal(float id){ if (id < 0.5) return vec3(1.000, 1.000, 1.000); if (id < 1.5) return vec3(0.824, 0.643, 0.373); if (id < 2.5) return vec3(0.902, 0.776, 0.565); if (id < 3.5) return vec3(0.710, 0.639, 0.549); if (id < 4.5) return vec3(0.110, 0.125, 0.149); if (id < 5.5) return vec3(0.118, 0.345, 0.373); if (id < 6.5) return vec3(0.118, 0.345, 0.373); if (id < 7.5) return vec3(1.000, 0.361, 0.000); if (id < 8.5) return vec3(0.890, 0.851, 0.784); if (id < 9.5) return vec3(0.118, 0.345, 0.373); if (id < 10.5) return vec3(0.741, 0.569, 0.314); if (id < 11.5) return vec3(0.612, 0.545, 0.463); if (id < 12.5) return vec3(0.925, 0.733, 0.298); if (id < 13.5) return vec3(0.741, 0.541, 0.169); if (id < 14.5) return vec3(0.420, 0.278, 0.071); if (id < 15.5) return vec3(0.490, 0.545, 0.306); if (id < 16.5) return vec3(0.333, 0.396, 0.227); if (id < 17.5) return vec3(0.616, 0.671, 0.416); return vec3(1.0); }\nfloat isDark(float id){ return step(dot(pal(id), vec3(0.3, 0.5, 0.2)), 0.30); }\n/* the one leak: a crack that runs down from the floor of the channel, terracotta at its broken edges.\n   Once she approves, fresh stone closes it */\nfloat crackId(vec2 cw){\n  if (cw.y < 780.0 || cw.y >= 862.0 || abs(cw.x - 1900.0) > 32.0) return 0.0;\n  float m = mod(floor((cw.y - 780.0) / TILE), 4.0);\n  float dx = abs(cw.x - (1900.0 + TILE * (m < 0.5 ? -1.0 : m < 1.5 ? 0.0 : m < 2.5 ? 1.0 : 0.0)));\n  bool wide = mod(floor((cw.y - 780.0) / TILE), 3.0) < 0.5;\n  if (dx < 5.0) return uLeak > 0.46 ? 6.0 : 8.0;                       /* the stone goes in from the sides, so the water narrows first */\n  if (dx < 10.0) return uLeak > 0.72 ? 6.0 : 8.0;\n  if (dx < (wide ? 25.0 : 15.0)) return uLeak > 0.46 ? 7.0 : (wide ? 8.0 : 2.0);\n  return 0.0;\n}\nfloat cellId(vec2 c){\n  if (c.x >= GRID.x - 8.0) c.x = GRID.x - 8.0 + mod(c.x - GRID.x, 8.0);\n  float id = floor(texture2D(uArt, (c + 0.5) / GRID).a * 255.0 / 12.0 + 0.5);\n  vec2 cw = (c + 0.5) * TILE + ORG;\n  if (inside(cw, FALL) && abs(cw.x - 1900.0) < (uLeak > 0.82 ? 15.0 : uLeak > 0.64 ? 10.0 : 5.0) && cw.y > mix(FALL.w, FALL.y, clamp(uLeak / 0.46, 0.0, 1.0))) id = 6.0;\n  if (inside(cw, PUDDLE) && abs(cw.x - 1900.0) < (cw.y < 1190.0 ? 45.0 : 75.0) * smoothstep(0.0, 0.5, uLeak)) id = 9.0;\n  /* past the leak the channel runs low, and so does the ads pipe, until the crack is closed */\n  if (inside(cw, LOW) && (cw.x - LOW.x) / (LOW.z - LOW.x) > 1.0 - uLeak) id = 1.0;\n  float ck = crackId(cw); if (ck > 0.5 && cw.y < 820.0) id = ck;\n  /* the tank in the left gate, where the ads duct ends, fills as its water arrives; above the water it is a dark, empty arch */\n  if (id == 9.0 && abs(cw.x - 4090.0) < 84.0 && cw.y > 770.0 && cw.y < 1142.0 && cw.y < mix(1105.0, 772.0, uFill)) id = 4.0;\n  if (id == 9.0 && abs(cw.x - 5390.0) < 84.0 && cw.y > 770.0 && cw.y < 1142.0 && cw.y < mix(1105.0, 772.0, uFill2)) id = 4.0;   /* and the one at the right gate, where the blog's duct ends */\n  return id;\n}\nconst vec2 HC = vec2(520.0, 1480.0); const vec2 HR = vec2(560.0, 782.0);\nfloat hillE(vec2 q){ vec2 a = abs(q); return pow(a.x * a.x * a.x + a.y * a.y * a.y, 1.0 / 3.0); }   /* squarer than an ellipse: a flat top, steep sides */\n/* the hill. The pool is sunk into its top and the channel leaves through its side, so those are not hill */\nbool inHill(vec2 p){\n  if (p.y >= 1200.0) return false;\n  if (p.x >= 380.0 && p.x < 680.0 && p.y >= 700.0 && p.y < 790.0) return false;\n  if (p.x >= 680.0 && p.y >= 720.0 && p.y < 790.0) return false;\n  return hillE((p - HC) / HR) < 1.0;\n}\nbool inTri(vec2 p, vec2 A, float hw, float H){ float y = p.y - A.y; return y >= 0.0 && y < H && abs(p.x - A.x) < y * hw / H; }\n/* what stands at p: a palette id, or 0 for open air. Curves are answered exactly, the rest by the grid */\nfloat solidAt(vec2 p){\n  float id = cellId(floor((p - ORG) / TILE));\n  float k = floor((p.x - 850.0) / 300.0);\n  if (k >= 0.0 && k < 10.0 && p.y >= 790.0 && p.y < 940.0) { float d = length(p - vec2(1000.0 + 300.0 * k, 940.0)); if (d >= 80.0) id = d < 120.0 ? 4.0 : 1.0; }\n  if (p.x >= 3910.0 && p.x < 4270.0 && p.y >= 650.0 && p.y < 860.0 && length(p - vec2(4090.0, 860.0)) >= 80.0) id = 1.0;\n  if (p.x >= 5210.0 && p.x < 5570.0 && p.y >= 650.0 && p.y < 860.0 && length(p - vec2(5390.0, 860.0)) >= 80.0) id = 1.0;\n  float kr = floor((p.x - 5630.0) / 300.0);\n  if (kr >= 0.0 && kr < 7.0 && p.y >= 790.0 && p.y < 940.0) { float d = length(p - vec2(5780.0 + 300.0 * kr, 940.0)); if (d >= 80.0) id = d < 120.0 ? 4.0 : 1.0; }\n  if (inHill(p)) id = 3.0;\n  if (p.y < 970.0 && length(p - vec2(4390.0, 970.0)) < 80.0) id = 2.0;\n  if (inTri(p, vec2(4610.0, 800.0), 130.0, 80.0)) id = 8.0;\n  if (inTri(p, vec2(4850.0, 915.0), 80.0, 45.0) || inTri(p, vec2(530.0, 565.0), 60.0, 35.0)) id = 1.0;\n  return id;\n}\n/* light that depends on where a stone sits: under an overhang it is darker */\nfloat lightAt(vec2 w){\n  float m = 1.0;\n  if ((w.x > 750.0 && w.x < 3890.0) || w.x > 5590.0) {\n    if (w.y >= 800.0 && w.y < 842.0) m *= mix(0.80, 1.0, smoothstep(800.0, 840.0, w.y));\n    if (w.y >= 955.0 && w.y < 978.0) m *= mix(0.88, 1.0, smoothstep(955.0, 978.0, w.y));\n  }\n  if (w.y >= 740.0 && w.y < 753.0 && ((w.x > 680.0 && w.x < 3900.0) || w.x > 5580.0)) m *= mix(0.74, 1.0, smoothstep(740.0, 752.0, w.y));\n  if (w.y >= 700.0 && w.y < 714.0 && w.x > 390.0 && w.x < 670.0) m *= mix(0.80, 1.0, smoothstep(700.0, 713.0, w.y));\n  return m;\n}\n/* one round puff of a cloud, lit from the top left: pale where the light lands, cool grey underneath.\n   Painted over whatever puffs lie behind it, so the cloud builds up as overlapping rounds */\nfloat puff(float a, vec2 p, vec2 c, float r){\n  vec2 n = (p - c) / r; float d2 = dot(n, n);\n  if (d2 >= 1.0) return a;\n  float lit = dot(vec3(n, sqrt(1.0 - d2)), vec3(-0.45, -0.65, 0.61));\n  float shade = mix(0.012, 0.115, smoothstep(0.80, -0.30, lit));\n  return mix(a, shade, 1.0 - smoothstep(0.90, 1.0, sqrt(d2)));\n}\n/* one cloud at c (x, y, width), in one of three builds so no two neighbours match:\n   0 a middling heap, 1 a low thin wisp, 2 a tall piled one. flip mirrors it */\nfloat cloud(vec2 w, vec3 c, float kind, float flip){\n  vec2 p = (w - c.xy - vec2(9.0 * sin(uT * 0.10 + c.x), 0.0)) / c.z; p.x *= flip;\n  if (abs(p.x) > 0.58 || p.y < -0.52 || p.y > 0.16) return 0.0;\n  float a = 0.0;\n  if (kind < 0.5) {\n    a = puff(a, p, vec2(-0.20, -0.10), 0.20); a = puff(a, p, vec2(0.13, -0.15), 0.25);\n    a = puff(a, p, vec2(-0.36, 0.02), 0.15); a = puff(a, p, vec2(0.40, 0.04), 0.13);\n    a = puff(a, p, vec2(-0.09, 0.00), 0.22); a = puff(a, p, vec2(0.21, 0.02), 0.20);\n  } else if (kind < 1.5) {\n    a = puff(a, p, vec2(0.04, -0.03), 0.15); a = puff(a, p, vec2(-0.32, 0.03), 0.11);\n    a = puff(a, p, vec2(-0.14, 0.02), 0.13); a = puff(a, p, vec2(0.26, 0.03), 0.12); a = puff(a, p, vec2(0.44, 0.06), 0.08);\n    a *= 0.72;\n  } else {\n    a = puff(a, p, vec2(-0.04, -0.30), 0.18); a = puff(a, p, vec2(0.17, -0.20), 0.20); a = puff(a, p, vec2(-0.24, -0.13), 0.20);\n    a = puff(a, p, vec2(-0.41, 0.03), 0.13); a = puff(a, p, vec2(0.40, 0.02), 0.15);\n    a = puff(a, p, vec2(-0.13, 0.00), 0.22); a = puff(a, p, vec2(0.15, 0.01), 0.21);\n    a *= 1.12;\n  }\n  a += 0.045 * smoothstep(-0.04, 0.12, p.y) * step(0.001, a);                     /* the underside sits in its own shadow */\n  return a * (1.0 - smoothstep(0.105, 0.125, p.y));                               /* a level base */\n}\n/* a handful of clouds, each placed by hand where no heading, label or card ever sits */\nfloat cloudAt(vec2 w){\n  if (w.y < 240.0 || w.y > 600.0) return 0.0;\n  float a = 0.0;\n  if (w.x < 1000.0) { a = max(a, cloud(w, vec3(708.0, 452.0, 150.0), 0.0, 1.0)); a = max(a, cloud(w, vec3(888.0, 505.0, 104.0), 1.0, -1.0)); }\n  else if (w.x < 3030.0) a = max(a, cloud(w, vec3(2890.0, 400.0, 205.0), 2.0, 1.0));\n  else if (w.x < 3800.0) a = max(a, cloud(w, vec3(3130.0, 478.0, 138.0), 0.0, -1.0));\n  else if (w.x > 5600.0) { a = max(a, cloud(w, vec3(5990.0, 455.0, 160.0), 2.0, -1.0)); }\n  return a;\n}\nvoid cut(float d, float dark){ if (d < gCut) { gCut = d; gCutDark = dark; } }\n/* one tile in a row that follows a half circle around C: radii r0..r1, n tiles over the half turn */\nvoid ringTile(vec2 w, vec2 C, float d, float r0, float r1, float n, float stag, float id, float key){\n  float th = atan(C.y - w.y, w.x - C.x);\n  float u = th / PI * n + stag; float i = floor(u); float fu = u - i;\n  float rm = 0.5 * (r0 + r1); float tc = (i + 0.5 - stag) / n * PI;\n  gId = id; gKey = vec2(i + key * 13.0, key * 3.7 + r0); gOff = (w - (C + rm * vec2(cos(tc), -sin(tc)))) / TILE;\n  gEdge = 2.0 * min(min(fu, 1.0 - fu) * PI * rm / n, min(d - r0, r1 - d)) / TILE; gCut = 99.0;\n}\n/* rows of tiles, one tile deep each, between radii r0 and r1; beat > 0 keeps the joints on a 15 degree beat */\nvoid ringRows(vec2 w, vec2 C, float d, float r0, float r1, float id, float key, float beat){\n  float row = floor((d - r0) / TILE); float a0 = r0 + row * TILE; float a1 = min(a0 + TILE, r1); float rm = 0.5 * (a0 + a1);\n  float n = beat > 0.5 ? 12.0 * floor(PI * rm / (TILE * 13.2) + 0.5) : max(3.0, floor(PI * rm / (TILE * 1.1) + 0.5));\n  ringTile(w, C, d, a0, a1, n, beat > 0.5 ? 0.0 : 0.5 * mod(row, 2.0), id, key + row * 0.37);\n}\n/* the top of an arch: an outline, a ring of voussoirs, an outline. Wall outside and the opening come from the grid */\nvoid archTop(vec2 w, vec2 C, float key){\n  if (w.y >= C.y) return;\n  float d = length(w - C);\n  if (d >= 120.0 || d < 80.0) return;\n  if (d >= 110.0) { ringRows(w, C, d, 110.0, 120.0, 4.0, key, 0.0); return; }\n  if (d < 90.0) { ringRows(w, C, d, 80.0, 90.0, 4.0, key + 0.3, 0.0); return; }\n  float v = atan(C.y - w.y, w.x - C.x) / PI * 12.0; float m = mod(floor(v), 3.0);\n  ringRows(w, C, d, 90.0, 110.0, m < 0.5 ? 2.0 : m < 1.5 ? 3.0 : 1.0, key + 0.5, 1.0);\n}\n/* a small arch in a wall: one ring, and wall forced just outside it */\nvoid niche(vec2 w, vec2 C, float r, float ringId, float wallId, float key){\n  if (w.y >= C.y) return;\n  float d = length(w - C);\n  if (d >= r + 20.0) return;\n  if (d >= r + 10.0) { gId = wallId; return; }\n  if (d >= r) { ringRows(w, C, d, r, r + 10.0, ringId, key, 0.0); return; }\n  cut(r - d, 0.0);\n}\n/* a dome: rows of tiles that follow the curve, a dark outline, thin ribs */\nvoid dome(vec2 w, vec2 C, float R, float fillId, float ribId, float key){\n  if (w.y >= C.y) return;\n  float d = length(w - C);\n  if (d >= R) { cut(d - R, 1.0); return; }\n  float rib = abs(fract(atan(C.y - w.y, w.x - C.x) / PI * 6.0 + 0.5) - 0.5) * PI / 6.0 * d;\n  float row = floor((R - d) / TILE); float r1 = R - row * TILE; float r0 = max(r1 - TILE, 0.0);\n  float n = max(3.0, floor(PI * (r0 + r1) * 0.5 / (TILE * 1.1) + 0.5));\n  ringTile(w, C, d, r0, r1, n, 0.5 * mod(row, 2.0), row < 1.5 ? 4.0 : (rib < 3.0 && d > 12.0 ? ribId : fillId), key + row);\n  vec2 nq = (w - C) / R; gMul = 0.70 + 0.46 * max(dot(vec3(nq, sqrt(max(1.0 - dot(nq, nq), 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);   /* a round thing, lit from the top left */\n}\n/* a gable: apex A, half width hw, height H, a dark band of width bw along both slopes */\nvoid gable(vec2 w, vec2 A, float hw, float H, float bw, float fillId, float key){\n  vec2 p = vec2(abs(w.x - A.x), w.y - A.y);\n  if (p.y < -2.0 || p.y >= H) return;\n  float L = sqrt(hw * hw + H * H); float de = (p.y * hw - p.x * H) / L;\n  if (de < 0.0) { cut(-de, 1.0); return; }\n  gCut = 99.0;\n  if (de < bw) {\n    float row = floor(de / TILE); float len = TILE * 1.1;\n    float s = (p.x * hw + p.y * H) / L / len + 0.5 * mod(row, 2.0); float i = floor(s); float fu = s - i;\n    gId = 4.0; gKey = vec2(i + key, key + row * 3.0 + sign(w.x - A.x) * 5.0); gOff = vec2(fu - 0.5, de / TILE - row - 0.5) * 0.7;\n    gEdge = 2.0 * min(min(fu, 1.0 - fu) * len, min(de - row * TILE, (row + 1.0) * TILE - de)) / TILE;\n  } else { gId = fillId; }\n}\nvoid disc(vec2 w, vec2 C, float R, float id){\n  float d = length(w - C);\n  if (d < R) { gId = id; gCut = 99.0; cut(R - d, 0.0); } else cut(d - R, 0.0);\n}\n/* a coin tumbling in the air: a disc turned by ph around an axis at angle ax, so it shows as a wide or thin\n   ellipse with its edge on one side; heads on one face, tails on the other, and light that sweeps across as it turns */\nvoid coin(vec2 w, vec2 C, float R, float ax, float ph, float key, float wet){\n  if (R < 1.5) return;\n  vec2 p = w - C; if (dot(p, p) > (R + 3.0) * (R + 3.0)) return;\n  vec2 a = vec2(cos(ax), sin(ax)); float u = dot(p, a); float v = dot(p, vec2(-a.y, a.x));\n  float c = cos(ph), s = sin(ph); float ca = max(abs(c), 0.045);\n  float o = 0.10 * R * abs(s); float so = o * (s * c > 0.0 ? 1.0 : -1.0);        /* the near face sits to one side of the edge */\n  vec2 hq = vec2(u / R, v / (R * ca + o)); float hk = length(hq);\n  float sdH = (1.0 - hk) / length(vec2(hq.x / R, hq.y / (R * ca + o)) / max(hk, 0.0001));\n  if (sdH < 0.0) { cut(-sdH, 1.0); return; }\n  float t = max(1.2, R / 4.2); vec2 q = p / t + 0.5; vec2 cell = floor(q); vec2 f = q - cell;\n  gKey = cell + vec2(key * 7.0, key * 3.0); gOff = f - 0.5; gEdge = 2.0 * min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * t / TILE;\n  if (gPx * t < 2.4) gEdge = 1.0;                                                 /* too small to show joints */\n  gCut = 99.0; gMul = 1.0; gAdd = vec3(0.0); gWet = wet; gCoin = 1.0;\n  if (sdH < clamp(R * 0.09, 0.7, 1.8)) { gId = 4.0; return; }                                           /* the outline */\n  vec2 fq = vec2(u / R, (v - so) / (R * ca)); float r = length(fq);\n  if (r >= 1.0) {                                                                 /* the edge, milled */\n    gId = mod(floor(u / 2.4), 2.0) < 0.5 ? 13.0 : 14.0; gMul = 0.85 + 0.35 * abs(s);\n    gAdd = vec3(1.0, 0.96, 0.80) * 0.6 * smoothstep(0.90, 1.0, fract(hash(cell + key) * 7.0 + uT * 0.9)); return;\n  }\n  if (c < 0.0) fq.x = -fq.x;\n  gId = 12.0;\n  if (r > 0.80) gId = 13.0;                                                       /* the raised rim */\n  else if (c >= 0.0) {\n    /* heads: a dollar sign, drawn as two arcs and a bar */\n    float aw = 0.27, sw = 0.075;\n    vec2 q1 = fq - vec2(0.0, -aw); vec2 q2 = fq - vec2(0.0, aw);\n    float t1 = atan(q1.y, q1.x), t2 = atan(q2.y, q2.x);\n    bool arc1 = abs(length(q1) - aw) < sw && !(t1 > -0.55 && t1 < 1.5708);\n    bool arc2 = abs(length(q2) - aw) < sw && !(t2 > 2.59 || t2 < -1.5708);\n    bool bar = abs(fq.x) < 0.05 && abs(fq.y) < 0.70;\n    if (arc1 || arc2 || bar) gId = 14.0;\n  } else {\n    /* tails: a ring and a boss */\n    if ((r > 0.46 && r < 0.58) || r < 0.20) gId = 14.0;\n  }\n  float face = 0.72 + 0.34 * ca;                                                  /* a face turned away is in shade */\n  float lit = dot(fq, vec2(-0.62, -0.78));                                        /* light from the top left */\n  gMul = face * (1.0 + 0.16 * lit);\n  float sweep = dot(fq, vec2(0.70, 0.70)) - 1.25 * sin(ph);                       /* a glint that crosses as the coin turns */\n  gAdd = vec3(1.0, 0.93, 0.70) * 0.55 * exp(-sweep * sweep / 0.045);\n  /* and it sparkles the way the water does: gold glass tiles that catch the light one at a time */\n  float n = noise(cell * 0.42 + vec2(uT * 1.1, -uT * 0.7) + key);\n  gAdd += vec3(1.0, 0.90, 0.55) * 0.32 * smoothstep(0.56, 0.86, n);\n  float tw = fract(hash(cell + key) * 7.0 + uT * 0.9);\n  gAdd += vec3(1.0, 0.96, 0.80) * 0.80 * smoothstep(0.91, 1.0, tw);\n  gAdd += vec3(0.30, 0.26, 0.14) * smoothstep(0.30, 0.0, length(gOff + vec2(0.16, 0.18)));\n  vec2 sp = fq - vec2(-0.30, -0.36);                                              /* a four-point glint when it faces you */\n  gAdd += vec3(1.0, 0.98, 0.86) * exp(-abs(sp.x * sp.y) * 60.0) * exp(-dot(sp, sp) / 0.10) * pow(ca, 6.0) * 0.9;\n  if (gId == 14.0) gAdd *= 0.35;\n}\n/* the hill the spring rises in: turf along its edge, grass and bare earth inside, lit as a round thing */\nvoid hill(vec2 w, vec2 c1){\n  if (w.y >= 1200.0) return;\n  vec2 R = HR; vec2 q = (w - HC) / R; float e = hillE(q);\n  float sd = (e - 1.0) / length(q * q / R / max(e * e, 0.0001));\n  if (sd >= 0.0) { if (w.y < 699.0 || w.x < 380.0 || (w.x >= 680.0 && w.y >= 790.0)) cut(sd, 1.0); return; }\n  if (!inHill(w)) return;\n  gCut = 99.0; gMul = 0.74 + 0.42 * max(dot(vec3(q, sqrt(max(1.0 - e * e, 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);\n  if (sd > -30.0) {\n    float row = floor(-sd / TILE); float n = floor(PI * 700.0 / (TILE * 1.1));\n    float u = atan(-q.y, q.x) / PI * n + 0.5 * row; float i = floor(u); float fu = u - i; float tc = (i + 0.5 - 0.5 * row) / n * PI;\n    float hh = hash(vec2(i, row));\n    gId = row < 1.5 ? 4.0 : (row < 2.5 ? 16.0 : (hh > 0.90 ? 17.0 : (hh < 0.25 ? 16.0 : 15.0)));\n    gMul = min(gMul, row < 1.5 ? 1.0 : 0.98);\n    gKey = vec2(i, 777.0 + row); gOff = vec2(fu - 0.5, (-sd - row * TILE) / TILE - 0.5) * 0.7;\n    gEdge = 2.0 * min(min(fu, 1.0 - fu) * TILE * 1.1, min(-sd - row * TILE, (row + 1.0) * TILE + sd)) / TILE;\n  } else {\n    float n = noise(c1 * 0.040) * 0.6 + noise(c1 * 0.17 + 7.0) * 0.4;                 /* grass in broad patches, earth between */\n    float hh = hash(c1 + 4.0);\n    gId = n > 0.50 ? (hh > 0.78 ? 17.0 : (hh < 0.18 ? 16.0 : 15.0)) : (n < 0.26 ? 11.0 : (hh > 0.85 ? 8.0 : 3.0));\n    if (n > 0.56 && hash(c1 * 3.0 + 1.0) > 0.975) gId = 12.0;                         /* a few flowers */\n  }\n}\n/* a bush or the crown of a tree: a round mass of leaves */\nvoid leaves(vec2 w, vec2 C, vec2 R, vec2 c1){\n  vec2 q = (w - C) / R; float e = length(q);\n  float sd = (e - 1.0) / length(q / R / max(e, 0.0001));\n  if (sd >= 0.0) { cut(sd, 1.0); return; }\n  gCut = 99.0; gKey = c1; float hh = hash(c1 + C.x);\n  gMul = 0.78 + 0.42 * max(dot(vec3(q, sqrt(max(1.0 - e * e, 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);\n  gId = sd > -2.4 ? 4.0 : (hh > 0.74 ? 15.0 : 16.0);\n}\nvoid cypress(vec2 w, vec2 base, float h, vec2 c1){\n  if (abs(w.x - base.x) > h * 0.2 + 4.0 || w.y > base.y + 2.0 || w.y < base.y - h - 4.0) return;\n  if (abs(w.x - base.x) < 3.0 && w.y > base.y - h * 0.2 && w.y <= base.y + 1.0) { gId = 14.0; gCut = 99.0; gMul = 1.0; }\n  leaves(w, vec2(base.x, base.y - h * 0.58), vec2(h * 0.15, h * 0.44), c1);\n}\nvoid scene(vec2 w, vec2 c1){\n  vec2 k0 = gKey, o0 = gOff; float e0 = gEdge;\n  float k = floor((w.x - 850.0) / 300.0);\n  if (k >= 0.0 && k < 10.0 && w.y >= 790.0) archTop(w, vec2(1000.0 + 300.0 * k, 940.0), k + 1.0);\n  if (abs(w.x - 1900.0) < 40.0 && w.y >= 815.0 && w.y < 865.0) {\n    float ck = crackId((c1 + 0.5) * TILE + ORG);\n    if (ck > 0.5) { gId = ck; gKey = k0; gOff = o0; gEdge = e0; gCut = 99.0; }\n  }\n  if (w.x >= 3910.0 && w.x < 4270.0 && w.y >= 650.0) archTop(w, vec2(4090.0, 860.0), 11.0);\n  if (w.x >= 5210.0 && w.x < 5570.0 && w.y >= 650.0) archTop(w, vec2(5390.0, 860.0), 12.0);\n  float kr = floor((w.x - 5630.0) / 300.0);\n  if (kr >= 0.0 && kr < 7.0 && w.y >= 790.0) archTop(w, vec2(5780.0 + 300.0 * kr, 940.0), kr + 21.0);\n  hill(w, c1);\n  if (w.x > 4250.0) {\n    dome(w, vec2(4390.0, 970.0), 80.0, 2.0, 1.0, 40.0);\n    gable(w, vec2(4610.0, 800.0), 130.0, 80.0, 10.0, 8.0, 60.0);\n    if (w.y < 878.0) disc(w, vec2(4610.0, 850.0), 14.0, 1.0);\n    gable(w, vec2(4850.0, 915.0), 80.0, 45.0, 10.0, 1.0, 70.0);\n    niche(w, vec2(4460.0, 1150.0), 40.0, 2.0, 3.0, 80.0); niche(w, vec2(4760.0, 1150.0), 40.0, 2.0, 3.0, 82.0); niche(w, vec2(5060.0, 1150.0), 40.0, 2.0, 3.0, 84.0);\n    if (w.y < 1045.0) { cypress(w, vec2(4950.0, 1042.0), 118.0, c1); cypress(w, vec2(5178.0, 1042.0), 96.0, c1); cypress(w, vec2(4748.0, 1042.0), 70.0, c1); }\n  }\n  if (w.x < 1100.0 && w.y > 600.0) {\n    cypress(w, vec2(150.0, 784.0), 122.0, c1); cypress(w, vec2(214.0, 745.0), 86.0, c1); cypress(w, vec2(962.0, 858.0), 60.0, c1);\n    leaves(w, vec2(318.0, 700.0), vec2(19.0, 14.0), c1); leaves(w, vec2(346.0, 697.0), vec2(14.0, 11.0), c1);\n    leaves(w, vec2(268.0, 712.0), vec2(16.0, 12.0), c1); leaves(w, vec2(60.0, 870.0), vec2(22.0, 15.0), c1);\n  }\n  if (w.x < 800.0) { gable(w, vec2(530.0, 565.0), 60.0, 35.0, 10.0, 2.0, 71.0); niche(w, vec2(530.0, 680.0), 20.0, 2.0, 1.0, 81.0);\n    /* her money goes in here: small coins tumble into the basin, sink, and leave with the water */\n    for (int k = 0; k < 3; k++) {\n      float fk = float(k);\n      float tau = fract(uT / 3.6 + (k == 0 ? 0.7444 : k == 1 ? 0.0244 : 0.2744));\n      float R = k == 0 ? 10.0 : k == 1 ? 12.0 : 9.0;\n      float cx = (k == 0 ? 628.0 : k == 1 ? 646.0 : 612.0);\n      float spin = uT * (k == 0 ? 4.2 : k == 1 ? 5.3 : 3.4) + (k == 0 ? -8.1 : k == 1 ? -9.7 : -5.45);\n      float e = clamp((tau - 0.55) / 0.45, 0.0, 1.0);\n      vec2 C = tau < 0.55 ? vec2(cx + 4.0 * sin(tau * 9.0 + fk * 2.0), 330.0 + 370.0 * pow(tau / 0.55, 1.6))\n                          : vec2(mix(cx, 694.0, e * e), 700.0 + 55.0 * smoothstep(0.0, 0.55, e));\n      if (w.y < 700.0 || (w.x > 390.0 && w.x < 688.0 && w.y < 770.0 && (w.x < 670.0 || w.y > 740.0)))\n        coin(w, C, R * mix(1.0, 0.62, e), (k == 0 ? 0.35 : k == 1 ? -0.6 : 1.2) + uT * 0.3, spin, 90.0 + fk, w.y >= 700.0 ? 1.0 : 0.0);\n      if (tau >= 0.55) {\n        /* where it went in: a ring spreads over the water, tile by tile */\n        float age = (tau - 0.55) * 3.6; vec2 cw = (c1 + 0.5) * TILE + ORG;\n        if (gId == 9.0 && cw.y >= 700.0 && cw.y < 718.0 && abs(cw.x - cx) < 75.0) {\n          float ring = 1.0 - smoothstep(2.0, 9.0, abs(abs(cw.x - cx) - 8.0 - age * 80.0));\n          gAdd += vec3(0.50, 0.62, 0.60) * ring * exp(-age * 2.6) * (1.0 - (cw.y - 700.0) / 18.0);\n        }\n      }\n    }\n  }\n  /* then they ride the channel. Each coin is a dollar of her $1,500. While the crack is open, $610 of them\n     drop out there; the rest ride on to the gate. Once it is closed, every one of them rides on */\n  float kept = 1.0 - smoothstep(0.0, 1.0, uLeak);\n  if (w.y > 738.0 && w.y < 772.0 && w.x > 686.0 && w.x < 3906.0) {\n    float sp = 128.0; float run = 670.0 + uT * 62.0; float i = floor((w.x - run) / sp + 0.5);\n    vec2 C = vec2(run + (i + (hash(vec2(i, 5.0)) - 0.5) * 0.45) * sp, 756.0 + (hash(vec2(i, 9.0)) - 0.5) * 7.0 + 2.0 * sin(uT * 2.0 + i));\n    float R = 6.5 * smoothstep(0.0, 16.0, 3900.0 - C.x);\n    if (hash(vec2(i, 13.0)) < 0.407) R = min(R, 6.5 * max(smoothstep(0.0, 16.0, 1900.0 - C.x), kept));\n    coin(w, C, R, i * 1.7 + uT * 0.4, uT * (1.2 + hash(vec2(i, 2.0))) + i * 2.1, 200.0 + mod(i, 37.0), 1.0);\n  }\n  /* out of the crack with the water, and down to the ground */\n  if (abs(w.x - 1900.0) < 22.0 && w.y > 792.0 && w.y < 1192.0 && uLeak > 0.5) {\n    for (int j = 0; j < 3; j++) {\n      float fj = float(j) + 1.11; float cyc = uT * 0.42 + fj * 0.37; float ph = fract(cyc);\n      coin(w, vec2(1900.0 + (hash(vec2(fj, floor(cyc))) - 0.5) * 16.0, 798.0 + ph * 386.0), 6.5, fj * 2.0 + uT, uT * 3.1 + fj * 4.0, 300.0 + fj, 1.0);\n    }\n  }\n  /* what the leak has cost lies on the ground under it: a small heap she can see */\n  if (w.y > 1150.0 && w.y < 1202.0 && abs(w.x - 1900.0) < 80.0) {\n    for (int j = 0; j < 9; j++) {\n      float fj = float(j); float side = j < 5 ? -1.0 : 1.0; float n = j < 5 ? fj : fj - 5.0;\n      vec2 C = n < 2.5 ? vec2(1900.0 + side * (34.0 + n * 15.0), 1193.0) : vec2(1900.0 + side * (41.5 + (n - 3.0) * 15.0), 1185.0);\n      coin(w, C, 8.0, 0.10 * side + 0.05 * n, 1.02 + 0.06 * n, 400.0 + fj, 0.0);\n    }\n  }\n  /* what she kept arrives: coins turning in the water at the gate */\n  if (kept > 0.02 && abs(w.x - 4090.0) < 78.0 && w.y > 782.0 && w.y < 1140.0 && (w.y >= 860.0 || length(w - vec2(4090.0, 860.0)) < 78.0)) {\n    for (int j = 0; j < 5; j++) {\n      float fj = float(j);\n      float lev = mix(1105.0, 772.0, uFill);\n      vec2 C = vec2(4090.0 + 52.0 * sin(uT * 0.31 + fj * 1.9), mix(lev + 24.0, 1122.0, 0.5 + 0.5 * sin(uT * 0.23 + fj * 2.7)));\n      coin(w, C, 7.5 * kept, fj * 1.3 + uT * 0.2, uT * (0.9 + 0.2 * fj) + fj, 500.0 + fj, 1.0);\n    }\n  }\n  /* the surface of the rising water catches the light */\n  if (gId == 9.0 && gCoin < 0.5 && w.y > 770.0 && w.y < 1142.0 && (abs(w.x - 4090.0) < 84.0 || abs(w.x - 5390.0) < 84.0)) { float lv = mix(1105.0, 772.0, w.x < 4700.0 ? uFill : uFill2); gAdd += vec3(0.30, 0.38, 0.36) * (1.0 - smoothstep(0.0, 9.0, w.y - lv)); }\n  if (gId > 0.5 && gCoin < 0.5) gMul *= lightAt(w);\n}\nvoid main(){\n  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * (uView / uRes);\n  vec2 w = uCam.xy + (frag - uView * 0.5) / uCam.z;\n  float px = uCam.z * uRes.x / uView.x;                                     /* device pixels per world px */\n  float lod = smoothstep(2.0, 4.2, px * TILE);                              /* joints fade out before they turn to noise */\n  vec2 g = (w - ORG) / TILE; vec2 base = floor(g);\n  float d1 = 9.0, d2 = 9.0; vec2 c1 = base; vec2 c2 = base; vec2 s1 = base + 0.5;\n  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {\n    vec2 c = base + vec2(float(i), float(j));\n    vec2 site = c + 0.5 + (hash2(c) - 0.5) * 0.36 + vec2((hash(vec2(c.y, 3.3)) - 0.5) * 0.34, 0.0);   /* each row sits a little off the next, as hand-laid rows do */\n    vec2 q = abs(g - site); float d = max(q.x, q.y) * 0.86 + length(q) * 0.14;\n    if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = c; s1 = site; } else if (d < d2) { d2 = d; c2 = c; }\n  }\n  gId = cellId(c1); gKey = c1; gOff = g - s1; gEdge = d2 - d1; gCut = 99.0; gCutDark = 0.0; gMul = 1.0; gAdd = vec3(0.0); gWet = 0.0; gPx = px; gCoin = 0.0; gFade = 1.0;\n  if (gId < 0.5) { float nb = cellId(c2); if (nb > 0.5) cut((d2 - d1) * 0.5 * TILE, isDark(nb)); }   /* the edge of a tile, seen from the ground */\n  scene(w, c1);\n  float fade = gFade, shadow = 0.0;\n  if (gId < 0.5) {\n    /* depth: seen a little from the right and from above, so everything shows a side and a top.\n       Open air just right of, or just above, a stone is that stone's other face */\n    float fid = 0.0, fdep = 0.0;\n    for (int n = 1; n <= 6; n++) {\n      float dep = n == 6 ? 20.8 : float(n) * 4.0;\n      float sid = solidAt(w - vec2(dep, -0.5 * dep));\n      if (fid < 0.5 && sid > 0.5 && sid != 5.0 && sid != 6.0 && sid != 7.0) { fid = sid; fdep = dep; fade = n == 6 ? 0.5 : 1.0; }\n    }\n    if (fid > 0.5) {\n      float below = solidAt(w + vec2(0.0, 10.6));\n      bool top = below > 0.5 && below != 5.0 && below != 6.0;\n      if (fid == 9.0) {\n        /* still water seen from above: its surface runs back to the far wall of the basin */\n        if (!top) { fid = 0.0; fade = 1.0; } else if (fdep > 14.0) fid = 4.0;\n      }\n      if (fid > 0.5) { gId = fid == 4.0 ? 11.0 : fid; gMul = fid == 9.0 ? 1.16 : (top ? 1.10 : 0.60); }\n    }\n    if (fid < 0.5) {\n      /* and it stands on the ground: its shadow falls forward and to the right, arches and all */\n      float y0 = ((w.x > 750.0 && w.x < 3900.0) || w.x > 5580.0) ? 1230.0 : 1210.0;\n      if (w.y > y0 && w.y < y0 + 300.0) {\n        float hgt = (w.y - y0) / 0.42;\n        for (int n = -1; n <= 1; n++) shadow += step(0.5, solidAt(vec2(w.x - 0.5 * hgt + float(n) * (1.5 + hgt * 0.022), y0 - 3.0 - hgt))) / 3.0;\n        shadow *= 1.0 - hgt / 1000.0;\n      }\n    }\n  }\n  float aa = 0.75 / (px * TILE);\n  float grout = 1.0 - smoothstep(0.075 - aa, 0.075 + aa, gEdge);\n  float h = hash(gKey * 1.37 + 3.1), h2 = hash(gKey * 2.11 + 9.4);\n  /* the ground: white tiles, barely there */\n  float gh = hash(c1 * 1.37 + 3.1);\n  vec3 ground = vec3(1.0) - vec3(0.007, 0.009, 0.012) * gh * lod;\n  ground = mix(ground, vec3(0.90, 0.885, 0.86), (1.0 - smoothstep(0.075 - aa, 0.075 + aa, d2 - d1)) * 0.42 * lod);\n  ground *= vec3(1.0) - cloudAt(w) * vec3(1.0, 0.86, 0.60);\n  /* where the light comes from: no sun to look at, only warmth in the top left corner of the frame,\n     which is the side every shadow and every lit edge already points back to */\n  vec2 lc = frag - uGlow * (uView.x / 1440.0);\n  ground *= vec3(1.0) - vec3(0.0, 0.016, 0.062) * exp(-dot(lc, lc) / (2.0 * 250.0 * 250.0 * uView.x * uView.x / 2073600.0));\n  ground *= mix(vec3(1.0), vec3(0.895, 0.902, 0.922), shadow * (1.0 - uHaze));\n  vec3 col = ground;\n  if (gId > 0.5) {\n    vec3 a = pal(gId); col = a;\n    if (gId == 1.0) { if (h2 < 0.10) col = mix(col, vec3(0.71, 0.64, 0.55), 0.7); else if (h2 > 0.88) col = mix(col, vec3(0.90, 0.78, 0.56), 0.8); }\n    if (gId == 3.0 && h2 > 0.86) col = mix(col, vec3(0.86, 0.80, 0.70), 0.6);\n    if (gId == 8.0) { if (h2 < 0.12) col = mix(col, vec3(0.80, 0.74, 0.64), 0.7); else if (h2 > 0.84) col = mix(col, vec3(0.96, 0.93, 0.87), 0.8); }\n    if (gId == 4.0 && h2 > 0.90) col = mix(col, vec3(0.20, 0.23, 0.27), 0.8);\n    col *= 0.89 + 0.19 * h;\n    col *= 0.93 + 0.13 * noise(w * 0.011 + 5.0);                            /* weather: broad, slow changes of tone */\n    if (gId == 5.0 || gId == 6.0 || gId == 9.0) {\n      vec2 cc = c1 * (TILE / 10.0);\n      vec2 p = gId == 5.0 ? vec2(cc.x * 0.16 - (w.x > 5200.0 ? -1.0 : 1.0) * uT * 1.25, cc.y * 0.55) : gId == 6.0 ? vec2(cc.x * 0.6, cc.y * 0.16 - uT * 2.0) : vec2(cc.x * 0.22 + uT * 0.22, cc.y * 0.3 - uT * 0.12);\n      float n = noise(p) * 0.65 + noise(p * 2.3 + 4.0) * 0.35;\n      col = mix(col, vec3(0.55, 0.73, 0.70), smoothstep(0.52, 0.80, n) * 0.85);\n      col = mix(col, vec3(0.18, 0.46, 0.44), smoothstep(0.30, 0.10, n) * 0.5);\n      float tw = fract(hash(c1) * 7.0 + uT * 0.35); col += vec3(0.25, 0.3, 0.3) * smoothstep(0.97, 1.0, tw);\n      col += vec3(0.16, 0.2, 0.2) * smoothstep(0.30, 0.0, length(gOff + vec2(0.16, 0.18))) * lod;      /* glass catches the light */\n    } else {\n      col *= 1.0 + 0.07 * (noise(w * 1.9) - 0.5) * lod;                     /* the grain of the stone */\n    }\n    col = col * gMul + gAdd;\n    col = mix(col, vec3(0.16, 0.47, 0.47), 0.30 * gWet);                    /* seen through water */\n    col *= 1.0 - 0.11 * (gOff.x + gOff.y) * lod;                            /* light from the top left, tile by tile */\n    col *= mix(1.0, 0.90 + 0.10 * smoothstep(0.0, 0.42, gEdge), lod);       /* each tile dips a little towards its joint */\n    col = mix(col, mix(vec3(0.80, 0.74, 0.64), vec3(0.03, 0.04, 0.05), step(dot(a, vec3(0.3, 0.5, 0.2)), 0.30)) * (0.92 + 0.16 * hash(gKey + 0.5)), grout * mix(0.35, 0.9, lod));\n    col = mix(ground, col, fade);\n  }\n  float aaP = 0.75 / px;\n  float line = 1.0 - smoothstep(0.375 - aaP, 0.375 + aaP, gCut);\n  col = mix(col, mix(vec3(0.80, 0.74, 0.64), vec3(0.03, 0.04, 0.05), gCutDark), line * mix(0.45, 0.9, lod));\n  col = mix(col, ground, 0.60 * uHaze);                                     /* seen from far off, through air: everything pales towards the ground it stands on */\n  gl_FragColor = vec4(col, 1.0);\n}\n";
  var CROWD = {"at":[936,223,176,17],"wall":"d7l1d7l1d7l1d6e12d5l1d7l1d7l1d7l1d7l1d7l1d2e12d1l1d7l1d7l1d7l1d7l1d7l1d6e12d5l1d7l1d7l1d7l1d7l1d5e5c4e5d4l1d7l1d7l1d7l1d7l1d7l1d1e5c4e5l1d7l1d7l1d7l1d7l1d7l1d5e5c4e5d4l1d7l29e6c4e6l44e6c4e6l44e6c4e6l12d3l1d7l1d7l1d7l1e7g2e7d7l1d7l1d7l1d7l1d7l1d4e7g2e7d3l1d7l1d7l1d7l1d7l1d7l1e7g2e7d7l1d7l1d7l1d7l1d7e8g2e8d6l1d7l1d7l1d7l1d7l1d3e8g2e8d2l1d7l1d7l1d7l1d7l1d7e8g2e8d6l1d7l1d7l1d7l1d7e8g2e8d6l1d7l1d7l1d7l1d7l1d3e8g2e8d2l1d7l1d7l1d7l1d7l1d7e8g2e8d6l1d4l27e8g2e8l42e8g2e8l42e8g2e8l11d7l1d7l1d7l1d2c2e7g2e7c2d1l1d7l1d7l1d7l1d7l1d6c2e7g2e7c2d5l1d7l1d7l1d7l1d7l1d2c2e7g2e7c2d1l1d7l1d7l1d7l1d7l1d2c2e7g2e7c2d1l1d7l1d7l1d7l1d7l1d6c2e7g2e7c2d5l1d7l1d7l1d7l1d7l1d2c2e7g2e7c2d1l1d7l1d7l1d7l1d4e15g2e15d3l1d7l1d7l1d7l1e15g2e15d7l1d7l1d7l1d4e15g2e15d3l21e2j28e2l28e2j28e2l28e2j28e2l4d3l1d7l1d7l1e2j28e2d7l1d7l1d7l1d4e2j28e2d3l1d7l1d7l1d7l1e2j28e2d7l1d7l1d7l1e2j28e2d7l1d7l1d7l1d4e2j28e2d3l1d7l1d7l1d7l1e2j28e2d7l1d7l1d7l1e2c28e2d7l1d7l1d7l1d4e2c28e2d3l1d7l1d7l1d7l1e2c28e2d4l20e2c28e2l28e2c28e2l28e2c28e2l4d7l1d7l1d4e32d3l1d7l1d7l1d7l1e32d7l1d7l1d7l1d4e32d3l1d7l1d7l1d4e32d3l1d7l1d7l1d7l1e32d7l1d7l1d7l1d4e32d3l1","sprites":{"a":["..KKK..","..SSS..","..SSS..",".TTTTT.",".TTTTT.",".STTTS.",".STTTS.","..TTT..","..TTT..","..L.L..","..L.L..","..K.K.."],"b":["..KKK..",".KSSS..",".KSSS..",".TTTTT.",".TTTTT.",".STTTS.","..TTT..",".TTTTT.",".TTTTT.",".TTTTT.",".TTTTT.","..K.K.."],"c":[".KKK.",".SSS.",".TTT.","STTTS",".TTT.",".TTT.",".L.L.",".K.K."],"d":["..KKK.S","..SSS.S","..SSS.T",".TTTTTT",".TTTTT.",".STTT..",".STTT..","..TTT..","..TTT..","..L.L..","..L.L..","..K.K.."]},"who":[[2.8,"a",8,10,0],[11.6,"b",12,2,1],[21.6,"c",15,2,0],[44.8,"d",17,14,1],[54.4,"a",12,2,0],[63.6,"c",8,10,1],[70.8,"b",15,2,0],[79.2,"a",2,14,1],[104.4,"d",12,10,0],[114.4,"b",8,2,1],[123.6,"a",17,2,1],[132.4,"c",12,14,0],[140.8,"b",2,10,0],[165.2,"d",8,2,1]]};
  var ART = 'a192174e24a1576e24a1578e2b5k1b7k1b2e2a1580e2b5k1b7k1b2e2a1580e2b5k1b7k1b2e2a1580e2k16e2a1580e2b1k1b7k1b6e2a1580e2b1k1b7k1b6e2a1580e2b1k1b7k1b6e2a664e76a184e76a580e2k16e2a664e76a184e76a580e2b5k1b7k1b2e2a664e2c72e2a184e2c72e2a580e2b5k1e4b3k1b2e2a664e2c72e2a184e2c72e2a580e2b4e8b1k1b2e2a664e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a580e2k4e2g4e2k4e2a664e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a580e2b1k1b1e3g4e3b3e2a664e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a580e2b1k1b1e3g4e3b3e2a664e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a580e2b1k1c2e2g4e2c2b2e2a664e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a580e2k2c2e2g4e2c2k2e2a664e2k72e2a184e2k72e2a580e2b2c2e2g4e2c2b2e2a664e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a580e2b2c2e2g4e2c2b2e2a664e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a560e2j56e2a644e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a560e2j56e2a644e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a560e2j56e2a644e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a560e2j56e2a644e2k72e2a184e2k72e2a560e2j56e648b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e406a156e2j56e648b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e406a156e2j56e2c644e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2c404a156e2j56e2b644e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2b404a156e2j56f646e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2a184e2b9k1b11k1b11k1b11k1b11k1b11k1b2e2f404a156e2j56f646e2k72e2a184e2k72e2f404a156e2j56f646e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2f404a156e2j56f646e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2a184e2b3k1b11k1b11k1b11k1b11k1b11k1b8e2f404a156e2j56f646e2b3k1b11k1b11k1b4j8b11k1b11k1b8e2a184e2b3k1b11k1b11k1b4j8b11k1b11k1b8e2f404a156e2j56f646e2b3k1b11k1b11k1j16b7k1b11k1b8e2a184e2b3k1b11k1b11k1j16b7k1b11k1b8e2f404a156e2b56e2b644e2b3k1b11k1b10j20b5k1b11k1b8e2a184e2b3k1b11k1b10j20b5k1b11k1b8e2b404a156e2b56e2b644e2k25j22k25e2a184e2k25j22k25e2b404a156e706b9k1b11k1b1j26b8k1b11k1b2e2a184e2b9k1b11k1b1j26b8k1b11k1b2e406a156e706b9k1b11k1j28b7k1b11k1b2e2a184e2b9k1b11k1j28b7k1b11k1b2e406a230e2c626e4b9k1b11j30b6k1b11k1b2e2a184e2b9k1b11j30b6k1b11k1b2e4c402a230e2c626e4b9k1b10j32b5k1b11k1b2e2a184e2b9k1b10j32b5k1b11k1b2e4c402a230e2b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b4e4b9k1b10j32b5k1b11k1b2e2a184e2b9k1b10j32b5k1b11k1b2e4b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b8a230e2b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b4e4k19j34k19e2a184e2k19j34k19e4b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b8a230e2b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b4e4b3k1b11k1b2j36b9k1b8e2a184e2b3k1b11k1b2j36b9k1b8e4b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b8a230e2b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b4e4b3k1b11k1b2j36b9k1b8e2a184e2b3k1b11k1b2j36b9k1b8e4b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b8a230e2b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b4e4b3k1b11k1b1j38b8k1b8e2a184e2b3k1b11k1b1j38b8k1b8e4b9k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b8a230e2k626e4b3k1b11k1b1j38b8k1b8e2a184e2b3k1b11k1b1j38b8k1b8e4k402a230e2b3k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b10e4b3k1b11k1b1j38b8k1b8e2a184e2b3k1b11k1b1j38b8k1b8e4b3k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b2a230e2b3k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b10e4k17j38k17e2a184e2k17j38k17e4b3k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b11k1b2a230e2b3k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b11k1b11k1b4a8b11k1b11k1b10e4b9k1b6j40b1k1b11k1b2e2a184e2b9k1b6j40b1k1b11k1b2e4b3k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a8b9k1b11k1b11k1b11k1b6a238e2b3k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b11k1b11k1a16b7k1b11k1b10e4b9k1b6j40b1k1b11k1b2e2a184e2b9k1b6j40b1k1b11k1b2e4b3k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a16b5k1b11k1b11k1b11k1b2a242e2b3k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b11k1b10a20b5k1b11k1b10e4b9k1b6j40b1k1b11k1b2e2a184e2b9k1b6j40b1k1b11k1b2e4b3k1b11k1b11k1a20b3k1b11k1b11k1b11k1a20b3k1b11k1b11k1b11k1a20b3k1b11k1b11k1b11k1a20b3k1b11k1b11k1b11k1a20b3k1b11k1b11k1b11k1a20b3k1b11k1b11k1b11k1a244e2k37a22k38a22k38a22k38a22k38a22k38a22k38a22k38a22k38a22k38a22k27e4b9k1b6j40b1k1b11k1b2e2a184e2b9k1b6j40b1k1b11k1b2e4k27a22k38a22k38a22k38a22k38a22k38a22k38a245e2b9k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b11k1b1a26b8k1b11k1b4e4b9k1b2e2c4e2j32e2c4e2b9k1b2e2a184e2b9k1b2e2c4e2j32e2c4e2b9k1b2e4b9k1b11k1b3a26b6k1b11k1b11k1b3a26b6k1b11k1b11k1b3a26b6k1b11k1b11k1b3a26b6k1b11k1b11k1b3a26b6k1b11k1b11k1b3a26b6k1b11k1b11k1b3a247e2b9k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b11k1a28b7k1b11k1b4e4k12e2c4e2j32e2c4e2k12e2a184e2k12e2c4e2j32e2c4e2k12e4b9k1b11k1b2a28b5k1b11k1b11k1b2a28b5k1b11k1b11k1b2a28b5k1b11k1b11k1b2a28b5k1b11k1b11k1b2a28b5k1b11k1b11k1b2a28b5k1b11k1b11k1b2a248e2b9k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b11a30b6k1b11k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a21e2a161e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b11k1b1a30b4k1b11k1b11k1b1a30b4k1b11k1b11k1b1a30b4k1b11k1b11k1b1a30b4k1b11k1b11k1b1a30b4k1b11k1b11k1b1a30b4k1b11k1b11k1b1a249e2b9k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a21e2a161e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a250e2b9k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b10a32b5k1b11k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a21e2a17e52a92e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a32b3k1b11k1b11k1a250e2k31a34k26a34k26a34k26a34k26a34k26a34k26a34k26a34k26a34k26a34k21e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a21e2a17e52a92e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4k21a34k26a34k26a34k26a34k26a34k26a34k26a251e2b3k1b11k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b10e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a42c48a50e36a8e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b3k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a252e2b3k1b11k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b11k1b2a36b9k1b10e4k12e2k4e2j32e2k4e2k12e2a42d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3a50e36a8e2k12e2k4e2j32e2k4e2k12e4b3k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a36b7k1b11k1b4a252e2b3k1b11k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a42d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3a52e2i28e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a253e2b3k1b11k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a42d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3d1c3a52e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a253e2b3k1b11k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b11k1b1a38b8k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a43b6e2b6e2b6e2b6e2b6e2b6a53e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a38b6k1b11k1b3a253e2k29a38k22a38k22a38k22a38k22a38k22a38k22a38k22a38k22a38k22a38k19e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a44b4e4b4e4b4e4b4e4b4e4b4a54e2d28e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4k19a38k22a38k22a38k22a38k22a38k22a38k22a253e2b9k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b4e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i1d1i7d1i7d1i7d1i2e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b9k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a254e2b9k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b4e4k12e2d4e2j32e2d4e2k12e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i1d1i1c3i3d1i2c3i2d1i4c3d1i2e2a10e2k12e2d4e2j32e2d4e2k12e4b9k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a254e2b9k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b4e4b3k1b8e2d4e2j32e2d4e2b3k1b8e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i1d1i1e3i3d1i2e3i2d1i4e3d1i2e2a10e2b3k1b8e2d4e2j32e2d4e2b3k1b8e4b9k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a254e2b9k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b6a40b1k1b11k1b4e4b3k1b8e2k4e2j32e2k4e2b3k1b8e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2d3e3d6e3d7e3d3e2a10e2b3k1b8e2k4e2j32e2k4e2b3k1b8e4b9k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a40b11k1b8a254e2c24e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c14e4b3k1b8e2b4e2j32e2b4e2b3k1b8e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i3e3i6e3i6d1e3i3e2a10e2b3k1b8e2b4e2j32e2b4e2b3k1b8e4c14e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a250e2c24e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c14e4b3k1b8e2b4e2j32e2b4e2b3k1b8e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i3e3i6e3i6d1e3i3e2a10e2b3k1b8e2b4e2j32e2b4e2b3k1b8e4c14e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a32e2c4e2c12e2c4e2a250e2k24e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k14e4b3k1b8e2b4e2j32e2b4e2b3k1b8e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2i3e3i6e3i6d1e3i3e2a10e2b3k1b8e2b4e2j32e2b4e2b3k1b8e4k14e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4k12e2b4e2j32e2b4e2k12e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a54e2d3e3d6e3d7e3d3e2a10e2k12e2b4e2j32e2b4e2k12e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a10e32a12e2i1d1i7d1i7d1i7d1i2e2a10e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2a44c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a10e32a12e2i1d1i7d1i7d1i7d1i2e2a10e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2a4e36a4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i24e2a14e2i1d1i7d1i7d1i7d1i2e2a10e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2k24e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k14e4b9k1b2e2k4e2j32e2k4e2b9k1b2e2a4e36a4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i5d1i7d1i7d1i2e2a14e2d28e2a10e2b9k1b2e2k4e2j32e2k4e2b9k1b2e4k14e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b9k1b2e2c4e2j32e2c4e2b9k1b2e2a6e2i28e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i5d1i7d1i7d1i2e2a14e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2c4e2j32e2c4e2b9k1b2e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4k12e2c4e2j32e2c4e2k12e2a6e2i5d1i7d1i7d1i6e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2d24e2a14e2i3c3i6c3i6d1c3i3e2a10e2k12e2c4e2j32e2c4e2k12e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a6e2i5d1i7d1i7d1i6e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i1d1i7d1i7d1i6e2a14e2i3e3i6e3i6d1e3i3e2a10e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a6e2d28e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i1d1i2c3i2d1i2c3i2d1i1c3i2e2a14e2d3e3d6e3d7e3d3e2a10e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a6e2i1d1i2e4i1d1i2e4i1d1i2e4i1d1i2e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i1d1i2e3i2d1i2e3i2d1i1e3i2e2a14e2i1d1i1e3i3d1i2e3i2d1i4e3d1i2e2a10e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2k24e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k14e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a6e2i1d1i2e4i1d1i2e4i1d1i2e4i1d1i2e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2d4e3d5e3d4e3d2e2a14e2i1d1i1e3i3d1i2e3i2d1i4e3d1i2e2a10e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4k14e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a250e2b3k1b11k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b10e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2a6e2i1d1i2e4i1d1i2e4i1d1i2e4i1d1i2e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i4e3i5e3i4e3i2e2a14e2i1d1i1e3i3d1i2e3i2d1i4e3d1i2e2a10e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b3k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a250e2b3k1b11k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b10e4k12e2k4e2j32e2k4e2k12e2a6e2d4e4d4e4d4e4d4e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i4e3i5e3i4e3i2e2a14e2d3e3d6e3d7e3d3e2a10e2k12e2k4e2j32e2k4e2k12e4b3k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a6e2i4e4i4e4i4e4i4e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i4e3i5e3i4e3i2e2a14e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a6e2i4e4i4e4i4e4i4e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2d4e3d5e3d4e3d2e2a14e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a6e2i4e4i4e4i4e4i4e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i1d1i7d1i7d1i6e2a14e2i5d1i7d1i7d1i6e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2k24e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k14e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a6e2d4e4d4e4d4e4d4e2a6c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1e4c1i2d1a12e2i1d1i7d1i7d1i6e2a14e2d28e2a10e2b9k1b2e2d4e2j32e2d4e2b9k1b2e4k14e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4b9k1b2e2d4e2j32e2d4e2b9k1b2e2a4e4i1d1i2e4i1d1i2e4i1d1i2e4i1d1i2e4a4e44a4e4a4e4i4e4i4e4i4e4a4e4a4e4i1d1i2e4i1d1i2e4i1d1i2e4i1d1i2e4a4e6b9k1b2e2d4e2j32e2d4e2b9k1b2e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4k12e2d4e2j32e2d4e2k12e2a4d4i1d1i2d4i1d1i2d4i1d1i2d4i1d1i2d4a4d4e4d4e4d4e4d4e4d4e4d4a4d4a4d28a4d4a4d4i1d1i2d4i1d1i2d4i1d1i2d4i1d1i2d4a4d4e2k12e2d4e2j32e2d4e2k12e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4b3k1b8e2d4e2j32e2d4e2b3k1b8e2a4d4i1d1i2d4i1d1i2d4i1d1i2d4i1d1i2d4a4d4e4d4e4d4e4d4e4d4e4d4a4d4a4d4i3d5i3d5i3d5a4d4a4d4i1d1i2d4i1d1i2d4i1d1i2d4i1d1i2d4a4d4e2b3k1b8e2d4e2j32e2d4e2b3k1b8e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b4e4b3k1b8e2k4e2j32e2k4e2b3k1b8e2a4d36a4d4e4d4e4d4e4d4e4d4e4d4a4d4a4d4i3d5i3d5i3d5a4d4a4d36a4d4e2b3k1b8e2k4e2j32e2k4e2b3k1b8e4b9k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a250e2b9k1b11k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b4e4b3k1b8e2b4e2j32e2b4e2b3k1b8e188b3k1b8e2b4e2j32e2b4e2b3k1b8e4b9k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a250e2k24e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k14e4b3k1b8e2b4e2j32e2b4e2b3k1b8e188b3k1b8e2b4e2j32e2b4e2b3k1b8e4k14e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b3k1b8e2b4e2j32e2b4e2b3k1b8e2d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1e2b3k1b8e2b4e2j32e2b4e2b3k1b8e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4k12e2b4e2j32e2b4e2k12e2d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1e2k12e2b4e2j32e2b4e2k12e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2l184e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b9k1b2e2b4e2j32e2b4e2b9k1b2e2d3l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d4e2b9k1b2e2b4e2j32e2b4e2b9k1b2e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2k24e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k14e4b9k1b2e2k4e2j32e2k4e2b9k1b2e2d3l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d4e2b9k1b2e2k4e2j32e2k4e2b9k1b2e4k14e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a32e2k4e2k12e2k4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b9k1b2e2c4e2j32e2c4e2b9k1b2e2d3l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d7l1d4e2b9k1b2e2c4e2j32e2c4e2b9k1b2e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4k12e2c4e2j32e2c4e2k12e2l33e6l54e6l54e6l25e2k12e2c4e2j32e2c4e2k12e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2d7l1d7l1d7l1d7e10d6l1d7l1d7l1d7l1d7l1d7l1d3e10d2l1d7l1d7l1d7l1d7l1d7l1d7e10d6l1d7l1d7l1e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2d7l1d7l1d7l1d6e12d5l1d7l1d7l1d7l1d7l1d7l1d2e12d1l1d7l1d7l1d7l1d7l1d7l1d6e12d5l1d7l1d7l1e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2b9k1b11k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b2e2d4e2a32e2d4e2b9k1b4e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2d7l1d7l1d7l1d5e5c4e5d4l1d7l1d7l1d7l1d7l1d7l1d1e5c4e5l1d7l1d7l1d7l1d7l1d7l1d5e5c4e5d4l1d7l1d7l1e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b9k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a32e2d4e2b7k1b4e2d4e2a250e2k24e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k14e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2l28e6c4e6l44e6c4e6l44e6c4e6l20e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4k14e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a32e2d4e2k12e2d4e2a250e2b3k1b11k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b8e2d4e2a32e2d4e2b3k1b10e4b3k1b8e2c4e2j32e2c4e2b3k1b8e2d3l1d7l1d7l1d7l1e7g2e7d7l1d7l1d7l1d7l1d7l1d4e7g2e7d3l1d7l1d7l1d7l1d7l1d7l1e7g2e7d7l1d7l1d4e2b3k1b8e2c4e2j32e2c4e2b3k1b8e4b3k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a32e2d4e2b1k1b10e2d4e2a250e2b3k1b11k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b8e2k4e2a32e2k4e2b3k1b10e4k12e2k4e2j32e2k4e2k12e2d3l1d1e3d3l1d2e3d2l1d7e8g2e9d1e3d1l1d4e3l1d7l1d5e3d5e3d3e8g2e8d1e3d1e1d4l1e3d4l1d2e3d2l1d7l1d3e3d1e8g2e9d1e3d1l1d7l1d4e2k12e2k4e2j32e2k4e2k12e4b3k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a32e2k4e2b1k1b10e2k4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e48b9k1b2e2d3l1e5d2l1d1e5d1l1d7e8g2e8o1e5l1d3e5d7l1d4e5d3e5d2e8g2e13k1e1d3e5d3l1d1e5d1l1d7l1d2e13g2e8c1e5l1d7l1d4e2b9k1b2e48b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e48b9k1b2e2l4e1k3e1l4e1c3e2l8e8g2e8o1e1o3e1l4e1c3e1l11e2c3e1l3e1o3e1l2e8g2e9k3e1k1e1l3e1c3e2l4e1c3e1l11e2k3e9g2e8c1e1c3e1l13e2b9k1b2e48b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2b3k1b11k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b8e2b4e2a32e2b4e2b3k1b10e4b9k1b2e2d44e2b9k1b2e2d4e1k3e1d4e1c3e2d4l1d2c2e7g2e8r1e1o3e1d4e1c3e1d3l1d7e2c3e1d2l1e1o3e1d1c2e7g2e7c1e1k3e1m1e1d3e1c3e2d4e1c3e1d5l1d5e2k3e1c1e7g2e8i1e1c3e1d4l1d7l1e2b9k1b2e2d44e2b9k1b2e4b3k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a32e2b4e2b1k1b10e2b4e2a250e2k24e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k14e4b9k1b2e2d44e2b9k1b2e2d3e1i5e1d2e1m5e1d4e3c2e7g2e8r6e1d2e1m5e1d2l1d1e3d3e1p5e1d1e1c5e1c2e7g2e8m6e1d2e1i5e1d3e1r5e1d2e3d5e1c5e8g2e8i6e1d3l1d7l1e2b9k1b2e2d44e2b9k1b2e4k14e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a32e2b4e2k12e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4b9k1b2e2d44e2b9k1b2e2d3e1i5e1d2e1m5e1d1e15g2e9r5e1d2e1m5e1d2l1e5d2e1p5e1d1e1c5e10g2e8m5e2d2e1i5e1d3e1r5e1d1e5d3e2c5e8g2e9i5e1d3l1d7l1e2b9k1b2e2d44e2b9k1b2e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4k12e2d44e2k12e2l3e1k1i3k1e1l2e1c1m3c1e1l1e3c3e1j19e1r3o1e1l2e1c1m3c1e1l3e1k3e1l2e1c1p3c1e1l1e1o1c3o1e1j18e1k1m3e3l2e1c1i3c1e1l3e1c1r3c1e1l1e1o3e1l3e2k1c3k1e1j18e1i3c1e1l12e2k12e2d44e2k12e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b2e2b4e2a32e2b4e2b9k1b4e4b3k1b8e2l44e2b3k1b8e2d3e1k1i3k1e1d1l1d1e1m3e1d1l1e3p3e1j19e1r3o1e1d2e1c1m3c1e1d3e1i3e1d3e1p3e1d2e1o1c3o1e1j18e1k1m3e3d3e1i3e1d3l1e1c1r3c1e1l1e1m3e1d2l1e3c3e1j19e1i3c1e1d7l1d4e2b3k1b8e2l44e2b3k1b8e4b9k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a32e2b4e2b7k1b4e2b4e2a250e2b9k1b11k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b2e2k4e2a32e2k4e2b9k1b4e4b3k1b8e2d44e2b3k1b8e2d3l1e1i3e1d2l1e1m5e1l1e2c1p3c1e1j18e1r3e2d3e1m3e1d3e1k1i3k1e1d1e1p5e1d2e1c3e1j20e1m3e3d2e1i5e1d2l1d1e1r3e1d1e1o1m3o1e1d1l1e2c5e1j18e1i3e2d7l1d4e2b3k1b8e2d44e2b3k1b8e4b9k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a32e2k4e2b7k1b4e2k4e2a250e2b9k1b11k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b2e2c4e2a32e2c4e2b9k1b4e4b3k1b8e2d44e2b3k1b8e2d3l1e1i3e1d2l1e1m5e1l1e3p3e1c19e1r3e2d3e1m3e1d4e1i3e1d2e1p5e1d2e1c3e1c20e1m3e3d2e1i5e1d2l1d1e1r3e1d1l1e1m3e1d2l1e2c5e1c18e1i3e2d7l1d4e2b3k1b8e2d44e2b3k1b8e4b9k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a32e2c4e2b7k1b4e2c4e2a250e2k24e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k14e4b3k1b8e2d44e2b3k1b8e2l4e1k1e1k1e1l3e1m5e1l1e3p3e1c19e1o1e1o1e2l3e1c1e1c1e1l4e1i3e1l2e1p5e1l2e1o1e1o1e1c20e1k1e1k1e3l2e1i5e1l4e1c1e1c1e1l2e1m3e1l3e2c5e1c18e1c1e1c1e2l12e2b3k1b8e2d44e2b3k1b8e4k14e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a32e2c4e2k12e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4b3k1b8e2d44e2b3k1b8e2d4e1k1e1k1e1d3e1m5e1d1e3c1e1c1e21o1e1o1e2d3e1c1e1c1e1d3l1e1k1e1k1e1d2e1p5e1d1l1e1o1e1o1e22k1e1k1e3d2e1i5e1d4e1c1e1c1e1d2e1o1e1o1e1d3e2c5e20c1e1c1e2d3l1d7l1e2b3k1b8e2d44e2b3k1b8e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a250e2b3k1b11k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b8e2c4e2a32e2c4e2b3k1b10e4k12e2d44e2k12e2d4e5d4e5d2e32d3e5d3l1e5d2l1e5d2l1e32d3e5d5e5d2e5d3e32d3l1d7l1e2k12e2d44e2k12e4b3k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a32e2c4e2b1k1b10e2c4e2a20e230c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c6e336c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c4e230c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c6e336c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c4a230c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c6a336c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c4a230c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c6a336c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c7k1c4a230e630a336e404a230e630a336e404a182400';
  var ductT = window.ductT || function (s) { var m = window.DUCT_I18N; return (m && m[s]) || s; };
  // every word placed into the world's markup is escaped, translations included
  function esc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  var story = document.querySelector('.story');
  // The page marks itself `film-wanted` before its stills load, so the ones this film replaces are never
  // fetched. Every way out of this script that leaves the stills as the page takes that mark back.
  function stills() { document.documentElement.classList.remove('film-wanted'); }
  if (!story || !window.matchMedia || !window.requestAnimationFrame) return stills();
  // the same two questions decide `film-wanted` in site/index.html
  var wide = window.matchMedia('(min-width: 1180px)'), calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  var tall = window.matchMedia('(min-height: 540px)'), phone = !wide.matches;
  var sideways = window.matchMedia('(orientation: landscape)');
  if ((phone && !tall.matches) || calm.matches) return stills();
  // The page was opened with no room for the film and has it now (see the loader in site/index.html)
  var script = document.currentScript;
  if (!was && script && script.hasAttribute('data-turned')) was = { place: placeNow() };
  var hadFocus = document.activeElement;
  if (was) document.documentElement.classList.add('film-wanted');
  // Which part of the stills is being read, and how far through it; nothing while the page is at its top
  function placeNow() {
    if (story.getBoundingClientRect().top >= 0) return null;
    var parts = [].slice.call(story.querySelectorAll('.hb'));
    for (var el = story.nextElementSibling; el; el = el.nextElementSibling) parts.push(el);
    el = parts.filter(function (p) { return p.getBoundingClientRect().bottom > 0.4 * window.innerHeight; })[0];
    if (!el) return null;
    var box = el.getBoundingClientRect();
    return { el: el, through: Math.max(0, -box.top / box.height) };
  }
  // the film can leave and be built again, so what it hangs on the window goes with it
  var heard = [];
  function listen(el, type, act, how) {
    if (!el.addEventListener) return;
    el.addEventListener(type, act, how); heard.push(function () { el.removeEventListener(type, act, how); });
  }

  var canvas = document.createElement('canvas');
  var gl = null;
  // A computer with no GPU acceleration (a virtual machine, a remote desktop, a blocked driver) would draw
  // this shader on the CPU at about two frames a second and freeze the page while it did. The browser
  // refuses the context there, and the stills stay. `__filmSoft` lets the capture scripts in, which have no GPU.
  try { gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: !window.__filmSoft }); } catch (e) {}
  if (!gl) return stills();
  // Some browsers hand over a CPU renderer all the same; it names itself, so ask
  var soft = false;
  try {
    var info = gl.getExtension('WEBGL_debug_renderer_info');
    soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  } catch (e) {}
  if (soft && !window.__filmSoft) {
    var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    return stills();
  }
  function shader(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var prog = gl.createProgram();
  try {
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  } catch (e) { if (window.console) console.warn('home film: staying on the stills', e.message); return stills(); }
  gl.useProgram(prog);
  var buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  // the world: one palette index per tile, run-length packed; the index rides in alpha for the shader
  var px = new Uint8Array(GW * GH * 4), i = 0, m, re = /([a-z])(\d+)/g;
  while ((m = re.exec(ART))) {
    var id = m[1].charCodeAt(0) - 97, c = PAL[id];
    for (var n = +m[2]; n > 0; n--) { px[i++] = c[0]; px[i++] = c[1]; px[i++] = c[2]; px[i++] = id * 12; }
  }
  var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, GW, GH, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // ── the townspeople: fourteen of them, one for each new customer. They wave and jump now and then, each in
  // their own time, and cheer as the subscriptions land. A pose is whole tiles in the same grid, so they move
  // the way a mosaic would: in small steps, a dozen times a second.
  function unpack(rle) { var a = [], m, re = /([a-z])(\d+)/g; while ((m = re.exec(rle))) for (var n = +m[2]; n > 0; n--) a.push(m[1].charCodeAt(0) - 97); return a; }
  var CX = CROWD.at[0], CY = CROWD.at[1], CW = CROWD.at[2], CH = CROWD.at[3], wall = unpack(CROWD.wall);
  var LANDS = [89.2, 90.5, 91.8, 93.1, 94.4], COUNT = 95.5;   // nt1 to nt5 and ncount in site/index.html
  var cheer = CROWD.who.map(function () { return -1e9; }), seenWon = 0, posed = '';
  function chance(a, b) { var v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); }
  // [tiles off the ground, arm: 0 down, 1 up, 2 up and out]
  function poseOf(n, t) {
    var c = t - cheer[n];
    if (c >= 0 && c < 1300) return [Math.round(4 * Math.abs(Math.sin(c / 650 * Math.PI))), 1 + Math.floor(c / 160) % 2];
    var span = 2600 + 1900 * chance(n, 1), own = t + span * chance(n, 2), turn = Math.floor(own / span), u = own - turn * span, what = chance(n, turn + 3);
    if (what < 0.4 && u < 900) return [Math.round(3 * Math.abs(Math.sin(u / 450 * Math.PI))), 0];
    if (what > 0.6 && u < 1500) return [0, 1 + Math.floor(u / 190) % 2];
    return [0, 0];
  }
  function people(pct, won, t) {
    LANDS.concat(COUNT).forEach(function (at, g) {
      if (seenWon < at && won >= at) cheer.forEach(function (_, n) { if (g === 5 || n % 5 === g) cheer[n] = t + (g === 5 ? 90 * chance(n, 9) : 0); });
    });
    seenWon = won;
    if (pct < 64) return;   // not on screen yet
    var poses = CROWD.who.map(function (_, n) { return poseOf(n, t); }), key = poses.join('|');
    if (key === posed) return;
    posed = key;
    var cells = wall.slice();
    CROWD.who.forEach(function (p, n) {
      var rows = CROWD.sprites[p[1]], wd = rows[0].length, ht = rows.length, up = poses[n][0], arm = poses[n][1], fig = {};
      for (var y = 0; y < ht; y++) for (var x = 0; x < wd; x++) if (rows[y][x] !== '.') fig[x + ',' + y] = rows[y][x];
      if (arm) {
        // the arm leaves the side and goes up beside the head; the hand swings out and back
        var kid = p[1] === 'c', side = kid ? 4 : 5, sh = kid ? 3 : 4, hand = side + arm;
        if (p[1] === 'd') { delete fig['6,0']; delete fig['6,1']; delete fig['6,2']; }
        for (var d = sh; d < sh + 3; d++) if (fig[side + ',' + d] === 'S') delete fig[side + ',' + d];
        fig[side + ',' + (sh - 1)] = 'T'; fig[(side + 1) + ',' + (sh - 2)] = 'T'; fig[hand + ',' + (sh - 3)] = 'S'; fig[hand + ',' + (sh - 4)] = 'S';
      }
      function put(x, y, id) {
        x = Math.round(p[0]) + (p[4] ? wd - 1 - x : x); y = CH - ht + y - up;
        if (x >= 0 && x < CW && y >= 0 && y < CH) cells[y * CW + x] = id;
      }
      var k, q;
      for (k in fig) { q = k.split(','); [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (s) { if (!fig[(+q[0] + s[0]) + ',' + (+q[1] + s[1])]) put(+q[0] + s[0], +q[1] + s[1], 4); }); }
      for (k in fig) { q = k.split(','); put(+q[0], +q[1], fig[k] === 'K' ? 4 : fig[k] === 'T' ? p[2] : p[3]); }
    });
    var data = new Uint8Array(CW * CH * 4);
    cells.forEach(function (id, n) { var c = PAL[id]; data[n * 4] = c[0]; data[n * 4 + 1] = c[1]; data[n * 4 + 2] = c[2]; data[n * 4 + 3] = id * 12; });
    gl.texSubImage2D(gl.TEXTURE_2D, 0, CX, CY, CW, CH, gl.RGBA, gl.UNSIGNED_BYTE, data);
  }
  var U = {};
  ['uRes', 'uView', 'uT', 'uCam', 'uArt', 'uLeak', 'uFill', 'uFill2', 'uGlow', 'uHaze'].forEach(function (k) { U[k] = gl.getUniformLocation(prog, k); });
  gl.uniform1i(U.uArt, 0); gl.uniform1f(U.uHaze, 0);

  // ── the stage: the picture, the things standing in the world, and the six beats' words ──
  var beats = [].slice.call(story.querySelectorAll('.hb'));
  if (beats.length !== 6) return stills();
  var stage = document.createElement('div'); stage.className = 'film';
  canvas.className = 'film-gl'; canvas.setAttribute('aria-hidden', 'true');
  var world = document.createElement('div'); world.className = 'film-world'; world.setAttribute('aria-hidden', 'true');
  var ICON = '/assets/icons/';
  function card(cls) {
    return '<div class="plaque' + (cls || '') + '"><div class="tab"><div class="gc"><div class="gc-top"><span class="gc-src"><img src="' + ICON + 'google-ads.svg" alt="">Google Ads</span>' +
      '<span class="gc-st big"><u class="gc-sw"></u><span class="a">' + esc(ductT('Enabled')) + '</span><span class="b">' + esc(ductT('Paused')) + '</span></span></div>' +
      '<b class="gc-name"><img class="gc-mark" src="' + ICON + 'google-ads.svg" alt="">Booking app</b><span class="gc-type">' + esc(ductT('Search campaign')) + '</span>' +
      '<div class="gc-cols"><span><em>' + esc(ductT('Cost')) + '</em><strong>$610</strong></span><span><em>' + esc(ductT('Sign-ups')) + '</em><strong class="zero">0</strong></span></div></div>' +
      '<span class="flip"><i class="say is-stop a"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' + esc(ductT('Stop this one')) + '</i></span></div></div>';
  }
  var who = ['Northlight Studio', 'Ember Weddings', 'Aiko Tanaka Photo', 'Lumen Portraits', 'Halide & Co.'];
  var notes = '';
  for (var w = 0; w < who.length; w++) {
    notes += '<div class="nt n' + (w + 1) + '"><img src="' + ICON + 'stripe.svg" alt=""><span><b>' + esc(ductT('New subscription')) + '</b><small>' +
      esc(who[w]) + ' · ' + esc(ductT('$29.00 a month')) + '</small></span><i>' + esc(ductT('now')) + '</i></div>';
  }
  world.innerHTML =
    '<div class="wdom">' +
    '<div class="src-tag"><b>' + esc(ductT('$1,500 a month')) + '</b><span>' + esc(ductT('what you spend on ads')) + '</span></div>' +
    '<img class="pigeon" src="/assets/home/pigeon.webp" width="146" height="111" alt="" style="width:74px;left:396px;top:646px">' +
    '<img class="pigeon" src="/assets/home/pigeon.webp" width="146" height="111" alt="" style="width:74px;left:2710px;top:666px">' +
    '<div class="plaques">' + card() + '</div>' +
    '<div class="pl" style="left:3560px;top:676px"><b><img src="' + ICON + 'google-ads.svg" alt="">Google Ads</b></div>' +
    '<div class="pl" style="left:5600px;top:676px"><b><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' + esc(ductT('Your blog')) + '</b></div>' +
    '<div class="notes"><div class="nstack">' + notes + '<div class="ncount">' + esc(ductT('Win new customers, not just clicks')) + '</div></div></div>' +
    '</div>';
  var wdom = world.firstChild;
  var frame = document.createElement('div'); frame.className = 'film-frame';
  // the beats' own words move into the frame: one copy of every line, still in the page's reading order
  beats.forEach(function (b) { frame.appendChild(b); });
  // The rail: pause, one button a beat, and the way past. It follows the first beat in the reading order, so
  // Download is still the first thing a keyboard reaches. Each button is named by its beat's own heading.
  var rail = document.createElement('nav'); rail.className = 'film-rail'; rail.setAttribute('aria-label', ductT('The story'));
  function railButton(cls, text, act) {
    var b = document.createElement('button'); b.type = 'button'; b.className = cls;
    var t = document.createElement('span'); t.textContent = text; b.appendChild(t);
    b.addEventListener('click', act); rail.appendChild(b); return b;
  }
  function togglePause() {
    paused = !paused; wake();
    [pauseBtn, farPause].forEach(function (b) { b.setAttribute('aria-pressed', String(paused)); });
  }
  var pauseBtn = railButton('film-pause', ductT('Pause the motion'), togglePause);
  // the rail leaves with the story, but the town goes on moving behind the sections after it, so its pause does too
  var farPause = document.createElement('button'); farPause.type = 'button'; farPause.className = 'hk-pause film-far-pause'; farPause.hidden = true;
  farPause.setAttribute('aria-label', ductT('Pause the motion')); farPause.addEventListener('click', togglePause);
  [pauseBtn, farPause].forEach(function (b) { b.setAttribute('aria-pressed', String(!!(was && was.paused))); });
  // The stops: where the story rests, as [beat, film percent]. On a phone the fourth beat is two screens, before
  // the press and after it, so the story can wait there for the reader's answer.
  var STOPS = phone ? [[0, 0], [1, 20.5], [2, 35.5], [3, 50], [3, 64], [4, 73.5], [5, 89.5]]
    : beats.map(function (b, n) { return [n, null]; });   // filled in below, from the wide screen's own times
  var ASK = 3, DONE = 4;   // the two halves of the fourth beat, on a phone
  var PAUSED = [ductT('Paused.'), ductT('$610 a month stays with you.')];
  var dots = STOPS.map(function (s, n) {
    var name = phone && n === DONE ? PAUSED.join(' ') : beats[s[0]].querySelector('h1, h2').textContent.trim();
    return railButton('film-dot', name, function () { seek(s[1], !paused && Math.abs(n - at) === 1); });
  });
  railButton('film-skip', ductT('Skip the story'), function () {
    var h = first && first.querySelector('h2'); if (!h) return;
    h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true });
    cut = true; window.scrollTo({ top: window.pageYOffset + first.getBoundingClientRect().top, behavior: 'instant' });
  });
  frame.insertBefore(rail, beats[1]);
  var cur = document.createElement('span'); cur.className = 'cur'; cur.setAttribute('aria-hidden', 'true');
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M5 3l14 8.5-6.2 1.3 3.6 6.6-2.6 1.4-3.6-6.7L5.6 18.6z" fill="#14171c" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  var cap4 = beats[3].querySelector('.hb-cap'); if (cap4) cap4.appendChild(cur);
  stage.appendChild(canvas); stage.appendChild(world); stage.appendChild(frame);
  var gaps = [], paid = null, undo = [];
  if (phone) phoneCut();
  // The phone's own parts. A gap in each beat's words is where its picture shows; the card's buttons are real; the
  // heading becomes the answer; and the subscriptions land on the picture, at the size of a phone's notifications.
  // `undo` puts the page's markup back if the stills return.
  function phoneCut() {
    beats.forEach(function (b) {
      var gap = document.createElement('div'); gap.className = 'hb-gap'; gap.setAttribute('aria-hidden', 'true');
      var cap = b.querySelector('.hb-cap'); cap.insertBefore(gap, cap.querySelector('h1, h2').nextSibling); gaps.push(gap);
    });
    gaps[5].appendChild(world.querySelector('.notes'));
    var h = beats[3].querySelector('h2'); paid = document.createElement('p'); paid.className = 'hb-paid';
    paid.innerHTML = esc(PAUSED[0]) + ' <em>' + esc(PAUSED[1]) + '</em>'; 
    // both headings sit in one cell, as tall as the taller, in every language
    var ask = document.createElement('div'); ask.className = 'hb-ask'; h.parentNode.insertBefore(ask, h); ask.appendChild(h); ask.appendChild(paid);
    var btns = beats[3].querySelector('.hb-card-btns'), done = beats[3].querySelector('.hb-card-done');
    [btns, done].forEach(function (el) { el.removeAttribute('aria-hidden'); undo.push(function () { el.setAttribute('aria-hidden', 'true'); }); });
    function real(span, act) {
      var b = document.createElement('button'); b.type = 'button'; b.className = span.className; b.textContent = span.textContent;
      b.addEventListener('click', act); span.parentNode.replaceChild(b, span);
      undo.push(function () { b.parentNode.replaceChild(span, b); });
    }
    real(btns.children[0], function () { seek(STOPS[DONE + 1][1], false); });   // no: nothing changes, the story goes on
    real(btns.children[1], function () { seek(STOPS[DONE][1], true); });
    real(done.querySelector('.hb-card-undo'), function () { seek(STOPS[ASK][1], true); });
    undo.push(function () { ask.parentNode.insertBefore(h, ask); h.style.opacity = ''; gaps.concat(ask).forEach(function (el) { el.remove(); }); });
  }
  // One run holds the stage, the story's scroll, the pull-back, and everything after the story down to the
  // close. The stage stays pinned through all of it: the town recedes, the page's last sections scroll up
  // over it, and where the run ends the skyline comes to rest on the footer.
  var runEl = document.createElement('div'); runEl.className = 'film-run';
  var out = document.createElement('div'); out.className = 'film-out'; out.setAttribute('aria-hidden', 'true');
  var after = [], sib = story.nextElementSibling;
  while (sib) { after.push(sib); sib = sib.nextElementSibling; }
  story.parentNode.insertBefore(runEl, story);
  // the stage sticks inside a track as tall as the run, so it lets go exactly where the run ends
  var track = document.createElement('div'); track.className = 'film-track'; track.appendChild(stage);
  runEl.appendChild(track); runEl.appendChild(story); runEl.appendChild(out);
  after.forEach(function (el) { runEl.appendChild(el); });
  var farHold = document.createElement('div'); farHold.className = 'film-far'; farHold.appendChild(farPause); runEl.insertBefore(farHold, out.nextSibling);
  // the film's styles hang off .film-on: on the run for the stage and the beats in it, on the story for its height
  runEl.classList.add('film-on'); story.classList.add('film-on');
  if (phone) { runEl.classList.add('film-phone'); }
  refocus(hadFocus);
  function refocus(el) { if (el && el !== document.activeElement && document.contains(el)) el.focus({ preventScroll: true }); }
  var anims = [];

  // the animations that belong to an act (below) take its clock; the rest take the scroll's
  var clocks;

  // ── size: the drawing is 1440 x 900; the frame keeps its height and the world widens to fill the screen ──
  // On a phone nothing is scaled: the words are the page's own sizes, and each beat's picture fills what they leave.
  var W = 0, H = 0, k = 1, VW = 1440, VH = 900, bands = [], sharp = 1;
  // A phone's height changes as its browser bars come and go, which is no reason to leave; turning it on its side is.
  // Asked of the media queries and not of the old size: Safari updates the two at different moments of a turn
  function fits() { return tall.matches || !sideways.matches; }
  function resize() {
    W = stage.clientWidth; H = stage.clientHeight;
    k = phone ? 1 : Math.min(W / 1440, H / 900); VW = W / k; VH = H / k;
    var dpr = sharp * Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.8e6 / (W * H)));
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U.uRes, canvas.width, canvas.height); gl.uniform2f(U.uView, VW, VH);
    if (phone) {
      bands = gaps.map(function (g) {
        var top = 0;
        for (var el = g; el && el !== frame; el = el.offsetParent) top += el.offsetTop;
        return [top, top + g.offsetHeight];
      });
      dirty = true; return;
    }
    var fx = (W - 1440 * k) / 2, fy = (H - 900 * k) / 2;
    frame.style.transform = 'translate(' + fx.toFixed(1) + 'px,' + fy.toFixed(1) + 'px) scale(' + k.toFixed(4) + ')';
    // the rail lives in the frame for its reading order, but keeps its own size at the screen's right edge
    rail.style.left = ((W - 8 - fx) / k).toFixed(1) + 'px'; rail.style.top = ((H / 2 - fy) / k).toFixed(1) + 'px';
    rail.style.transform = 'scale(' + (1 / k).toFixed(4) + ') translate(-100%, -50%)';
    dirty = true;
  }

  // ── the film's clock, from the scroll ──
  // THE STORYBOARD. One row a moment: where it ends in the film (percent), how much scroll it gets (percent of a
  // screen), and the least time it takes to play (seconds), however hard the swipe. Moments that carry the story
  // get room; travel between them does not. Change the pacing here and nowhere else.
  var SWIPE = 60;   // how far apart the phone's stops are: close enough that the browser always snaps to one
  var STORY = [
    [12, 40, 0.35],      // 1 the promise: read it
    [20, 55, 0.8],      //   travel: the water runs out along the aqueduct
    [27, 40, 0.6],      // 2 some of it never arrives: read it
    [35, 55, 0.8],      //   travel: down to the leak
    [44, 45, 0.6],      // 3 one ad took $610: read it
    [49.5, 35, 0.55],    //   the question arrives; the camera is already there, so this is short
    [65, 125, 4.2],     // 4 which ad to stop, the press, and what it does: plays by itself (see ACTS), this is the room to watch it
    [73, 55, 0.8],      //   travel: out to the town
    [81, 45, 0.6],      // 5 do more of what works: read it
    [89, 55, 0.8],      //   travel: in to the square
    [97, 70, 2.4]       // 6 the subscriptions: they arrive by themselves (see ACTS), this is the room to watch them
  ];
  // The phone's storyboard: a swipe to each stop, all the same length, so one swipe is always one beat.
  if (phone) STORY = STOPS.slice(1).map(function (s, n) { return [s[1], SWIPE, n === ASK ? 0.4 : 1.1]; });
  // Two moments play out, they are not travel: the press (the card is read, the cursor comes and approves, the
  // card answers, the leak closes, the ad goes to Paused), and the customers it brings (the subscriptions land, the tanks fill, the town cheers). Scrolling
  // reaches them; from there each runs on the clock, whether the page moves or not. `from` and `to` are film
  // percent, `rate` percent a second. Scrolling back to before one undoes it, quicker.
  var ACTS = [
    { from: 49.5, to: 62.2, rate: 2.6, at: 0, names: /^(cur4|rip4|go4|ask4|done4|swt|swk|shake|before2|after2)$/ },
    { from: 89, to: 96.2, rate: 1.9, at: 0, names: /^(nt\d|ncount)$/ }
  ];
  if (phone) ACTS[0].from = PRESS - 0.6;   // the reader pressed, or swiped on: no cursor has to travel first
  // Parts of the ad's card are `display: none` from far off, and a browser makes new animations for what comes
  // back. So they are collected again whenever the camera's distance class changes: driving the old ones left the
  // switch on Enabled for good.
  function collect() {
    anims = stage.getAnimations ? stage.getAnimations({ subtree: true }).filter(function (a) { return a.animationName; }) : [];
    clocks = anims.map(function (a) { return ACTS.filter(function (c) { return c.names.test(a.animationName); })[0]; });
  }
  function setTimes(pct) {
    for (var a = 0; a < anims.length; a++) { try { anims[a].currentTime = (clocks[a] ? clocks[a].at : pct) * 300; } catch (e) {} }
  }
  collect();
  var UNDO = 9;
  function play(act, pct, dt) {
    var still = window.__filmT != null || pct < act.from;
    if (window.__filmT != null || (still && (cut || paused))) return pct;
    if (still) return Math.max(pct, act.at - UNDO * dt / 1000);
    if (paused || (cut && pct > act.to)) return act.to;   // jumped past it: it has happened
    return Math.min(act.to, Math.max(act.at, act.from) + act.rate * dt / 1000);
  }
  // the same point in three measures: 0 film percent, 1 scroll, 2 seconds
  var MARKS = [[0, 0, 0]];
  STORY.forEach(function (m, n) { var q = MARKS[n]; MARKS.push([m[0], q[1] + m[1], q[2] + m[2]]); });
  var LAST = MARKS[MARKS.length - 1], SCROLL = LAST[1], SECS = LAST[2];
  function conv(v, from, to) {
    for (var n = 1; n < MARKS.length; n++) {
      var a = MARKS[n - 1], z = MARKS[n];
      if (v <= z[from] || n === MARKS.length - 1) return a[to] + (z[to] - a[to]) * Math.min(1, Math.max(0, (v - a[from]) / (z[from] - a[from])));
    }
  }
  story.style.height = (100 + SCROLL) + 'vh';
  if (phone) STOPS.forEach(function (s, n) {
    var el = document.createElement('i'); el.className = 'film-stop'; el.style.top = n * SWIPE + 'vh'; story.appendChild(el);
    undo.push(function () { el.remove(); });
  });
  // when each beat's words start to arrive, and when they are all there
  var COME = BEATS.map(function (z, n) { return n === 3 ? 47 : z[3]; }), FULL = [0, 20, 35, 49.5, 73, 89];
  function ease(u) { return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2; }
  // While a beat holds, the camera keeps closing in a little, so every bit of scroll moves the picture: a hold
  // that stood still was a screen of scrolling with no answer, and a gentle hand took it for a stuck page.
  // It ends on the beat's drawn framing (the first starts on it), so it never closes in on the words.
  var PUSH = 0.0011;   // per hundredth of a screen scrolled, so it moves as steadily in a slow moment as in a quick one
  function holdAt(b, pct) {
    var z = BEATS[b], here = conv(pct, 0, 1);
    return [z[0], z[1], z[2] * Math.exp(PUSH * (here - conv(b === 0 ? z[3] : z[4], 0, 1)))];
  }
  function camAt(pct) {
    for (var b = 0; b < BEATS.length; b++) {
      var z = BEATS[b];
      if (pct <= z[4]) {
        if (pct >= z[3] || b === 0) return holdAt(b, pct);
        // a softer curve than ease(): the scroll is the clock here, and a flat start would be another dead stretch
        var v = (pct - BEATS[b - 1][4]) / (z[3] - BEATS[b - 1][4]), u = v * v * (3 - 2 * v), a = holdAt(b - 1, BEATS[b - 1][4]); z = holdAt(b, z[3]);
        return [a[0] + (z[0] - a[0]) * u, a[1] + (z[1] - a[1]) * u, Math.exp(Math.log(a[2]) + (Math.log(z[2]) - Math.log(a[2])) * u)];
      }
    }
    return holdAt(BEATS.length - 1, Math.min(pct, 97));
  }
  // ── the phone's camera and words ──
  // What each beat's picture must hold, in world px: [x, y of the middle, width, height]. It is fitted into the gap
  // between the beat's words, so a short phone and a tablet both see all of it. One arch, not eight: the wide
  // shots of the big screen would make the tiles too small to see.
  var CLOSE = [[500, 715, 500, 340], [1900, 985, 1040, 560], [1900, 990, 440, 470], [1900, 990, 440, 470], [5560, 925, 780, 620], [4740, 950, 1340, 620]];
  function closeUp(b) {
    var c = CLOSE[b], top = bands[b][0], end = bands[b][1], tall = end - top;
    // on a very short screen it stays close and shows less, rather than small; the leak keeps its crack in view
    var s = Math.max(Math.min(W / c[2], tall / c[3]), W / (1.35 * c[2])), y = c[1];
    if ((b === 2 || b === 3) && tall / s < c[3]) y = c[1] - c[3] / 2 + tall / s / 2;
    return [c[0], y - ((top + end) / 2 - VH / 2) / s, s, top, end];
  }
  // between two stops: 0 at the first, 1 at the second, with a soft start and landing
  function between(q) { var n = Math.min(STOPS.length - 2, Math.floor(q)), u = Math.min(1, q - n); return [n, u * u * (3 - 2 * u)]; }
  function camPhone(q) {
    var p = between(q), a = closeUp(STOPS[p[0]][0]), z = closeUp(STOPS[p[0] + 1][0]), u = p[1];
    var out = a.map(function (v, n) { return v + (z[n] - v) * u; });
    out[2] = Math.exp(Math.log(a[2]) + (Math.log(z[2]) - Math.log(a[2])) * u);
    // the centre is moved by the band's own place on the screen, at the scale of the moment
    var mid = function (c) { return c[1] + ((c[3] + c[4]) / 2 - VH / 2) / c[2]; };
    out[1] = mid(a) + (mid(z) - mid(a)) * u - ((out[3] + out[4]) / 2 - VH / 2) / out[2];
    return out;
  }
  // one beat's words are gone before the next one's come
  function capPhone(b, q) {
    var d = 9, way = 0;
    STOPS.forEach(function (s, n) { if (s[0] === b && Math.abs(q - n) < Math.abs(d)) d = q - n; });
    if (b === 3 && q > ASK && q < DONE) d = 0;
    way = Math.min(1, Math.max(0, (0.48 - Math.abs(d)) / 0.3));
    return [way, (d > 0 ? -10 : 10) * (1 - way)];
  }
  // a beat's words come in from COME to FULL, hold, and leave over 2.5%; the first is there from the start
  function capAt(b, pct) {
    var a = COME[b], z = BEATS[b][4];
    if (b > 0 && pct < a) return [0, 10];
    if (b > 0 && pct < FULL[b]) { var u = (pct - a) / (FULL[b] - a); return [u, 10 * (1 - u)]; }
    if (pct <= z - 1 || b === BEATS.length - 1) return [1, 0];
    if (pct < z + 1.5) { var v = (pct - (z - 1)) / 2.5; return [1 - v, -6 * v]; }
    return [0, -6];
  }
  // where the scroll is in the story, in the storyboard's seconds
  function target() {
    if (window.__filmT != null) return conv(window.__filmT / 300, 0, 2);
    var r = story.getBoundingClientRect(), run = r.height - H;
    return conv((run > 0 ? Math.min(1, Math.max(0, -r.top / run)) : 0) * SCROLL, 1, 2);
  }
  // 0 while the story plays, 1 once the town has pulled back to a pale skyline along the bottom of the screen
  function outAt() {
    if (window.__filmOut != null) return window.__filmOut;
    var r = out.getBoundingClientRect();
    return H > 0 ? Math.min(1, Math.max(0, (H - r.top) / H)) : 0;
  }
  // while the page's last sections pass over the skyline it pales a little (their text sits on soft white
  // clouds of its own); as the close arrives it comes back to full strength, to rest on the footer
  var first = after[0], close = after[after.length - 1];
  function veilAt() {
    if (!first || !close || H <= 0) return 0;
    var a = first.getBoundingClientRect().top, z = close.getBoundingClientRect().bottom;
    var come = Math.min(1, Math.max(0, (H - a) / (0.45 * H)));
    var back = Math.min(1, Math.max(0, 1 - (z - H) / (0.75 * H)));
    return come * (1 - back);
  }
  // the far shot: the whole town and both arcades, standing on the bottom edge of the screen
  var GROUND = 1205;
  function farCam() { var s = phone ? Math.min(0.27, Math.max(0.2, W / 1750)) : 0.27; return [4740, GROUND - (VH / 2 - 14) / s, s]; }
  // the last beat's words, its cards and the rail leave together, and only as the next section reaches the bottom
  // of the screen: .film-out is 55vh tall, so that is when the pull-back is a little past half way
  var OUT = phone ? [0.06, 0.32] : [0.35, 0.7];   // on a phone .film-out is shorter, so the next section is near
  var sec = target(), o = outAt(), t0 = performance.now(), raf = 0, live = true, dirty = true, shown = -1, still = false;
  var paused = !!(was && was.paused), resting = false, cut = true, gone = false, at = -1, clock = 0, last = t0;
  // A phone that cannot keep up gets a softer picture, twice at most, rather than a slow one
  var slow = 0, seen = 0;
  function easeOff(dt) {
    if (sharp < 0.5 || dt >= 100) return;   // a frame that long is a pause, not a slow phone
    slow += dt; if (++seen < 30) return;
    if (slow / seen > 40) { sharp *= 0.7; resize(); }
    slow = seen = 0;
  }
  function draw(now) {
    raf = 0;
    if (gone) return;
    // past the story the town is far off and the page is for reading: it lives on at about 25 frames a second
    if (resting && now - last < 38) { raf = requestAnimationFrame(draw); return; }
    var goal = target();
    var dt = Math.min(100, Math.max(0, now - last)); last = now;
    if (phone && !window.__filmSoft && !resting) easeOff(dt);
    if (!paused) clock += dt;   // the water's time; it stands still while paused
    // Ease toward the scroll so a notch of the wheel glides instead of jumping. Timed, so a 120 Hz screen gets the
    // same film as a 60 Hz one; tighter in a glide, which is smooth already, so words and page arrive together.
    var follow = 1 - Math.exp(-dt / (gliding ? 25 : 60)), step = (goal - sec) * follow;
    if (cut || paused || window.__filmT != null) step = paused && !cut ? step : goal - sec;
    else if (!gliding) {
      // The storyboard's seconds are a speed limit: going on, no moment plays faster than its row says. Going back
      // is quicker, and a jump by key or scrollbar that leaves the film far behind is caught up with at once.
      var limit = dt / 1000 * (goal > sec ? (swiping || goal - sec < 2 ? 1 : (goal - sec) * 2) : Math.max(2.5, (sec - goal) * 2));
      step = Math.max(-limit, Math.min(limit, step));
    }
    sec += step;
    if (Math.abs(goal - sec) < 0.004) sec = goal;
    var pct = conv(sec, 2, 0), ms = pct * 300;
    ACTS.forEach(function (a) { a.at = play(a, pct, dt); });   // before `cut` is cleared below
    var act = ACTS[0].at, won = ACTS[1].at;
    if (swiping && !gliding && !paused) holdBack(now);
    var og = outAt(), ostep = (og - o) * (cut || window.__filmOut != null ? 1 : follow);
    if (leaving && !cut) ostep = Math.min(ostep, dt / 800);   // the pull-back has its own least time, like a moment
    o += ostep; cut = false; if (Math.abs(og - o) < 0.002) o = og;
    var q = phone ? conv(pct, 0, 1) / SWIPE : 0;
    var cam = phone ? camPhone(q) : camAt(pct), picTop = cam[3], ko = ease(Math.min(1, o / 0.9));
    if (phone) {
      // the picture is a band between the words; as the town pulls back it opens to the whole screen
      var top = cam[3] * (1 - ko), low = cam[4] + (H - cam[4]) * ko, dp = canvas.height / H;
      gl.disable(gl.SCISSOR_TEST); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, Math.round((H - low) * dp), canvas.width, Math.round((low - top) * dp));
      world.style.clipPath = 'inset(' + top.toFixed(1) + 'px 0 ' + (H - low).toFixed(1) + 'px)';
    }
    if (ko > 0) {
      var f = farCam();
      cam = [cam[0] + (f[0] - cam[0]) * ko, cam[1] + (f[1] - cam[1]) * ko, Math.exp(Math.log(cam[2]) + (Math.log(f[2]) - Math.log(cam[2])) * ko)];
    }
    gl.uniform1f(U.uHaze, 0.6 * ko);
    canvas.style.opacity = (1 - 0.4 * ease(veilAt())).toFixed(3);
    var left = Math.min(1, Math.max(0, (OUT[1] - o) / (OUT[1] - OUT[0])));   // what the pull-back has left of the last beat
    world.style.opacity = left.toFixed(3);
    setTimes(pct);
    var leak = act < PRESS + 0.3 ? 1 : act < PRESS + 4.8 ? 1 - (act - PRESS - 0.3) / 4.5 : 0;
    people(pct, won, clock);
    gl.uniform1f(U.uT, clock / 1000);
    gl.uniform3f(U.uCam, cam[0], cam[1], cam[2]);
    gl.uniform1f(U.uLeak, leak);
    gl.uniform1f(U.uFill, won < 60 ? 0.3 : won < 86 ? 0.3 + 0.25 * (won - 60) / 26 : won < 95 ? 0.55 + 0.45 * (won - 86) / 9 : 1);
    gl.uniform1f(U.uFill2, won < 70 ? 0.6 : won < 86 ? 0.6 + 0.12 * (won - 70) / 16 : won < 93.5 ? 0.72 + 0.28 * (won - 86) / 7.5 : 1);
    var gk = pct < 82 ? 0 : pct < 87 ? ease((pct - 82) / 5) : 1;
    var gx = -60 + 540 * gk, gy = 30 + 325 * gk;
    if (phone) { gx = 0; gy = picTop * 1440 / VW; }   // the top left corner of the picture
    // as the town pulls back, the warm light drifts to the middle, where the close's button will be
    gl.uniform2f(U.uGlow, gx + (VW / 2 * 1440 / VW - gx) * ko, gy + (300 * (phone ? 1440 / VW : 1) - gy) * ko);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    var near = cam[2] < 0.65 ? 'wdom far' : cam[2] < 1.1 ? 'wdom mid' : 'wdom near';
    if (wdom.className !== near) { wdom.className = near; collect(); setTimes(pct); }
    wdom.style.setProperty('--ls', (Math.min(1.05, Math.max(0.84, cam[2] * 1.15)) / cam[2]).toFixed(3));
    wdom.style.transform = 'translate(' + (k * (VW / 2 - cam[0] * cam[2])).toFixed(1) + 'px,' + (k * (VH / 2 - cam[1] * cam[2])).toFixed(1) + 'px) scale(' + (k * cam[2]).toFixed(4) + ')';
    var on = -1;
    for (var b = 0; b < beats.length; b++) {
      var s = phone ? capPhone(b, q) : capAt(b, pct);
      if (b === beats.length - 1 && o > 0) { s = [s[0] * left, -14 * (1 - left)]; }
      beats[b].style.opacity = s[0].toFixed(3);
      beats[b].style.transform = s[1] ? 'translateY(' + s[1].toFixed(1) + 'px)' : '';
      if (s[0] > 0.5) on = b;
    }
    if (on !== shown) {
      for (var j = 0; j < beats.length; j++) beats[j].classList.toggle('is-on', j === on);
      shown = on;
    }
    var here = 0;
    if (phone) {
      here = Math.round(q);
      // the heading answers once the leak has stopped; the buttons that can be pressed are the ones that show
      var said = Math.min(1, Math.max(0, (act - 60.4) / 1.2)), ask = beats[3].querySelector('h2');
      ask.style.opacity = Math.max(0, 1 - 2 * said); paid.style.opacity = Math.max(0, 2 * said - 1);
      beats[3].classList.toggle('is-done', act > PRESS + 1);
    } else while (here < BEATS.length - 1 && pct >= COME[here + 1]) here++;
    if (here !== at) {
      at = here;
      dots.forEach(function (d, n) { if (n === at) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
    }
    rail.style.opacity = left.toFixed(3);
    rail.style.visibility = o >= OUT[1] ? 'hidden' : '';
    dirty = false;
    // the water runs and the people move for as long as any of it is on screen; only the pause button stops them
    resting = sec === goal && o === og && o >= 1;
    still = sec === goal && o === og && paused;
    farPause.hidden = o < OUT[1];
    if (live && !still) raf = requestAnimationFrame(draw);
  }
  function wake() { if (!raf && live && !gone) raf = requestAnimationFrame(draw); }
  listen(window, 'scroll', wake, { passive: true });
  var watch = null;
  if ('IntersectionObserver' in window) {
    watch = new IntersectionObserver(function (es) { live = es[0].isIntersecting; if (live) wake(); }, { rootMargin: '200px 0px' }); watch.observe(runEl);
  }

  // ── coming to rest on a beat ──
  // where a beat rests: its words are fully in, and everything it has to show is still ahead
  function restAt(b) { return b === 0 ? 0 : FULL[b] + 0.5; }
  if (!phone) STOPS.forEach(function (s) { s[1] = restAt(s[0]); });
  // the page at stop n on a phone is a whole number of swipes down; the browser snaps to the same places
  function yAt(pct) { var r = story.getBoundingClientRect(); return window.pageYOffset + r.top + conv(pct, 0, 1) / SCROLL * (r.height - H); }
  if (window.__filmSoft) window.__filmY = yAt;   // for the tests: where on the page a moment of the film is
  // A swipe may run ahead of the film by this much of a screen, and the rest of its momentum is let go: the stage
  // is pinned, so nothing on screen jumps. Without this a hard swipe is four beats further on before the first has
  // played. Only a wheel or a finger is held. Keys, the scrollbar, links, the rail and assistive tools go anywhere.
  var LEAD = 0.4;
  // A swipe that starts in the story and runs out of it lands where the next section can be read, and the rest of
  // it is let go: the hand has been pushing against the story, and would fling the page when the story ends. The
  // next swipe is free, and so is one that just keeps going.
  var LAND = 0.85, leaving = false, landed = 0;
  function holdBack(now) {
    var r = story.getBoundingClientRect(), end = r.height - H, most;
    if (SECS - sec > 0.1) most = Math.min(end, conv(sec, 2, 1) / SCROLL * end + LEAD * H);
    else if (leaving) {
      most = end + Math.min(LAND, o + LEAD) * H;
      if (o > LAND - 0.03) { if (!landed) landed = now; if (now - landed > 600) leaving = false; }
    } else return;
    if (-r.top <= most + 1) return;
    window.scrollTo({ top: window.pageYOffset + r.top + most, behavior: 'instant' });
    lastY = window.pageYOffset;   // our own correction is not the reader turning back
  }
  function newSwipe() { leaving = outAt() < LAND - 0.1; landed = 0; }
  function yOut(v) { return window.pageYOffset + out.getBoundingClientRect().top - H + v * H; }
  function seek(pct, glide) {
    stopGlide();
    // on a phone the browser draws the glide: it owns the snapping, and would fight one drawn here
    if (glide && phone) return window.scrollTo({ top: Math.round(yAt(pct)), behavior: 'smooth' });
    if (glide) return glideTo(yAt(pct), conv(pct, 0, 2));
    cut = true; window.scrollTo({ top: Math.round(yAt(pct)), behavior: 'instant' }); wake();
  }
  // Every stretch of the film where something is half way: [from, to], and where to rest going back and on. It is
  // the words between beats; inside a beat the acts finish by themselves. home-film.spec.js stops all along the
  // film and fails on anything left half shown.
  var HALF = [];
  for (var g = 0; g < BEATS.length - 1; g++) HALF.push([BEATS[g][4] - 1, FULL[g + 1], BEATS[g][4] - 1.5, restAt(g + 1)]);
  // The glide is drawn here and not left to `behavior: 'smooth'`, which covers the same distance at up to 100px a
  // frame: after a gentle scroll that is a yank. This one leaves and arrives slowly, and any input ends it.
  var gliding = 0;
  // Inside the story it plays the storyboard's moments at their own pace; past it, it is a plain move down the page.
  function glideTo(to, toSec) {
    var from = window.pageYOffset, t = performance.now(), s0 = target(), far = toSec == null ? 0 : toSec - s0;
    var ms = toSec == null ? Math.min(1100, 500 + Math.abs(to - from) * 0.6) : Math.max(450, Math.abs(far) * (far > 0 ? 1250 : 700));
    (function step(now) {
      var u = Math.min(1, Math.max(0, (now - t) / ms)), e = 0.5 - Math.cos(Math.PI * u) / 2;
      window.scrollTo({ top: u === 1 ? Math.round(to) : toSec == null ? from + (to - from) * e : yAt(conv(s0 + far * e, 2, 0)), behavior: 'instant' });
      gliding = u < 1 ? requestAnimationFrame(step) : 0;
    })(t);
  }
  function stopGlide() { if (!gliding) return false; cancelAnimationFrame(gliding); gliding = 0; return true; }
  // Only a wheel, a scroll key or a finger arms this. A scrollbar, a link, find-in-page and a screen reader's
  // own moves put the page where someone chose, so it stays there.
  var armed = false, held = false, swiping = false, lastWheel = -1e9, lastHand = -1e9, lastDelta = 0, rest = 0, lastY = window.pageYOffset, down = true;
  // ms without movement before the page glides on: longer than the pauses inside a slow scroll. Someone who
  // scrolls out of a glide wants the wheel to themselves, so the next one waits longer.
  var REST = 350, REST_AFTER_TAKEOVER = 1200, wait = REST;
  function settle() {
    if (held || !armed) return;
    if (phone) {
      // scroll-snap settles the beats. The way out of the story is longer than it reaches, and half way there is an
      // empty screen, so a swipe that stops in it goes on to the next section, or back to the last beat
      armed = false; wait = REST;
      var edge = first && first.getBoundingClientRect().top - 30, begun = outAt();
      if (paused || calm.matches || !first || begun < 0.03 || edge < 2) return;
      return window.scrollTo({ top: down ? window.pageYOffset + edge : Math.round(yAt(STOPS[STOPS.length - 1][1])), behavior: 'smooth' });
    }
    // let the film finish what the swipe asked for before taking it any further
    if (!paused && Math.abs(target() - sec) > 0.05) { rest = setTimeout(settle, 60); return; }
    armed = swiping = leaving = false; wait = REST;
    if (gone || paused || calm.matches) return;
    var pct = conv(target(), 2, 0), v = outAt();
    // on past the end of the fade, to where the next section's heading can be read
    if (v > OUT[0] && v < 0.78) return glideTo(Math.round(yOut(down ? 0.85 : OUT[0] - 0.05)));
    for (var h = 0; h < HALF.length; h++) {
      if (pct > HALF[h][0] && pct < HALF[h][1]) return seek(HALF[h][down ? 3 : 2], true);
    }
  }
  function soon() { clearTimeout(rest); if (armed) rest = setTimeout(settle, wait); }
  function arm() { if (stopGlide()) wait = REST_AFTER_TAKEOVER; armed = true; soon(); }
  listen(window, 'scroll', function () {
    var y = window.pageYOffset;
    // half a screen at once, with no wheel or finger behind it, is a link, find-in-page or a screen reader: that
    // move is not part of the swipe before it, so it is neither held back nor settled,
    // and the film cuts to it
    if (!held && !gliding && Math.abs(y - lastY) > H * (phone ? 1.2 : 0.5) && performance.now() - lastWheel > 250) { armed = swiping = leaving = false; cut = true; }
    if (y !== lastY) down = y > lastY;
    lastY = y; soon();
  }, { passive: true });
  listen(window, 'wheel', function (e) { if (!e.ctrlKey && e.deltaY) {
      // a pause, or a push well above the fading momentum, is a new swipe. A push counts only once the page has
      // landed: a busy page merges wheel events, and a merged one looks like a push
      var t = e.timeStamp, d = Math.abs(e.deltaY);   // when the hand moved, which on a busy page is earlier than now
      if (t - lastHand > 120 || (d > lastDelta * 1.6 + 20 && (landed || !leaving))) newSwipe();
      lastHand = t; lastDelta = d; lastWheel = performance.now();
      arm(); swiping = !phone;
    } }, { passive: true });
  listen(window, 'keydown', function (e) {
    swiping = leaving = false;
    // with a modifier held these belong to the browser or a screen reader
    if (!e.ctrlKey && !e.altKey && !e.metaKey && /^(ArrowUp|ArrowDown|PageUp|PageDown| )$/.test(e.key)) arm();
  });
  listen(window, 'touchstart', function () { held = true; swiping = !phone; newSwipe(); if (stopGlide()) wait = REST_AFTER_TAKEOVER; }, { passive: true });
  listen(window, 'pointerdown', function (e) { if (e.pointerType !== 'touch') swiping = leaving = false; stopGlide(); }, { passive: true });
  ['touchend', 'touchcancel'].forEach(function (t) {
    listen(window, t, function (e) { held = e.touches.length > 0; arm(); }, { passive: true });
  });

  // A flick on a phone carries the page to the next stop by itself. A slow drag has no momentum, and the browser
  // would pull it back to where it started, again and again: the page feels stuck. So a drag that was clearly
  // meant goes on to the next stop the way the finger was going. The snapping is off while a finger drags slowly,
  // because Safari picks its snap the moment the finger lifts and lets nothing overrule it.
  var MEANT = 0.06, FLICK = 0.4;   // of a screen; and px a ms, above which the browser's own momentum takes it
  var touch = null, back = 0;
  function snap(on) { document.documentElement.classList.toggle('film-snap', on && !gone); }
  function stopNow() { return conv(target(), 2, 1) / SWIPE; }
  function goTo(n) {
    var y = window.pageYOffset, to = n < STOPS.length ? Math.round(yAt(STOPS[n][1])) : first ? Math.round(y + first.getBoundingClientRect().top - 30) : y;
    window.scrollTo({ top: to, behavior: 'smooth' });
    // the snapping comes back once the page is there, or it would cut the glide short
    var tries = 0;
    clearInterval(back);
    back = setInterval(function () { if (Math.abs(window.pageYOffset - to) < 2 || ++tries > 12) { clearInterval(back); snap(true); } }, 100);
  }
  if (phone) {
    listen(window, 'touchstart', function (e) {
      clearInterval(back);
      var y = e.touches[0].clientY;
      // only inside the story: past it the page scrolls freely
      touch = e.touches.length === 1 && outAt() < 0.03 ? { y: y, stop: Math.round(stopNow()), last: y, from: e.timeStamp, when: e.timeStamp, speed: FLICK } : null;
      if (!touch) snap(true);
    }, { passive: true });
    listen(window, 'touchmove', function (e) {
      if (!touch) return;
      var y = e.touches[0].clientY, dt = e.timeStamp - touch.when;
      if (dt <= 0) return;
      touch.speed = 0.5 * touch.speed + 0.5 * Math.abs(y - touch.last) / dt; touch.last = y; touch.when = e.timeStamp;
      if (e.timeStamp - touch.from > 60) snap(touch.speed >= FLICK);
    }, { passive: true });
    ['touchend', 'touchcancel'].forEach(function (type) {
      listen(window, type, function (e) {
        var t = touch; touch = null;
        if (!t || gone || e.touches.length) return;
        // where the finger lifted: on a busy phone the last moves can be missing
        var moved = t.y - e.changedTouches[0].clientY, meant = Math.abs(moved) >= MEANT * H;
        function on() { var q = Math.round(stopNow()); goTo(moved > 0 ? Math.max(t.stop + 1, q) : Math.max(0, Math.min(t.stop - 1, q))); }
        if (!document.documentElement.classList.contains('film-snap')) return meant ? on() : goTo(t.stop);
        // a flick, or a tap. A flick too weak to get there was pulled back, so it is helped on its way
        if (meant) setTimeout(function () { if (!touch && !gone && outAt() < 0.03 && Math.abs(stopNow() - t.stop) < 0.03) on(); }, 500);
      }, { passive: true });
    });
  }

  // a keyboard reader tabbing to a beat's link is brought to that beat, so the focus is never on a hidden line
  listen(frame, 'focusin', function (e) {
    for (var b = 0; b < beats.length; b++) {
      if (beats[b].contains(e.target)) { if (b !== shown) seek(STOPS.filter(function (s) { return s[0] === b; })[0][1], false); return; }
    }
  });

  // The frame scales to the window, so in it browser zoom cannot enlarge the words. Once the window is too
  // narrow for the film (which is what zooming in does), or reduced motion is turned on, the page goes back to
  // its stills, at the same beat and with the focus where it was.
  function leave() {
    if (gone || (phone ? !wide.matches && fits() && !calm.matches : wide.matches && !calm.matches)) return;
    // `o` as last drawn: measured now, the new window's height would say the last beat was already left
    var r = runEl.getBoundingClientRect(), o1 = o, focus = document.activeElement;
    var keep = r.top >= 0 ? null : o1 > 0 ? after.filter(function (el) { return el.getBoundingClientRect().bottom > 0; })[0] : beats[STOPS[Math.max(0, at)][0]];
    gone = true; stopGlide(); cancelAnimationFrame(raf); clearTimeout(rest); clearInterval(back);
    heard.forEach(function (off) { off(); }); if (watch) watch.disconnect();
    beats.forEach(function (b) { b.style.opacity = b.style.transform = ''; b.classList.remove('is-on'); story.appendChild(b); });
    cur.remove(); story.classList.remove('film-on'); story.style.height = '';
    [story].concat(after).forEach(function (el) { runEl.parentNode.insertBefore(el, runEl); });
    undo.forEach(function (put) { put(); });
    document.documentElement.classList.remove('film-snap');
    runEl.remove(); stills();
    var lose = gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
    refocus(focus);
    if (keep) window.scrollTo({ top: window.pageYOffset + keep.getBoundingClientRect().top, behavior: 'instant' });
    waitToReturn(Math.max(0, at));
  }
  // The stills are the page for now. When the window has room for the cut that left (the phone is upright again,
  // the zoom is back), that cut returns where the reader is. The place is noted while they read, once the page has
  // been still for a moment, because a turn lays the page out anew and moves it before anyone is told.
  function waitToReturn(stop) {
    var left = placeNow(), place = left, reading = 0, coming = 0;
    heard = [];
    function room() { return !calm.matches && (phone ? !wide.matches && tall.matches : wide.matches); }
    listen(window, 'scroll', function () {
      clearTimeout(reading); reading = setTimeout(function () { if (!room()) place = placeNow(); }, 200);
    }, { passive: true });
    function look() {
      if (!room()) return;
      clearTimeout(reading); clearTimeout(coming);
      coming = setTimeout(function () {
        if (!room()) return;
        heard.forEach(function (off) { off(); });
        // still on the beat the film left from: open on the same screen of it, so an approval given stays given
        film({ place: place, paused: paused, stop: place && left && place.el === left.el ? stop : null });
      }, 150);
    }
    listen(window, 'resize', look); [wide, calm, tall].forEach(function (q) { listen(q, 'change', look); });
  }
  [wide, calm, tall, sideways].forEach(function (q) { listen(q, 'change', leave); });
  listen(window, 'resize', function () { if (gone) return; resize(); wake(); });
  resize();
  if (was && was.place) open(was.place, was.stop);
  function open(place, stop) {
    var b = beats.indexOf(place.el), box = place.el.getBoundingClientRect();
    if (b < 0) return window.scrollTo({ top: Math.round(window.pageYOffset + box.top + place.through * box.height), behavior: 'instant' });
    seek((stop != null ? STOPS[stop] : STOPS.filter(function (s) { return s[0] === b; })[0])[1], false);
  }
  // last, once everything has its height: the browser keeps hold of what it first snapped to while a page moves
  if (phone) document.documentElement.classList.add('film-snap');
  wake();
})();
