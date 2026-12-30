"use client";

/**
 * The canvas desk: a session's frames on a board you pan, zoom and arrange,
 * the way a design canvas works (the "Duct Desk canvas prototype", #794).
 *
 * - **Moving around.** Drag the empty desk, or scroll with a trackpad or a
 *   wheel. Pinch, or hold Ctrl (⌘ on a Mac) and scroll, to zoom about the
 *   pointer; the toolbar and keys do the same (+, −, 0 for 100%, 1 to fit).
 *   The hand tool, or a held Space, pans from anywhere, over frames too.
 * - **Arranging.** A frame moves by its title bar. Where each one sits, and
 *   the view, are kept per conversation in this browser
 *   (lib/canvasLayout.js); a frame with no saved place, or a missing or
 *   broken layout, is placed automatically: packed in the order the session
 *   made them into a block the shape of the desk, and each new frame in free
 *   space beside the last. A frame that builds on another goes beside that
 *   one instead, with a line between the two (DeskLinks).
 * - **Looking closer.** Double-click a title bar, or pick a frame from the
 *   toolbar, to zoom to it; Focus opens it alone over the desk with "Back to
 *   desk".
 * - **One frame at a time.** A frame is its name and what it holds: a
 *   picture, a clip or a designed page has no box round it. What can be done
 *   with one (comment, download, focus) shows over the frame that was last
 *   pressed, or that the keyboard is in, and nowhere else.
 * - **Pointing.** The Comment tool (C) takes a press anywhere: an empty spot,
 *   a frame, or a drag over several (DeskComments.jsx). A title bar pressed
 *   with Shift held is picked, and the tool then opens on what is picked. What
 *   a comment on an empty spot asks for is put on that spot when it arrives.
 *
 * How it is drawn: the view is three CSS variables on the desk (`--desk-x`,
 * `--desk-y`, `--desk-z`), written straight to the element, so a pan or a
 * pinch re-renders nothing. Frames are placed with them in layout, not with
 * a transform on the whole desk, and each frame's content is scaled inside
 * its own box (CanvasFrames.jsx, `ZoomBox`). That keeps a report's
 * PinLayer drawn at the size it is laid out, which is what lets a comment
 * pin land on the part it names at any zoom.
 *
 * No library: a transform per frame and pointer events are the whole of it.
 * The phone gets the column instead (CanvasBoard.jsx says why).
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Download, Hand, History, LayoutGrid, LocateFixed, Maximize2, MessageSquarePlus, Minus, MousePointer2, Plus, Scan, Share2, X } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { BarButton, useAppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ZOOM_STEP,
  bounds,
  familyOrder,
  fitView,
  frameHeight,
  inheritPlaces,
  frameWidth,
  inView,
  keepInView,
  linkBetween,
  lostView,
  packFrames,
  panBy,
  parseRemoteLayout,
  remoteIsNewer,
  placeAt,
  placeFrame,
  readLayout,
  repackLayout,
  revealView,
  snap,
  writeLayout,
  zoomAt,
} from "@/lib/canvasLayout";
import { getConversationLayout, putConversationLayout } from "@/lib/api";
import { isLocalBackendActive } from "@/lib/localBackend";
import { isTypingTarget } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import ShareSheet from "@/components/share/ShareSheet";
import { DownloadLink, FocusFrameProvider, FrameKind, FrameMode, FrameModeProvider, TRANSIENT_FRAMES, frameIcon } from "./CanvasFrames";
import { CommentSheet, DeskThreads, useDeskComments } from "./DeskComments";

const Tool = Object.freeze({ SELECT: "select", HAND: "hand", COMMENT: "comment" });

/** The desk's ground: a dot every 20 world pixels, as in the design. */
export const DESK_DOTS = "radial-gradient(var(--border) 1px, transparent 1px)";

// Room kept clear of the floating toolbar when fitting, and the edge padding.
const TOOLBAR_SPACE = 72;
const EDGE = 48;
// A first look shows everything down to this zoom; below it, the top left.
const FIRST_LOOK_MIN = 0.4;
// A frame zoomed to is never drawn smaller than this, however tall it is.
const FRAME_LOOK_MIN = 0.25;
// A frame the chat points at is brought up to be read, not only seen: its
// width fills the desk, and of a tall one the top this many widths high.
const LOOK_TALL = 0.75;
// How long it stays marked, so the eye finds it after the move.
const POINTED_MS = 1800;
const ARROW_STEP = 64;
// World spacing of the desk's dots, and the closest they are ever drawn.
const DOT = 20;
const DOT_MIN = 10;
const SAVE_VIEW_MS = 400;
// Heights are taken as settled this long after the last one changed.
const SETTLE_MS = 200;
// How long frames glide to a repacked place.
const GLIDE_MS = 220;
const TWEEN_MS = 240;
// How far a pointer moves before a press on a title bar is a drag.
const DRAG_SLOP = 3;
// Ctrl+wheel and pinch deltas to a zoom factor, per pixel, and the most one
// notch of a mouse wheel may move it.
const WHEEL_ZOOM = 0.01;
const WHEEL_ZOOM_MAX = 40;

/** Whether a wheel turn over `target` belongs to a box inside the desk that
 *  can still scroll that way (a plan's days, a post's caption), not to the
 *  desk. */
