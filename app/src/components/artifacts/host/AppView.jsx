"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useLingui } from "@lingui/react/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { appCallPath, askDuctTool, capabilitiesOf, createAppCaller, createHostlessCaller, openDuctTool, pressInside, publishPostTool, stopDuctTool } from "@/lib/appHost";
import { buildApp } from "@/lib/appPage";
import { listApps } from "@/lib/appsApi";
import { FAILURE } from "@/lib/artifactFormat";
import { authedRequest } from "@/lib/authFetch";
import { canvasHref } from "@/lib/canvasLinks";
import { getBestSlot, getPost } from "@/lib/contentApi";
import { useSlotLine } from "@/components/content/useSlotLine";
import { BarActions, useAppBar } from "@/components/ui/app-bar";
import { cn } from "@/lib/utils";
import { AccessButton, AccessPrompt, useAppAccess } from "./AppAccess";
import PageView from "./PageView";

// Fetched when an app first asks for it: this view also draws public share links and every other report.
const PublishModal = dynamic(() => import("@/components/content/PublishModal"), { ssr: false });

/**
 * Where an app's calls go: `(artifact, { name, arguments })` resolving to a
 * `CallToolResult`. Duct's API by default (`POST /api/user/apps/{id}/call`);
 * /preview provides a fake, so a scene can show an app that calls tools
 * with no backend (its `servers` names the person's, as Duct's answer does,
 * and its `local` stands in for the tools this host runs itself, so a scene's
 * "Draft this" shows what would be typed and does not leave the scene; its
 * `publish` holds the calls the publish dialog makes, `{ getPost, getBestSlot,
 * api }`, so a scene opens Duct's real dialog over a scheduler that is not there).
 */
export const AppHostContext = createContext(null);

/**
 * The page an app is on, when that page has Duct's chat beside it (#981, an
 * app's own page): `{ ask(text), changed, working, stop() }`.
 *
 * `ask` takes the request `ask_duct` hands over and types it into that chat,
 * in place of opening Canvas; the person reads it and sends it, or does not.
 * It is given the text and returns nothing, so no code of an app's reaches
 * the chat or learns what was said there. `changed` counts the jobs Duct
 * finished in that chat: the app is told the project changed and reads again.
 * `working` is `{ on, post }`: whether Duct is working there now and the post
 * it has open, which the app is told so that one thing can say so (`OwnBlock`).
 * `stop()` is what `stop_duct` runs: it stops that turn and resolves to
 * whether there was one. Null everywhere else, and an app then behaves as before.
 */
export const AppPageContext = createContext(null);

/**
 * Duct's own publish dialog, opened for an app (`publish_post`) as the drafts
 * queue opens it: on the hour the account's posts did best, with the reason.
 *
 * It is drawn by this page, beside the app's frame and never in it, so no
 * code of the app's can press anything in it or read what is typed there.
 * @returns `openDialog({ post, slot })`, which resolves when the person closes
 *   it to the post as published, or to null; and `dialog`, to draw.
 */
function usePublishDialog(api) {
  const slotLine = useSlotLine();
  const [asked, setAsked] = useState(null); // { post, slot, close }
  const updated = useRef(null);
  const openDialog = useCallback(({ post, slot }) => new Promise((resolve) => {
    updated.current = null;
    setAsked({ post, slot, close: resolve });
  }), []);
  const dialog = asked && (
    <PublishModal
      open
      post={asked.post}
      suggestedAt={asked.slot?.at}
      suggestion={asked.slot ? slotLine(asked.slot, asked.post.platforms?.[0] || "") : ""}
      // It is published before the dialog closes: what happened is kept until the person is done reading.
      onPublished={(post) => { updated.current = post; }}
      onClose={() => { setAsked(null); asked.close(updated.current); }}
      {...(api ? { api } : {})}
    />
  );
  return { openDialog, dialog };
}

const askDuct = (artifact, body) => authedRequest(appCallPath(artifact.rowId), { method: "POST", body });

