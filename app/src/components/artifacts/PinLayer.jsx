"use client";

/**
 * Comment pins over a rendered artifact, the way a design tool does it.
 *
 * Press Comment, then click a spot or drag over an area, type, send. The
 * comment goes into the session like any message, carrying its address
 * (which artifact, which block, the data that block draws from, the area and
 * the words in it); the agent's answer appears in the pin's thread as well as
 * the chat; a tick resolves it. Threads are read off the transcript
 * (lib/pins.js), so this layer stores nothing.
 *
 * It needs an `ArtifactView` with `pinnable` inside it: the blocks carry the
 * `data-pin-*` attributes this layer reads. A pin sits on its block at the
 * fraction of the box it was dropped on, so it follows a resize.
 *
 * While commenting, a clear sheet covers the artifact and takes every press.
 * A report the agent designed is a page in a sealed frame, and a click inside
 * a frame never reaches the document around it: before the sheet, Comment on
 * such a report did nothing at all. The sheet asks what lies under the press
 * (`elementsFromPoint`) with itself stepped aside. A frame's own words cannot
 * be read from outside it, so a comment there carries where, not what.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MessageSquarePlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { isArea, newThreadId, placeArea, placeOn, quoteOf } from "@/lib/pins";
import { cn } from "@/lib/utils";
import { CARD_PX, PinCard, PinMark } from "./PinCard";

const EDGE_PX = 8;
const GAP_PX = 16;

/** Where the thread popover goes, clamped inside a layer `width` wide. */
function placePopover(pinLeft, width) {
  const w = Math.min(CARD_PX, width - 2 * EDGE_PX);
  const right = pinLeft + GAP_PX;
  const left = pinLeft - GAP_PX - w;
  const want = right + w <= width - EDGE_PX ? right : left;
  return { left: Math.max(EDGE_PX, Math.min(want, width - EDGE_PX - w)), width: w };
}

/** Where a pin sits inside the layer, from its block's box, or null while
 *  its block is scrolled out of a box inside the layer (a row of a long
 *  table on the canvas), so a pin never hangs over the next frame. */
function spotFor(root, pin, index) {
  const fallback = { left: 24, top: 24 + index * 36 };
  if (!root) return fallback;
  const name = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(pin.block) : pin.block;
  const el = root.querySelector(`[data-pin-block="${name}"]`);
  if (!el) return fallback;
  const box = root.getBoundingClientRect();
  const scale = scaleOf(root, box);
  const r = el.getBoundingClientRect();
  const at = { x: r.left + (pin.x ?? 0.04) * r.width, y: r.top + (pin.y ?? 0.1) * r.height };
  for (let up = el.parentElement; up && up !== root; up = up.parentElement) {
    if (!/(auto|scroll)/.test(getComputedStyle(up).overflowY)) continue;
    const view = up.getBoundingClientRect();
    if (at.y < view.top || at.y > view.bottom || at.x < view.left || at.x > view.right) return null;
  }
  const spot = { left: (at.x - box.left) / scale, top: (at.y - box.top) / scale };
  if (pin.w && pin.h) spot.area = { width: (pin.w * r.width) / scale, height: (pin.h * r.height) / scale };
  return spot;
}

/** Screen pixels per layer pixel: the desk draws frames zoomed, and a
 *  position inside the layer is in its own, unzoomed pixels. */
function scaleOf(root, box = root.getBoundingClientRect()) {
  return root.offsetWidth ? box.width / root.offsetWidth || 1 : 1;
}

/** The block under a screen point, with the sheet stepped aside, and the
 *  innermost element there. */
function hitAt(root, sheet, x, y) {
  if (sheet) sheet.style.pointerEvents = "none";
  const hits = document.elementsFromPoint(x, y);
  if (sheet) sheet.style.pointerEvents = "";
  for (const el of hits) {
    const block = el.closest?.("[data-pin-block]");
    if (block && root.contains(block)) return { block, el };
  }
  return null;
}

/** The words a comment points at: the element under a click, or every line
 *  of text an area touches. Empty inside a frame, which keeps its words. */
function wordsAt(block, el, area) {
  if (!area) return el && el.tagName !== "IFRAME" && block.contains(el) ? quoteOf([el.innerText || ""], 300) : "";
  const parts = [];
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!node.textContent.trim()) continue;
    range.selectNodeContents(node);
    const touches = [...range.getClientRects()].some(
      (r) => r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom,
    );
    if (touches) parts.push(node.textContent);
  }
  return quoteOf(parts);
}