function scrollsInside(target, stop, dx, dy) {
  for (let el = target; el && el !== stop; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue;
    const style = getComputedStyle(el);
    if (dy && /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      if ((dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) || (dy < 0 && el.scrollTop > 0)) return true;
    }
    if (dx && /(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
      if ((dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) || (dx < 0 && el.scrollLeft > 0)) return true;
    }
  }
  return false;
}

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** The view, held outside React: it changes on every frame of a gesture. */
function useViewStore() {
  const store = useRef(null);
  if (!store.current) {
    let view = { x: EDGE, y: EDGE, z: 1 };
    const listeners = new Set();
    store.current = {
      get: () => view,
      // Set by the desk once it knows where its frames are (keepInView).
      limit: null,
      set: (next) => {
        view = store.current.limit ? store.current.limit(next) : next;
        listeners.forEach((fn) => fn(view));
      },
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
  }
  return store.current;
}

// The canvas is the insights agent's; its arrangement lives on that conversation.
const loadDeskLayout = (id) => getConversationLayout("insights", id);
const saveDeskLayout = (id, layout) => putConversationLayout("insights", id, layout);
// How long the arrangement rests before it is sent for the other devices.
const REMOTE_SAVE_MS = 1500;
// A conversation the server keeps has a UUID; previews and fixtures use names
// and keep their arrangement in the browser alone.
const KEPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function CanvasDesk({
  frames,
  conversationId = "",
  look = null,
  onLooked,
  pins = null,
  idle = false,
  loadLayout = loadDeskLayout,
  saveLayout = saveDeskLayout,
}) {
  const { t } = useLingui();
  const view = useViewStore();
  const root = useRef(null);
  const desk = useRef(null);
  const size = useRef({ w: 0, h: 0 });
  const sizes = useRef(new Map());
  const tween = useRef(0);
  // Where a running animation is headed, so a second key press steps on
  // from there rather than from wherever the first one had got to.
  const heading = useRef(null);
  const [positions, setPositions] = useState(null);
  const [savedView, setSavedView] = useState(null);
  const [tool, setTool] = useState(Tool.SELECT);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const [front, setFront] = useState("");
  // The frame whose pages take the pointer. A page in a frame (a report, an
  // app) is its own document: a wheel or a pinch over it never reached the
  // desk, so the desk would not zoom with the cursor on a frame. Until a
  // frame is clicked its pages let the pointer through to the desk, the way
  // an embed on any canvas waits for a click.
  const [live, setLive] = useState("");
  const bringFront = useCallback((key) => {
    setFront(key);
    setLive(key);
  }, []);
  const [focused, setFocused] = useState("");
  // The report being shared by a public link (#838), as its stored row. No
  // links on a backend that runs on this computer: nobody else could open one.
  // Read in an effect, as every browser fact below LocalBackendGate is.
  const [sharing, setSharing] = useState(null);
  const [canLink, setCanLink] = useState(false);
  useEffect(() => setCanLink(!isLocalBackendActive()), []);
  // Frames picked by a Shift-press on their title bars, to comment on together.
  const [picked, setPicked] = useState(NO_KEYS);
  const pick = useCallback((key) => setPicked((was) => (was.includes(key) ? was.filter((k) => k !== key) : [...was, key])), []);
  // Where the comment Duct is working on was left: the next frame it makes
  // goes there. Forgotten when the turn ends, made or not.
  const landing = useRef(null);
  const landed = useRef("");
  const wasIdle = useRef(idle);
  useEffect(() => {
    if (idle && !wasIdle.current) landing.current = null;
    wasIdle.current = idle;
  }, [idle]);
  const looked = useRef(false);
  const arrivals = useRef(null);

  // ── The view on screen ────────────────────────────────────────────────
  useEffect(() => {
    const apply = (v) => {
      const el = desk.current;
      if (!el) return;
      let dot = DOT * v.z;
      while (dot < DOT_MIN) dot *= 2;
      el.style.setProperty("--desk-x", String(v.x));
      el.style.setProperty("--desk-y", String(v.y));
      el.style.setProperty("--desk-z", String(v.z));
      el.style.backgroundSize = `${dot}px ${dot}px`;
      el.style.backgroundPosition = `${v.x}px ${v.y}px`;
    };
    apply(view.get());
    return view.subscribe(apply);
  }, [view]);

  // Measured before the first look is decided, which needs the box's size.
  useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return undefined;
    const measure = () => {
      size.current = { w: el.clientWidth, h: el.clientHeight };
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  /** The box frames are fitted into: the desk less the toolbar's strip. */
  const room = () => ({ w: size.current.w, h: Math.max(1, size.current.h - TOOLBAR_SPACE) });

  const stopTween = () => {
    if (tween.current) cancelAnimationFrame(tween.current);
    tween.current = 0;
    heading.current = null;
  };

  const goTo = useCallback(
    (next, animate = true) => {
      stopTween();
      const from = view.get();
      if (!animate || reducedMotion()) {
        view.set(next);
        return;
      }
      heading.current = next;
      const start = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - start) / TWEEN_MS);
        const e = 1 - (1 - p) ** 3;
        // The last step lands on `next` itself, so a view the desk chose is
        // still recognised as its own (autoView) once the animation ends.
        view.set(p >= 1 ? next : { x: from.x + (next.x - from.x) * e, y: from.y + (next.y - from.y) * e, z: from.z + (next.z - from.z) * e });
        tween.current = p < 1 ? requestAnimationFrame(step) : 0;
        if (p >= 1) heading.current = null;
      };
      tween.current = requestAnimationFrame(step);
    },
    [view],
  );

  // ── Where each frame sits ─────────────────────────────────────────────
  // Saving: positions as they change, the view a moment after it settles.
  // This browser keeps everything (localStorage, read before first paint);
  // the conversation keeps the frames' places for the person's other devices
  // (#812). Nothing is sent until the conversation's copy has been read, or a
  // fresh device's automatic pack would overwrite the real arrangement.
  const persisted = useRef({ frames: {}, view: null });
  const localAt = useRef(0);
  const refit = useRef(false);
  const remoteRead = useRef(false);
  const pushTimer = useRef(0);
  const pushNow = useCallback(() => {
    clearTimeout(pushTimer.current);
    pushTimer.current = 0;
    if (!KEPT_ID.test(conversationId) || !remoteRead.current) return;
    saveLayout(conversationId, { frames: persisted.current.frames, at: Date.now() }).catch(() => {});
  }, [conversationId, saveLayout]);
  const pushSoon = useCallback(() => {
    if (!KEPT_ID.test(conversationId) || !remoteRead.current) return;
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(pushNow, REMOTE_SAVE_MS);
  }, [conversationId, pushNow]);
  const save = useCallback(
    (nextPositions) => {
      persisted.current = { ...persisted.current, frames: dropTransient(nextPositions) };
      writeLayout(conversationId, persisted.current);
      pushSoon();
    },
    [conversationId, pushSoon],
  );
  const positionsRef = useRef(null);
  positionsRef.current = positions;

  // Read once per conversation, in a layout effect so the first paint is the
  // saved arrangement rather than a jump to it. A session that has just been
  // given its id keeps what was arranged before it, and saves it.
  useLayoutEffect(() => {
    const saved = readLayout(conversationId);
    localAt.current = saved?.at || 0;
    remoteRead.current = false;
    if (saved) {
      setPositions(saved.frames);
      setSavedView(saved.view);
      return;
    }
    const held = positionsRef.current;
    setPositions(held || {});
    if (held) save(held);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // Then the conversation's copy: taken when it was arranged later than this
  // browser's, otherwise this browser's is sent up. A change still waiting
  // when the desk closes is sent on the way out.
  useEffect(() => {
    if (!KEPT_ID.test(conversationId)) return undefined;
    let live = true;
    loadLayout(conversationId)
      .then(parseRemoteLayout, () => null)
      .then((remote) => {
        if (!live) return;
        remoteRead.current = true;
        if (remoteIsNewer(localAt.current, remote)) {
          persisted.current = { ...persisted.current, frames: remote.frames };
          writeLayout(conversationId, persisted.current);
          // A person arranged these: the desk no longer repacks them, and a
          // view it chose itself is fitted to them once they are in place.
          packed.current = false;
          refit.current = !looked.current || view.get() === autoView.current;
          setPositions(remote.frames);
        } else if (Object.keys(persisted.current.frames).length) {
          pushSoon();
        }
      });
    return () => {
      live = false;
      if (pushTimer.current) pushNow();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  const rectOf = useCallback(
    (frame, at) => ({ x: at.x, y: at.y, w: frameWidth(frame.kind, frame.artboard), h: heightOf(frame, sizes.current) }),
    [],
  );

  // Whether the frames on screen are the automatic pack of this visit, still
  // looked at from where the desk put the view. While both hold, a frame that
  // arrives later (the posts load after the reports) is packed in with the
  // rest; once someone has moved a frame or the view, nothing moves under
  // them and a newcomer goes beside the last.
  const packed = useRef(false);
  const autoView = useRef(null);
  const untouched = () =>
    packed.current && (!looked.current || view.get() === autoView.current || (heading.current && heading.current === autoView.current));
  const framesRef = useRef(frames);
  framesRef.current = frames;
  // While frames glide to a repacked place (CSS on left and top, off under
  // reduced motion), and the timer that waits for heights to settle.
  const [gliding, setGliding] = useState(false);
  const settle = useRef(0);
  const glide = useRef(0);
  // The lines between frames, told of a drag and of a new height directly, so
  // neither draws the whole desk again.
  const links = useRef(NO_LINKS);
  useEffect(
    () => () => {
      clearTimeout(settle.current);
      clearTimeout(glide.current);
    },
    [],
  );

  // Every frame gets a place: an automatic arrangement when nothing is
  // saved, and beside the frame before it for each one that is new.
  useLayoutEffect(() => {
    if (!positions) return;
    const shown = new Set(frames.map((f) => f.key));
    const transient = new Set(frames.filter((f) => f.transient).map((f) => f.key));
    // A stored frame that succeeds one drawn from memory (a report that was
    // being written) takes its place, so it lands where it was watched.
    let next = inheritPlaces(positions, frames);
    const inherited = Boolean(next);
    // A frame drawn from memory that has gone (its stored frame replaced it)
    // gives its place back.
    for (const key of Object.keys(positions)) {
      if (!shown.has(key) && TRANSIENT_FRAMES.has(key)) {
        next = next || { ...positions };
        delete next[key];
      }
    }
    const placed = next || positions;
    const missing = frames.filter((f) => !placed[f.key]);
    if (missing.length === 0 && !next) return;
    if (missing.length > 0) {
      next = { ...placed };
      const repacking = Object.keys(placed).length > 0 && untouched();
      if (Object.keys(placed).length === 0 || repacking) {
        if (repacking && looked.current && !reducedMotion()) {
          setGliding(true);
          clearTimeout(glide.current);
          glide.current = setTimeout(() => setGliding(false), GLIDE_MS);
        }
        next = packFrames(familyOrder(frames).map((f) => packable(f, sizes.current)), room(), EDGE);
        packed.current = true;
      } else {
        let anchor = null;
        for (const frame of frames) {
          if (next[frame.key]) {
            anchor = rectOf(frame, next[frame.key]);
            continue;
          }
          // Saved places of frames not drawn yet count as taken too.
          const rects = Object.entries(next).map(([key, at]) => {
            const known = frames.find((f) => f.key === key);
            return known ? rectOf(known, at) : { x: at.x, y: at.y, w: frameWidth(FrameKind.DOC), h: frameHeight(FrameKind.DOC) + BAR_ROOM - BAR_WORLD };
          });
          const box = { w: frameWidth(frame.kind, frame.artboard), h: heightOf(frame, sizes.current) };
          const asked = landing.current;
          landing.current = null;
          if (asked) landed.current = frame.key;
          // Beside what the person pointed at, else beside what it builds on.
          const near = [asked?.beside, ...(frame.buildsOn || [])].find((key) => key && next[key]);
          const beside = near ? frames.find((f) => f.key === near) : null;
          next[frame.key] = asked?.spot
            ? placeAt(rects, box, asked.spot)
            : placeFrame(rects, box, beside ? rectOf(beside, next[beside.key]) : anchor);
          anchor = rectOf(frame, next[frame.key]);
        }
      }
    }
    setPositions(next);
    if (inherited || missing.some((f) => !transient.has(f.key))) save(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, positions]);

  useEffect(() => {
    let timer = 0;
    const off = view.subscribe((v) => {
      if (!looked.current) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        persisted.current = { ...persisted.current, view: v };
        writeLayout(conversationId, persisted.current);
      }, SAVE_VIEW_MS);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [view, conversationId]);
  useEffect(() => {
    if (positions) persisted.current = { ...persisted.current, frames: dropTransient(positions) };
  }, [positions]);

  const placedRects = useCallback(
    () => frames.filter((f) => positions?.[f.key]).map((f) => rectOf(f, positions[f.key])),
    [frames, positions, rectOf],
  );

  const fit = useCallback(
    (animate = true, minZoom) => goTo(fitView(placedRects(), room(), { padding: EDGE, maxZoom: 1, minZoom }), animate),
    [goTo, placedRects],
  );
  // Fitted again once an arrangement from the conversation has landed.
  useEffect(() => {
    if (!refit.current) return;
    refit.current = false;
    fit(true, FIRST_LOOK_MIN);
    autoView.current = view.get();
  }, [positions, fit, view]);

  // Pans and zooms stop short of losing the frames (keepInView); the store
  // applies it to every view it is handed, gestures and keys alike.
  const content = useRef(() => null);
  content.current = () => bounds(placedRects());
  useEffect(() => {
    view.limit = (next) => keepInView(next, content.current(), size.current);
    return () => {
      view.limit = null;
    };
  }, [view]);

  // ── Comments ──────────────────────────────────────────────────────────
  const comments = useDeskComments({ pins, frames, positions, rectOf });
  const { startOn, close: closeComment, draft, open: openThread, ringed } = comments;
  const commentOn = useCallback(
    (keys) => {
      startOn(keys);
      setPicked(NO_KEYS);
      setTool(Tool.COMMENT);
    },
    [startOn],
  );
  // The tool, pressed: on the frames already picked, else a press away.
  const commentTool = useCallback(() => {
    if (picked.length) commentOn(picked);
    else setTool(Tool.COMMENT);
  }, [picked, commentOn]);
  const sentComment = useCallback(({ keys, spot }) => {
    setTool(Tool.SELECT);
    landing.current = keys.length ? { beside: keys[keys.length - 1] } : { spot };
    // Somebody has pointed at where things are: they stay there from now on.
    packed.current = false;
  }, []);
  const revealBy = useCallback((dx, dy) => goTo(panBy(view.get(), dx, dy)), [goTo, view]);
  // Escape steps back one thing at a time: the card, then the tool, then
  // what was picked.
  const writing = Boolean(draft || openThread);
  const pointing = writing || tool === Tool.COMMENT || picked.length > 0;
  useEffect(() => {
    if (!pointing) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // A session kept mounted behind another tab is not the one pressed.
      if (root.current?.closest("[inert]")) return;
      if (writing) closeComment();
      else if (tool === Tool.COMMENT) setTool(Tool.SELECT);
      else setPicked(NO_KEYS);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [pointing, writing, tool, closeComment]);

  const zoomToFrame = useCallback(
    (key) => {
      const frame = frames.find((f) => f.key === key);
      if (!frame || !positions?.[key]) return;
      goTo(fitView([rectOf(frame, positions[key])], room(), { padding: EDGE, maxZoom: 1, minZoom: FRAME_LOOK_MIN }));
    },
    [frames, positions, goTo, rectOf],
  );

  // A frame named in the chat: brought to the front, to its top, at a size
  // it reads at, and marked for a moment. Answered once, and only when the
  // frame is placed: the press may have opened the board it is on.
  const [pointed, setPointed] = useState("");
  useEffect(() => {
    if (!look?.key || !looked.current) return;
    const { key } = look;
    const frame = frames.find((f) => f.key === key);
    if (!frame || !positions?.[key]) return;
    setFocused("");
    setFront(key);
    setPointed(key);
    // A frame later, so a pane this press unfolded has its size.
    requestAnimationFrame(() => {
      const el = desk.current;
      if (el) size.current = { w: el.clientWidth, h: el.clientHeight };
      const rect = rectOf(frame, positions[key]);
      goTo(fitView([{ ...rect, h: Math.min(rect.h, rect.w * LOOK_TALL) }], room(), { padding: EDGE, maxZoom: 1, minZoom: FRAME_LOOK_MIN }));
    });
    onLooked?.();
  }, [look, onLooked, frames, positions, goTo, rectOf]);
  useEffect(() => {
    if (!pointed) return undefined;
    const timer = setTimeout(() => setPointed(""), POINTED_MS);
    return () => clearTimeout(timer);
  }, [pointed]);

  // The first look: the saved view, else everything fitted.
  useLayoutEffect(() => {
    if (looked.current || !positions || frames.length === 0 || !frames.every((f) => positions[f.key])) return;
    if (!size.current.w) return;
    looked.current = true;
    persisted.current = { frames: dropTransient(positions), view: savedView };
    if (savedView) view.set(savedView);
    else fit(false, FIRST_LOOK_MIN);
    autoView.current = view.get();
    arrivals.current = new Map(frames.map((f) => [f.key, f.arrival || ""]));
  }, [positions, frames, savedView, view, fit]);

  // Something new on the desk is why the person is looking: bring it into
  // view at the zoom they chose. A plan's new proposal counts, though its
  // frame is the same one.
  useEffect(() => {
    if (!arrivals.current || !positions) return;
    let newest = null;
    for (const frame of frames) {
      // Placed a render after it arrives; counted as seen before that, no
      // new frame was ever brought into view.
      if (!positions[frame.key]) continue;
      const seen = arrivals.current.get(frame.key);
      if (seen === undefined || (frame.arrival && seen !== frame.arrival)) newest = frame;
      arrivals.current.set(frame.key, frame.arrival || "");
    }
    if (!newest) return;
    const rect = rectOf(newest, positions[newest.key]);
    // One a comment asked for is shown whole, even where the spot was at the
    // desk's edge.
    const asked = landed.current === newest.key;
    if (asked) landed.current = "";
    // While the desk arranges itself it fits everything, the newcomer too.
    if (!asked && untouched()) return;
    if (asked || !inView(view.get(), { ...rect, h: Math.min(rect.h, 200) }, room())) goTo(revealView(view.get(), rect, room(), EDGE));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frames, positions, view, goTo, rectOf]);

  // After a repack the zoom stays where it is while everything still fits
  // in the box; only when something would be cut off is the desk fitted
  // again, once the frames have finished gliding.
  useLayoutEffect(() => {
    if (!looked.current || !untouched()) return;
    const box = bounds(placedRects());
    const v = view.get();
    const r = room();
    if (!box) return;
    const fits =
      box.x * v.z + v.x >= 0 && box.y * v.z + v.y >= 0 && (box.x + box.w) * v.z + v.x <= r.w && (box.y + box.h) * v.z + v.y <= r.h;
    if (fits) return;
    const target = fitView(placedRects(), r, { padding: EDGE, maxZoom: 1, minZoom: FIRST_LOOK_MIN });
    autoView.current = target;
    const later = gliding ? GLIDE_MS : 0;
    clearTimeout(glide.current);
    glide.current = setTimeout(() => {
      if (autoView.current === target) goTo(target);
    }, later);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positions]);

  // Real heights arrive as frames draw (a report's rows, a brief still being
  // written). While the arrangement is still the desk's own, pack again once
  // they have stopped changing, never on every pixel, and glide the frames
  // there rather than jumping them.
  const measured = useCallback(
    (key, h) => {
      const was = sizes.current.get(key);
      sizes.current.set(key, h);
      if (was !== undefined && Math.abs(was - h) < 1) return;
      links.current.resized();
      if (!untouched()) return;
      clearTimeout(settle.current);
      settle.current = setTimeout(() => {
        const current = positionsRef.current;
        if (!current || !untouched()) return;
        const next = repackLayout({
          frames: familyOrder(framesRef.current).map((f) => packable(f, sizes.current)),
          current,
          size: room(),
          auto: true,
          padding: EDGE,
        });
        if (!next) return;
        if (!reducedMotion()) {
          setGliding(true);
          clearTimeout(glide.current);
          glide.current = setTimeout(() => setGliding(false), GLIDE_MS);
        }
        setPositions(next);
        save(next);
      }, SETTLE_MS);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [save],
  );

  const moveFrame = useCallback(
    (key, at) => {
      packed.current = false;
      setPositions((prev) => {
        const next = { ...prev, [key]: at };
        save(next);
        return next;
      });
    },
    [save],
  );

  const rearrange = () => {
    const next = packFrames(familyOrder(frames).map((f) => packable(f, sizes.current)), room(), EDGE);
    setPositions(next);
    save(next);
    const rects = frames.map((f) => rectOf(f, next[f.key]));
    goTo(fitView(rects, room(), { padding: EDGE, maxZoom: 1 }));
  };

  const zoomBy = useCallback(
    (factor) => {
      const v = heading.current || view.get();
      goTo(zoomAt(v, v.z * factor, { x: size.current.w / 2, y: size.current.h / 2 }));
    },
    [view, goTo],
  );
  const zoomTo100 = useCallback(() => {
    const v = view.get();
    goTo(zoomAt(v, 1, { x: size.current.w / 2, y: size.current.h / 2 }));
  }, [view, goTo]);

  // ── Gestures ──────────────────────────────────────────────────────────
  // Wheel and Safari's pinch need listeners that may cancel the page's own
  // scroll and zoom, which React's are not.
  useEffect(() => {
    const el = desk.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      const box = el.getBoundingClientRect();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.height : 1;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        stopTween();
        const delta = Math.max(-WHEEL_ZOOM_MAX, Math.min(WHEEL_ZOOM_MAX, e.deltaY * unit));
        const v = view.get();
        view.set(zoomAt(v, v.z * Math.exp(-delta * WHEEL_ZOOM), { x: e.clientX - box.left, y: e.clientY - box.top }));
        return;
      }
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      if (scrollsInside(e.target, el, dx, dy)) return;
      e.preventDefault();
      stopTween();
      view.set(panBy(view.get(), -dx, -dy));
    };
    let pinchFrom = 1;
    const onGestureStart = (e) => {
      e.preventDefault();
      pinchFrom = view.get().z;
    };
    const onGestureChange = (e) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      view.set(zoomAt(view.get(), pinchFrom * e.scale, { x: e.clientX - box.left, y: e.clientY - box.top }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [view]);

  // Pan by dragging the empty desk (or anywhere with the hand), and on a
  // touch screen, pinch with two fingers anywhere.
  const touches = useRef(new Map());
  const gesture = useRef(null);
  const onPointerDown = (e) => {
    const el = desk.current;
    // React hands the desk events from its portals too (a post's publish
    // dialog, a picture's lightbox); those are not the desk's to pan.
    if (!el?.contains(e.target)) return;
    if (e.pointerType === "touch") touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.current.size === 2) {
      const [a, b] = [...touches.current.values()];
      const box = el.getBoundingClientRect();
      gesture.current = {
        kind: "pinch",
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mid: { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top },
        from: view.get(),
      };
      for (const id of touches.current.keys()) el.setPointerCapture?.(id);
      setPanning(false);
      return;
    }
    const onEmptyDesk = !e.target.closest?.("[data-desk-frame]");
    // The Comment tool's sheet takes its own presses.
    if (e.button === 0 && e.target.closest?.("[data-comment-sheet]")) return;
    if (onEmptyDesk) {
      setLive("");
      if (!e.shiftKey) setPicked(NO_KEYS);
    }
    if (!(e.button === 1 || (e.button === 0 && onEmptyDesk))) return;
    e.preventDefault();
    stopTween();
    el.focus({ preventScroll: true });
    el.setPointerCapture?.(e.pointerId);
    gesture.current = { kind: "pan", id: e.pointerId, x: e.clientX, y: e.clientY };
    setPanning(true);
  };
  const onPointerMove = (e) => {
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      if (!touches.current.has(e.pointerId)) return;
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...touches.current.values()];
      const box = desk.current.getBoundingClientRect();
      const mid = { x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
      const zoomed = zoomAt(g.from, g.from.z * (Math.hypot(a.x - b.x, a.y - b.y) / g.dist), g.mid);
      view.set(panBy(zoomed, mid.x - g.mid.x, mid.y - g.mid.y));
      return;
    }
    if (e.pointerId !== g.id) return;
    view.set(panBy(view.get(), e.clientX - g.x, e.clientY - g.y));
    g.x = e.clientX;
    g.y = e.clientY;
  };
  const onPointerEnd = (e) => {
    touches.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if ((g.kind === "pinch" && touches.current.size < 2) || (g.kind === "pan" && e.pointerId === g.id)) {
      gesture.current = null;
      setPanning(false);
    }
  };

  const onKeyDown = (e) => {
    if (!desk.current?.contains(e.target)) return;
    if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    const onControl = e.target.closest?.("button, a, [role=menuitem]");
    const v = view.get();
    const step = e.shiftKey ? ARROW_STEP * 4 : ARROW_STEP;
    const keys = {
      "+": () => zoomBy(ZOOM_STEP),
      "=": () => zoomBy(ZOOM_STEP),
      "-": () => zoomBy(1 / ZOOM_STEP),
      _: () => zoomBy(1 / ZOOM_STEP),
      0: zoomTo100,
      1: () => fit(),
      "!": () => fit(),
      ArrowLeft: () => goTo(panBy(v, step, 0), false),
      ArrowRight: () => goTo(panBy(v, -step, 0), false),
      ArrowUp: () => goTo(panBy(v, 0, step), false),
      ArrowDown: () => goTo(panBy(v, 0, -step), false),
      h: () => setTool(Tool.HAND),
      v: () => setTool(Tool.SELECT),
      c: () => pins && !pins.disabled && commentTool(),
      Escape: () => {
        if (pointing) return;
        setTool(Tool.SELECT);
        setLive("");
      },
    };
    if (e.key === " " && !onControl) {
      e.preventDefault();
      setSpaceHeld(true);
      return;
    }
    // Arrows scroll whatever has focus inside a frame; they pan only the desk.
    if (e.key.startsWith("Arrow") && e.target !== desk.current) return;
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };
  const onKeyUp = (e) => {
    if (e.key === " ") setSpaceHeld(false);
  };

  // ── The focused view ──────────────────────────────────────────────────
  const focusFrame = useCallback((key) => setFocused(key), []);
  const focusedFrame = frames.find((f) => f.key === focused) || null;
  const closeFocus = useCallback(() => {
    const key = focused;
    setFocused("");
    requestAnimationFrame(() => {
      root.current?.querySelector(`[data-desk-frame="${CSS.escape(key)}"] [data-focus-button]`)?.focus();
    });
  }, [focused]);

  const handOn = tool === Tool.HAND || spaceHeld;
  const hint = useMemo(
    () =>
      t`Drag the empty desk or scroll to move around. Pinch, or hold Ctrl or ⌘ and scroll, to zoom. Keys: plus and minus to zoom, 0 for 100%, 1 to fit, arrows to move, C to comment. Move a frame by its title bar; hold Shift and press title bars to pick several.`,
    [t],
  );

  return (
    <FocusFrameProvider value={focusFrame}>
      <div ref={root} className="relative h-full overflow-hidden">
        <div
          ref={desk}
          role="region"
          aria-roledescription={t`canvas`}
          aria-label={t`Desk`}
          aria-describedby="canvas-desk-hint"
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={() => setSpaceHeld(false)}
          className={cn(
            "absolute inset-0 touch-none overflow-hidden bg-desk outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            panning && "cursor-grabbing",
          )}
          style={{
            "--desk-x": EDGE,
            "--desk-y": EDGE,
            "--desk-z": 1,
            backgroundImage: DESK_DOTS,
          }}
        >
          <p id="canvas-desk-hint" className="sr-only">
            {hint}
          </p>
          <FrameModeProvider value={FrameMode.DESK}>
            <div className="absolute" style={{ left: "calc(var(--desk-x) * 1px)", top: "calc(var(--desk-y) * 1px)" }}>
              {positions && <DeskLinks handle={links} frames={frames} positions={positions} sizes={sizes} hidden={gliding} />}
              {positions &&
                frames.map((frame, i) =>
                  positions[frame.key] ? (
                    <DeskFrame
                      key={frame.key}
                      frame={frame}
                      index={i}
                      at={positions[frame.key]}
                      front={front === frame.key}
                      live={live === frame.key}
                      pointed={pointed === frame.key}
                      marked={ringed.has(frame.key) || picked.includes(frame.key)}
                      onPick={pins ? pick : null}
                      onComment={pins ? () => commentOn([frame.key]) : null}
                      commentOff={Boolean(pins?.disabled)}
                      onFront={bringFront}
                      getZoom={() => view.get().z}
                      onMoved={moveFrame}
                      onDrag={(to) => links.current.dragged(frame.key, to)}
                      buildsOn={(frame.buildsOn || []).map((key) => frames.find((f) => f.key === key)?.title).filter(Boolean)}
                      onSize={measured}
                      gliding={gliding}
                      onFocus={() => focusFrame(frame.key)}
                      onShare={canLink && frame.share ? () => setSharing(frame.share) : null}
                      onZoomTo={() => zoomToFrame(frame.key)}
                    />
                  ) : null,
                )}
            </div>
          </FrameModeProvider>
          {tool === Tool.COMMENT && !spaceHeld && <CommentSheet desk={desk} view={view} comments={comments} />}
          {pins && positions && (
            <DeskThreads
              desk={desk}
              view={view}
              comments={comments}
              positions={positions}
              pins={pins}
              floor={TOOLBAR_SPACE}
              reveal={revealBy}
              onSent={sentComment}
            />
          )}
          {handOn && (
            // Over everything while panning from anywhere, so a drag across a
            // frame moves the desk rather than selecting text in it.
            <div aria-hidden="true" className={cn("absolute inset-0 z-20", panning ? "cursor-grabbing" : "cursor-grab")} />
          )}
        </div>

        <DeskToolbar
          view={view}
          tool={tool}
          onTool={setTool}
          onComment={pins ? commentTool : null}
          commentOff={Boolean(pins?.disabled)}
          picked={picked.length}
          onZoomIn={() => zoomBy(ZOOM_STEP)}
          onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
          onZoom100={zoomTo100}
          onFit={() => fit()}
          frames={frames}
          onZoomToFrame={zoomToFrame}
          onArrange={rearrange}
        />
        <BackToFrames view={view} own={autoView} content={content} size={size} onBack={() => fit()} />

        {focusedFrame && (
          <FocusView frame={focusedFrame} onClose={closeFocus} onShare={canLink && focusedFrame.share ? () => setSharing(focusedFrame.share) : null} />
        )}
        <ShareSheet doc={sharing} open={Boolean(sharing)} onOpenChange={(open) => !open && setSharing(null)} />
      </div>
    </FocusFrameProvider>
  );
}

const NO_KEYS = [];
const NO_LINKS = { dragged: () => {}, resized: () => {} };
// Heights change many times while a report draws; the lines follow once.
const LINKS_SETTLE_MS = 120;

/**
 * One quiet line from each frame to the ones that build on it (#812), under
 * the frames, so related work reads as related wherever it has been dragged.
 * Drawn in world pixels and scaled with the desk; the stroke is not, so it is
 * as thin at 20% as at 100%. The frame says the same in words to a screen
 * reader (DeskFrame's `buildsOn`).
 */
function DeskLinks({ handle, frames, positions, sizes, hidden }) {
  const [drag, setDrag] = useState(null);
  const [, redraw] = useState(0);
  useEffect(() => {
    let timer = 0;
    handle.current = {
      dragged: (key, at) => setDrag(at ? { key, at } : null),
      resized: () => {
        clearTimeout(timer);
        timer = setTimeout(() => redraw((n) => n + 1), LINKS_SETTLE_MS);
      },
    };
    return () => {
      clearTimeout(timer);
      handle.current = NO_LINKS;
    };
  }, [handle]);

  const boxes = new Map();
  for (const frame of frames) {
    const at = drag?.key === frame.key ? drag.at : positions[frame.key];
    // Its height without the room kept for a zoomed-out title bar, so a line
    // out of the bottom starts at the frame's edge rather than under it.
    if (at) boxes.set(frame.key, { ...at, w: frameWidth(frame.kind, frame.artboard), h: heightOf(frame, sizes.current) - BAR_ROOM + BAR_WORLD });
  }
  const lines = frames.flatMap((frame) =>
    (frame.buildsOn || []).map((key) => ({ id: `${key}>${frame.key}`, ...linkBetween(boxes.get(key), boxes.get(frame.key)) })).filter((l) => l.d),
  );
  if (lines.length === 0) return null;
  return (
    <svg
      aria-hidden="true"
      width="1"
      height="1"
      className={cn("pointer-events-none absolute left-0 top-0 origin-top-left overflow-visible text-muted-foreground transition-opacity motion-reduce:transition-none", hidden && "opacity-0")}
      style={{ transform: "scale(var(--desk-z))" }}
    >
      {lines.map(({ id, d, end }) => (
        <g key={id} data-desk-link={id} fill="none" stroke="currentColor" strokeLinecap="round">
          <path d={d} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
          {/* A dot where the newer frame is: a line of no length, round-capped, so it keeps its size at any zoom. */}
          <path d={`M ${end.x} ${end.y} h 0.01`} strokeWidth="8" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}

// The title bar is 40 world pixels at 100% but never under 32 screen pixels
// (BAR), so zoomed out it takes more of the world than that. Frames are
// spaced for the bar as tall as it gets at the first look's smallest zoom,
// so the desk's own arrangement never overlaps at any zoom it fits to.
const BAR_WORLD = 40;
const BAR_ROOM = 32 / FIRST_LOOK_MIN;

/** A frame's height on the desk for placing: what it holds (measured once
 *  drawn, else the guess for its kind) and room for its title bar. */
function heightOf(frame, measured) {
  const body = measured.get(frame.key) ?? frameHeight(frame.kind, frame.artboard) - BAR_WORLD;
  return body + BAR_ROOM;
}

// Frames whose height is known only once drawn: a report at its full
// height, a document of unknown kind, a picture or a file of unknown shape. The pack
// puts nothing under them (lib/canvasLayout.js, packFrames).
const GROWS = new Set([FrameKind.RUN, FrameKind.DOC, FrameKind.MEDIA, FrameKind.FILE]);

/** A frame as the packer takes it. Once drawn and measured its height is
 *  real, and nothing more is guessed about it. */
function packable(frame, measured) {
  return {
    key: frame.key,
    w: frameWidth(frame.kind, frame.artboard),
    h: heightOf(frame, measured),
    grows: GROWS.has(frame.kind),
    measured: measured.has(frame.key),
  };
}

function dropTransient(positions) {
  const keep = {};
  for (const [key, at] of Object.entries(positions || {})) if (!TRANSIENT_FRAMES.has(key)) keep[key] = at;
  return keep;
}

// The title bar follows the zoom, so at 43% it does not tower over what it
// names, but never below a size that can be read and dragged: 12px words in
// a 32px bar, full size at 100%.
const BAR = {
  "--bar": "max(32px, calc(var(--desk-z) * 40px))",
  "--bar-text": "max(12px, calc(var(--desk-z) * 14px))",
  "--bar-meta": "max(11px, calc(var(--desk-z) * 12px))",
  "--bar-gap": "max(4px, calc(var(--desk-z) * 8px))",
  minHeight: "var(--bar)",
  gap: "var(--bar-gap)",
  paddingInline: "2px",
};
// The tools over the picked frame stay one size at any zoom.
const TOOL_BUTTON = "size-8 shrink-0 text-muted-foreground pointer-coarse:size-11";

// PinLayer's own Comment toggle, which the desk and the focused view hide
// (CanvasFrames.jsx) and press from their title bars.
const PIN_TOGGLE = "[data-pin-ui] > button[aria-pressed]";

/** The report's Comment toggle, mirrored into a title bar: pressed while
 *  PinLayer waits for a click on a part, off again when a pin lands or Escape
 *  is hit. `ref` is the box the report is drawn in. */
function usePinToggle(ref, enabled) {
  const [pin, setPin] = useState({ ready: false, on: false, off: false });
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof MutationObserver === "undefined") return undefined;
    const sync = () => {
      const toggle = el.querySelector(PIN_TOGGLE);
      const next = { ready: Boolean(toggle), on: toggle?.getAttribute("aria-pressed") === "true", off: Boolean(toggle?.disabled) };
      setPin((prev) => (prev.ready === next.ready && prev.on === next.on && prev.off === next.off ? prev : next));
    };
    sync();
    const watch = new MutationObserver(sync);
    watch.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-pressed", "disabled"] });
    return () => watch.disconnect();
  }, [ref, enabled]);
  const press = () => ref.current?.querySelector(PIN_TOGGLE)?.click();
  return [pin, press];
}

/** One frame on the desk: its name, which is its handle, then what it holds
 *  at the desk's zoom. `live` is the one last pressed: it is ringed and has
 *  its tools. */
function DeskFrame({ frame, index, at, front, live = false, pointed = false, marked = false, onPick = null, onComment = null, commentOff = false, gliding, onFront, getZoom, onMoved, onDrag, buildsOn = NO_KEYS, onSize, onFocus, onShare = null, onZoomTo }) {
  const { t, i18n } = useLingui();
  const card = useRef(null);
  const heading = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [clipped, setClipped] = useState(false);
  const title = frame.title;
  const step = index + 1;
  const width = frameWidth(frame.kind, frame.artboard);
  const rests = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(buildsOn);

  useEffect(() => {
    const el = card.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    // What it holds, in world pixels: the title bar is not in proportion
    // (it has a floor), so it is left out and allowed for by heightOf.
    const report = () => onSize(frame.key, (el.offsetHeight - (el.firstElementChild?.offsetHeight || 0)) / getZoom());
    report();
    const watch = new ResizeObserver(report);
    watch.observe(el);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame.key]);

  // Whether this frame holds a page (an iframe): a page is its own document,
  // so until the frame is clicked a sheet over it hands the pointer, the
  // wheel and a pinch to the desk. CSS alone (pointer-events) did not stop
  // WebKit sending them to a PDF's viewer.
  const [holdsPage, setHoldsPage] = useState(false);
  useEffect(() => {
    const el = card.current;
    if (!el) return undefined;
    const check = () => setHoldsPage(Boolean(el.querySelector("iframe")));
    check();
    if (typeof MutationObserver === "undefined") return undefined;
    const watch = new MutationObserver(check);
    watch.observe(el, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);

  // One line of title, then the whole of it on hover or focus.
  useEffect(() => {
    const el = heading.current;
    if (!el) return undefined;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [title]);

  const startDrag = (e) => {
    if (e.button !== 0 || e.target.closest("button, a, input, textarea, select")) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.shiftKey && onPick) {
      onPick(frame.key);
      return;
    }
    const bar = e.currentTarget;
    const el = card.current;
    const z = getZoom();
    const from = { x: e.clientX, y: e.clientY };
    let to = at;
    let moved = false;
    bar.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_SLOP) return;
      if (!moved) setDragging(true);
      moved = true;
      to = { x: snap(at.x + (ev.clientX - from.x) / z), y: snap(at.y + (ev.clientY - from.y) / z) };
      el.style.left = `calc(var(--desk-z) * ${to.x}px)`;
      el.style.top = `calc(var(--desk-z) * ${to.y}px)`;
      onDrag(to);
    };
    const end = () => {
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", end);
      bar.removeEventListener("pointercancel", end);
      setDragging(false);
      if (moved) onMoved(frame.key, to);
      onDrag(null);
    };
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", end);
    bar.addEventListener("pointercancel", end);
  };

  const sheetLook = cn(
    "relative rounded-xl",
    live && "ring-2 ring-primary ring-offset-2 ring-offset-background",
    marked && "ring-2 ring-primary",
    pointed && "ring-4 ring-primary/70",
    "transition-shadow duration-300 motion-reduce:transition-none",
  );
  const held = (
    <>
      {frame.body}
      {holdsPage && !live && (
        // The first click on it makes the frame live (onFront); the wheel
        // and a pinch over it move and zoom the desk.
        <div aria-hidden="true" data-page-shield className="absolute inset-0 z-[5] rounded-xl" />
      )}
    </>
  );

  return (
    <div
      ref={card}
      role="group"
      aria-label={title}
      aria-description={rests ? t`Builds on ${rests}` : undefined}
      data-desk-frame={frame.key}
      data-live={live || undefined}
      onPointerDownCapture={() => onFront(frame.key)}
      className={cn(
        "group/frame absolute",
        (front || dragging) && "z-10",
        gliding && "transition-[left,top] duration-200 ease-out motion-reduce:transition-none",
      )}
      style={{
        left: `calc(var(--desk-z) * ${at.x}px)`,
        top: `calc(var(--desk-z) * ${at.y}px)`,
        width: `calc(var(--desk-z) * ${width}px)`,
      }}
    >
      <header
        onPointerDown={startDrag}
        onDoubleClick={(e) => {
          if (!e.target.closest("button, a")) onZoomTo();
        }}
        style={BAR}
        className={cn(
          "group/head @container/head relative z-[6] flex touch-none select-none items-center",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        <span aria-hidden="true" style={{ fontSize: "var(--bar-text)" }} className="hidden shrink-0 tabular-nums text-muted-foreground @[8rem]/head:inline">
          {step}
        </span>
        <h3 ref={heading} style={{ fontSize: "var(--bar-text)" }} className="min-w-0 truncate font-medium leading-normal">
          {title}
        </h3>
        {clipped && (
          // The whole title, at reading size, over the bar: on hover, and
          // while the keyboard is on the frame's tools.
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-full left-0 z-20 mb-1 hidden w-max max-w-80 rounded-lg bg-foreground px-2.5 py-1.5 text-sm font-medium text-background shadow-md group-hover/head:block group-focus-within/head:block"
          >
            {title}
          </span>
        )}
        {frame.meta && (
          <span style={{ fontSize: "var(--bar-meta)" }} className="hidden shrink-0 text-muted-foreground @xs/head:inline">
            {frame.meta}
          </span>
        )}
        <FrameTools frame={frame} live={live} onComment={onComment} commentOff={commentOff} onFocus={onFocus} onShare={onShare} />
      </header>
      {frame.bare ? <div className={sheetLook}>{held}</div> : <Card className={cn("desk-sheet gap-0 p-0", dragging && "shadow-lg", sheetLook)}>{held}</Card>}
    </div>
  );
}

/** What can be done with a frame, over its top right corner. Drawn for every
 *  frame, so the keyboard reaches it, and seen on the picked one. */
function FrameTools({ frame, live, onComment, commentOff, onFocus, onShare }) {
  const { t } = useLingui();
  const title = frame.title;
  return (
    <div
      className={cn(
        "absolute bottom-full right-0 flex items-center gap-0.5 rounded-xl border bg-popover p-1 shadow-md transition-opacity duration-150 motion-reduce:transition-none",
        "focus-within:pointer-events-auto focus-within:opacity-100",
        !live && "pointer-events-none opacity-0",
      )}
    >
      {onShare && (
        <Button
          variant="ghost"
          size="icon-sm"
          className={TOOL_BUTTON}
          aria-label={t`Share ${title}`}
          title={t`Share by a public link`}
          onClick={onShare}
        >
          <Share2 />
        </Button>
      )}
      {onComment && (
        <Button
          variant="ghost"
          size="icon-sm"
          className={TOOL_BUTTON}
          disabled={commentOff}
          aria-label={t`Comment on ${title}`}
          title={t`Comment on this frame`}
          onClick={onComment}
        >
          <MessageSquarePlus />
        </Button>
      )}
      {frame.download || frame.onDownload ? (
        <DownloadLink href={frame.download} onDownload={frame.onDownload} title={title} className={TOOL_BUTTON} />
      ) : frame.onOpen ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className={TOOL_BUTTON}
          aria-label={t`Versions and download for ${title}`}
          title={t`Versions and download`}
          onClick={frame.onOpen}
        >
          <History />
        </Button>
      ) : null}
      <Button
        data-focus-button
        variant="ghost"
        size="icon-sm"
        className={TOOL_BUTTON}
        aria-label={t`Focus on ${title}`}
        title={t`Focus on this frame`}
        onClick={onFocus}
      >
        <Maximize2 />
      </Button>
    </div>
  );
}

/** The way back, offered only once the frames are left behind (lostView):
 *  zoomed far out, or panned until the desk is mostly empty. Never over the
 *  view the desk chose itself (`own`): nobody has left anything yet. */
function BackToFrames({ view, own, content, size, onBack }) {
  const lost = useSyncExternalStore(
    view.subscribe,
    () => view.get() !== own.current && lostView(view.get(), content.current(), size.current),
    () => false,
  );
  if (!lost) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-20 z-30 flex justify-center pointer-coarse:bottom-24">
      <Button variant="secondary" size="sm" className="pointer-events-auto rounded-full shadow-md" onClick={onBack}>
        <LocateFixed aria-hidden="true" />
        <Trans>Back to your frames</Trans>
      </Button>
    </div>
  );
}

/** The zoom in words, kept current without re-rendering the desk. */
function ZoomPercent({ view }) {
  const pct = useSyncExternalStore(
    view.subscribe,
    () => Math.round(view.get().z * 100),
    () => 100,
  );
  return <span className="tabular-nums">{pct}%</span>;
}

function DeskToolbar({ view, tool, onTool, onComment, commentOff, picked, onZoomIn, onZoomOut, onZoom100, onFit, frames, onZoomToFrame, onArrange }) {
  const { t } = useLingui();
  const count = frames.length;
  const icon = "pointer-coarse:size-11";
  return (
    <nav
      aria-label={t`Desk tools`}
      className="absolute bottom-4 left-1/2 z-30 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl border border-border bg-popover p-1.5 shadow-md"
    >
      <Button
        variant={tool === Tool.SELECT ? "secondary" : "ghost"}
        size="icon"
        className={icon}
        aria-pressed={tool === Tool.SELECT}
        aria-label={t`Select`}
        title={t`Select (V)`}
        onClick={() => onTool(Tool.SELECT)}
      >
        <MousePointer2 />
      </Button>
      <Button
        variant={tool === Tool.HAND ? "secondary" : "ghost"}
        size="icon"
        className={icon}
        aria-pressed={tool === Tool.HAND}
        aria-label={t`Pan the desk`}
        title={t`Pan the desk (H, or hold Space)`}
        onClick={() => onTool(Tool.HAND)}
      >
        <Hand />
      </Button>
      {onComment && (
        <Button
          variant={tool === Tool.COMMENT ? "default" : "ghost"}
          size={picked ? "sm" : "icon"}
          className={picked ? "pointer-coarse:h-11" : icon}
          aria-pressed={tool === Tool.COMMENT}
          aria-label={t`Comment`}
          disabled={commentOff}
          title={t`Comment anywhere: click a frame or an empty spot, or drag over several (C)`}
          onClick={onComment}
        >
          <MessageSquarePlus />
          {picked > 0 && <Trans>Comment on {picked}</Trans>}
        </Button>
      )}
      <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-border" />
      <Button variant="ghost" size="icon" className={icon} aria-label={t`Zoom out`} title={t`Zoom out (−)`} onClick={onZoomOut}>
        <Minus />
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="min-w-16 pointer-coarse:h-11"
        aria-label={t`Zoom to 100%`}
        title={t`Zoom to 100% (0)`}
        onClick={onZoom100}
      >
        <ZoomPercent view={view} />
      </Button>
      <Button variant="ghost" size="icon" className={icon} aria-label={t`Zoom in`} title={t`Zoom in (+)`} onClick={onZoomIn}>
        <Plus />
      </Button>
      <Button variant="ghost" size="icon" className={icon} aria-label={t`Zoom to fit`} title={t`Zoom to fit (1)`} onClick={onFit}>
        <Scan />
      </Button>
      <span aria-hidden="true" className="mx-1 h-6 w-px shrink-0 bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="pointer-coarse:h-11">
            <LayoutGrid />
            <Trans>Frames</Trans>
            <span className="rounded-full bg-muted px-1.5 text-2xs tabular-nums text-muted-foreground">{count}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-64">
          {frames.map((frame, i) => {
            const Icon = frameIcon(frame);
            const step = i + 1;
            return (
              <DropdownMenuItem key={frame.key} onSelect={() => onZoomToFrame(frame.key)}>
                <span className="w-4 shrink-0 text-right text-2xs tabular-nums text-muted-foreground">{step}</span>
                <Icon aria-hidden="true" />
                <span className="truncate">{frame.title}</span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onArrange}>
            <LayoutGrid aria-hidden="true" />
            <Trans>Arrange automatically</Trans>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}

/**
 * One frame alone over the desk, at reading size, until the way back is taken.
 *
 * In the app the top bar is its header while it is open (`PageHeader over`,
 * ui/app-bar.jsx): the way back to the board, the frame's name, and its
 * buttons. The conversations and Board | Data are one press away, behind
 * Board, with the board they belong to. With no bar around it (a /preview
 * scene) the sheet keeps a header row of its own.
 */
function FocusView({ frame, onClose, onShare = null }) {
  const { t } = useLingui();
  const bar = useAppBar();
  const back = useRef(null);
  const box = useRef(null);
  const Icon = frameIcon(frame);
  const title = frame.title;
  const [pin, pressPin] = usePinToggle(box, Boolean(frame.commentable));

  useEffect(() => {
    back.current?.focus();
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      // A dialog over this view (the share sheet) took the key for itself.
      if (e.defaultPrevented) return;
      // A session kept mounted behind another tab (CanvasWorkspace) is not the one pressed.
      if (box.current?.closest("[inert]")) return;
      // A comment being written closes first (PinLayer listens too).
      if (box.current?.querySelector('[data-pin-ui][role="dialog"]')) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Card
      ref={box}
      role="dialog"
      aria-label={title}
      className="desk-sheet absolute inset-2 z-40 gap-0 overflow-hidden rounded-2xl p-0 shadow-lg @md:inset-4"
    >
      {bar && (
        <PageHeader
          over
          trail={[{ label: <Trans>Board</Trans>, onSelect: onClose }]}
          title={title}
          status={frame.meta}
          actions={
            <>
              {onShare && <BarButton icon={Share2} onClick={onShare} title={t`Share by a public link`}><Trans>Share</Trans></BarButton>}
              {frame.commentable && pin.ready && (
                <BarButton
                  icon={MessageSquarePlus}
                  variant={pin.on ? "default" : undefined}
                  aria-pressed={pin.on}
                  disabled={pin.off}
                  title={pin.on ? t`Click a spot or drag over an area of the report to comment on it` : t`Comment`}
                  onClick={pressPin}
                >
                  {pin.on ? <Trans>Click or drag</Trans> : <Trans>Comment</Trans>}
                </BarButton>
              )}
              {frame.onDownload ? (
                <BarButton icon={Download} onClick={frame.onDownload}><Trans>Download</Trans></BarButton>
              ) : frame.download ? (
                <DownloadLink href={frame.download} title={title} className="pointer-coarse:size-11" />
              ) : frame.onOpen ? (
                <BarButton icon={History} onClick={frame.onOpen} title={t`Versions, download and the weekly refresh`}><Trans>Versions</Trans></BarButton>
              ) : null}
            </>
          }
        />
      )}
      <header className={cn("flex shrink-0 items-center gap-2 border-b border-border/60 py-2 pl-4 pr-2 @md:gap-3 @md:pl-6 @md:pr-3", bar && "hidden")}>
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h2>
        {frame.meta && <span className="hidden shrink-0 text-xs text-muted-foreground @lg:inline">{frame.meta}</span>}
        {onShare && (
          <Button variant="ghost" size="sm" onClick={onShare} aria-label={t`Share ${title}`} title={t`Share by a public link`}>
            <Share2 />
            <span className="hidden @md:inline">
              <Trans>Share</Trans>
            </span>
          </Button>
        )}
        {frame.commentable && pin.ready && (
          <Button
            variant={pin.on ? "default" : "ghost"}
            size="sm"
            aria-pressed={pin.on}
            disabled={pin.off}
            aria-label={t`Comment on a part of ${title}`}
            title={pin.on ? t`Click a spot or drag over an area of the report to comment on it` : t`Comment`}
            onClick={pressPin}
          >
            <MessageSquarePlus />
            <span className="hidden @md:inline">{pin.on ? <Trans>Click or drag</Trans> : <Trans>Comment</Trans>}</span>
          </Button>
        )}
        {frame.download || frame.onDownload ? (
          <DownloadLink href={frame.download} onDownload={frame.onDownload} title={title} />
        ) : frame.onOpen ? (
          <Button variant="ghost" size="sm" onClick={frame.onOpen} title={t`Versions, download and the weekly refresh`}>
            <History />
            <span className="hidden @md:inline">
              <Trans>Versions</Trans>
            </span>
          </Button>
        ) : null}
        <Button ref={back} variant="outline" size="sm" onClick={onClose}>
          <X />
          <Trans>Back to desk</Trans>
        </Button>
      </header>
      <div className="@container min-h-0 flex-1 overflow-y-auto">
        <FrameModeProvider value={FrameMode.FOCUS}>{frame.body}</FrameModeProvider>
      </div>
    </Card>
  );
}
