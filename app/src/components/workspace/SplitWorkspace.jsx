"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, MessageSquare, PanelRight } from "lucide-react";
import { useLingui } from "@lingui/react/macro";

/**
 * SplitWorkspace — the shared chat-left / viewport-right shell for every agent
 * UI (content, audit, insights). It owns ONLY layout + responsiveness so those
 * fixes live in one place:
 *   - desktop (md+): a draggable divider + split ratio, persisted per `storageKey`
 *   - mobile (<md): a pure CSS-driven pane TOGGLE — one pane at a time, switched
 *     by a built-in segmented control. No overlay/sheet, no portals, no extra
 *     mounts; `right` renders exactly once and is shown/hidden via classes.
 *
 * Everything agent-specific (streaming, chat, the viewport) stays in the
 * caller — just pass `left` / `right` as plain nodes. No render-props, no
 * triggers to wire: the responsive behavior is fully self-contained here.
 *
 * Three things here exist specifically because this is a desktop app:
 *
 *  1. POINTER EVENTS + POINTER CAPTURE, not mouse events. Every consumer of
 *     this shell renders an <iframe> in the right pane (the audit report, the
 *     insights report, the slide preview). With window-level mousemove, the
 *     drag dies the instant the cursor crosses into the iframe, because the
 *     iframe's document — a separate event target — swallows the move events.
 *     setPointerCapture routes them back to the handle regardless of what is
 *     underneath, and pointer events cover mouse, trackpad, pen and touch in
 *     one path.
 *  2. KEYBOARD RESIZE + role="separator". A pane divider a keyboard user
 *     cannot move is a dead control on the platform where keyboards are the
 *     primary input. Follows the WAI-ARIA window splitter pattern.
 *  3. BOTH PANES ARE CONTAINERS. They are user-resizable, so a child's width
 *     has no fixed relation to the viewport: at one window size the right pane
 *     can be 280px or 1400px, and `md:` answers about the wrong box. Children
 *     use `@`-variants (`@2xl:grid-cols-3`) and get the pane's real width.
 *
 *     This is declared per REGION — here, and on `.app-main`/`.app-main-wide`
 *     for ordinary pages — rather than per component, so the same component is
 *     correct in a pane and on a page without knowing where it is.
 *
 *     It requires that no descendant relies on `position: fixed` escaping to
 *     the viewport, because `container-type` implies `contain: layout`, which
 *     makes this element their containing block. Three overlays here used to
 *     break that rule; they now go through the portalled Radix dialog
 *     (ui/dialog, ui/lightbox), which renders at <body> and is unaffected.
 *
 * Props:
 *   - left, right: ReactNode — the two panes
 *   - banner?: ReactNode — optional full-width bar above the split
 *   - storageKey: string — localStorage key for the split ratio
 *   - initialSplit?: number — default left width % (clamped 20–80)
 *   - leftLabel?, rightLabel?: string — mobile toggle labels
 *   - rightStatus?: "idle" | "busy" | "ready" — badges the right tab when the
 *     user is on the left pane (a dot when the viewport has something to see)
 *   - leftHidden?: boolean — the chat is closed and the right pane has the
 *     whole shell: an app's own page until Ask Duct is pressed (#981). `right`
 *     stays mounted where it is, so opening the chat never reloads a frame.
 *   - bringLeft?: number — counts up each time something asks for the chat
 *     (Ask Duct, a request an app typed): on a phone it is switched to.
 */

const MIN_SPLIT = 20;
const MAX_SPLIT = 80;
const KEY_STEP = 2;
const KEY_STEP_LARGE = 10;

const clampSplit = (value) => Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value));

