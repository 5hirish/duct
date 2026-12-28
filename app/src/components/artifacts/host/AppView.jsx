"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLingui } from "@lingui/react/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { appCallPath, askDuctTool, capabilitiesOf, createAppCaller, createHostlessCaller, openDuctTool } from "@/lib/appHost";
import { buildApp } from "@/lib/appPage";
import { FAILURE } from "@/lib/artifactFormat";
import { authedRequest } from "@/lib/authFetch";
import { canvasHref } from "@/lib/canvasLinks";
import { AccessButton, AccessPrompt, useAppAccess } from "./AppAccess";
import PageView from "./PageView";

/**
 * Where an app's calls go: `(artifact, { name, arguments })` resolving to a
 * `CallToolResult`. Duct's API by default (`POST /api/user/apps/{id}/call`);
 * /preview provides a fake, so a scene can show an app that calls tools
 * with no backend (its `servers` names the person's, as Duct's answer does,
 * and its `local` stands in for the tools this host runs itself, so a scene's
 * "Draft this" shows what would be typed and does not leave the scene).
 */
export const AppHostContext = createContext(null);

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
 * Two tools are this host's own, never Duct's. `ask_duct` opens Canvas with
 * the app's request typed, and the person sends it or does not
 * (lib/canvasLinks.js); `open_duct` opens a page of Duct by its name.
 */
export default function AppView({ artifact, run, label, theme, onFailure }) {
  const { t } = useLingui();
  const router = useRouter();
  const injected = useContext(AppHostContext);
  const box = useRef(null);
  const access = useAppAccess(artifact, injected);
  const { askConsent } = access;
  const hosted = Boolean(injected || artifact.rowId);
  const onCall = useMemo(() => {
    if (!capabilitiesOf(artifact.manifest).tools.length) return undefined;
    const send = injected || (artifact.rowId ? askDuct : null);
    if (!send) return createHostlessCaller({ manifest: artifact.manifest });
    const local = {
      ask_duct: askDuctTool({ open: (ask) => router.push(canvasHref({ ask })) }),
      open_duct: openDuctTool({ open: (href) => router.push(href) }),
      ...injected?.local,
    };
    return createAppCaller({ manifest: artifact.manifest, send: (body) => send(artifact, body), local, askConsent });
  }, [artifact, injected, askConsent, router]);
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

  if (!built) return <Skeleton className="h-[40rem] w-full" aria-hidden />;
  return (
    <div ref={box} className="flex flex-col items-stretch gap-2">
      <div className="self-end empty:hidden">{hosted && <AccessButton access={access} />}</div>
      <AccessPrompt access={access} anchor={box} />
      <PageView page={built.page || ""} run={run} label={label} theme={theme} onFailure={onFailure} failed={Boolean(built.problem)} kind="app" onCall={onCall} />
    </div>
  );
}
