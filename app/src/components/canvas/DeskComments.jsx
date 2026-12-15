"use client";

/**
 * Comments on the desk itself: point anywhere, on an empty spot, on a frame,
 * or on several at once, and say what you want ("combine these two", "make a
 * prototype of this here").
 *
 * The Comment tool lays a clear sheet over the desk. A press on a frame
 * starts a comment there; a drag takes every frame it crosses; a press on
 * another frame while one is being written adds it. Two ways in start from
 * frames already chosen: a frame's own Comment button, and title bars picked
 * with Shift and then the tool.
 *
 * A comment is a chat message with an address (lib/boardComments.js). On one
 * part of one report it is the pin the report's own layer makes, and
 * PinLayer draws its thread; anything wider is drawn here. The marks and the
 * card sit in the desk's world by its CSS variables, like frames, and are
 * drawn at their own size at any zoom.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";
import { partAt } from "@/components/artifacts/PinLayer";
import { CARD_PX, PinCard, PinMark } from "@/components/artifacts/PinCard";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { aim, boardAddress, boardSpot, dropFrame } from "@/lib/boardComments";
import { toWorld } from "@/lib/canvasLayout";
import { isArea, newThreadId } from "@/lib/pins";
import { cn } from "@/lib/utils";

// How far a drag must reach into a frame to take it, in screen pixels.
const REACH_PX = 24;
const CARD_GAP = 16;
const EDGE_PX = 12;
const NO_THREADS = [];
const NO_KEYS = [];

const frameAt = (el) => el?.closest?.("[data-desk-frame]") || null;

/** The frames on the desk a box on screen reaches into, in page order. */
function framesIn(desk, box) {
  return [...desk.querySelectorAll("[data-desk-frame]")].filter((el) => {
    const r = el.getBoundingClientRect();
    const across = Math.min(r.right, box.right) - Math.max(r.left, box.left);
    const down = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
    return across > Math.min(REACH_PX, r.width / 2) && down > Math.min(REACH_PX, r.height / 2);
  });
}

/** The frame under a screen point, with the sheet stepped aside. */
function frameUnder(desk, sheet, at) {
  if (sheet) sheet.style.pointerEvents = "none";
  const hits = document.elementsFromPoint(at.x, at.y);
  if (sheet) sheet.style.pointerEvents = "";
  return hits.map(frameAt).find((el) => el && desk.contains(el)) || null;
}

/**
 * The comment being written and the thread that is open, held by the desk
 * because the frames they are on are ringed there.
 */
export function useDeskComments({ pins, frames, positions, rectOf }) {
  const [draft, setDraft] = useState(null);
  const [text, setText] = useState("");
  const [openId, setOpenId] = useState("");
  // The frames a press or a drag would take right now.
  const [over, setOverKeys] = useState(NO_KEYS);
  const setOver = useCallback((keys) => setOverKeys((was) => (was.join() === keys.join() ? was : keys)), []);
  const threads = useMemo(() => (pins?.threads || NO_THREADS).filter((th) => th.pin.board), [pins?.threads]);
  const open = threads.find((th) => th.id === openId) || null;

  const placed = useCallback(
    () => frames.filter((f) => positions?.[f.key]).map((f) => ({ key: f.key, kind: f.kind, title: f.title, rect: rectOf(f, positions[f.key]) })),
    [frames, positions, rectOf],
  );

  const close = useCallback(() => {
    setDraft(null);
    setText("");
    setOpenId("");
  }, []);

  const press = useCallback(
    (hit) => {
      setOpenId("");
      setDraft((was) => {
        const next = aim(was, hit, { typed: Boolean(text.trim()) });
        return next === was ? was : { ...next, id: was?.id || newThreadId() };
      });
    },
    [text],
  );

  /** A comment on frames already chosen, pinned at the first one's corner. */
  const startOn = useCallback(
    (keys) => {
      const on = placed().filter((f) => keys.includes(f.key));
      if (!on.length) return;
      const { rect } = on[0];
      setText("");
      setOpenId("");
      setDraft({ id: newThreadId(), keys: on.map((f) => f.key), part: null, spot: { x: rect.x + rect.w, y: rect.y, w: 0, h: 0 } });
    },
    [placed],
  );

  const ringed = useMemo(
    () => new Set([...(draft?.keys || []), ...(open ? open.pin.board.frames.map((f) => f.id) : []), ...over]),
    [draft, open, over],
  );

  return { threads, open, draft, setDraft, text, setText, setOpenId, setOver, placed, close, press, startOn, ringed };
}