export default function SplitWorkspace({
  left,
  right,
  banner = null,
  storageKey = "split_w",
  initialSplit = 50,
  // The tab labels default to the shell's own words, resolved below so the
  // defaults follow the interface language.
  leftLabel,
  rightLabel,
  rightStatus = "idle",
  // Nothing to show on the right yet (no document, no data). The chat takes
  // the whole width until there is: half a screen of "Nothing written yet"
  // while the agent works was the emptiest thing on the session screen.
  rightEmpty = false,
  // Counts up each time something in the chat asks for the right pane (a
  // frame named in a reply): it is unfolded, and on a phone switched to.
  bringRight = 0,
  // The chat is closed: no left pane, no divider, no narrow toggle.
  leftHidden = false,
  // Counts up each time the chat is asked for: narrow, it is switched to.
  bringLeft = 0,
}) {
  const { t } = useLingui();
  const leftText = leftLabel ?? t`Chat`;
  const rightText = rightLabel ?? t`Preview`;
  // One pair for the fold button's title and its sr-only text, so they cannot drift.
  const showRight = t`Show ${rightText}`;
  const hideRight = t`Hide ${rightText}`;
  // Starts at the prop and adopts the stored ratio in an effect rather than in
  // the initializer: reading localStorage during the first render makes the
  // client's markup disagree with the prerendered HTML.
  const [leftWidth, setLeftWidth] = useState(clampSplit(initialSplit));
  const [mobilePane, setMobilePane] = useState("left"); // "left" | "right"
  // Desktop only, and stored apart from the ratio so folding the pane away
  // does not overwrite the width it should come back to. Same reason it is
  // adopted in an effect rather than in the initializer: a localStorage read
  // during render disagrees with the prerendered markup.
  const [rightCollapsed, setRightCollapsed] = useState(false);
  // The split eases when the right pane comes or goes (a document arrives,
  // the fold button), never while a hand is on the divider, where a lagging
  // pane reads as broken, and not on the first frames, where the stored
  // ratio is adopted and nothing has moved for the person.
  const [dragging, setDragging] = useState(false);
  const [settled, setSettled] = useState(false);
  const containerRef = useRef(null);
  const collapsedFrom = useRef(null); // where Enter should restore to

  const collapsedKey = `${storageKey}_right_collapsed`;

  useEffect(() => {
    try {
      const stored = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(stored) && stored > 0) setLeftWidth(clampSplit(stored));
      setRightCollapsed(localStorage.getItem(collapsedKey) === "1");
    } catch {
      // storage unavailable (private mode, embedded webview) — keep the default
    }
  }, [storageKey, collapsedKey]);

  useEffect(() => {
    // Two frames: the stored ratio lands on the first, unanimated.
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, []);

  // Not stored: the fold stays the person's own choice for next time.
  useEffect(() => {
    if (!bringRight) return;
    setRightCollapsed(false);
    setMobilePane("right");
  }, [bringRight]);

  useEffect(() => {
    if (bringLeft) setMobilePane("left");
  }, [bringLeft]);

  const toggleRight = useCallback(() => {
    setRightCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(collapsedKey, next ? "1" : "0");
      } catch {
        // ignore storage write errors
      }
      return next;
    });
  }, [collapsedKey]);

  const commit = useCallback(
    (pct) => {
      const next = clampSplit(pct);
      setLeftWidth(next);
      try {
        localStorage.setItem(storageKey, String(next));
      } catch {
        // ignore storage write errors
      }
      return next;
    },
    [storageKey]
  );

  const pctFromClientX = useCallback((clientX) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    return ((clientX - rect.left) / rect.width) * 100;
  }, []);

  function onPointerDown(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // Nothing to size when one pane is folded away; the handle is only the
    // mount for the reopen control at that point.
    if (rightCollapsed) return;
    e.preventDefault();
    // Capture keeps the drag alive over the iframes in the right pane.
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragging(true);
    // The cursor has to persist while the pointer is over other elements, and
    // text must stop selecting under a drag that started on the handle.
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function onPointerMove(e) {
    if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
    const pct = pctFromClientX(e.clientX);
    if (pct !== null) commit(pct);
  }

  function endDrag(e) {
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }

  // WAI-ARIA window splitter keys: arrows nudge, Shift+arrow jumps, Home/End
  // go to the extremes, Enter collapses the primary pane and restores it.
  function onKeyDown(e) {
    if (rightCollapsed) return;
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    let next = null;
    if (e.key === "ArrowLeft") next = leftWidth - step;
    else if (e.key === "ArrowRight") next = leftWidth + step;
    else if (e.key === "Home") next = MIN_SPLIT;
    else if (e.key === "End") next = MAX_SPLIT;
    else if (e.key === "Enter") {
      if (collapsedFrom.current !== null) {
        next = collapsedFrom.current;
        collapsedFrom.current = null;
      } else {
        collapsedFrom.current = leftWidth;
        next = MIN_SPLIT;
      }
    } else return;
    e.preventDefault();
    commit(next);
  }

  return (
    // The split asks its own width, not the window's: two 17.5rem panes and
    // the handle need 36rem (`@xl`), and the window's `md:` (48rem) said yes
    // with the sidebar's 16rem already gone. Between 768 and ~830px — an iPad
    // in portrait, an iPhone in landscape once its notch insets are taken —
    // the right pane was clipped. Named, so a pane's own container cannot
    // answer for it.
    <div data-slot="split-workspace" className="@container/split flex h-full w-full flex-col overflow-hidden">
      {banner}

      {/* Pane toggle — shown until both panes fit side by side */}
      <div className={`${rightEmpty || leftHidden ? "hidden" : "flex"} shrink-0 items-center gap-1 border-b border-border/60 bg-card p-1.5 @xl/split:hidden`}>
        <PaneTab active={mobilePane === "left"} onClick={() => setMobilePane("left")} icon={MessageSquare} label={leftText} />
        <PaneTab active={mobilePane === "right"} onClick={() => setMobilePane("right")} icon={PanelRight} label={rightText} status={rightStatus} />
      </div>

      <div
        ref={containerRef}
        className="flex min-h-0 w-full flex-1 overflow-hidden"
        style={{ "--split": `${leftWidth}%` }}
      >
        {/* Left pane — toggled when narrow, split once both fit */}
        <div
          id={`${storageKey}-left`}
          className={`@container ${leftHidden ? "hidden" : `${mobilePane === "left" ? "flex" : "hidden"} @xl/split:flex`} w-full flex-col overflow-hidden border-r border-border/60 ${
            rightCollapsed || rightEmpty ? "@xl/split:w-full" : "@xl/split:w-[var(--split)] @xl/split:min-w-[17.5rem]"
          } ${settled && !dragging ? "transition-[width] duration-200 ease-out motion-reduce:transition-none" : ""}`}
        >
          {left}
        </div>

        {/* Divider — desktop only */}
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t`Resize panes`}
          aria-controls={`${storageKey}-left`}
          aria-valuenow={Math.round(leftWidth)}
          aria-valuemin={MIN_SPLIT}
          aria-valuemax={MAX_SPLIT}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={onKeyDown}
          onDoubleClick={() => (rightCollapsed ? undefined : commit(initialSplit))}
          title={rightCollapsed ? "" : t`Drag to resize — double-click to reset, arrow keys to nudge`}
          className={`group relative hidden w-3 shrink-0 touch-none select-none items-center justify-center focus-visible:outline-none ${rightEmpty || leftHidden ? "" : "@xl/split:flex"} ${
            rightCollapsed ? "cursor-default" : "cursor-col-resize"
          }`}
        >
          <div
            className={`h-full w-px bg-border/60 transition-colors ${
              rightCollapsed ? "" : "group-hover:bg-primary/30 group-focus-visible:w-0.5 group-focus-visible:bg-primary"
            }`}
          />

          {/* Sits on the handle rather than inside either pane: the panes'
              contents belong to the caller, and every one of them already
              fills its own header. `stopPropagation` keeps a click on the
              button from also starting a drag on the separator under it. */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={toggleRight}
            aria-expanded={!rightCollapsed}
            aria-controls={`${storageKey}-right`}
            title={rightCollapsed ? showRight : hideRight}
            // `right-0` once collapsed: the handle is then the container's
            // last 0.75rem, and a button wider than it, centred, loses its
            // right half to the overflow clip — which is the one state where
            // this control is the only way back.
            className={`absolute top-1/2 z-10 -translate-y-1/2 rounded-md border border-border bg-card p-0.5 text-muted-foreground opacity-70 transition hover:bg-muted hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
              rightCollapsed ? "right-0" : ""
            }`}
          >
            {rightCollapsed ? (
              <ChevronLeft className="size-3.5" aria-hidden />
            ) : (
              <ChevronRight className="size-3.5" aria-hidden />
            )}
            <span className="sr-only">
              {rightCollapsed ? showRight : hideRight}
            </span>
          </button>
        </div>

        {/* Right pane — toggled when narrow, split once both fit. Single mount.
            It slides in rather than appearing: an animation restarts each
            time `display` leaves `none`, so a document arriving, the fold
            button and the narrow tab all get it without a state of its own.
            The chat beside it eases to its new width (the left pane above). */}
        <div
          id={`${storageKey}-right`}
          className={`@container ${leftHidden || mobilePane === "right" ? "flex" : "hidden"} min-w-0 flex-1 flex-col overflow-hidden animate-in fade-in-0 slide-in-from-right-4 duration-200 ease-out ${
            // Collapsing is a desktop affordance only: on mobile the panes are
            // already one at a time, so hiding this one there would leave the
            // segmented control pointing at nothing. With the chat closed this
            // pane is all there is, so a fold stored earlier does not apply.
            leftHidden ? "" : rightCollapsed || rightEmpty ? "@xl/split:hidden" : "@xl/split:flex @xl/split:min-w-[17.5rem]"
          }`}
        >
          {right}
        </div>
      </div>
    </div>
  );
}

function PaneTab({ active, onClick, icon: Icon, label, status }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
        active ? "bg-primary/10 text-brand" : "text-muted-foreground hover:bg-muted/50"
      }`}
    >
      <Icon className="size-3.5" />
      {label}
      {!active && status === "ready" && (
        <span className="absolute right-2 top-1.5 size-1.5 rounded-full bg-primary" aria-hidden="true" />
      )}
      {!active && status === "busy" && (
        <span className="absolute right-2 top-1.5 size-1.5 animate-pulse rounded-full bg-warning" aria-hidden="true" />
      )}
    </button>
  );
}
