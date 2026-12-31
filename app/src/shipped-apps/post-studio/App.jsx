// Post studio: what is waiting for her yes, and what went out.
//
// It holds nothing of its own: on opening it asks its host for the project's
// posts (read_posts) and leads with the draft that has waited longest.
// Reading costs nothing and uses no AI.
//
// Of the three answers she can give, the app can do only the smaller two,
// each on her press alone: skip a draft with a reason (skip_draft), and take
// a scheduled post back to a draft (take_back). A yes is never the app's to
// give: publish_post asks the page that holds this frame to open Duct's own
// publish dialog, and the app hears whether something was scheduled, posted,
// or nothing. Words are changed on Canvas, which the host opens (open_duct),
// and a new post is a request typed for Duct, for her to send (ask_duct):
// beside the app on its own page, on Canvas anywhere else.
//
// Beside the app she can ask Duct for a change, and the posts are then read
// again (useProjectChange). A draft Duct changed says so, with Undo
// (restore_words); the one it is working on says that, with Stop
// (useDuctWork, stop_duct).
//
// This file asks, keeps what was read and does what a press asks for. The
// rules and words are in posts.jsx, the lead in Lead.jsx, the lists in
// Lists.jsx, every other state in States.jsx, shared parts in parts.jsx.
//
// With no host (a card's look inside, a share link) every call is refused,
// and the app shows its cover.

import { useCallback, useEffect, useRef, useState } from "react";
import { callTool, useDuctWork, useProjectChange } from "duct/host";
import { Check } from "lucide-react";
import { ACT, CODE, FIRST_POST_REQUEST, OPEN, OUTCOME, UNDONE, VIEW, WENT, isWhole, localDay, localZone, narrow, newPostRequest, postsScreen, publishedLine, refusalOf, refusedPress, screenOf, skippedLine, takenLine, without } from "./posts";
import { Cover, Failed, NoPosts, Reading, TurnedOff } from "./States";
import Lead from "./Lead";
import Lists, { TopBar } from "./Lists";
import { ICON, Press, TITLE, WRAPS } from "./parts";

// One column the widest screen fits in, and the container every part sizes itself by.
const ROOT = "@container/app flex w-full max-w-6xl flex-col gap-3 px-4 pt-2 pb-6";

// After an answer the next draft is read from its top: a no-op where the page around the app scrolls.
const toTop = () => window.scrollTo(0, 0);

const EVERYTHING = { channel: "", went: WENT.latest };
const keyOf = ({ channel, went }) => `${channel} ${went}`;

/**
 * The posts, and how the last reading ended:
 * `{ loading, refusal, shown, asked, look, again, forget }`.
 *
 * `look(what)` shows a channel, or everything that went out: what was read
 * already with no asking, and a channel picked out here when every list came
 * whole. `again()` reads once more after the posts changed, and drops what
 * was read before. Each resolves to what was read, or null. Meanwhile `shown`
 * is the best there is, so a chip answers at once.
 */
