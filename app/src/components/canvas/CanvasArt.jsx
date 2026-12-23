/**
 * Small pictures of what lands on a canvas: a report, an app, a page, a
 * carousel slide, a video. One drawing each, used large as the examples on
 * the canvas's start (CanvasStart.jsx) and on the Apps page's invitation
 * (apps/AppsInvite.jsx), and small in a past canvas's picture.
 *
 * `words` (already translated, from CanvasStart's EXAMPLES) and `sample`
 * put the example's words and figures in, so each reads as a real piece; a
 * picture of somebody's own board leaves both out and draws bars, because a
 * number there would read as theirs.
 *
 * Drawn on paper in both themes, as the things themselves are: the colours
 * are the pieces', not the app's, except the brand's own orange.
 */

import { Art, THUMB, thumbLayout } from "@/lib/canvasPast";

const PAPER = "#ffffff";
const INK = "#1f1a15";
const LINE = "#eee8e0";
const BAR = "#d9d1c7";
const WASH = "#fbeadd";
const BRAND = "var(--primary)";
const GLOW = "#ff7a33";

function Bars({ x, y, widths, h = 6, gap = 8, fill = BAR }) {
  return widths.map((w, i) => <rect key={i} x={x} y={y + i * (h + gap)} width={w} height={h} rx={h / 2} fill={fill} />);
}

function Figure({ x, y, size, fill = INK, anchor = "middle", children }) {
  return (
    <text x={x} y={y} fontSize={size} fontWeight="700" textAnchor={anchor} fill={fill} letterSpacing="-0.01em">
      {children}
    </text>
  );
}

/** A line or two of the example's words, wrapped and cut by the browser
 *  rather than measured here: a German title is a third longer. */
function Words({ x, y, w, h, size, weight = 400, color = INK, lines = 1, children }) {
  return (
    <foreignObject x={x} y={y} width={w} height={h}>
      <div
        style={{
          font: `${weight} ${size}px/1.2 var(--font-sans)`,
          color,
          letterSpacing: weight >= 600 ? "-0.01em" : undefined,
          display: "-webkit-box",
          WebkitBoxOrient: "vertical",
          WebkitLineClamp: lines,
          overflow: "hidden",
        }}
      >
        {children}
      </div>
    </foreignObject>
  );
}

