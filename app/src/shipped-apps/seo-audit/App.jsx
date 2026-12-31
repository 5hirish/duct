// SEO audit: what is wrong with her site, and what to fix first.
//
// It holds no result of its own: on opening it asks its host for today's
// check of the project's homepage (site_check), which Duct runs once a day
// for each site and keeps, so opening the app again costs nothing and no AI
// is used. For her own site it then asks for the last full audit stored in
// the project, in brief (audit_summary), and leads with that when there is
// one. They are two tools because she allows them apart: one opens a public
// page, the other reads a report her project holds. A full audit and every
// fix are asked of Duct: a button types the request for her to send, beside
// the app on its own page and on Canvas anywhere else. When Duct has done it
// the app reads again (useProjectChange).
//
// This file asks, keeps what was last answered and picks the one screen to
// draw. The rules and words are in audit.jsx, the two result screens in
// Check.jsx and Audited.jsx, shared parts in parts.jsx, the rest in States.jsx.
//
// With no host (a card's look inside, a share link) every call is refused,
// and the app shows its cover.

import { useCallback, useEffect, useId, useState } from "react";
import { callTool, useProjectChange } from "duct/host";
import { Button, Card, Input, Label } from "duct/ui";
import { STATUS, VIEW, againRequest, auditFixRequest, checkFixRequest, fullAuditRequest, localDay, refusalOf, screenOf, withAudit } from "./audit";
import Audited from "./Audited";
import Check from "./Check";
import { Blocked, Cover, Failed, NoSite, Reading, TurnedOff } from "./States";
import { NOTE, TARGET, WRAPS } from "./parts";

// One column the widest screen fits in, and the container every part sizes itself by.
const ROOT = "@container flex w-full max-w-6xl flex-col gap-3 px-4 pt-2 pb-6";

/**
 * The last thing asked and how it ended: `{ ask, loading, result, refusal,
 * kept, check }`. Asked by hand and not with the kit's useTool, because which
 * screen to draw depends on the refusal's code. `kept` is the last check that
 * landed, so a read that fails leaves it on screen. `check(url, again)` asks
 * anew: `again` reads the site now and is only ever sent from a press.
 */
function useCheck(day) {
  const [ask, setAsk] = useState({ url: "", again: false, n: 0 });
  const [state, setState] = useState({ loading: true, result: null, refusal: null, kept: null });
  useEffect(() => {
    let live = true;
    setState((was) => ({ ...was, loading: true, result: null, refusal: null }));
    callTool("site_check", { today: day, ...(ask.url ? { url: ask.url } : {}), ...(ask.again ? { again: true } : {}) }).then((result) => withAudit(result, () => callTool("audit_summary", {}))).then(
      (result) => live && setState((was) => ({ loading: false, result: result || {}, refusal: null, kept: result?.status === STATUS.checked ? { answer: result, url: ask.url } : was.kept })),
      (error) => live && setState((was) => ({ ...was, loading: false, result: null, refusal: refusalOf(error) })),
    );
    return () => {
      live = false;
    };
  }, [day, ask]);
  const check = useCallback((url = "", again = false) => setAsk((was) => ({ url, again, n: was.n + 1 })), []);
  // What is kept is read again, never the site: only her press does that.
  useProjectChange(() => setAsk((was) => ({ ...was, again: false, n: was.n + 1 })));
  return { ...state, ask, check };
}

/** The field for another site. Only a site the project names is checked, said before she types. */
function CompetitorForm({ typed, error, onType, onCheck, onClose }) {
  const id = useId();
  return (
    <Card size="sm">
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onCheck();
        }}
      >
        <Label htmlFor={id}>A competitor's website</Label>
        <div className="flex flex-col gap-2 @md:flex-row">
          <Input id={id} type="text" inputMode="url" autoComplete="off" placeholder="competitor.com" value={typed} onChange={(event) => onType(event.target.value)} className="h-auto min-h-11 min-w-0 text-base @md:flex-1" />
          <Button type="submit" variant="outline" className={TARGET}>Check this site</Button>
          <Button type="button" variant="ghost" className={TARGET} onClick={onClose}>Cancel</Button>
        </div>
        <p role={error ? "alert" : undefined} className={`${error ? "text-sm" : NOTE} ${WRAPS}`}>
          {error || "Duct checks your site and the competitors named in your project. Its homepage is what gets read."}
        </p>
      </form>
    </Card>
  );
}

