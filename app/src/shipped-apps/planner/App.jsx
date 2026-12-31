// Planner: what goes out this week, and what to write next.
//
// It holds nothing of its own: on opening it asks its host for the project's
// content plans and where each post stands (read_plans), which Duct works out
// from the plan and the posts, so opening the app costs nothing and no AI is
// used. It writes nothing either. A post is drafted, a plan revised or a new
// one made by Duct: a button types the request for her to send, beside the
// app on its own page and on Canvas anywhere else. When Duct has done it the
// plans are read again (useProjectChange). A drafted post, and the page that
// plans from her own work, are opened by the host (open_duct).
//
// This file asks, keeps the plan last read and picks the one screen to draw;
// the rules and the words are in plan.jsx, the plan's screen in Week.jsx, what
// its folds open in Folds.jsx, their shared parts in parts.jsx, every other
// state in States.jsx.
//
// Drawn with no host (a card's look inside on the Apps page, a public share
// link) every call is refused, and the app shows its cover.

import { useCallback, useEffect, useState } from "react";
import { callTool, useProjectChange } from "duct/host";
import { CODE, DO, OPEN, STATUS, VIEW, draftRequest, localDay, localZone, newPlanRequest, refitRequest, refusalOf, reviseRequest, screenOf } from "./plan";
import { Cover, Failed, NoPlan, Reading, TurnedOff } from "./States";
import Week from "./Week";

// One column the widest screen fits in, and the container every part sizes itself by.
const ROOT = "@container flex w-full max-w-6xl flex-col gap-3 px-4 pt-2 pb-6";

/** The plans, with one picked or the one Duct opens on. A picked plan that is gone falls back to that one. */
function readPlans(day, plan) {
  const ask = { today: day, tz: localZone() };
  if (!plan) return callTool("read_plans", ask);
  return callTool("read_plans", { ...ask, plan }).catch((error) => {
    if (refusalOf(error).code === CODE.notFound) return callTool("read_plans", ask);
    throw error;
  });
}

/**
 * The last read and how it ended: `{ loading, result, refusal, kept, read }`.
 * Asked by hand and not with the kit's useTool, because which screen to draw
 * depends on the refusal's code. `kept` is the last plan that landed, so
 * picking another leaves it on screen until that one arrives.
 */
function usePlans(day) {
  const [ask, setAsk] = useState({ plan: "", n: 0 });
  const [state, setState] = useState({ loading: true, result: null, refusal: null, kept: null });
  useEffect(() => {
    let live = true;
    setState((was) => ({ ...was, loading: true, result: null, refusal: null }));
    readPlans(day, ask.plan).then(
      (result) => live && setState((was) => ({ loading: false, result: result || {}, refusal: null, kept: result?.status === STATUS.plan ? result : was.kept })),
      (error) => live && setState((was) => ({ ...was, loading: false, result: null, refusal: refusalOf(error) })),
    );
    return () => {
      live = false;
    };
  }, [day, ask]);
  const read = useCallback((plan = "") => setAsk((was) => ({ plan, n: was.n + 1 })), []);
  useProjectChange(() => setAsk((was) => ({ ...was, n: was.n + 1 })));
  return { ...state, read };
}

export default function App({ data }) {
  // The day the app was opened on: left open past midnight, it stays that day's.
  const [day] = useState(() => localDay());
  const { loading, result, refusal, kept, read } = usePlans(day);
  const [channel, setChannel] = useState("");
  // The button whose press opened nothing, `{ at, page }`, or null when the last one did.
  const [refused, setRefused] = useState(null);

  const screen = screenOf({ loading, result, refusal, kept });
  const plan = screen.answer?.plan;

  const typeOnCanvas = async (at, request) => {
    setRefused(null);
    if (!request) return;
    try {
      await callTool("ask_duct", { text: request });
    } catch {
      setRefused({ at, page: false });
    }
  };
  // The host builds the address from these two and nothing else.
  const openPage = async (at, page) => {
    setRefused(null);
    try {
      await callTool("open_duct", page);
    } catch {
      setRefused({ at, page: true });
    }
  };
  const pick = (id) => {
    setRefused(null);
    setChannel("");
    read(id);
  };
  const fromWork = () => openPage("from", { kind: OPEN.fromWork });
  const on = {
    pick,
    fromWork,
    channel: setChannel,
    revise: () => typeOnCanvas("bar", reviseRequest(plan)),
    fresh: (at) => typeOnCanvas(at, newPlanRequest(screen.answer.new_plan_from)),
    act: (row, at) => {
      if (row.act === DO.open) openPage(at, { kind: OPEN.post, post: row.post });
      else typeOnCanvas(at, row.act === DO.draft ? draftRequest(row) : refitRequest(row));
    },
  };

  if (screen.view === VIEW.cover) return <main className={ROOT}><Cover title={data.title} verdict={data.verdict} /></main>;
  return (
    <main className={ROOT} aria-busy={loading}>
      {screen.notice && <p role="status" className="rounded-lg bg-muted px-4 py-3 text-sm">{screen.notice}</p>}
      {screen.view === VIEW.reading && <Reading />}
      {screen.view === VIEW.plan && <Week key={plan.id} answer={screen.answer} channel={channel} refused={refused} canRevise={Boolean(reviseRequest(plan))} on={on} />}
      {screen.view === VIEW.noPlan && <NoPlan answer={screen.answer} refused={refused} onPlan={() => typeOnCanvas("plan", newPlanRequest(screen.answer.day))} onFromWork={fromWork} />}
      {screen.view === VIEW.turnedOff && <TurnedOff onRetry={() => read()} />}
      {screen.view === VIEW.failed && <Failed refusal={screen.refusal} onRetry={() => read()} />}
    </main>
  );
}
