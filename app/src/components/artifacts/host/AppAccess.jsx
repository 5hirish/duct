"use client";

/**
 * What an app may use, asked and shown by the host: outside the frame, so an
 * app can neither raise the question nor answer it.
 *
 * `useAppAccess` keeps the person's answers (`/api/user/apps/{id}/grants`).
 * A tool on their own server waits for a yes, asked the first time the app
 * calls it and never again after a no; so does each thing an app changes at
 * once (`asksFirst` in lib/appHost.js: skipping a draft, taking a scheduled
 * post back). `AccessPrompt` is that question. `AccessButton` lists everything
 * the app uses with its reasons, a switch for each read and for each of
 * those, and says which changes ask every time. A request the app types into
 * Canvas (`ask_duct`) is listed there with no switch: nothing is sent until
 * the person sends it, so there is nothing to turn off. A page or a dialog of
 * Duct's it opens (`open_duct`, `publish_post`) has none either: each opens
 * on a press and nothing else. In /preview (an injected host) the answers
 * live in memory. On an app's own page the button is one of the top bar's
 * (`bar`, ui/app-bar.jsx): its words give way to a mark as the bar narrows,
 * and its list opens on the page's line of state, which the bar drops first.
 *
 * Duct writes the question, from the tool's own name on their server or from
 * its own words for the rest; the app writes only the reason under it, so it
 * cannot call a tool something it is not.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Brain, CircleStop, Database, Ellipsis, FolderOpen, Globe, History, KeyRound, MessageSquareText, PencilLine, Send, SkipForward, Undo2 } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { BAR_WORDS, BarAbout } from "@/components/ui/app-bar";
import EntityAvatar from "@/components/connections/EntityAvatar";
import { CONNECTOR_NAMES, LOGOS } from "@/components/connections/logos";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { ASK_TINT, AskHeading } from "@/components/workspace/AskCard";
import { accessOf, appGrantsPath, asksFirst, toolWords } from "@/lib/appHost";
import { authedRequest } from "@/lib/authFetch";
import { serverSite } from "@/lib/mcpServers";
import { cn } from "@/lib/utils";

export function useAppAccess(artifact, injected) {
  const access = useMemo(() => accessOf(artifact.manifest), [artifact.manifest]);
  // The rows the person says yes or no to: every read, and what the app changes at once.
  const answerable = useMemo(() => [...access.reads, ...access.changes.filter(asksFirst)], [access]);
  const remote = !injected && artifact.rowId && answerable.length > 0 ? artifact.rowId : "";
  const [allowed, setAllowed] = useState({});
  const [servers, setServers] = useState(injected?.servers || {});
  // Questions not answered yet, oldest first: an app may need two at once.
  const [asking, setAsking] = useState([]);
  const waiting = useRef(new Map());

  const keep = useCallback((answer) => {
    setAllowed(answer?.allowed || {});
    setServers(answer?.servers || {});
  }, []);
  useEffect(() => {
    if (!remote) return undefined;
    let live = true;
    authedRequest(appGrantsPath(remote)).then((answer) => live && keep(answer), () => {});
    return () => {
      live = false;
    };
  }, [remote, keep]);

  /** Keep a yes or a no; resolves to whether it was kept. */
  const set = useCallback(async (permission, yes) => {
    if (!remote) {
      setAllowed((all) => ({ ...all, [permission]: yes }));
      return true;
    }
    try {
      keep(await authedRequest(appGrantsPath(remote), { method: "PUT", body: { permission, allowed: yes } }));
      return true;
    } catch {
      return false;
    }
  }, [remote, keep]);

  const askConsent = useCallback((permission) => {
    // A question with no row has nothing to show, and the call would wait for an answer nobody can give.
    if (!answerable.some((row) => row.permission === permission)) return Promise.resolve(false);
    if (!waiting.current.has(permission)) {
      const question = {};
      question.promise = new Promise((resolve) => { question.resolve = resolve; });
      waiting.current.set(permission, question);
      setAsking((all) => [...all, permission]);
    }
    return waiting.current.get(permission).promise;
  }, [answerable]);
  const answer = useCallback(async (permission, yes) => {
    const kept = await set(permission, yes);
    waiting.current.get(permission)?.resolve(yes && kept);
    waiting.current.delete(permission);
    setAsking((all) => all.filter((each) => each !== permission));
  }, [set]);

  return { ...access, allowed, servers, set, askConsent, answer, asking: answerable.find((row) => row.permission === asking[0]) || null };
}