export default function App({ data, host }) {
  // The day the app was opened on: left open past midnight, it stays that day's.
  const [day] = useState(() => localDay());
  const { ask, loading, result, refusal, kept, check } = useCheck(day);
  const [formOpen, setFormOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [empty, setEmpty] = useState(false);
  // The ask whose refusal she closed the field on: it is not said again.
  const [dismissed, setDismissed] = useState(-1);
  // Which button's request did not reach Canvas, or "" when the last one did.
  const [refusedAt, setRefusedAt] = useState("");

  const screen = screenOf({ loading, ask, result, refusal, kept });
  const answer = screen.answer;
  const site = answer?.site;

  const typeOnCanvas = async (at, request) => {
    setRefusedAt("");
    if (!request) return;
    try {
      await callTool("ask_duct", { text: request });
    } catch {
      setRefusedAt(at);
    }
  };
  const look = (url, again) => {
    setRefusedAt("");
    // A check that lands closes the field; one that is refused opens it again with why.
    setFormOpen(false);
    check(url, again);
  };
  const checkTyped = () => {
    const url = typed.trim();
    setEmpty(!url);
    if (url) look(url, false);
  };
  const openForm = () => {
    setEmpty(false);
    setFormOpen(true);
  };

  // The field comes back under an address that was refused, with what she typed still in it.
  const formError = dismissed === ask.n ? "" : screen.formError;
  const form = (formOpen || formError) && (
    <CompetitorForm
      typed={typed}
      error={empty ? "Type a competitor's website address." : formError}
      onType={setTyped}
      onCheck={checkTyped}
      onClose={() => {
        setFormOpen(false);
        setEmpty(false);
        setDismissed(ask.n);
      }}
    />
  );

  if (screen.view === VIEW.cover) return <main className={ROOT}><Cover title={data.title} verdict={data.verdict} /></main>;
  return (
    <main className={ROOT}>
      {screen.view === VIEW.reading && <Reading host={screen.host} />}
      {screen.view === VIEW.check && (
        <Check
          answer={answer} today={day} locale={host?.locale} notice={screen.notice} form={form} refusedAt={refusedAt}
          onAgain={() => look(site?.own === true ? "" : site?.host || ask.url, true)}
          onOther={openForm}
          onOwn={() => look("", false)}
          onFull={() => typeOnCanvas("full", fullAuditRequest(site))}
          onFix={(id) => typeOnCanvas(`check:${id}`, checkFixRequest(site, id))}
        />
      )}
      {screen.view === VIEW.audited && (
        <Audited
          answer={answer} locale={host?.locale} notice={screen.notice} form={form} refusedAt={refusedAt}
          onAgain={() => typeOnCanvas("again", againRequest(site, answer.audit))}
          onOther={openForm}
          onFix={(rank) => typeOnCanvas(`fix:${rank}`, auditFixRequest(site, answer.audit, rank))}
        />
      )}
      {screen.view === VIEW.noSite && <NoSite />}
      {screen.view === VIEW.blocked && (
        <Blocked
          host={screen.host} own={site?.own === true} refused={refusedAt === "full"}
          onFull={() => typeOnCanvas("full", fullAuditRequest(site))}
          onAgain={() => look(ask.url, true)}
          onOwn={() => look("", false)}
        />
      )}
      {screen.view === VIEW.turnedOff && <TurnedOff onRetry={() => look(ask.url, false)} />}
      {screen.view === VIEW.failed && <Failed refusal={screen.refusal} host={screen.host} onRetry={() => look(ask.url, false)} />}
    </main>
  );
}