/** The address of a press from `from` to `to` (screen points) over the
 *  artifact drawn in `root`: its block, the data that block draws from, where
 *  on it, and the words there. Null off every block. The canvas's desk asks
 *  this of a report under its own comment tool (canvas/DeskComments.jsx). */
export function partAt(root, sheet, from, to) {
  const area = isArea(from, to);
  const box = area
    ? { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), right: Math.max(from.x, to.x), bottom: Math.max(from.y, to.y) }
    : null;
  // An area belongs to the block at its middle; a spot, to the one under it.
  const at = area ? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } : to;
  const hit = hitAt(root, sheet, at.x, at.y);
  if (!hit) return null;
  const rect = hit.block.getBoundingClientRect();
  return {
    artifact_id: root.dataset.pinArtifact || "",
    title: root.dataset.pinTitle || "",
    block: hit.block.dataset.pinBlock,
    pointer: hit.block.dataset.pinPointer || "",
    label: hit.block.dataset.pinLabel || hit.block.dataset.pinBlock,
    ...(area ? placeArea(rect, from, to) : placeOn(rect, to.x, to.y)),
    quote: wordsAt(hit.block, hit.el, box),
  };
}

export default function PinLayer({
  children, threads = [], artifactId, title = "", onSend, onResolve, disabled = false, className, screen = "workspace",
  // A screen whose header holds the Comment button (the audit's, in the top
  // bar) owns whether a comment is being placed: `commenting` and
  // `onCommenting(bool)`. The layer then draws no button of its own.
  commenting: held, onCommenting,
}) {
  const { t } = useLingui();
  const root = useRef(null);
  const [own, setOwn] = useState(false);
  const owned = typeof onCommenting === "function";
  const commenting = owned ? Boolean(held) : own;
  const setCommenting = owned ? onCommenting : setOwn;
  const [draft, setDraft] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [text, setText] = useState("");
  const [spots, setSpots] = useState({});
  const [width, setWidth] = useState(0);
  // A press on the sheet: where it started and where the pointer is now, on
  // screen. A press that moves is an area; one that does not is a spot.
  const [press, setPress] = useState(null);
  const sheet = useRef(null);
  // Escape or the toggle ends comment mode mid-drag: the press goes with it.
  useEffect(() => {
    if (!commenting) setPress(null);
  }, [commenting]);

  // Every pin on screen: the threads, plus the one being written.
  const pins = useMemo(() => {
    const out = threads.map((thread, i) => ({ id: thread.id, n: i + 1, pin: thread.pin, thread }));
    if (draft && !threads.some((th) => th.id === draft.thread_id)) {
      out.push({ id: draft.thread_id, n: out.length + 1, pin: draft, thread: null });
    }
    return out;
  }, [threads, draft]);

  const layout = useCallback(() => {
    const el = root.current;
    if (!el) return;
    setWidth(el.clientWidth);
    setSpots(Object.fromEntries(pins.map((p, i) => [p.id, spotFor(el, p.pin, i)])));
  }, [pins]);

  useLayoutEffect(layout, [layout]);
  // A box inside the layer that scrolls (a table on the canvas) moves its
  // blocks without resizing anything: the pins follow, once a frame.
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };
    el.addEventListener("scroll", onScroll, true);
    return () => {
      el.removeEventListener("scroll", onScroll, true);
      cancelAnimationFrame(frame);
    };
  }, [layout]);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => layout());
    watch.observe(el);
    return () => watch.disconnect();
  }, [layout]);

  const close = useCallback(() => {
    setOpenId(null);
    setDraft(null);
    setText("");
  }, []);

  useEffect(() => {
    if (!commenting && !openId) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      // A session kept mounted behind another canvas tab is not the one pressed.
      if (root.current?.closest("[inert]")) return;
      if (openId) close();
      else setCommenting(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commenting, openId, close]);

  // A press ends: a pin on the block under it, at the spot or over the area.
  const drop = useCallback((from, to) => {
    const part = root.current && partAt(root.current, sheet.current, from, to);
    if (!part) return;
    const pin = { thread_id: newThreadId(), ...part };
    setDraft(pin);
    setOpenId(pin.thread_id);
    setText("");
    setCommenting(false);
  }, []);

  const sheetHandlers = {
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      const at = { x: e.clientX, y: e.clientY };
      setPress({ from: at, to: at });
    },
    onPointerMove: (e) => {
      if (!press) return;
      setPress({ from: press.from, to: { x: e.clientX, y: e.clientY } });
    },
    onPointerUp: (e) => {
      if (!press) return;
      const to = { x: e.clientX, y: e.clientY };
      setPress(null);
      drop(press.from, to);
    },
    onPointerCancel: () => setPress(null),
  };

  // The area being dragged, in the layer's own pixels.
  let marking = null;
  if (press && root.current && isArea(press.from, press.to)) {
    const box = root.current.getBoundingClientRect();
    const scale = scaleOf(root.current, box);
    marking = {
      left: (Math.min(press.from.x, press.to.x) - box.left) / scale,
      top: (Math.min(press.from.y, press.to.y) - box.top) / scale,
      width: Math.abs(press.to.x - press.from.x) / scale,
      height: Math.abs(press.to.y - press.from.y) / scale,
    };
  }

  const open = pins.find((p) => p.id === openId) || null;

  const send = useCallback(() => {
    const body = text.trim();
    if (!body || !open || disabled) return;
    onSend?.(body, open.pin);
    trackEvent(AnalyticsEvent.ArtifactCommentSent, { reply: Boolean(open.thread), [AnalyticsParam.Screen]: screen });
    setText("");
    setDraft(null);
  }, [text, open, disabled, onSend, screen]);

  const resolve = useCallback(() => {
    if (!open?.thread) return;
    onResolve?.(open.pin);
    trackEvent(AnalyticsEvent.ArtifactCommentResolved, { messages: open.thread.messages.length, [AnalyticsParam.Screen]: screen });
    close();
  }, [open, onResolve, close, screen]);

  const spot = open ? spots[open.id] : null;
  const openLabel = open?.pin.label || "";
  // Beside the pin, on whichever side has room, and never past the layer's
  // edge: on a phone the popover takes the width and sits under the pin.
  const popover = spot && width ? placePopover(spot.left, width) : null;

  return (
    <div ref={root} data-pin-artifact={artifactId} data-pin-title={title} className={cn("relative", commenting && "cursor-crosshair", className)}>
      {!owned && (
        <div data-pin-ui className="sticky top-2 z-20 flex justify-end px-4 pt-2 @md:px-6">
          <Button
            size="sm"
            variant={commenting ? "default" : "outline"}
            aria-pressed={commenting}
            disabled={disabled}
            onClick={() => {
              close();
              setCommenting(!commenting);
            }}
          >
            <MessageSquarePlus />
            {commenting ? <Trans>Click a spot or drag over an area</Trans> : <Trans>Comment</Trans>}
          </Button>
        </div>
      )}

      {children}

      {/* Under the Comment bar (z-20), over the artifact, its frames and its
          pins: every press lands here while commenting. */}
      {commenting && (
        <div ref={sheet} data-pin-sheet="" aria-hidden="true" className="absolute inset-0 z-[15] cursor-crosshair touch-none select-none" {...sheetHandlers}>
          {marking && (
            <div className="pointer-events-none absolute rounded-sm border-2 border-dashed border-primary bg-primary/10" style={marking} />
          )}
        </div>
      )}

      {/* The area a thread is about, while its thread is open. */}
      {!commenting && openId && spots[openId]?.area && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-10 rounded-sm border-2 border-dashed border-primary bg-primary/5"
          style={{ left: spots[openId].left, top: spots[openId].top, ...spots[openId].area }}
        />
      )}

      {pins.map((p) => {
        const at = spots[p.id];
        if (!at) return null;
        return (
          <PinMark
            key={p.id}
            n={p.n}
            label={p.pin.label}
            open={openId === p.id}
            waiting={p.thread?.waiting}
            onClick={() => setOpenId(openId === p.id ? null : p.id)}
            style={{ left: at.left, top: at.top }}
          />
        );
      })}

      {open && spot && popover && (
        <PinCard
          key={open.id}
          label={openLabel}
          quote={open.pin.quote}
          thread={open.thread}
          text={text}
          onText={setText}
          onSend={send}
          onResolve={resolve}
          onClose={close}
          disabled={disabled}
          // Under an area, so it never covers what the comment is about.
          style={{ top: spot.top + (spot.area?.height || 0) + 8, left: popover.left, width: popover.width }}
        />
      )}
    </div>
  );
}