const ICONS = { project: FolderOpen, memory: Brain, web: Globe, changes: PencilLine, ask: MessageSquareText, open: ArrowUpRight, publish: Send, skip: SkipForward, unschedule: Undo2, restore: History, stop: CircleStop, storage: Database };

/** The tool's own mark, at the size of the chat's card. */
function Mark({ row, servers }) {
  const { i18n } = useLingui();
  if (row.code === "mcp") return <EntityAvatar url={serverSite(servers[row.server]?.url)} name={servers[row.server]?.name || row.server} />;
  const connector = Object.keys(CONNECTOR_NAMES).find((id) => i18n._(CONNECTOR_NAMES[id]) === row.sources?.[0]);
  const Icon = ICONS[row.code] || Database;
  return (
    <span className="conn-entity-avatar [&_svg]:size-3.5" aria-hidden="true">
      {LOGOS[connector] || <Icon />}
    </span>
  );
}

function useRowName(servers) {
  const { t, i18n } = useLingui();
  return (row) => {
    if (row.code === "mcp") {
      const words = toolWords(row.tool);
      const what = words.charAt(0).toUpperCase() + words.slice(1);
      const server = servers[row.server]?.name || row.server;
      return t`${what} in ${server}`;
    }
    if (row.code === "data") {
      const named = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(row.sources || []);
      return named ? t`${named} data` : t`Your connected data`;
    }
    if (row.code === "project") return t`Your project’s details`;
    if (row.code === "memory") return t`What Duct remembers`;
    if (row.code === "web") return t`The web`;
    if (row.code === "storage") return t`What you save in it`;
    if (row.code === "ask") return t`A request typed into the chat`;
    if (row.code === "open") return t`A page it opens in Duct`;
    if (row.code === "publish") return t`Duct’s publish dialog`;
    if (row.code === "stop") return t`Stopping Duct`;
    if (row.code === "skip") return t`Skipping a draft`;
    if (row.code === "unschedule") return t`Taking a scheduled post back`;
    if (row.code === "restore") return t`Putting a draft’s words back`;
    return t`Changes it suggests`;
  };
}

/** The question itself, in Duct's words: what an app changes at once is named, a tool on the person's own server by its name there. */
function useQuestion(servers) {
  const { t } = useLingui();
  return (row) => {
    if (row.code === "skip") return t`Let this app skip a draft for you?`;
    if (row.code === "unschedule") return t`Let this app take a scheduled post back to a draft?`;
    if (row.code === "restore") return t`Let this app put a draft’s words back as they were before Duct changed them?`;
    const what = toolWords(row.tool);
    const server = servers[row.server]?.name || row.server;
    return t`Let this app read ${what} in ${server}?`;
  };
}

/** The question, floating at the bottom of the window under the app that asks. */
export function AccessPrompt({ access, anchor }) {
  const { asking, servers, answer } = access;
  const questionOf = useQuestion(servers);
  const [place, setPlace] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(false);
    if (!asking || !anchor.current) {
      setPlace(null);
      return;
    }
    // The middle of the part of the app that is on screen.
    const box = anchor.current.getBoundingClientRect();
    const centre = (Math.max(box.left, 0) + Math.min(box.right, window.innerWidth)) / 2;
    // A dialog lets nothing outside it be pressed, so there it goes inside.
    setPlace({ into: anchor.current.closest('[role="dialog"]') || document.body, centre });
  }, [asking, anchor]);
  if (!asking || !place) return null;

  const question = questionOf(asking);
  const respond = (yes) => {
    setBusy(true);
    answer(asking.permission, yes);
  };
  return createPortal(
    <div className="pointer-events-none fixed inset-x-4 bottom-6 z-50">
      <div
        role="alertdialog"
        aria-label={question}
        className="pointer-events-auto relative left-(--at) w-full max-w-sm -translate-x-1/2 overflow-hidden rounded-xl bg-popover shadow-lg"
        style={{ "--at": `clamp(min(12rem, 50%), ${place.centre - 16}px, max(100% - 12rem, 50%))` }}
      >
        <div className={cn("space-y-3 rounded-xl border p-4", ASK_TINT)}>
          <AskHeading mark={<Mark row={asking} servers={servers} />} reason={asking.reason}>
            {question}
          </AskHeading>
          <div className="flex flex-wrap gap-2 pl-7.5">
            <Button size="sm" className="pointer-coarse:h-11" disabled={busy} onClick={() => respond(true)}><Trans>Allow</Trans></Button>
            <Button size="sm" variant="secondary" className="pointer-coarse:h-11" disabled={busy} onClick={() => respond(false)}><Trans>Don’t allow</Trans></Button>
          </div>
        </div>
      </div>
    </div>,
    place.into,
  );
}

