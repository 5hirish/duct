"""The homepage film's world: every tile of the mosaic, and the shader that draws it.

Python lays the world on a 5 px tile grid (one palette index per tile, run-length packed);
the page uploads that grid as a texture and a WebGL fragment shader turns each cell into an
irregular tessera with grout, colour drift and water that moves. The camera, the leak and the
two water tanks are uniforms the page sets as you scroll.

Nothing here runs on the site. `build.py` writes what this computes into
`site/assets/home-film.js`.
"""
import math
import re

T = 5                        # one tile, in world px
ORG = (-400, 0)              # world position of the grid's top-left corner
GW, GH = 1600, 360           # the grid: 8000 x 1800 world px
SKY, OCHRE, LIGHT, STONE, BASALT, WATER_H, WATER_V, TERRA, CITY, WATER_S, MORTAR, STONE_D, GOLD, GOLD_D, GOLD_K, GREEN, GREEN_D, GREEN_L = range(18)
PALETTE = ["#ffffff", "#d2a45f", "#e6c690", "#b5a38c", "#1c2026", "#1e585f", "#1e585f", "#ff5c00", "#e3d9c8", "#1e585f", "#bd9150", "#9c8b76", "#ecbb4c", "#bd8a2b", "#6b4712", "#7d8b4e", "#55653a", "#9dab6a"]
BAYS = [850 + 300 * i for i in range(10)]   # ten bays: the arcade runs all the way to its gate, as the right one does
LEAK_BAY = BAYS[3]
FOUNTAINS = (4460, 4760, 5060)
GATES = (3900, 5200)          # a gate house where each arcade meets the town
RWALL = 5580                  # where the second arcade starts
RBAYS = [5630 + 300 * i for i in range(7)]
SPRITES = {
    "a": ["..KKK..", "..SSS..", "..SSS..", ".TTTTT.", ".TTTTT.", ".STTTS.", ".STTTS.", "..TTT..", "..TTT..", "..L.L..", "..L.L..", "..K.K.."],
    "b": ["..KKK..", ".KSSS..", ".KSSS..", ".TTTTT.", ".TTTTT.", ".STTTS.", "..TTT..", ".TTTTT.", ".TTTTT.", ".TTTTT.", ".TTTTT.", "..K.K.."],
    "c": [".KKK.", ".SSS.", ".TTT.", "STTTS", ".TTT.", ".TTT.", ".L.L.", ".K.K."],
    "d": ["..KKK.S", "..SSS.S", "..SSS.T", ".TTTTTT", ".TTTTT.", ".STTT..", ".STTT..", "..TTT..", "..TTT..", "..L.L..", "..L.L..", "..K.K.."],
}
# x of the left edge, which figure, tunic, skin, mirrored
PEOPLE = [
    (4294, "a", 8, 10, 0), (4338, "b", 12, 2, 1), (4388, "c", 15, 2, 0),
    (4504, "d", 17, 14, 1), (4552, "a", 12, 2, 0), (4598, "c", 8, 10, 1), (4634, "b", 15, 2, 0),
    (4676, "a", 2, 14, 1), (4802, "d", 12, 10, 0), (4852, "b", 8, 2, 1), (4898, "a", 17, 2, 1), (4942, "c", 12, 14, 0),
    (4984, "b", 2, 10, 0), (5106, "d", 8, 2, 1),
]
assert len(PEOPLE) == 14
ARCH_CY = 940


