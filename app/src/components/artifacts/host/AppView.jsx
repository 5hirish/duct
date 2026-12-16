"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { appCallPath, appGrantsPath, capabilitiesOf, createAppCaller, personalServers, usesOf } from "@/lib/appHost";
import { FAILURE, checkBundle } from "@/lib/artifactFormat";
import { authedRequest } from "@/lib/authFetch";
import { FRAME_KIT } from "@/lib/frameKit.gen";
import { appStyles } from "@/lib/frameStyles";
import { appBuildKey, appFolder, compileApp, createAppBuildCache, documentFor, kitSources } from "@/lib/reactApp";
import PageView from "./PageView";

// The theme an app's own Tailwind classes compile against, from the kit's
// files on this origin, read once per page load and checked by its hash.
let tailwind = null;
function kitTailwind() {
  tailwind ||= fetch(FRAME_KIT.tailwind.path, { integrity: FRAME_KIT.tailwind.integrity }).then((r) => {
    if (!r.ok) throw new Error(`the kit's theme did not load (${r.status})`);
    return r.json();
  });
  tailwind.catch(() => (tailwind = null));
  return tailwind;
}

const compiledApps = createAppBuildCache();

/**
 * Build an app's page from its source (lib/reactApp.js): the compiler and
 * Tailwind's load with the first app drawn, never with the screen. Results are
 * cached by content hash so switching tabs or opening focused view is instant.
 */
function buildApp({ manifest, app, schema }, strings) {
  const origin = window.location.origin;
  const key = appBuildKey({ manifest, app, schema, strings, origin });
  return compiledApps.get(key, async () => {
    const [{ transform }, { compile }, theme] = await Promise.all([import("sucrase"), import("tailwindcss"), kitTailwind()]);
    const { modules, problems } = compileApp(app, transform);
    if (problems.length) return { problem: problems[0] };
    const css = await appStyles(Object.values(app.files || {}), { compile, tailwind: theme });
    const page = documentFor({ modules, entry: app.entry, kit: { origin }, css, title: manifest.title, strings });
    const broken = checkBundle(manifest, appFolder({ manifest, app, schema, page }), { allow: kitSources(origin) });
    return broken.length ? { problem: broken[0] } : { page };
  });
}

/**
 * Where an app's calls go: `(artifact, { name, arguments })` resolving to a
 * `CallToolResult`. Duct's API by default (`POST /api/user/apps/{id}/call`);
 * /preview provides a fake, so a scene can show an app that calls tools
 * with no backend.
 */
export const AppHostContext = createContext(null);

const askDuct = (artifact, body) => authedRequest(appCallPath(artifact.rowId), { method: "POST", body });

/** "Uses: Google Ads data, project memory and the web", from the manifest. */
function UsesLine({ manifest }) {
  const { t, i18n } = useLingui();
  const uses = usesOf(manifest);
  if (!uses.length) return null;
  const join = (items) => new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(items);
  const words = uses.map(({ code, names }) => {
    const named = join(names);
    if (code === "data") return names.length ? t`${named} data` : t`your connected data`;
    if (code === "project") return t`your project's details`;
    if (code === "memory") return t`project memory`;
    if (code === "web") return t`the web`;
    if (code === "mcp") return t`${named} (a tool you connected)`;
    if (code === "storage") return t`data it saves`;
    return t`changes it proposes for your approval`;
  });
  const list = join(words);
  return <p className="text-sm text-muted-foreground">{t`Uses: ${list}`}</p>;
}

/**
 * The person's own MCP servers this app may use: which they allowed, the
 * prompt for one it asks for, and Stop. Drawn by the host beside the frame,
 * so an app can neither raise nor answer it; a yes is the person's alone,
 * for this app, kept by Duct (`/api/user/apps/{id}/grants`) and revocable.
 * In /preview (an injected host) the grants live in memory.
 */