/**
 * An app the agent built (`app.kind: "react"`), drawn whole. Its source is
 * built here into one page, which `PageView` draws in OwnBlock's sandbox at
 * the height it reports and sends the run. A build that fails is shown as
 * any page that fails is: the run's verdict and one line, never a blank box.
 *
 * An app that declares tools (`capabilities` on its manifest) gets a caller
 * (lib/appHost.js) for its `tools/call` requests and an Access
 * button above it (AppAccess.jsx) for what it uses. One stored before apps
 * could call anything gets neither, and every call it makes is refused.
 *
 * One that declares tools and is drawn with no row to call for (a card's look
 * inside on the Apps page, a public share link) has no host: it gets the
 * caller that refuses every call with `no_host`, so it can draw its resting
 * state, and no Access button, because there is nothing there to turn off.
 *
 * Four tools are this host's own, never Duct's. `ask_duct` types the app's
 * request into the chat beside it on the app's own page (`AppPageContext`),
 * and anywhere else opens Canvas with it typed (lib/canvasLinks.js); either
 * way the person sends it or does not. `stop_duct` stops Duct's turn in that
 * chat, and does nothing where there is none. `open_duct` opens a page of Duct by its name;
 * `publish_post` opens Duct's publish dialog over the app (`usePublishDialog`).
 *
 * `fill`: the holder has a height to give (the app's own page), and the app's
 * frame takes all of it (`PageView`). The Access button then goes to the top
 * bar, which is that page's header (ui/app-bar.jsx); with no bar it stays
 * above the frame.
 */
export default function AppView({ artifact, run, label, theme, onFailure, fill = false }) {
  const { t } = useLingui();
  const router = useRouter();
  const injected = useContext(AppHostContext);
  const page = useContext(AppPageContext);
  // Read through a ref: the chat's state changes on every keystroke of a
  // request, and a new caller would not reload the frame but need not be made.
  const typeBeside = useRef(null);
  typeBeside.current = page?.ask || null;
  const stopBeside = useRef(null);
  stopBeside.current = page?.stop || null;
  const box = useRef(null);
  const access = useAppAccess(artifact, injected);
  const { askConsent } = access;
  const { openDialog, dialog } = usePublishDialog(injected?.publish?.api);
  const hosted = Boolean(injected || artifact.rowId);
  const bar = useAppBar();
  const inBar = fill && Boolean(bar);
  const onCall = useMemo(() => {
    if (!capabilitiesOf(artifact.manifest).tools.length) return undefined;
    const send = injected || (artifact.rowId ? askDuct : null);
    if (!send) return createHostlessCaller({ manifest: artifact.manifest });
    // A press counts only when it was made in this app's frame, not on the page around it.
    const activation = pressInside(() => box.current);
    const local = {
      ask_duct: askDuctTool({
        open: (ask) => (typeBeside.current ? typeBeside.current(ask) : router.push(canvasHref({ ask }))),
        activation,
      }),
      stop_duct: stopDuctTool({ stop: () => stopBeside.current?.(), activation }),
      open_duct: openDuctTool({ open: (href) => router.push(href), listApps: () => listApps(artifact.projectId), activation }),
      publish_post: publishPostTool({
        projectId: artifact.projectId,
        loadPost: injected?.publish?.getPost || getPost,
        loadSlot: injected?.publish?.getBestSlot || getBestSlot,
        openDialog,
        activation,
      }),
      ...injected?.local,
    };
    return createAppCaller({ manifest: artifact.manifest, send: (body) => send(artifact, body), local, askConsent, activation });
  }, [artifact, injected, askConsent, openDialog, router]);
  // The kit's blocks hold these few words; the reader's language reaches
  // the frame through the page (`host.strings`).
  // `{n}` stays a placeholder: the block puts the row count there.
  const strings = useMemo(() => {
    const n = "{n}";
    return { showAll: t`Show all ${n}`, showFewer: t`Show fewer`, sortBy: t`Sort by`, total: t`Total`, caveats: t`What this can't tell you`, renderingDiagram: t`Rendering diagram…` };
  }, [t]);
  const [built, setBuilt] = useState(null);
  useEffect(() => {
    let live = true;
    setBuilt(null);
    buildApp(artifact, strings)
      .then((result) => live && setBuilt(result))
      .catch((err) => live && setBuilt({ problem: String(err?.message || err).slice(0, 200) }));
    return () => {
      live = false;
    };
  }, [artifact, strings]);
  useEffect(() => {
    if (built?.problem) onFailure?.(FAILURE.block, built.problem);
  }, [built, onFailure]);

  if (!built) return <Skeleton className={cn("w-full", fill ? "min-h-0 flex-1" : "h-[40rem]")} aria-hidden />;
  return (
    <div ref={box} className={cn("flex flex-col items-stretch gap-2", fill && "min-h-0 flex-1")}>
      {inBar ? <BarActions first>{hosted && <AccessButton access={access} bar />}</BarActions> : <div className="self-end empty:hidden">{hosted && <AccessButton access={access} />}</div>}
      <AccessPrompt access={access} anchor={box} />
      <PageView page={built.page || ""} run={run} label={label} theme={theme} onFailure={onFailure} failed={Boolean(built.problem)} kind="app" onCall={onCall} fill={fill} changed={page?.changed || 0} working={page?.working || null} />
      {dialog}
    </div>
  );
}