function usePosts() {
  const [asked, setAsked] = useState(EVERYTHING);
  const [state, setState] = useState({ loading: true, refusal: null, answers: {}, latest: null });
  const now = useRef({ asked: EVERYTHING, turn: 0 });

  const read = useCallback(async (what, fresh) => {
    const turn = ++now.current.turn;
    now.current.asked = what;
    setAsked(what);
    setState((was) => ({ ...was, loading: true, refusal: null }));
    try {
      const answer = (await callTool("read_posts", { today: localDay(), tz: localZone(), channel: what.channel || null, went_out: what.went })) || {};
      if (turn !== now.current.turn) return null;
      setState((was) => ({ loading: false, refusal: null, latest: answer, answers: { ...(fresh ? {} : was.answers), [keyOf(what)]: answer } }));
      return answer;
    } catch (error) {
      if (turn === now.current.turn) setState((was) => ({ ...was, loading: false, refusal: refusalOf(error) }));
      return null;
    }
  }, []);
  useEffect(() => {
    read(EVERYTHING, true);
  }, [read]);

  const everything = state.answers[keyOf(EVERYTHING)];
  const look = (what) => {
    if (!state.answers[keyOf(what)] && !(everything && isWhole(everything))) return read(what, false);
    // Any reading still on its way was for something else.
    now.current = { asked: what, turn: now.current.turn + 1 };
    setAsked(what);
    setState((was) => ({ ...was, loading: false, refusal: null }));
    return null;
  };
  const again = useCallback(() => read(now.current.asked, true), [read]);
  // Duct finished a job in the chat beside the app: the posts may not be what is shown.
  useProjectChange(again);
  /** Takes one post off every list: it was answered, and the next reading will say the same. */
  const forget = (post) => setState((was) => ({ ...was, latest: was.latest && without(was.latest, post), answers: Object.fromEntries(Object.entries(was.answers).map(([key, answer]) => [key, without(answer, post)])) }));

  const shown = state.answers[keyOf(asked)] || (everything && narrow(everything, asked.channel)) || state.latest;
  return { loading: state.loading, refusal: state.refusal, shown, asked, look, again, forget };
}