function AccessRow({ row, access, name, children }) {
  return (
    <li className="flex min-h-11 items-center gap-2.5 py-1.5">
      <Mark row={row} servers={access.servers} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium break-words">{name}</span>
        {row.reason && <span className="block text-xs text-pretty text-muted-foreground">{row.reason}</span>}
      </span>
      {children}
    </li>
  );
}

/**
 * Everything the app uses, and the switch for each thing the person can turn on or off.
 *
 * `bar`: drawn in the top bar. There it is shown for an app that uses nothing
 * too, because its list is also where the page's line of state goes when the
 * bar has no room for it.
 */
export function AccessButton({ access, bar = false }) {
  const { reads, changes, allowed, set } = access;
  const nameOf = useRowName(access.servers);
  // What asks first is off until they say yes; what Duct reads for the project is on until they say no.
  const switchFor = (row) => {
    const on = asksFirst(row) ? allowed[row.permission] === true : allowed[row.permission] !== false;
    return <Switch checked={on} onCheckedChange={(yes) => set(row.permission, yes)} aria-label={nameOf(row)} />;
  };
  const nothing = !reads.length && !changes.length;
  if (nothing && !bar) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        {bar ? (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11 pointer-coarse:min-w-11">
            {/* A key while there is room for three marks, three dots on a phone, where it stands for "the rest". */}
            <KeyRound aria-hidden="true" className="@max-md:hidden @3xl:hidden" />
            <Ellipsis aria-hidden="true" className="@md:hidden" />
            <span className={BAR_WORDS}><Trans>Access</Trans></span>
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="pointer-coarse:h-11"><Trans>Access</Trans></Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-96 max-w-[calc(100vw-2rem)] gap-4 p-4">
        {bar && <BarAbout className="text-sm text-muted-foreground" />}
        <p className="text-sm font-semibold"><Trans>What this app can use</Trans></p>
        {nothing && <p className="text-sm text-muted-foreground"><Trans>Nothing of yours. It shows only what it was made with.</Trans></p>}
        {reads.length > 0 && (
          <section>
            <h3 className="text-xs text-muted-foreground"><Trans>Reads</Trans></h3>
            <ul>
              {reads.map((row) => <AccessRow key={row.permission} row={row} access={access} name={nameOf(row)}>{switchFor(row)}</AccessRow>)}
            </ul>
          </section>
        )}
        {changes.length > 0 && (
          <section>
            <h3 className="text-xs text-muted-foreground"><Trans>Changes</Trans></h3>
            <ul>
              {changes.map((row) => (
                <AccessRow key={row.permission} row={row} access={access} name={nameOf(row)}>
                  {(!asksFirst(row) || allowed[row.permission] === undefined) && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {asksFirst(row) ? <Trans>Asks first</Trans> : row.code === "storage" ? <Trans>Stays in Duct</Trans> : row.code === "ask" ? <Trans>You send it</Trans> : row.code === "open" || row.code === "publish" ? <Trans>When you press</Trans> : <Trans>Asks every time</Trans>}
                    </span>
                  )}
                  {asksFirst(row) && switchFor(row)}
                </AccessRow>
              ))}
            </ul>
          </section>
        )}
        {reads.some((row) => row.code === "mcp") && (
          <p className="text-xs text-pretty text-muted-foreground"><Trans>Only you see what it reads from your own tools.</Trans></p>
        )}
      </PopoverContent>
    </Popover>
  );
}
