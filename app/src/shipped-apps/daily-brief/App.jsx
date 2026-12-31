// Daily brief: what is worth posting today, one idea at a time.
//
// The first app that ships with Duct. It holds no ideas of its own: each
// morning it asks its host for the day's (the tool it declares as
// post_ideas), which Duct works out from the week's work and keeps for the
// day, so opening the app again costs nothing. A day with nothing new says
// so. This file asks, keeps the person's place and picks the one screen to
// draw; the rules are in brief.jsx, the idea in Idea.jsx, every other state
// in States.jsx.
//
// Drawn with no host (a card's look inside on the Apps page, a public share
// link) every call is refused, and the app shows its cover: its name and
// what it is for, with no error words.

import { useCallback, useEffect, useState } from "react";
import { callTool, useProjectChange, useStored } from "duct/host";
import { VIEW, draftRequest, localDay, passedKey, passedOf, sourcesOf, viewOf, windowWords } from "./brief";
import Idea from "./Idea";
import { Cover, Done, Empty, Failed, Loading, NoKey, Quiet, TurnedOff } from "./States";

// One column a line of prose fits in; the frame may be far wider.
const COLUMN = "flex w-full max-w-2xl flex-col gap-6 px-4 py-6";

/**
 * Today's answer: `{ loading, brief, refusal, retry }`. Asked by hand and
 * not with the kit's useTool, because which state to draw depends on the
 * refusal's code, and useTool keeps only its sentence.
 */
function useBrief(day) {
  const [state, setState] = useState({ loading: true, brief: null, refusal: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ loading: true, brief: null, refusal: null });
    callTool("post_ideas", { today: day }).then(
      (brief) => live && setState({ loading: false, brief: brief || {}, refusal: null }),
      (error) => live && setState({ loading: false, brief: null, refusal: { code: error?.code || "failed", message: error?.message || "" } }),
    );
    return () => {
      live = false;
    };
  }, [day, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Duct finished a job in the chat beside the app: the day's answer is asked for again, and a kept one costs nothing.
  useProjectChange(retry);
  return { ...state, retry };
}

export default function App({ data, host }) {
  // The day the app was opened on: left open past midnight, it stays that day's.
  const [day] = useState(() => localDay());
  const { loading, brief, refusal, retry } = useBrief(day);
  const [stored, setStored, kept] = useStored(passedKey(day), []);
  const passed = passedOf(stored);
  // Why the last "Draft this" did not open Canvas, or "" when it did.
  const [draftRefused, setDraftRefused] = useState("");

  // The place is read before an idea is shown, so the first is never drawn
  // for a moment in front of the one the person had reached.
  const waiting = loading || (!refusal && !kept.loaded);
  const { view, idea, index, total } = viewOf({ loading: waiting, refusal, brief, passed });

  const pass = () => {
    setDraftRefused("");
    setStored([...passed, idea.id]);
  };
  const again = () => setStored([]);
  const draft = async () => {
    setDraftRefused("");
    try {
      await callTool("ask_duct", { text: draftRequest(idea) });
    } catch (error) {
      setDraftRefused(error?.code || "failed");
    }
  };

  if (view === VIEW.cover) return <main className={COLUMN}><Cover title={data.title} verdict={data.verdict} /></main>;
  return (
    <main className={COLUMN}>
      {view === VIEW.loading && <Loading />}
      {view === VIEW.idea && <Idea key={idea.id} idea={idea} index={index} total={total} onDraft={draft} onPass={pass} draftRefused={draftRefused} />}
      {view === VIEW.done && <Done total={total} onAgain={again} />}
      {view === VIEW.quiet && <Quiet sources={sourcesOf(brief)} read={windowWords(brief?.window, host?.locale)} />}
      {view === VIEW.empty && <Empty sources={sourcesOf(brief)} />}
      {view === VIEW.noKey && <NoKey onRetry={retry} />}
      {view === VIEW.turnedOff && <TurnedOff onRetry={retry} />}
      {view === VIEW.failed && <Failed refusal={refusal} onRetry={retry} />}
    </main>
  );
}