/** The posts themselves: the counts, what the last press did, the lead and the lists. */
function Posts({ screen, notice, loading, asked, said, busy, refused, on, held }) {
  return (
    <>
      <TopBar screen={screen} refused={refused} onChannel={on.channel} onNew={on.fresh} />
      {said && <p role="status" className={`flex items-start gap-2 pb-1 text-sm ${WRAPS}`}><Check className={`${ICON} mt-0.5 text-success`} aria-hidden="true" /><span className={WRAPS}>{said}</span></p>}
      {notice && <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 rounded-lg bg-muted px-4 py-1 text-sm"><p className="py-2">{notice}</p><Press variant="outline" onClick={on.again}>Try again</Press></div>}
      {/* A new post leads from its first slide, with its words folded. */}
      {screen.lead ? (
        <Lead key={screen.lead.post} lead={screen.lead} busy={busy === screen.lead.post} held={held === screen.lead.post} refused={refused} on={{ publish: () => on.publish(screen.lead.post), change: () => on.change(screen.lead.post), skip: (reason) => on.skip(screen.lead.post, reason), undo: () => on.undo(screen.lead.post, screen.lead.edit), stop: on.stop }} />
      ) : (
        <h1 className={`pt-5 pb-2 ${TITLE}`}>{screen.clear}</h1>
      )}
      <Lists key={asked.channel} screen={screen} busy={busy} refused={refused} wentAll={asked.went === WENT.all} wentWaiting={asked.went === WENT.all && loading} on={on} />
    </>
  );
}

export default function App({ data }) {
  const posts = usePosts();
  const { again, look, asked, forget } = posts;
  // The post she picked to read, and the one she scheduled a moment ago.
  const [lead, setLead] = useState("");
  const [just, setJust] = useState("");
  const [said, setSaid] = useState("");
  // The post whose answer is on its way: its buttons wait, so one press is one answer.
  const [busy, setBusy] = useState("");
  // The button whose press did nothing, `{ at, line }`, or null when the last one did something.
  const [refused, setRefused] = useState(null);

  const view = screenOf(posts);
  const work = useDuctWork();
  // A draft Duct just changed leads, from its top; not one changed before she opened the app.
  const seen = useRef();
  useEffect(() => {
    if (!view.answer) return;
    const draft = (view.answer.waiting || []).find((one) => one.changed);
    const edit = draft?.changed.edit || "";
    if (seen.current !== undefined && edit && edit !== seen.current) {
      setLead(draft.post);
      toTop();
    }
    seen.current = edit;
  }, [view.answer]);

  /** One press. Resolves to the answer, or null when it was refused, said where it was pressed. */
  const press = async (act, at, ask) => {
    setRefused(null);
    setSaid("");
    try {
      return (await ask()) || {};
    } catch (error) {
      const refusal = refusalOf(error);
      // The publish dialog may still be open: read when she is back in the app.
      if (act === ACT.publish && refusal.code === CODE.timeout) {
        window.addEventListener("focus", again, { once: true });
        return null;
      }
      const { line, again: stale } = refusedPress(act, refusal);
      // Said at the top when the post it was pressed on is about to leave the lists.
      if (line) setRefused({ at: stale ? "top" : at, line });
      if (stale) await again();
      return null;
    }
  };
  const answerFor = async (act, post, ask) => {
    setBusy(post);
    const answer = await press(act, post, ask);
    setBusy("");
    return answer;
  };

  const typeOnCanvas = (at, request) => request && press(ACT.canvas, at, () => callTool("ask_duct", { text: request }));
  // The host builds the address from the kind and the post's reference, and nothing else.
  const openPage = (at, kind, post) => press(kind === OPEN.planner ? ACT.planner : ACT.page, at, () => callTool("open_duct", post ? { kind, post } : { kind }));

  const on = {
    again,
    fresh: (channel) => typeOnCanvas("top", newPostRequest(channel)),
    open: (post) => openPage("page", OPEN.post, post),
    change: (post) => openPage(post, OPEN.toChange, post),
    channel: (channel) => {
      setLead("");
      setSaid("");
      setRefused(null);
      look({ channel, went: WENT.latest });
    },
    lead: (post) => {
      setSaid("");
      setRefused(null);
      setLead(post);
    },
    went: () => look({ ...asked, went: WENT.all }),
    publish: async (post) => {
      const answer = await answerFor(ACT.publish, post, () => callTool("publish_post", { post }));
      if (!answer || (answer.outcome !== OUTCOME.scheduled && answer.outcome !== OUTCOME.posted)) return;
      const read = await again();
      setJust(answer.outcome === OUTCOME.scheduled ? post : "");
      setSaid(publishedLine(answer.outcome, read, post));
      toTop();
    },
    skip: async (post, reason) => {
      const { today } = view.answer;
      const answer = await answerFor(ACT.skip, post, () => callTool("skip_draft", { post, reason }));
      if (!answer) return;
      forget(post);
      setLead("");
      setSaid(skippedLine(answer, today));
      toTop();
      await again();
    },
    undo: async (post, edit) => {
      if (!(await answerFor(ACT.undo, post, () => callTool("restore_words", { post, edit })))) return;
      await again();
      setSaid(UNDONE);
    },
    stop: () => press(ACT.stop, "top", () => callTool("stop_duct")),
    take: async ({ post, title }) => {
      const answer = await answerFor(ACT.take, post, () => callTool("take_back", { post }));
      if (!answer) return;
      // It is a draft again and leads, though others have waited longer.
      setLead(post);
      setJust("");
      await again();
      setSaid(takenLine(title));
      toTop();
    },
  };

  if (view.view === VIEW.cover) return <main className={ROOT}><Cover title={data.title} verdict={data.verdict} /></main>;
  return (
    <main className={ROOT} aria-busy={posts.loading}>
      {view.view === VIEW.reading && <Reading />}
      {view.view === VIEW.posts && <Posts screen={postsScreen(view.answer, { lead, just })} notice={view.notice} loading={posts.loading} asked={asked} said={said} busy={busy} refused={refused} on={on} held={work.working ? work.post : ""} />}
      {view.view === VIEW.none && <NoPosts refused={refused} onFirst={() => typeOnCanvas("first", FIRST_POST_REQUEST)} onPlanner={() => openPage("planner", OPEN.planner)} />}
      {view.view === VIEW.turnedOff && <TurnedOff onRetry={again} />}
      {view.view === VIEW.failed && <Failed refusal={view.refusal} onRetry={again} />}
    </main>
  );
}