const DRAW = {
  [Art.REPORT]: {
    box: [240, 172],
    draw: ({ sample, words }) => (
      <>
        {words ? (
          <>
            <Words x={16} y={12} w={208} h={20} size={15} weight={700}>{words.title}</Words>
            <Words x={16} y={34} w={208} h={14} size={10} color="#7a7067">{words.detail}</Words>
          </>
        ) : (
          <>
            <Bars x={16} y={18} widths={[132]} h={10} fill={INK} />
            <Bars x={16} y={37} widths={[78]} />
          </>
        )}
        <path d="M16 72H224M16 99H224M16 126H224M16 153H224" stroke={LINE} />
        <path d="M16 136C60 132 84 124 116 112S176 84 206 76V153H16Z" fill={BRAND} opacity=".12" />
        <path d="M16 136C60 132 84 124 116 112S176 84 206 76" fill="none" stroke={BRAND} strokeWidth="3.5" strokeLinecap="round" />
        <path d="M16 92C56 92 92 100 124 112S178 132 206 136" fill="none" stroke={INK} strokeWidth="3.5" strokeLinecap="round" />
        <circle cx="206" cy="76" r="5" fill={BRAND} />
        <circle cx="206" cy="136" r="5" fill={INK} />
        {sample && <Figure x={206} y={66} size={12} fill={BRAND}>+14%</Figure>}
        {sample && <Figure x={206} y={151} size={12}>−9%</Figure>}
      </>
    ),
  },
  [Art.APP]: {
    box: [240, 172],
    draw: ({ sample, words }) => (
      <>
        {words ? <Words x={16} y={11} w={210} h={20} size={14} weight={700}>{words.title}</Words> : <Bars x={16} y={18} widths={[148]} h={10} fill={INK} />}
        <rect x="16" y="52" width="208" height="8" rx="4" fill={LINE} />
        <rect x="16" y="52" width="130" height="8" rx="4" fill={BRAND} />
        <circle cx="146" cy="56" r="10" fill={PAPER} stroke={BRAND} strokeWidth="3.5" />
        {words && (
          <>
            <Words x={16} y={76} w={60} h={14} size={9} color="#7a7067">{words.lost}</Words>
            <Words x={16} y={112} w={60} h={14} size={9} color="#7a7067">{words.gained}</Words>
          </>
        )}
        <rect x="16" y="92" width="50" height="16" rx="4" fill={BAR} />
        <rect x="16" y="128" width="112" height="16" rx="4" fill={BRAND} />
        {sample && <Figure x={74} y={105} size={10} anchor="start">15</Figure>}
        {sample && <Figure x={136} y={141} size={10} anchor="start">34</Figure>}
        <rect x="152" y="86" width="72" height="64" rx="12" fill={WASH} />
        {words && <Words x={152} y={124} w={72} h={14} size={10}><div style={{ textAlign: "center" }}>{words.unit}</div></Words>}
        {sample ? <Figure x={188} y={words ? 117 : 126} size={24} fill={BRAND}>+19</Figure> : <path d="m174 126 14-16 14 16" fill="none" stroke={BRAND} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />}
      </>
    ),
  },
  [Art.CALCULATOR]: {
    box: [240, 172],
    draw: ({ sample, words }) => (
      <>
        {words ? <Words x={16} y={11} w={210} h={20} size={14} weight={700}>{words.title}</Words> : <Bars x={16} y={18} widths={[148]} h={10} fill={INK} />}
        {[16, 126].map((x, i) => (
          <g key={x}>
            {words ? <Words x={x} y={40} w={98} h={14} size={9} color="#7a7067">{i ? words.second : words.first}</Words> : <Bars x={x} y={44} widths={[i ? 34 : 46]} h={5} />}
            <rect x={x + 0.75} y="56.75" width="96.5" height="26.5" rx="6" fill={PAPER} stroke={BAR} strokeWidth="1.5" />
            {sample ? <Figure x={x + 10} y={74} size={11} anchor="start">{i ? "12" : "5"}</Figure> : <Bars x={x + 10} y={67} widths={[24]} />}
          </g>
        ))}
        <rect x="16" y="98" width="208" height="58" rx="12" fill={WASH} />
        {sample ? <Figure x={30} y={words ? 126 : 135} size={24} fill={BRAND} anchor="start">€228</Figure> : <Bars x={30} y={119} widths={[84]} h={16} fill={BRAND} />}
        {words && <Words x={30} y={132} w={120} h={14} size={10}>{words.unit}</Words>}
        <rect x="166" y="114" width="44" height="26" rx="13" fill={BRAND} />
        <path d="M181 127h14m-5-5 5 5-5 5" fill="none" stroke={PAPER} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  [Art.DOC]: {
    box: [140, 174],
    draw: () => (
      <>
        <Bars x={16} y={20} widths={[84]} h={10} fill={INK} />
        <Bars x={16} y={44} widths={[108, 100, 72]} h={5} />
        <Bars x={16} y={94} widths={[56]} h={8} fill={INK} />
        <Bars x={16} y={113} widths={[108, 92, 100]} h={5} />
      </>
    ),
  },
  [Art.TABLE]: {
    box: [240, 172],
    draw: () => (
      <>
        <rect width="240" height="36" fill={LINE} />
        <Bars x={16} y={14} widths={[60]} h={8} fill={INK} />
        <Bars x={128} y={14} widths={[34]} h={8} fill={INK} />
        <Bars x={190} y={14} widths={[34]} h={8} fill={INK} />
        {[58, 90, 122, 154].map((y, i) => (
          <g key={y}>
            <rect x="16" y={y - 4} width={[82, 64, 90, 56][i]} height="7" rx="3.5" fill={BAR} />
            <rect x={162 - [26, 34, 20, 30][i]} y={y - 4} width={[26, 34, 20, 30][i]} height="7" rx="3.5" fill={BAR} />
            <rect x={224 - [30, 22, 34, 26][i]} y={y - 4} width={[30, 22, 34, 26][i]} height="7" rx="3.5" fill={i === 2 ? BRAND : BAR} />
            {i < 3 && <path d={`M16 ${y + 16}H224`} stroke={LINE} />}
          </g>
        ))}
      </>
    ),
  },
  [Art.PAGE]: {
    box: [180, 208],
    draw: ({ words }) => (
      <>
        <rect width="180" height="126" fill={WASH} />
        <circle cx="18" cy="17" r="5" fill={BRAND} />
        <rect x="28" y="14.5" width="24" height="5" rx="2.5" fill={INK} />
        <rect x="134" y="11" width="32" height="12" rx="6" fill={INK} />
        {words ? <Words x={14} y={40} w={100} h={40} size={13.5} weight={700} lines={2}>{words.title}</Words> : <Bars x={14} y={45} widths={[88, 66]} h={11} gap={7} fill={INK} />}
        <rect x="14" y="90" width="58" height="20" rx="10" fill={BRAND} />
        {words && <Words x={14} y={94} w={58} h={13} size={8.5} weight={700} color={PAPER}><div style={{ textAlign: "center" }}>{words.action}</div></Words>}
        <rect x="122" y="46" width="46" height="92" rx="9" fill={INK} />
        <rect x="125.5" y="49.5" width="39" height="85" rx="6" fill={PAPER} />
        <circle cx="145" cy="77" r="12" fill="none" stroke={LINE} strokeWidth="5" />
        <path d="M145 65a12 12 0 1 1-11.4 15.7" fill="none" stroke={BRAND} strokeWidth="5" strokeLinecap="round" />
        <Bars x={131} y={101} widths={[28, 20, 24]} h={4} gap={5} />
        {[14, 67, 120].map((x, i) => (
          <g key={x}>
            <rect x={x} y="152" width="46" height="42" rx="8" fill="#f6f2ec" />
            <circle cx={x + 12} cy="164" r="4.5" fill={[BRAND, INK, "#3d8f62"][i]} />
            <Bars x={x + 8} y={175} widths={[28, 20]} h={3.5} gap={3.5} />
          </g>
        ))}
      </>
    ),
  },
  [Art.SLIDE]: {
    box: [180, 180],
    paper: INK,
    draw: ({ sample, words }) => (
      <>
        {words ? <Words x={18} y={20} w={150} h={14} size={10.5} color="#d9d0c6">{words.kicker}</Words> : <Bars x={18} y={26} widths={[86]} h={6} fill="#8b8176" />}
        {sample ? <Figure x={16} y={96} size={words ? 38 : 42} fill={GLOW} anchor="start">{words ? "€19.40" : "73%"}</Figure> : <Bars x={18} y={58} widths={[124, 92]} h={16} gap={8} fill={GLOW} />}
        {words ? <Words x={18} y={106} w={150} h={30} size={12.5} weight={500} color={PAPER} lines={2}>{words.line}</Words> : <Bars x={18} y={114} widths={[128]} h={7} fill="#f3ece4" />}
        <rect x="18" y="152" width="16" height="5" rx="2.5" fill={GLOW} />
        {[42, 52, 62, 72].map((x) => <circle key={x} cx={x} cy="154.5" r="2.5" fill="#6b6158" />)}
        <path d="M148 154.5h12m-5-5 5 5-5 5" fill="none" stroke={PAPER} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  [Art.VIDEO]: {
    box: [108, 192],
    paper: "#f3a273",
    draw: ({ sample }) => (
      <>
        <circle cx="54" cy="66" r="34" fill="#ffd9b8" />
        <path d="M0 128C24 108 44 120 62 112S94 98 108 106V192H0Z" fill={BRAND} />
        <path d="M0 152C30 138 60 152 108 134V192H0Z" fill={INK} opacity=".28" />
        {sample ? (
          <>
            <rect x="30" y="56" width="48" height="84" rx="9" fill={INK} />
            <rect x="33.5" y="59.5" width="41" height="77" rx="6" fill={PAPER} />
            <Figure x={54} y={80} size={11}>€312</Figure>
            <path d="M49 92v16l13-8z" fill={INK} />
          </>
        ) : (
          <>
            <circle cx="54" cy="96" r="18" fill={PAPER} opacity=".95" />
            <path d="M49 88v16l13-8z" fill={INK} />
          </>
        )}
        {sample && (
          <>
            <rect x="70" y="169" width="30" height="15" rx="7.5" fill={INK} opacity=".75" />
            <Figure x={85} y={180} size={9.5} fill={PAPER}>0:12</Figure>
          </>
        )}
      </>
    ),
  },
  [Art.PHONE]: {
    box: [96, 200],
    draw: () => (
      <>
        <rect width="96" height="74" fill={WASH} />
        <Bars x={12} y={24} widths={[60, 44]} h={9} gap={6} fill={INK} />
        {[88, 116, 144].map((y) => (
          <g key={y}>
            <circle cx="18" cy={y + 6} r="6" fill={LINE} />
            <Bars x={32} y={y + 1} widths={[48, 32]} h={4} gap={4} />
          </g>
        ))}
        <rect x="12" y="174" width="72" height="16" rx="8" fill={BRAND} />
      </>
    ),
  },
  [Art.IMAGE]: {
    box: [180, 180],
    paper: "#f7dcc6",
    draw: () => (
      <>
        <circle cx="128" cy="54" r="20" fill={GLOW} />
        <path d="M0 150 58 82l42 48 26-28 54 56v22H0Z" fill={BRAND} />
        <path d="M0 168c44-20 100-20 180-6v18H0Z" fill={INK} opacity=".3" />
      </>
    ),
  },
};

/** One piece, as wide as its box. `slide` is square here and 16:9 nowhere:
 *  the example is a post's. */
export function CanvasArt({ kind, sample = false, words = null, className }) {
  const { box, paper = PAPER, draw: Draw } = DRAW[kind];
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${box[0]} ${box[1]}`} className={className} style={{ display: "block", width: "100%", height: "auto", background: paper }}>
      <Draw sample={sample} words={words} />
    </svg>
  );
}

/** A past canvas: its pieces on a little desk. */
export function CanvasThumb({ kinds, className }) {
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${THUMB.w} ${THUMB.h}`} className={className}>
      {thumbLayout(kinds).map(({ kind, x, y, w, h }, i) => {
        const { box, paper = PAPER, draw: Draw } = DRAW[kind];
        const id = `${kind}-${i}`;
        return (
          <g key={id}>
            <rect x={x} y={y + 1.5} width={w} height={h} rx="5" fill={INK} opacity=".1" />
            <svg x={x} y={y} width={w} height={h} viewBox={`0 0 ${box[0]} ${box[1]}`} preserveAspectRatio="xMidYMin slice">
              <rect width={box[0]} height={box[1]} fill={paper} />
              <Draw sample={false} />
            </svg>
            <rect x={x} y={y} width={w} height={h} rx="1.5" fill="none" stroke={INK} strokeOpacity=".12" />
          </g>
        );
      })}
    </svg>
  );
}