/** The sheet the Comment tool lays over the desk. */
export function CommentSheet({ desk, view, comments }) {
  const sheet = useRef(null);
  const [drag, setDrag] = useState(null);
  const { press, setOver } = comments;
  useEffect(() => () => setOver(NO_KEYS), [setOver]);

  const local = (at) => {
    const box = desk.current.getBoundingClientRect();
    return { x: at.x - box.left, y: at.y - box.top };
  };

  const under = (from, to) =>
    isArea(from, to)
      ? framesIn(desk.current, { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), right: Math.max(from.x, to.x), bottom: Math.max(from.y, to.y) })
      : [frameUnder(desk.current, sheet.current, to)].filter(Boolean);

  const drop = (from, to) => {
    const area = isArea(from, to);
    const left = Math.min(from.x, to.x);
    const top = Math.min(from.y, to.y);
    const at = area ? { x: left, y: top } : to;
    const z = view.get().z;
    const world = toWorld(view.get(), local(at));
    const spot = { ...world, w: area ? Math.abs(to.x - from.x) / z : 0, h: area ? Math.abs(to.y - from.y) / z : 0 };
    const hit = under(from, to);
    const report = hit.length === 1 ? hit[0].querySelector("[data-pin-artifact]") : null;
    press({ spot, keys: hit.map((el) => el.dataset.deskFrame), part: report ? partAt(report, sheet.current, from, to) : null });
  };

  const size = drag && isArea(drag.from, drag.to);
  return (
    <div
      ref={sheet}
      data-comment-sheet=""
      aria-hidden="true"
      className="absolute inset-0 z-20 cursor-crosshair touch-none select-none"
      onPointerDown={(e) => {
        // A second finger is a pinch, which the desk takes.
        if (e.button !== 0 || !e.isPrimary) {
          setDrag(null);
          return;
        }
        const at = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDrag({ from: at, to: at });
      }}
      onPointerMove={(e) => {
        const at = { x: e.clientX, y: e.clientY };
        if (drag) setDrag({ from: drag.from, to: at });
        if (drag || e.pointerType === "mouse") setOver(under(drag?.from || at, at).map((el) => el.dataset.deskFrame));
      }}
      onPointerLeave={() => setOver(NO_KEYS)}
      onPointerUp={(e) => {
        if (!drag) return;
        setDrag(null);
        setOver(NO_KEYS);
        drop(drag.from, { x: e.clientX, y: e.clientY });
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {size && (
        <div
          className="pointer-events-none absolute rounded-sm border-2 border-dashed border-primary bg-primary/10"
          style={{
            left: Math.min(local(drag.from).x, local(drag.to).x),
            top: Math.min(local(drag.from).y, local(drag.to).y),
            width: Math.abs(drag.to.x - drag.from.x),
            height: Math.abs(drag.to.y - drag.from.y),
          }}
        />
      )}
    </div>
  );
}

const across = (x) => `calc(var(--desk-z) * ${x}px)`;

/** The marks on the desk, and the card that is open from one. Drawn inside
 *  the desk's world, above its frames and the sheet. `onSent` hears where a
 *  comment was left, so what it asks for can be put there; `reveal` pans the
 *  desk by so many screen pixels. */
export function DeskThreads({ desk, view, comments, positions, pins, floor = 0, reveal, onSent }) {
  const { t } = useLingui();
  const { threads, open, draft, setDraft, text, setText, setOpenId, placed, close } = comments;
  const card = useRef(null);
  const spot = open ? boardSpot(open.pin.board, positions) : draft?.spot || null;
  const key = open?.id || draft?.id || "";
  const on = open
    ? open.pin.board.frames.map((f) => ({ key: f.id, title: f.title }))
    : (draft?.keys || []).map((k) => placed().find((f) => f.key === k)).filter(Boolean);
  const label = useBoardLabel(on);

  // Which side of the spot has room is settled as the card opens, then the
  // desk moves just enough to show all of it.
  const [left, setLeft] = useState(false);
  const x = spot ? spot.x + spot.w : 0;
  useLayoutEffect(() => {
    const el = desk.current;
    if (!key || !el) return undefined;
    const v = view.get();
    setLeft(x * v.z + v.x + CARD_GAP + CARD_PX > el.clientWidth - EDGE_PX);
    const frame = requestAnimationFrame(() => {
      if (!card.current) return;
      const box = el.getBoundingClientRect();
      const r = card.current.getBoundingClientRect();
      const dx = r.left < box.left + EDGE_PX ? box.left + EDGE_PX - r.left : Math.min(0, box.right - EDGE_PX - r.right);
      const bottom = box.bottom - floor;
      const dy = r.top < box.top + EDGE_PX ? box.top + EDGE_PX - r.top : Math.min(0, bottom - r.bottom);
      if (dx || dy) reveal(dx, dy);
    });
    return () => cancelAnimationFrame(frame);
    // Where it opened, not every change to what is in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, spot?.x, spot?.y]);

  const send = () => {
    const body = text.trim();
    if (!body || pins.disabled) return;
    if (open) pins.onSend(body, open.pin);
    else if (draft.part?.artifact_id) pins.onSend(body, { thread_id: draft.id, ...draft.part });
    else pins.onSend(body, { thread_id: draft.id, label, board: boardAddress({ spot: draft.spot, keys: draft.keys, placed: placed() }) });
    trackEvent(AnalyticsEvent.ArtifactCommentSent, { reply: Boolean(open), [AnalyticsParam.Screen]: "canvas" });
    if (open) {
      setText("");
      return;
    }
    const { id, part } = draft;
    const sent = { keys: draft.keys, spot: draft.spot };
    close();
    // Left open on its own thread, where the answer will be.
    if (!part?.artifact_id) setOpenId(id);
    onSent?.(sent);
  };
  const resolve = () => {
    pins.onResolve(open.pin);
    trackEvent(AnalyticsEvent.ArtifactCommentResolved, { messages: open.messages.length, [AnalyticsParam.Screen]: "canvas" });
    close();
  };

  const marks = threads.map((th, i) => ({ id: th.id, n: i + 1, label: th.pin.label, waiting: th.waiting, at: boardSpot(th.pin.board, positions) }));
  if (draft) marks.push({ id: draft.id, n: marks.length + 1, label, at: draft.spot });

  return (
    <div
      className="absolute z-[25]"
      style={{ left: "calc(var(--desk-x) * 1px)", top: "calc(var(--desk-y) * 1px)" }}
      // The desk pans from a press on anything that is not a frame.
      onPointerDown={(e) => e.stopPropagation()}
    >
      {spot?.w > 0 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm border-2 border-dashed border-primary bg-primary/5"
          style={{ left: across(spot.x), top: across(spot.y), width: across(spot.w), height: across(spot.h) }}
        />
      )}
      {marks.map((m) => (
        <PinMark
          key={m.id}
          n={m.n}
          label={m.label}
          open={m.id === key}
          waiting={m.waiting}
          onClick={() => {
            if (m.id === draft?.id) return;
            const again = m.id === open?.id;
            close();
            if (!again) setOpenId(m.id);
          }}
          style={{ left: across(m.at.x), top: across(m.at.y) }}
        />
      ))}
      {key && (
        <PinCard
          key={key}
          cardRef={card}
          still
          label={label}
          heading={open && on.length ? <p className="line-clamp-2 text-xs font-medium">{label}</p> : <FrameChips frames={on} onDrop={(k) => setDraft(dropFrame(draft, k))} />}
          // The part's own name where it has one; the words under the press
          // still travel with it.
          quote={open ? "" : draft.part?.label || draft.part?.quote}
          thread={open}
          text={text}
          onText={setText}
          onSend={send}
          onResolve={resolve}
          onClose={close}
          disabled={pins.disabled}
          placeholder={on.length > 1 ? t`What should Duct do with these?` : on.length ? t`What should Duct do with this?` : t`What should go here?`}
          style={{
            left: left ? `calc(var(--desk-z) * ${spot.x}px - ${CARD_PX + CARD_GAP}px)` : `calc(var(--desk-z) * ${x}px + ${CARD_GAP}px)`,
            top: `calc(var(--desk-z) * ${spot.y}px + 8px)`,
            width: `min(${CARD_PX}px, calc(100cqw - ${2 * EDGE_PX}px))`,
          }}
        />
      )}
    </div>
  );
}

/** What a comment is on, in words: one frame's name, two, or "and 2 more". */
function useBoardLabel(on) {
  const { t } = useLingui();
  const [first, second] = on.map((f) => f.title);
  const more = on.length - 1;
  if (on.length === 0) return t`an empty spot`;
  if (on.length === 1) return first;
  return on.length === 2 ? t`${first} and ${second}` : t`${first} and ${more} more`;
}

/** The frames a comment being written is on, each of several removable. */
function FrameChips({ frames, onDrop }) {
  const { t } = useLingui();
  if (frames.length === 0) {
    return <p className="text-xs text-muted-foreground"><Trans>On an empty spot</Trans></p>;
  }
  return (
    <div className="space-y-1.5">
      <ul className="flex flex-wrap gap-1">
        {frames.map((f) => {
          const title = f.title;
          return (
            <li key={f.key} className={cn("flex max-w-full items-center gap-0.5 rounded-full bg-muted py-0.5 text-xs font-medium", frames.length > 1 ? "pl-2.5 pr-0.5" : "px-2.5")}>
              <span className="truncate">{title}</span>
              {frames.length > 1 && (
                <button
                  type="button"
                  onClick={() => onDrop(f.key)}
                  aria-label={t`Leave out ${title}`}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {frames.length === 1 && (
        <p className="text-xs text-muted-foreground"><Trans>Click another frame to add it</Trans></p>
      )}
    </div>
  );
}