def joints(x, y, x0, y0, bw, bh):
    """True on the joints of running-bond blocks bw x bh laid from (x0, y0), one tile thick."""
    course = int(y - y0) // bh
    return int(y - y0) % bh >= bh - T or int(x - x0 + (bw // 2) * (course % 2)) % bw >= bw - T


def jamb(c, r, y, cy, opening):
    """The straight legs of an arch, below its springing line."""
    if r <= 120:
        c = BASALT
    if r <= 110:
        c = (LIGHT, STONE, OCHRE)[int((y - cy) // 40) % 3]
        if int(y - cy) % 40 >= 35:
            c = MORTAR
    if r <= 90:
        c = BASALT
    if r <= 80:
        c = opening
    return c


def world_cell(x, y):
    """The palette index of the tile whose centre is (x, y). Later rules paint over earlier ones.

    Curves and slopes are not here: the shader draws the arch rings, the hill, the dome, the pediment,
    the roof and the fountain's arch exactly, over what this grid holds.
    """
    c = SKY
    xi = int(x)
    # ── the town where the water arrives, back to front ──
    if 4310 <= x < 4470 and 980 <= y < 1200:                                   # the rotunda's drum
        c = STONE if joints(x, y, 4310, 980, 40, 20) and y >= 985 else CITY
        for wx in (4340, 4380, 4420):
            if wx <= x < wx + 20 and 1000 <= y < 1045:
                c = BASALT if y < 1040 else LIGHT
        if x < 4320 or x >= 4460:
            c = BASALT
    if 4300 <= x < 4480 and 970 <= y < 980:
        c = BASALT
    if 4385 <= x < 4395 and 870 <= y < 890:
        c = BASALT
    if 4500 <= x < 4720 and 910 <= y < 1200:                                   # the temple: six columns before a dark room
        k = (xi - 4500) % 40
        c = BASALT
        if k < 20:
            c = LIGHT if k < 5 else (STONE if k >= 15 else CITY)
            if y < 920:
                c = OCHRE
    if 4495 <= x < 4725 and 910 <= y < 915 and (xi - 4495) % 40 < 30:
        c = OCHRE
    if 4490 <= x < 4730 and 890 <= y < 910:
        c = STONE if (y >= 895 and (xi - 4490) % 20 < 5) else LIGHT
    if 4480 <= x < 4740 and 880 <= y < 890:
        c = BASALT
    if 4780 <= x < 4920 and 970 <= y < 1200:                                   # a house
        c = STONE if joints(x, y, 4780, 970, 40, 20) and y >= 975 else CITY
        for wx in (4810, 4850, 4885):
            if wx <= x < wx + 15 and 995 <= y < 1030:
                c = BASALT if y >= 1000 else LIGHT
        if x < 4790 or x >= 4910:
            c = BASALT
    if 4770 <= x < 4930 and 960 <= y < 970:
        c = BASALT
    if 4990 <= x < 5150 and 900 <= y < 1200:                                   # a taller house, further along
        c = STONE if joints(x, y, 4990, 900, 40, 20) and y >= 905 else CITY
        for wx in (5015, 5062, 5109):
            if wx <= x < wx + 15 and (925 <= y < 960 or 985 <= y < 1020):
                c = BASALT if (y - 925) % 60 >= 5 else LIGHT
        if x < 5000 or x >= 5140:
            c = BASALT
    if 4980 <= x < 5160 and 890 <= y < 900:
        c = BASALT
    if 4280 <= x < 5200 and 1040 <= y < 1200:                                  # the town wall, in front
        if y >= 1070:
            c = STONE_D if joints(x, y, 4280, 1070, 40, 20) else STONE
        elif y >= 1060:
            c = BASALT
        elif (xi - 4280) % 40 >= 20:
            c = BASALT if y < 1045 else STONE
    fy = 1150
    for fx in FOUNTAINS:                                                       # three fountains in the wall
        if (y < fy and math.hypot(x - fx, y - fy) <= 45) or (fy <= y < 1170 and abs(x - fx) < 40):
            c = BASALT
        if fy <= y < 1170 and 40 <= abs(x - fx) < 50:
            c = LIGHT
        if 1118 <= y < 1128 and abs(x - fx) < 8:
            c = LIGHT
        if 1128 <= y < 1170 and abs(x - fx) < 5:
            c = WATER_V
        if 1160 <= y < 1200 and abs(x - fx) < 80:
            c = LIGHT
            if y < 1180:
                c = WATER_S
            if abs(x - fx) >= 70 or y >= 1190:
                c = BASALT
            if y < 1165:
                c = BASALT if abs(x - fx) >= 5 else WATER_V
    # the people of the town, standing at the fountains: fourteen of them, one for each new paying customer
    for px0, sprite, tunic, skin, flip in PEOPLE:
        rows_ = SPRITES[sprite]
        wd, ht = len(rows_[0]) * T, len(rows_) * T
        if px0 - T <= x < px0 + wd + T and 1200 - ht - T <= y < 1200:
            nc, nr = len(rows_[0]), len(rows_)
            col, row = int(x - px0 + T) // T - 1, int(y - (1200 - ht) + T) // T - 1

            def at(cc, rr):
                if not (0 <= cc < nc and 0 <= rr < nr):
                    return "."
                return rows_[rr][nc - 1 - cc if flip else cc]
            ch = at(col, row)
            if ch != ".":
                c = {"K": BASALT, "S": skin, "T": tunic, "L": skin}[ch]
            elif any(at(col + dx, row + dy) != "." for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                c = BASALT
    # the ground line, away from the arcade
    if 1200 <= y < 1210:
        c = BASALT
    # ── the arcade wall: blocks, a cornice under the channel, an impost where the arches spring ──
    if 750 <= x < 3900 and 790 <= y < 1200:
        c = MORTAR if joints(x, y, 750, 800, 60, 30) else OCHRE
        if y < 800 or 940 <= y < 950:
            c = LIGHT
        if 950 <= y < 955:
            c = MORTAR
        if x < 760 or x >= 3890:
            c = BASALT
    for x0 in BAYS:
        cx = x0 + 150
        if abs(x - cx) > 125 or y < 815 or y >= 1200:
            continue
        if y < ARCH_CY:
            if math.hypot(x - cx, y - ARCH_CY) <= 100:      # the shader draws the rings; the grid says opening or wall
                c = SKY
        else:
            c = jamb(c, abs(x - cx), y, ARCH_CY, SKY)
        # nothing stands in the openings: the one leak, its fall and its puddle are drawn by the shader
    # the paving under the arcade
    if 750 <= x < 3900 and 1200 <= y < 1220:
        c = MORTAR if (xi - 750) % 40 >= 35 else LIGHT
    if 750 <= x < 3900 and 1220 <= y < 1230:
        c = BASALT
    # the second arcade: it comes in from the right, from springs of its own, carrying two more ducts
    if RWALL <= x < 7600 and 790 <= y < 1200:
        c = MORTAR if joints(x, y, RWALL, 800, 60, 30) else OCHRE
        if y < 800 or 940 <= y < 950:
            c = LIGHT
        if 950 <= y < 955:
            c = MORTAR
        if x < RWALL + 10:
            c = BASALT
    for x0 in RBAYS:
        cx = x0 + 150
        if abs(x - cx) > 125 or y < 815 or y >= 1200:
            continue
        if y < ARCH_CY:
            if math.hypot(x - cx, y - ARCH_CY) <= 100:
                c = SKY
        else:
            c = jamb(c, abs(x - cx), y, ARCH_CY, SKY)
    if RWALL <= x < 7600 and 1200 <= y < 1220:
        c = MORTAR if (xi - RWALL) % 40 >= 35 else LIGHT
    if RWALL <= x < 7600 and 1220 <= y < 1230:
        c = BASALT
    # a gate house at each end of the town, its arch full of still water, its steps
    for gx in GATES:
        gc = gx + 190
        if gx <= x < gx + 380 and 640 <= y < 1200:
            c = MORTAR if joints(x, y, gx, 660, 60, 30) else OCHRE
            if 650 <= y < 660:
                c = LIGHT
            if x < gx + 10 or x >= gx + 370 or y < 650:
                c = BASALT
            if y < 860:
                if math.hypot(x - gc, y - 860) <= 100:
                    c = WATER_S
            else:
                c = jamb(c, abs(x - gc), y, 860, WATER_S)
            if 1140 <= y < 1200 and abs(x - gc) < 110:
                c = BASALT if y < 1150 else (STONE_D if 1170 <= y < 1175 else STONE)
    # the channels that carry the water, drawn over everything they cross: the ads duct from the left,
    # and from the right the blog's duct, running full
    if (680 <= x < 3900 or RWALL <= x < 7600) and 720 <= y < 790:
        c = BASALT if (y < 730 or y >= 780) else (WATER_H if 740 <= y < 770 else (LIGHT if y < 735 else OCHRE))
    # the source on the hill: a spring house standing in a deep basin
    if 380 <= x < 680 and 700 <= y < 790:
        c = OCHRE
        if 390 <= x < 670 and y < 770:
            c = WATER_S
        if x < 390 or x >= 670 or y >= 780:
            c = BASALT
        if x >= 670 and 740 <= y < 770:
            c = WATER_H
    if 480 <= x < 580 and 610 <= y < 700:
        c = MORTAR if joints(x, y, 480, 610, 40, 20) else OCHRE
        if x < 490 or x >= 570:
            c = BASALT
        if (y < 680 and math.hypot(x - 530, y - 680) <= 25) or (y >= 680 and abs(x - 530) < 20):
            c = BASALT                                  # the dark mouth of the spring; the shader draws its arch
        if y >= 680 and 20 <= abs(x - 530) < 30:
            c = LIGHT
        if y >= 664 and abs(x - 530) < 10:
            c = WATER_V
    if 470 <= x < 590 and 600 <= y < 610:
        c = BASALT
    return c


def grid():
    rows = []
    for j in range(GH):
        y = ORG[1] + j * T + T / 2
        rows.append([world_cell(ORG[0] + i * T + T / 2, y) for i in range(GW)])
    return rows


# the part of the grid the people stand in, with room above them to jump
CROWD = (4280, 1115, 5160, 1200)


def crowd():
    """What runtime.js needs to redraw the people as they wave and jump: the wall behind them, and who they are."""
    global PEOPLE
    x0, y0, x1, y1 = CROWD
    everyone, PEOPLE = PEOPLE, []
    try:
        wall = [[world_cell(x + T / 2, y + T / 2) for x in range(x0, x1, T)] for y in range(y0, y1, T)]
    finally:
        PEOPLE = everyone
    return {
        "at": [(x0 - ORG[0]) // T, (y0 - ORG[1]) // T, (x1 - x0) // T, (y1 - y0) // T],
        "wall": rle(wall),
        "sprites": SPRITES,
        # column of the left edge inside the region, then figure, tunic, skin, mirrored
        "who": [[(p[0] - x0) / T, *p[1:]] for p in everyone],
    }


def rle(rows):
    flat = [c for r in rows for c in r]
    out, i = [], 0
    while i < len(flat):
        j = i
        while j < len(flat) and flat[j] == flat[i]:
            j += 1
        out.append(f"{chr(97 + flat[i])}{j - i}")
        i = j
    return "".join(out)


FRAG = r"""
precision highp float;
uniform vec2 uRes; uniform vec2 uView; uniform float uT; uniform vec3 uCam; uniform sampler2D uArt; uniform float uLeak; uniform float uFill; uniform float uFill2; uniform vec2 uGlow; uniform float uHaze;
const vec2 GRID = vec2(@@GW@@.0, @@GH@@.0); const vec2 ORG = vec2(-400.0, 0.0); const float TILE = @@T@@.0; const float PI = 3.14159265;
const vec4 FALL = vec4(1885.0, 860.0, 1915.0, 1190.0); const vec4 PUDDLE = vec4(1820.0, 1185.0, 1980.0, 1200.0);
const vec4 LOW = vec4(1930.0, 740.0, 3900.0, 750.0);
/* the tile under this pixel: its stone, a key for its own shade, where the pixel sits in it, how near its edge,
   and how near the pixel is to a drawn outline (in world px) */
float gId; vec2 gKey; vec2 gOff; float gEdge; float gCut; float gCutDark; float gMul; vec3 gAdd; float gWet; float gPx; float gCoin; float gFade;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p){ return vec2(hash(p), hash(p + 17.7)); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
bool inside(vec2 p, vec4 r){ return p.x >= r.x && p.x < r.z && p.y >= r.y && p.y < r.w; }
@@PAL@@
float isDark(float id){ return step(dot(pal(id), vec3(0.3, 0.5, 0.2)), 0.30); }
/* the one leak: a crack that runs down from the floor of the channel, terracotta at its broken edges.
   Once she approves, fresh stone closes it */
float crackId(vec2 cw){
  if (cw.y < 780.0 || cw.y >= 862.0 || abs(cw.x - 1900.0) > 32.0) return 0.0;
  float m = mod(floor((cw.y - 780.0) / TILE), 4.0);
  float dx = abs(cw.x - (1900.0 + TILE * (m < 0.5 ? -1.0 : m < 1.5 ? 0.0 : m < 2.5 ? 1.0 : 0.0)));
  bool wide = mod(floor((cw.y - 780.0) / TILE), 3.0) < 0.5;
  if (dx < 5.0) return uLeak > 0.46 ? 6.0 : 8.0;                       /* the stone goes in from the sides, so the water narrows first */
  if (dx < 10.0) return uLeak > 0.72 ? 6.0 : 8.0;
  if (dx < (wide ? 25.0 : 15.0)) return uLeak > 0.46 ? 7.0 : (wide ? 8.0 : 2.0);
  return 0.0;
}
float cellId(vec2 c){
  if (c.x >= GRID.x - 8.0) c.x = GRID.x - 8.0 + mod(c.x - GRID.x, 8.0);
  float id = floor(texture2D(uArt, (c + 0.5) / GRID).a * 255.0 / 12.0 + 0.5);
  vec2 cw = (c + 0.5) * TILE + ORG;
  if (inside(cw, FALL) && abs(cw.x - 1900.0) < (uLeak > 0.82 ? 15.0 : uLeak > 0.64 ? 10.0 : 5.0) && cw.y > mix(FALL.w, FALL.y, clamp(uLeak / 0.46, 0.0, 1.0))) id = 6.0;
  if (inside(cw, PUDDLE) && abs(cw.x - 1900.0) < (cw.y < 1190.0 ? 45.0 : 75.0) * smoothstep(0.0, 0.5, uLeak)) id = 9.0;
  /* past the leak the channel runs low, and so does the ads pipe, until the crack is closed */
  if (inside(cw, LOW) && (cw.x - LOW.x) / (LOW.z - LOW.x) > 1.0 - uLeak) id = 1.0;
  float ck = crackId(cw); if (ck > 0.5 && cw.y < 820.0) id = ck;
  /* the tank in the left gate, where the ads duct ends, fills as its water arrives; above the water it is a dark, empty arch */
  if (id == 9.0 && abs(cw.x - 4090.0) < 84.0 && cw.y > 770.0 && cw.y < 1142.0 && cw.y < mix(1105.0, 772.0, uFill)) id = 4.0;
  if (id == 9.0 && abs(cw.x - 5390.0) < 84.0 && cw.y > 770.0 && cw.y < 1142.0 && cw.y < mix(1105.0, 772.0, uFill2)) id = 4.0;   /* and the one at the right gate, where the blog's duct ends */
  return id;
}
const vec2 HC = vec2(520.0, 1480.0); const vec2 HR = vec2(560.0, 782.0);
float hillE(vec2 q){ vec2 a = abs(q); return pow(a.x * a.x * a.x + a.y * a.y * a.y, 1.0 / 3.0); }   /* squarer than an ellipse: a flat top, steep sides */
/* the hill. The pool is sunk into its top and the channel leaves through its side, so those are not hill */
bool inHill(vec2 p){
  if (p.y >= 1200.0) return false;
  if (p.x >= 380.0 && p.x < 680.0 && p.y >= 700.0 && p.y < 790.0) return false;
  if (p.x >= 680.0 && p.y >= 720.0 && p.y < 790.0) return false;
  return hillE((p - HC) / HR) < 1.0;
}
bool inTri(vec2 p, vec2 A, float hw, float H){ float y = p.y - A.y; return y >= 0.0 && y < H && abs(p.x - A.x) < y * hw / H; }
/* what stands at p: a palette id, or 0 for open air. Curves are answered exactly, the rest by the grid */
float solidAt(vec2 p){
  float id = cellId(floor((p - ORG) / TILE));
  float k = floor((p.x - 850.0) / 300.0);
  if (k >= 0.0 && k < 10.0 && p.y >= 790.0 && p.y < 940.0) { float d = length(p - vec2(1000.0 + 300.0 * k, 940.0)); if (d >= 80.0) id = d < 120.0 ? 4.0 : 1.0; }
  if (p.x >= 3910.0 && p.x < 4270.0 && p.y >= 650.0 && p.y < 860.0 && length(p - vec2(4090.0, 860.0)) >= 80.0) id = 1.0;
  if (p.x >= 5210.0 && p.x < 5570.0 && p.y >= 650.0 && p.y < 860.0 && length(p - vec2(5390.0, 860.0)) >= 80.0) id = 1.0;
  float kr = floor((p.x - 5630.0) / 300.0);
  if (kr >= 0.0 && kr < 7.0 && p.y >= 790.0 && p.y < 940.0) { float d = length(p - vec2(5780.0 + 300.0 * kr, 940.0)); if (d >= 80.0) id = d < 120.0 ? 4.0 : 1.0; }
  if (inHill(p)) id = 3.0;
  if (p.y < 970.0 && length(p - vec2(4390.0, 970.0)) < 80.0) id = 2.0;
  if (inTri(p, vec2(4610.0, 800.0), 130.0, 80.0)) id = 8.0;
  if (inTri(p, vec2(4850.0, 915.0), 80.0, 45.0) || inTri(p, vec2(530.0, 565.0), 60.0, 35.0)) id = 1.0;
  return id;
}
/* light that depends on where a stone sits: under an overhang it is darker */
float lightAt(vec2 w){
  float m = 1.0;
  if ((w.x > 750.0 && w.x < 3890.0) || w.x > 5590.0) {
    if (w.y >= 800.0 && w.y < 842.0) m *= mix(0.80, 1.0, smoothstep(800.0, 840.0, w.y));
    if (w.y >= 955.0 && w.y < 978.0) m *= mix(0.88, 1.0, smoothstep(955.0, 978.0, w.y));
  }
  if (w.y >= 740.0 && w.y < 753.0 && ((w.x > 680.0 && w.x < 3900.0) || w.x > 5580.0)) m *= mix(0.74, 1.0, smoothstep(740.0, 752.0, w.y));
  if (w.y >= 700.0 && w.y < 714.0 && w.x > 390.0 && w.x < 670.0) m *= mix(0.80, 1.0, smoothstep(700.0, 713.0, w.y));
  return m;
}
/* one round puff of a cloud, lit from the top left: pale where the light lands, cool grey underneath.
   Painted over whatever puffs lie behind it, so the cloud builds up as overlapping rounds */
float puff(float a, vec2 p, vec2 c, float r){
  vec2 n = (p - c) / r; float d2 = dot(n, n);
  if (d2 >= 1.0) return a;
  float lit = dot(vec3(n, sqrt(1.0 - d2)), vec3(-0.45, -0.65, 0.61));
  float shade = mix(0.012, 0.115, smoothstep(0.80, -0.30, lit));
  return mix(a, shade, 1.0 - smoothstep(0.90, 1.0, sqrt(d2)));
}
/* one cloud at c (x, y, width), in one of three builds so no two neighbours match:
   0 a middling heap, 1 a low thin wisp, 2 a tall piled one. flip mirrors it */
float cloud(vec2 w, vec3 c, float kind, float flip){
  vec2 p = (w - c.xy - vec2(9.0 * sin(uT * 0.10 + c.x), 0.0)) / c.z; p.x *= flip;
  if (abs(p.x) > 0.58 || p.y < -0.52 || p.y > 0.16) return 0.0;
  float a = 0.0;
  if (kind < 0.5) {
    a = puff(a, p, vec2(-0.20, -0.10), 0.20); a = puff(a, p, vec2(0.13, -0.15), 0.25);
    a = puff(a, p, vec2(-0.36, 0.02), 0.15); a = puff(a, p, vec2(0.40, 0.04), 0.13);
    a = puff(a, p, vec2(-0.09, 0.00), 0.22); a = puff(a, p, vec2(0.21, 0.02), 0.20);
  } else if (kind < 1.5) {
    a = puff(a, p, vec2(0.04, -0.03), 0.15); a = puff(a, p, vec2(-0.32, 0.03), 0.11);
    a = puff(a, p, vec2(-0.14, 0.02), 0.13); a = puff(a, p, vec2(0.26, 0.03), 0.12); a = puff(a, p, vec2(0.44, 0.06), 0.08);
    a *= 0.72;
  } else {
    a = puff(a, p, vec2(-0.04, -0.30), 0.18); a = puff(a, p, vec2(0.17, -0.20), 0.20); a = puff(a, p, vec2(-0.24, -0.13), 0.20);
    a = puff(a, p, vec2(-0.41, 0.03), 0.13); a = puff(a, p, vec2(0.40, 0.02), 0.15);
    a = puff(a, p, vec2(-0.13, 0.00), 0.22); a = puff(a, p, vec2(0.15, 0.01), 0.21);
    a *= 1.12;
  }
  a += 0.045 * smoothstep(-0.04, 0.12, p.y) * step(0.001, a);                     /* the underside sits in its own shadow */
  return a * (1.0 - smoothstep(0.105, 0.125, p.y));                               /* a level base */
}
/* a handful of clouds, each placed by hand where no heading, label or card ever sits */
float cloudAt(vec2 w){
  if (w.y < 240.0 || w.y > 600.0) return 0.0;
  float a = 0.0;
  if (w.x < 1000.0) { a = max(a, cloud(w, vec3(708.0, 452.0, 150.0), 0.0, 1.0)); a = max(a, cloud(w, vec3(888.0, 505.0, 104.0), 1.0, -1.0)); }
  else if (w.x < 3030.0) a = max(a, cloud(w, vec3(2890.0, 400.0, 205.0), 2.0, 1.0));
  else if (w.x < 3800.0) a = max(a, cloud(w, vec3(3130.0, 478.0, 138.0), 0.0, -1.0));
  else if (w.x > 5600.0) { a = max(a, cloud(w, vec3(5990.0, 455.0, 160.0), 2.0, -1.0)); }
  return a;
}
void cut(float d, float dark){ if (d < gCut) { gCut = d; gCutDark = dark; } }
/* one tile in a row that follows a half circle around C: radii r0..r1, n tiles over the half turn */
void ringTile(vec2 w, vec2 C, float d, float r0, float r1, float n, float stag, float id, float key){
  float th = atan(C.y - w.y, w.x - C.x);
  float u = th / PI * n + stag; float i = floor(u); float fu = u - i;
  float rm = 0.5 * (r0 + r1); float tc = (i + 0.5 - stag) / n * PI;
  gId = id; gKey = vec2(i + key * 13.0, key * 3.7 + r0); gOff = (w - (C + rm * vec2(cos(tc), -sin(tc)))) / TILE;
  gEdge = 2.0 * min(min(fu, 1.0 - fu) * PI * rm / n, min(d - r0, r1 - d)) / TILE; gCut = 99.0;
}
/* rows of tiles, one tile deep each, between radii r0 and r1; beat > 0 keeps the joints on a 15 degree beat */
void ringRows(vec2 w, vec2 C, float d, float r0, float r1, float id, float key, float beat){
  float row = floor((d - r0) / TILE); float a0 = r0 + row * TILE; float a1 = min(a0 + TILE, r1); float rm = 0.5 * (a0 + a1);
  float n = beat > 0.5 ? 12.0 * floor(PI * rm / (TILE * 13.2) + 0.5) : max(3.0, floor(PI * rm / (TILE * 1.1) + 0.5));
  ringTile(w, C, d, a0, a1, n, beat > 0.5 ? 0.0 : 0.5 * mod(row, 2.0), id, key + row * 0.37);
}
/* the top of an arch: an outline, a ring of voussoirs, an outline. Wall outside and the opening come from the grid */
void archTop(vec2 w, vec2 C, float key){
  if (w.y >= C.y) return;
  float d = length(w - C);
  if (d >= 120.0 || d < 80.0) return;
  if (d >= 110.0) { ringRows(w, C, d, 110.0, 120.0, 4.0, key, 0.0); return; }
  if (d < 90.0) { ringRows(w, C, d, 80.0, 90.0, 4.0, key + 0.3, 0.0); return; }
  float v = atan(C.y - w.y, w.x - C.x) / PI * 12.0; float m = mod(floor(v), 3.0);
  ringRows(w, C, d, 90.0, 110.0, m < 0.5 ? 2.0 : m < 1.5 ? 3.0 : 1.0, key + 0.5, 1.0);
}
/* a small arch in a wall: one ring, and wall forced just outside it */
void niche(vec2 w, vec2 C, float r, float ringId, float wallId, float key){
  if (w.y >= C.y) return;
  float d = length(w - C);
  if (d >= r + 20.0) return;
  if (d >= r + 10.0) { gId = wallId; return; }
  if (d >= r) { ringRows(w, C, d, r, r + 10.0, ringId, key, 0.0); return; }
  cut(r - d, 0.0);
}
/* a dome: rows of tiles that follow the curve, a dark outline, thin ribs */
void dome(vec2 w, vec2 C, float R, float fillId, float ribId, float key){
  if (w.y >= C.y) return;
  float d = length(w - C);
  if (d >= R) { cut(d - R, 1.0); return; }
  float rib = abs(fract(atan(C.y - w.y, w.x - C.x) / PI * 6.0 + 0.5) - 0.5) * PI / 6.0 * d;
  float row = floor((R - d) / TILE); float r1 = R - row * TILE; float r0 = max(r1 - TILE, 0.0);
  float n = max(3.0, floor(PI * (r0 + r1) * 0.5 / (TILE * 1.1) + 0.5));
  ringTile(w, C, d, r0, r1, n, 0.5 * mod(row, 2.0), row < 1.5 ? 4.0 : (rib < 3.0 && d > 12.0 ? ribId : fillId), key + row);
  vec2 nq = (w - C) / R; gMul = 0.70 + 0.46 * max(dot(vec3(nq, sqrt(max(1.0 - dot(nq, nq), 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);   /* a round thing, lit from the top left */
}
/* a gable: apex A, half width hw, height H, a dark band of width bw along both slopes */
void gable(vec2 w, vec2 A, float hw, float H, float bw, float fillId, float key){
  vec2 p = vec2(abs(w.x - A.x), w.y - A.y);
  if (p.y < -2.0 || p.y >= H) return;
  float L = sqrt(hw * hw + H * H); float de = (p.y * hw - p.x * H) / L;
  if (de < 0.0) { cut(-de, 1.0); return; }
  gCut = 99.0;
  if (de < bw) {
    float row = floor(de / TILE); float len = TILE * 1.1;
    float s = (p.x * hw + p.y * H) / L / len + 0.5 * mod(row, 2.0); float i = floor(s); float fu = s - i;
    gId = 4.0; gKey = vec2(i + key, key + row * 3.0 + sign(w.x - A.x) * 5.0); gOff = vec2(fu - 0.5, de / TILE - row - 0.5) * 0.7;
    gEdge = 2.0 * min(min(fu, 1.0 - fu) * len, min(de - row * TILE, (row + 1.0) * TILE - de)) / TILE;
  } else { gId = fillId; }
}
void disc(vec2 w, vec2 C, float R, float id){
  float d = length(w - C);
  if (d < R) { gId = id; gCut = 99.0; cut(R - d, 0.0); } else cut(d - R, 0.0);
}
/* a coin tumbling in the air: a disc turned by ph around an axis at angle ax, so it shows as a wide or thin
   ellipse with its edge on one side; heads on one face, tails on the other, and light that sweeps across as it turns */
void coin(vec2 w, vec2 C, float R, float ax, float ph, float key, float wet){
  if (R < 1.5) return;
  vec2 p = w - C; if (dot(p, p) > (R + 3.0) * (R + 3.0)) return;
  vec2 a = vec2(cos(ax), sin(ax)); float u = dot(p, a); float v = dot(p, vec2(-a.y, a.x));
  float c = cos(ph), s = sin(ph); float ca = max(abs(c), 0.045);
  float o = 0.10 * R * abs(s); float so = o * (s * c > 0.0 ? 1.0 : -1.0);        /* the near face sits to one side of the edge */
  vec2 hq = vec2(u / R, v / (R * ca + o)); float hk = length(hq);
  float sdH = (1.0 - hk) / length(vec2(hq.x / R, hq.y / (R * ca + o)) / max(hk, 0.0001));
  if (sdH < 0.0) { cut(-sdH, 1.0); return; }
  float t = max(1.2, R / 4.2); vec2 q = p / t + 0.5; vec2 cell = floor(q); vec2 f = q - cell;
  gKey = cell + vec2(key * 7.0, key * 3.0); gOff = f - 0.5; gEdge = 2.0 * min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)) * t / TILE;
  if (gPx * t < 2.4) gEdge = 1.0;                                                 /* too small to show joints */
  gCut = 99.0; gMul = 1.0; gAdd = vec3(0.0); gWet = wet; gCoin = 1.0;
  if (sdH < clamp(R * 0.09, 0.7, 1.8)) { gId = 4.0; return; }                                           /* the outline */
  vec2 fq = vec2(u / R, (v - so) / (R * ca)); float r = length(fq);
  if (r >= 1.0) {                                                                 /* the edge, milled */
    gId = mod(floor(u / 2.4), 2.0) < 0.5 ? 13.0 : 14.0; gMul = 0.85 + 0.35 * abs(s);
    gAdd = vec3(1.0, 0.96, 0.80) * 0.6 * smoothstep(0.90, 1.0, fract(hash(cell + key) * 7.0 + uT * 0.9)); return;
  }
  if (c < 0.0) fq.x = -fq.x;
  gId = 12.0;
  if (r > 0.80) gId = 13.0;                                                       /* the raised rim */
  else if (c >= 0.0) {
    /* heads: a dollar sign, drawn as two arcs and a bar */
    float aw = 0.27, sw = 0.075;
    vec2 q1 = fq - vec2(0.0, -aw); vec2 q2 = fq - vec2(0.0, aw);
    float t1 = atan(q1.y, q1.x), t2 = atan(q2.y, q2.x);
    bool arc1 = abs(length(q1) - aw) < sw && !(t1 > -0.55 && t1 < 1.5708);
    bool arc2 = abs(length(q2) - aw) < sw && !(t2 > 2.59 || t2 < -1.5708);
    bool bar = abs(fq.x) < 0.05 && abs(fq.y) < 0.70;
    if (arc1 || arc2 || bar) gId = 14.0;
  } else {
    /* tails: a ring and a boss */
    if ((r > 0.46 && r < 0.58) || r < 0.20) gId = 14.0;
  }
  float face = 0.72 + 0.34 * ca;                                                  /* a face turned away is in shade */
  float lit = dot(fq, vec2(-0.62, -0.78));                                        /* light from the top left */
  gMul = face * (1.0 + 0.16 * lit);
  float sweep = dot(fq, vec2(0.70, 0.70)) - 1.25 * sin(ph);                       /* a glint that crosses as the coin turns */
  gAdd = vec3(1.0, 0.93, 0.70) * 0.55 * exp(-sweep * sweep / 0.045);
  /* and it sparkles the way the water does: gold glass tiles that catch the light one at a time */
  float n = noise(cell * 0.42 + vec2(uT * 1.1, -uT * 0.7) + key);
  gAdd += vec3(1.0, 0.90, 0.55) * 0.32 * smoothstep(0.56, 0.86, n);
  float tw = fract(hash(cell + key) * 7.0 + uT * 0.9);
  gAdd += vec3(1.0, 0.96, 0.80) * 0.80 * smoothstep(0.91, 1.0, tw);
  gAdd += vec3(0.30, 0.26, 0.14) * smoothstep(0.30, 0.0, length(gOff + vec2(0.16, 0.18)));
  vec2 sp = fq - vec2(-0.30, -0.36);                                              /* a four-point glint when it faces you */
  gAdd += vec3(1.0, 0.98, 0.86) * exp(-abs(sp.x * sp.y) * 60.0) * exp(-dot(sp, sp) / 0.10) * pow(ca, 6.0) * 0.9;
  if (gId == 14.0) gAdd *= 0.35;
}
/* the hill the spring rises in: turf along its edge, grass and bare earth inside, lit as a round thing */
void hill(vec2 w, vec2 c1){
  if (w.y >= 1200.0) return;
  vec2 R = HR; vec2 q = (w - HC) / R; float e = hillE(q);
  float sd = (e - 1.0) / length(q * q / R / max(e * e, 0.0001));
  if (sd >= 0.0) { if (w.y < 699.0 || w.x < 380.0 || (w.x >= 680.0 && w.y >= 790.0)) cut(sd, 1.0); return; }
  if (!inHill(w)) return;
  gCut = 99.0; gMul = 0.74 + 0.42 * max(dot(vec3(q, sqrt(max(1.0 - e * e, 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);
  if (sd > -30.0) {
    float row = floor(-sd / TILE); float n = floor(PI * 700.0 / (TILE * 1.1));
    float u = atan(-q.y, q.x) / PI * n + 0.5 * row; float i = floor(u); float fu = u - i; float tc = (i + 0.5 - 0.5 * row) / n * PI;
    float hh = hash(vec2(i, row));
    gId = row < 1.5 ? 4.0 : (row < 2.5 ? 16.0 : (hh > 0.90 ? 17.0 : (hh < 0.25 ? 16.0 : 15.0)));
    gMul = min(gMul, row < 1.5 ? 1.0 : 0.98);
    gKey = vec2(i, 777.0 + row); gOff = vec2(fu - 0.5, (-sd - row * TILE) / TILE - 0.5) * 0.7;
    gEdge = 2.0 * min(min(fu, 1.0 - fu) * TILE * 1.1, min(-sd - row * TILE, (row + 1.0) * TILE + sd)) / TILE;
  } else {
    float n = noise(c1 * 0.040) * 0.6 + noise(c1 * 0.17 + 7.0) * 0.4;                 /* grass in broad patches, earth between */
    float hh = hash(c1 + 4.0);
    gId = n > 0.50 ? (hh > 0.78 ? 17.0 : (hh < 0.18 ? 16.0 : 15.0)) : (n < 0.26 ? 11.0 : (hh > 0.85 ? 8.0 : 3.0));
    if (n > 0.56 && hash(c1 * 3.0 + 1.0) > 0.975) gId = 12.0;                         /* a few flowers */
  }
}
/* a bush or the crown of a tree: a round mass of leaves */
void leaves(vec2 w, vec2 C, vec2 R, vec2 c1){
  vec2 q = (w - C) / R; float e = length(q);
  float sd = (e - 1.0) / length(q / R / max(e, 0.0001));
  if (sd >= 0.0) { cut(sd, 1.0); return; }
  gCut = 99.0; gKey = c1; float hh = hash(c1 + C.x);
  gMul = 0.78 + 0.42 * max(dot(vec3(q, sqrt(max(1.0 - e * e, 0.0))), vec3(-0.50, -0.62, 0.60)), 0.0);
  gId = sd > -2.4 ? 4.0 : (hh > 0.74 ? 15.0 : 16.0);
}
void cypress(vec2 w, vec2 base, float h, vec2 c1){
  if (abs(w.x - base.x) > h * 0.2 + 4.0 || w.y > base.y + 2.0 || w.y < base.y - h - 4.0) return;
  if (abs(w.x - base.x) < 3.0 && w.y > base.y - h * 0.2 && w.y <= base.y + 1.0) { gId = 14.0; gCut = 99.0; gMul = 1.0; }
  leaves(w, vec2(base.x, base.y - h * 0.58), vec2(h * 0.15, h * 0.44), c1);
}
void scene(vec2 w, vec2 c1){
  vec2 k0 = gKey, o0 = gOff; float e0 = gEdge;
  float k = floor((w.x - 850.0) / 300.0);
  if (k >= 0.0 && k < 10.0 && w.y >= 790.0) archTop(w, vec2(1000.0 + 300.0 * k, 940.0), k + 1.0);
  if (abs(w.x - 1900.0) < 40.0 && w.y >= 815.0 && w.y < 865.0) {
    float ck = crackId((c1 + 0.5) * TILE + ORG);
    if (ck > 0.5) { gId = ck; gKey = k0; gOff = o0; gEdge = e0; gCut = 99.0; }
  }
  if (w.x >= 3910.0 && w.x < 4270.0 && w.y >= 650.0) archTop(w, vec2(4090.0, 860.0), 11.0);
  if (w.x >= 5210.0 && w.x < 5570.0 && w.y >= 650.0) archTop(w, vec2(5390.0, 860.0), 12.0);
  float kr = floor((w.x - 5630.0) / 300.0);
  if (kr >= 0.0 && kr < 7.0 && w.y >= 790.0) archTop(w, vec2(5780.0 + 300.0 * kr, 940.0), kr + 21.0);
  hill(w, c1);
  if (w.x > 4250.0) {
    dome(w, vec2(4390.0, 970.0), 80.0, 2.0, 1.0, 40.0);
    gable(w, vec2(4610.0, 800.0), 130.0, 80.0, 10.0, 8.0, 60.0);
    if (w.y < 878.0) disc(w, vec2(4610.0, 850.0), 14.0, 1.0);
    gable(w, vec2(4850.0, 915.0), 80.0, 45.0, 10.0, 1.0, 70.0);
    niche(w, vec2(4460.0, 1150.0), 40.0, 2.0, 3.0, 80.0); niche(w, vec2(4760.0, 1150.0), 40.0, 2.0, 3.0, 82.0); niche(w, vec2(5060.0, 1150.0), 40.0, 2.0, 3.0, 84.0);
    if (w.y < 1045.0) { cypress(w, vec2(4950.0, 1042.0), 118.0, c1); cypress(w, vec2(5178.0, 1042.0), 96.0, c1); cypress(w, vec2(4748.0, 1042.0), 70.0, c1); }
  }
  if (w.x < 1100.0 && w.y > 600.0) {
    cypress(w, vec2(150.0, 784.0), 122.0, c1); cypress(w, vec2(214.0, 745.0), 86.0, c1); cypress(w, vec2(962.0, 858.0), 60.0, c1);
    leaves(w, vec2(318.0, 700.0), vec2(19.0, 14.0), c1); leaves(w, vec2(346.0, 697.0), vec2(14.0, 11.0), c1);
    leaves(w, vec2(268.0, 712.0), vec2(16.0, 12.0), c1); leaves(w, vec2(60.0, 870.0), vec2(22.0, 15.0), c1);
  }
  if (w.x < 800.0) { gable(w, vec2(530.0, 565.0), 60.0, 35.0, 10.0, 2.0, 71.0); niche(w, vec2(530.0, 680.0), 20.0, 2.0, 1.0, 81.0);
    /* her money goes in here: small coins tumble into the basin, sink, and leave with the water */
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      float tau = fract(uT / 3.6 + (k == 0 ? 0.7444 : k == 1 ? 0.0244 : 0.2744));
      float R = k == 0 ? 10.0 : k == 1 ? 12.0 : 9.0;
      float cx = (k == 0 ? 628.0 : k == 1 ? 646.0 : 612.0);
      float spin = uT * (k == 0 ? 4.2 : k == 1 ? 5.3 : 3.4) + (k == 0 ? -8.1 : k == 1 ? -9.7 : -5.45);
      float e = clamp((tau - 0.55) / 0.45, 0.0, 1.0);
      vec2 C = tau < 0.55 ? vec2(cx + 4.0 * sin(tau * 9.0 + fk * 2.0), 330.0 + 370.0 * pow(tau / 0.55, 1.6))
                          : vec2(mix(cx, 694.0, e * e), 700.0 + 55.0 * smoothstep(0.0, 0.55, e));
      if (w.y < 700.0 || (w.x > 390.0 && w.x < 688.0 && w.y < 770.0 && (w.x < 670.0 || w.y > 740.0)))
        coin(w, C, R * mix(1.0, 0.62, e), (k == 0 ? 0.35 : k == 1 ? -0.6 : 1.2) + uT * 0.3, spin, 90.0 + fk, w.y >= 700.0 ? 1.0 : 0.0);
      if (tau >= 0.55) {
        /* where it went in: a ring spreads over the water, tile by tile */
        float age = (tau - 0.55) * 3.6; vec2 cw = (c1 + 0.5) * TILE + ORG;
        if (gId == 9.0 && cw.y >= 700.0 && cw.y < 718.0 && abs(cw.x - cx) < 75.0) {
          float ring = 1.0 - smoothstep(2.0, 9.0, abs(abs(cw.x - cx) - 8.0 - age * 80.0));
          gAdd += vec3(0.50, 0.62, 0.60) * ring * exp(-age * 2.6) * (1.0 - (cw.y - 700.0) / 18.0);
        }
      }
    }
  }
  /* then they ride the channel. Each coin is a dollar of her $1,500. While the crack is open, $610 of them
     drop out there; the rest ride on to the gate. Once it is closed, every one of them rides on */
  float kept = 1.0 - smoothstep(0.0, 1.0, uLeak);
  if (w.y > 738.0 && w.y < 772.0 && w.x > 686.0 && w.x < 3906.0) {
    float sp = 128.0; float run = 670.0 + uT * 62.0; float i = floor((w.x - run) / sp + 0.5);
    vec2 C = vec2(run + (i + (hash(vec2(i, 5.0)) - 0.5) * 0.45) * sp, 756.0 + (hash(vec2(i, 9.0)) - 0.5) * 7.0 + 2.0 * sin(uT * 2.0 + i));
    float R = 6.5 * smoothstep(0.0, 16.0, 3900.0 - C.x);
    if (hash(vec2(i, 13.0)) < 0.407) R = min(R, 6.5 * max(smoothstep(0.0, 16.0, 1900.0 - C.x), kept));
    coin(w, C, R, i * 1.7 + uT * 0.4, uT * (1.2 + hash(vec2(i, 2.0))) + i * 2.1, 200.0 + mod(i, 37.0), 1.0);
  }
  /* out of the crack with the water, and down to the ground */
  if (abs(w.x - 1900.0) < 22.0 && w.y > 792.0 && w.y < 1192.0 && uLeak > 0.5) {
    for (int j = 0; j < 3; j++) {
      float fj = float(j) + 1.11; float cyc = uT * 0.42 + fj * 0.37; float ph = fract(cyc);
      coin(w, vec2(1900.0 + (hash(vec2(fj, floor(cyc))) - 0.5) * 16.0, 798.0 + ph * 386.0), 6.5, fj * 2.0 + uT, uT * 3.1 + fj * 4.0, 300.0 + fj, 1.0);
    }
  }
  /* what the leak has cost lies on the ground under it: a small heap she can see */
  if (w.y > 1150.0 && w.y < 1202.0 && abs(w.x - 1900.0) < 80.0) {
    for (int j = 0; j < 9; j++) {
      float fj = float(j); float side = j < 5 ? -1.0 : 1.0; float n = j < 5 ? fj : fj - 5.0;
      vec2 C = n < 2.5 ? vec2(1900.0 + side * (34.0 + n * 15.0), 1193.0) : vec2(1900.0 + side * (41.5 + (n - 3.0) * 15.0), 1185.0);
      coin(w, C, 8.0, 0.10 * side + 0.05 * n, 1.02 + 0.06 * n, 400.0 + fj, 0.0);
    }
  }
  /* what she kept arrives: coins turning in the water at the gate */
  if (kept > 0.02 && abs(w.x - 4090.0) < 78.0 && w.y > 782.0 && w.y < 1140.0 && (w.y >= 860.0 || length(w - vec2(4090.0, 860.0)) < 78.0)) {
    for (int j = 0; j < 5; j++) {
      float fj = float(j);
      float lev = mix(1105.0, 772.0, uFill);
      vec2 C = vec2(4090.0 + 52.0 * sin(uT * 0.31 + fj * 1.9), mix(lev + 24.0, 1122.0, 0.5 + 0.5 * sin(uT * 0.23 + fj * 2.7)));
      coin(w, C, 7.5 * kept, fj * 1.3 + uT * 0.2, uT * (0.9 + 0.2 * fj) + fj, 500.0 + fj, 1.0);
    }
  }
  /* the surface of the rising water catches the light */
  if (gId == 9.0 && gCoin < 0.5 && w.y > 770.0 && w.y < 1142.0 && (abs(w.x - 4090.0) < 84.0 || abs(w.x - 5390.0) < 84.0)) { float lv = mix(1105.0, 772.0, w.x < 4700.0 ? uFill : uFill2); gAdd += vec3(0.30, 0.38, 0.36) * (1.0 - smoothstep(0.0, 9.0, w.y - lv)); }
  if (gId > 0.5 && gCoin < 0.5) gMul *= lightAt(w);
}
void main(){
  vec2 frag = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * (uView / uRes);
  vec2 w = uCam.xy + (frag - uView * 0.5) / uCam.z;
  float px = uCam.z * uRes.x / uView.x;                                     /* device pixels per world px */
  float lod = smoothstep(2.0, 4.2, px * TILE);                              /* joints fade out before they turn to noise */
  vec2 g = (w - ORG) / TILE; vec2 base = floor(g);
  float d1 = 9.0, d2 = 9.0; vec2 c1 = base; vec2 c2 = base; vec2 s1 = base + 0.5;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = base + vec2(float(i), float(j));
    vec2 site = c + 0.5 + (hash2(c) - 0.5) * 0.36 + vec2((hash(vec2(c.y, 3.3)) - 0.5) * 0.34, 0.0);   /* each row sits a little off the next, as hand-laid rows do */
    vec2 q = abs(g - site); float d = max(q.x, q.y) * 0.86 + length(q) * 0.14;
    if (d < d1) { d2 = d1; c2 = c1; d1 = d; c1 = c; s1 = site; } else if (d < d2) { d2 = d; c2 = c; }
  }
  gId = cellId(c1); gKey = c1; gOff = g - s1; gEdge = d2 - d1; gCut = 99.0; gCutDark = 0.0; gMul = 1.0; gAdd = vec3(0.0); gWet = 0.0; gPx = px; gCoin = 0.0; gFade = 1.0;
  if (gId < 0.5) { float nb = cellId(c2); if (nb > 0.5) cut((d2 - d1) * 0.5 * TILE, isDark(nb)); }   /* the edge of a tile, seen from the ground */
  scene(w, c1);
  float fade = gFade, shadow = 0.0;
  if (gId < 0.5) {
    /* depth: seen a little from the right and from above, so everything shows a side and a top.
       Open air just right of, or just above, a stone is that stone's other face */
    float fid = 0.0, fdep = 0.0;
    for (int n = 1; n <= 6; n++) {
      float dep = n == 6 ? 20.8 : float(n) * 4.0;
      float sid = solidAt(w - vec2(dep, -0.5 * dep));
      if (fid < 0.5 && sid > 0.5 && sid != 5.0 && sid != 6.0 && sid != 7.0) { fid = sid; fdep = dep; fade = n == 6 ? 0.5 : 1.0; }
    }
    if (fid > 0.5) {
      float below = solidAt(w + vec2(0.0, 10.6));
      bool top = below > 0.5 && below != 5.0 && below != 6.0;
      if (fid == 9.0) {
        /* still water seen from above: its surface runs back to the far wall of the basin */
        if (!top) { fid = 0.0; fade = 1.0; } else if (fdep > 14.0) fid = 4.0;
      }
      if (fid > 0.5) { gId = fid == 4.0 ? 11.0 : fid; gMul = fid == 9.0 ? 1.16 : (top ? 1.10 : 0.60); }
    }
    if (fid < 0.5) {
      /* and it stands on the ground: its shadow falls forward and to the right, arches and all */
      float y0 = ((w.x > 750.0 && w.x < 3900.0) || w.x > 5580.0) ? 1230.0 : 1210.0;
      if (w.y > y0 && w.y < y0 + 300.0) {
        float hgt = (w.y - y0) / 0.42;
        for (int n = -1; n <= 1; n++) shadow += step(0.5, solidAt(vec2(w.x - 0.5 * hgt + float(n) * (1.5 + hgt * 0.022), y0 - 3.0 - hgt))) / 3.0;
        shadow *= 1.0 - hgt / 1000.0;
      }
    }
  }
  float aa = 0.75 / (px * TILE);
  float grout = 1.0 - smoothstep(0.075 - aa, 0.075 + aa, gEdge);
  float h = hash(gKey * 1.37 + 3.1), h2 = hash(gKey * 2.11 + 9.4);
  /* the ground: white tiles, barely there */
  float gh = hash(c1 * 1.37 + 3.1);
  vec3 ground = vec3(1.0) - vec3(0.007, 0.009, 0.012) * gh * lod;
  ground = mix(ground, vec3(0.90, 0.885, 0.86), (1.0 - smoothstep(0.075 - aa, 0.075 + aa, d2 - d1)) * 0.42 * lod);
  ground *= vec3(1.0) - cloudAt(w) * vec3(1.0, 0.86, 0.60);
  /* where the light comes from: no sun to look at, only warmth in the top left corner of the frame,
     which is the side every shadow and every lit edge already points back to */
  vec2 lc = frag - uGlow * (uView.x / 1440.0);
  ground *= vec3(1.0) - vec3(0.0, 0.016, 0.062) * exp(-dot(lc, lc) / (2.0 * 250.0 * 250.0 * uView.x * uView.x / 2073600.0));
  ground *= mix(vec3(1.0), vec3(0.895, 0.902, 0.922), shadow * (1.0 - uHaze));
  vec3 col = ground;
  if (gId > 0.5) {
    vec3 a = pal(gId); col = a;
    if (gId == 1.0) { if (h2 < 0.10) col = mix(col, vec3(0.71, 0.64, 0.55), 0.7); else if (h2 > 0.88) col = mix(col, vec3(0.90, 0.78, 0.56), 0.8); }
    if (gId == 3.0 && h2 > 0.86) col = mix(col, vec3(0.86, 0.80, 0.70), 0.6);
    if (gId == 8.0) { if (h2 < 0.12) col = mix(col, vec3(0.80, 0.74, 0.64), 0.7); else if (h2 > 0.84) col = mix(col, vec3(0.96, 0.93, 0.87), 0.8); }
    if (gId == 4.0 && h2 > 0.90) col = mix(col, vec3(0.20, 0.23, 0.27), 0.8);
    col *= 0.89 + 0.19 * h;
    col *= 0.93 + 0.13 * noise(w * 0.011 + 5.0);                            /* weather: broad, slow changes of tone */
    if (gId == 5.0 || gId == 6.0 || gId == 9.0) {
      vec2 cc = c1 * (TILE / 10.0);
      vec2 p = gId == 5.0 ? vec2(cc.x * 0.16 - (w.x > 5200.0 ? -1.0 : 1.0) * uT * 1.25, cc.y * 0.55) : gId == 6.0 ? vec2(cc.x * 0.6, cc.y * 0.16 - uT * 2.0) : vec2(cc.x * 0.22 + uT * 0.22, cc.y * 0.3 - uT * 0.12);
      float n = noise(p) * 0.65 + noise(p * 2.3 + 4.0) * 0.35;
      col = mix(col, vec3(0.55, 0.73, 0.70), smoothstep(0.52, 0.80, n) * 0.85);
      col = mix(col, vec3(0.18, 0.46, 0.44), smoothstep(0.30, 0.10, n) * 0.5);
      float tw = fract(hash(c1) * 7.0 + uT * 0.35); col += vec3(0.25, 0.3, 0.3) * smoothstep(0.97, 1.0, tw);
      col += vec3(0.16, 0.2, 0.2) * smoothstep(0.30, 0.0, length(gOff + vec2(0.16, 0.18))) * lod;      /* glass catches the light */
    } else {
      col *= 1.0 + 0.07 * (noise(w * 1.9) - 0.5) * lod;                     /* the grain of the stone */
    }
    col = col * gMul + gAdd;
    col = mix(col, vec3(0.16, 0.47, 0.47), 0.30 * gWet);                    /* seen through water */
    col *= 1.0 - 0.11 * (gOff.x + gOff.y) * lod;                            /* light from the top left, tile by tile */
    col *= mix(1.0, 0.90 + 0.10 * smoothstep(0.0, 0.42, gEdge), lod);       /* each tile dips a little towards its joint */
    col = mix(col, mix(vec3(0.80, 0.74, 0.64), vec3(0.03, 0.04, 0.05), step(dot(a, vec3(0.3, 0.5, 0.2)), 0.30)) * (0.92 + 0.16 * hash(gKey + 0.5)), grout * mix(0.35, 0.9, lod));
    col = mix(ground, col, fade);
  }
  float aaP = 0.75 / px;
  float line = 1.0 - smoothstep(0.375 - aaP, 0.375 + aaP, gCut);
  col = mix(col, mix(vec3(0.80, 0.74, 0.64), vec3(0.03, 0.04, 0.05), gCutDark), line * mix(0.45, 0.9, lod));
  col = mix(col, ground, 0.60 * uHaze);                                     /* seen from far off, through air: everything pales towards the ground it stands on */
  gl_FragColor = vec4(col, 1.0);
}
"""


def glsl_pal():
    rows = []
    for i, h in enumerate(PALETTE):
        r, g, b = (int(h[k:k + 2], 16) / 255 for k in (1, 3, 5))
        rows.append(f"if (id < {i}.5) return vec3({r:.3f}, {g:.3f}, {b:.3f});")
    return "vec3 pal(float id){ " + " ".join(rows) + " return vec3(1.0); }"


FRAG = FRAG.replace("@@PAL@@", glsl_pal()).replace("@@GW@@", str(GW)).replace("@@GH@@", str(GH)).replace("@@T@@", str(T))