function useGrants(artifact, injected) {
  const servers = useMemo(() => personalServers(artifact.manifest), [artifact.manifest]);
  const remote = !injected && artifact.rowId && servers.length > 0;
  const [allowed, setAllowed] = useState([]);
  const [asking, setAsking] = useState(null);
  const waiting = useRef(new Map());
  useEffect(() => {
    if (!remote) return undefined;
    let live = true;
    authedRequest(appGrantsPath(artifact.rowId)).then((r) => live && setAllowed(r?.servers || []), () => {});
    return () => {
      live = false;
    };
  }, [remote, artifact.rowId]);
  const askConsent = useCallback((server) => {
    if (!waiting.current.has(server)) {
      waiting.current.set(server, new Promise((resolve) => setAsking({ server, resolve })));
    }
    return waiting.current.get(server);
  }, []);
  const answer = useCallback(async (yes) => {
    const { server, resolve } = asking || {};
    if (!server) return;
    let ok = false;
    if (yes) {
      try {
        const r = remote ? await authedRequest(appGrantsPath(artifact.rowId), { method: "POST", body: { server } }) : { servers: [...allowed, server] };
        setAllowed(r?.servers || []);
        ok = true;
      } catch {
        ok = false;
      }
    }
    waiting.current.delete(server);
    setAsking(null);
    resolve(ok);
  }, [asking, remote, artifact.rowId, allowed]);
  const stop = useCallback(async (server) => {
    const r = remote ? await authedRequest(appGrantsPath(artifact.rowId, server), { method: "DELETE" }).catch(() => null) : { servers: allowed.filter((s) => s !== server) };
    if (r) setAllowed(r.servers || []);
  }, [remote, artifact.rowId, allowed]);
  return { servers, allowed, asking: asking?.server || null, askConsent: servers.length ? askConsent : undefined, answer, stop };
}

function GrantsBar({ grants }) {
  const { t } = useLingui();
  const { asking, allowed, answer, stop } = grants;
  if (asking) {
    const server = asking;
    return (
      <Card variant="quiet" role="alertdialog" aria-label={t`Let this app use ${server}?`} className="gap-3">
        <p className="text-base font-medium"><Trans>This app asks to use your {server} connection.</Trans></p>
        <p className="text-sm text-muted-foreground">
          <Trans>It reads with your own access, only the read-only tools Duct trusts. What it reads stays with you: other members of this project never see it.</Trans>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button className="h-11" onClick={() => answer(true)}><Trans>Allow</Trans></Button>
          <Button variant="outline" className="h-11" onClick={() => answer(false)}><Trans>Not now</Trans></Button>
        </div>
      </Card>
    );
  }
  if (!allowed.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      {allowed.map((server) => (
        <span key={server} className="inline-flex items-center gap-1">
          <Trans>Uses your {server} connection.</Trans>
          <Button variant="link" className="h-11 px-1" onClick={() => stop(server)} aria-label={t`Stop this app using your ${server} connection`}>
            <Trans>Stop</Trans>
          </Button>
        </span>
      ))}
    </div>
  );
}

/**
 * An app the agent built (`app.kind: "react"`), drawn whole. Its source is
 * built here into one page, which `PageView` draws in OwnBlock's sandbox at
 * the height it reports and sends the run. A build that fails is shown as
 * any page that fails is: the run's verdict and one line, never a blank box.
 *
 * An app that declares tools (`capabilities` on its manifest) gets a caller
 * (lib/appHost.js) for its `tools/call` requests and a line above it saying
 * what it uses. One stored before apps could call anything, or drawn with no
 * row to call for, gets neither, and every call it makes is refused.
 */
export default function AppView({ artifact, run, label, theme, onFailure }) {
  const { t } = useLingui();
  const injected = useContext(AppHostContext);
  const grants = useGrants(artifact, injected);
  const { askConsent } = grants;
  const onCall = useMemo(() => {
    if (!capabilitiesOf(artifact.manifest).tools.length) return undefined;
    const send = injected || (artifact.rowId ? askDuct : null);
    return send ? createAppCaller({ manifest: artifact.manifest, send: (body) => send(artifact, body), askConsent }) : undefined;
  }, [artifact, injected, askConsent]);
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
    <div className="flex flex-col gap-2">
      <UsesLine manifest={artifact.manifest} />
      <GrantsBar grants={grants} />
      <PageView page={built.page || ""} run={run} label={label} theme={theme} onFailure={onFailure} failed={Boolean(built.problem)} kind="app" onCall={onCall} />
    </div>
  );
}
