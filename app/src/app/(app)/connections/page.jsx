"use client";

import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg, plural } from "@lingui/core/macro";
import {
  bindProjectConnector,
  claimConnectorGrant,
  claimGitHubGrant,
  deleteServerConnector,
  getGitHubApp,
  hasAuthToken,
  listProjectConnectors,
  listServerConnectors,
  MCP_CONNECTOR,
  unbindProjectConnector,
  updateConnectorSettings,
} from "../../../lib/connectorsApi";
import {
  consumeConnectorReturn,
  hasConnectorReturn,
  markConnectorConnected,
  startConnectorOAuth,
} from "../../../lib/connectorAuth";
import { trackEvent, AnalyticsEvent } from "../../../lib/analytics";
import { connectVendorKey, disconnectVendorKey, getVendorKeyStatus, listPublishers, VENDOR, VENDOR_HOME } from "../../../lib/contentApi";
import { Send } from "lucide-react";
import { getActiveProject } from "../../../lib/projects";
import { reportToolboxCount } from "../../../lib/toolboxCount";
import { MCP_GUIDE_URL } from "../../../lib/mcpServers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Page, PageHeader } from "@/components/ui/page";
import { Spinner } from "@/components/ui/spinner";
import ConnectorBrowser, { NO_FILTERS } from "../../../components/connections/ConnectorBrowser";
import { folderTiles } from "../../../components/connections/FolderTiles";
import { skillTiles } from "../../../components/connections/SkillTiles";
import ToolboxHero from "../../../components/connections/ToolboxHero";
import { useFolderGrants } from "../../../hooks/useFolderGrants";
import ManualConnectorCard from "../../../components/connections/ManualConnectorCard";
import { McpPhase, useMcpConnectors } from "../../../components/connections/McpConnectors";
import FirstSourceCelebration from "../../../components/connections/FirstSourceCelebration";
import OAuthConnectorCard from "../../../components/connections/OAuthConnectorCard";
import VendorKeyConnectorCard, { KEY_REJECTED } from "../../../components/connections/VendorKeyConnectorCard";
import { DEFAULT_VALUE } from "../../../components/connections/ProjectAccountSelect";
import { LOGOS, connectorLabel } from "../../../components/connections/logos";
import {
  Category,
  ConnectionStatus,
  NATIVE_CATEGORY,
  NATIVE_KEYWORDS,
  Origin,
  connectedSummary,
} from "../../../lib/connectorCatalog";
import { DUCT_PUBLISHER } from "../../../lib/connectorSource";

// The connectors whose credentials come from a Google sign-in; the rest are
// pasted keys, stored one row per account.
const OAUTH_TYPES = new Set(["google_ads", "gsc", "ga4", "gtm"]);

// What a new project should connect first, and what each one lets Duct answer.
// Search and analytics before ads before revenue: the order most sites can
// actually say yes to on day one.
const STARTERS = [
  { type: "gsc", benefit: msg`Which searches bring people in, and which ones stopped.` },
  { type: "ga4", benefit: msg`Where visitors come from and what they do next.` },
  { type: "google_ads", benefit: msg`What each campaign costs and what it brings back.` },
  { type: "stripe", benefit: msg`The revenue every other number should answer to.` },
];
const STARTER_IDS = STARTERS.map((s) => s.type);
const STARTER_BENEFIT = Object.fromEntries(STARTERS.map((s) => [s.type, s.benefit]));

const SKILL_TILES = skillTiles();

/**
 * A Google sign-in started from a conversation comes home here (the only
 * place the browser and the shell's deep link both reach), and goes straight
 * back. It used to draw the whole Toolbox, and start its dozen reads, for the
 * seconds the claim took: the person saw settings they never asked for, and
 * the claim waited behind those reads. Now the page claims, flags the
 * connector for the card that asked, and returns; the Toolbox is drawn only
 * when the claim fails, with the reason.
 */
export default function ConnectionsPage() {
  // null until the address has been read in an effect (the first render
  // must match the server's): then a hand-off, or the Toolbox.
  const [handoff, setHandoff] = useState(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const connector = query.get("connector") || "";
    const code = query.get("auth_code") || "";
    const google = OAUTH_TYPES.has(connector);
    setHandoff(google && code && hasAuthToken() && hasConnectorReturn() ? { connector, code } : false);
  }, []);
  if (handoff === null) return null;
  if (handoff && !failed) {
    return <ReturnHome {...handoff} onFail={setFailed} />;
  }
  return <Toolbox initialError={failed} />;
}

// A grant's code is single-use, and React runs a mount effect twice in
// development: two claims raced, the loser's 404 said "That connection didn't
// finish" over a connection the winner had saved (2026-12-14). One claim per
// code, shared by whoever asks.
const claims = new Map();
function claimOnce(code) {
  if (!claims.has(code)) claims.set(code, claimConnectorGrant(code));
  return claims.get(code);
}

function ReturnHome({ connector, code, onFail }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const label = connectorLabel(i18n, connector);
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
    let alive = true;
    claimOnce(code)
      .then((row) => {
        if (!alive) return;
        const provider = row?.connector_type || connector;
        trackEvent(AnalyticsEvent.ConnectorConnected, { provider });
        const back = consumeConnectorReturn();
        markConnectorConnected(provider);
        router.replace(back || "/connections");
      })
      .catch((err) => {
        if (!alive) return;
        consumeConnectorReturn();
        onFail(
          err?.status === 401
            ? t`Google approved the connection, but you're not signed in to Duct here, so it wasn't saved. Sign in, then connect again.`
            : t`That connection didn't finish. The link lasts two minutes and works only for the account that started it. Please connect again.`,
        );
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex h-full min-h-60 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
      <Spinner className="size-4" />
      <Trans>Saving {label}, then back to your chat…</Trans>
    </div>
  );
}

function Toolbox({ initialError = "" }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const notSignedInHere = t`Google approved the connection, but you're not signed in to Duct here, so it wasn't saved. Sign in, then connect again.`;
  // What the person is typing into the MCC field; null follows the stored value.
  const [mccDraft, setMccDraft] = useState(null);
  const [signedIn, setSignedIn] = useState(false);
  // What the page has heard back, so it draws once with the answer rather
  // than over empty state it then corrects (ConnectorBrowser's `loading`).
  // Signed in or not is read from storage after mount, so it starts unknown.
  const [authKnown, setAuthKnown] = useState(false);
  const [rowsLoaded, setRowsLoaded] = useState(false);
  const [connectError, setConnectError] = useState(initialError);
  const [connectNotice, setConnectNotice] = useState("");
  // Whether this server connects GitHub in one click. null until asked, and
  // for a signed-out visitor, who gets the token form the card always had.
  const [githubApp, setGithubApp] = useState(null);
  const [serverRows, setServerRows] = useState({}); // connector_type -> first stored row
  const [serverRowsAll, setServerRowsAll] = useState({}); // connector_type -> [rows]

  // The project is already chosen in the header — this page inherits it rather
  // than asking again, which is what the old "Project mappings" tab did.
  const [project, setProject] = useState(null);
  const [bindings, setBindings] = useState({}); // connector_type -> binding row
  const [mappingBusy, setMappingBusy] = useState("");
  // The catalogue's search and category. Held here so a link can open the
  // Toolbox on one category.
  const [filters, setFilters] = useState(NO_FILTERS);
  // Folders this computer has granted (issue #603): tiles among the person's
  // own sources, and the hero's Add a folder. Desktop app only.
  const folders = useFolderGrants();
  // `?category=publishing` opens the catalogue on one shelf: the Content
  // Studio links here to connect a scheduler.
  useEffect(() => {
    const category = new URLSearchParams(window.location.search).get("category");
    if (category && Object.values(Category).includes(category)) setFilters((f) => ({ ...f, category }));
  }, []);
  // Vendors Content Studio works through, on the owner's own key: the
  // schedulers it publishes through (GET /content/publishers) and Apify for
  // TikTok research. Their keys are the project owner's, so both are read
  // per project.
  const [publishers, setPublishers] = useState([]);
  const [apify, setApify] = useState(null);
  // The project the vendor tiles above were read for; null before any read.
  const [vendorsFor, setVendorsFor] = useState(null);
  // Only the newest read may answer: a project switch mid-read must not land
  // the old project's tiles over the new one's.
  const vendorSeq = useRef(0);

  async function refreshServerRows() {
    if (!hasAuthToken()) return;
    try {
      const rows = await listServerConnectors();
      const byType = {};
      const byTypeAll = {};
      for (const row of rows) {
        if (!byType[row.connector_type]) byType[row.connector_type] = row;
        (byTypeAll[row.connector_type] ||= []).push(row);
      }
      setServerRows(byType);
      setServerRowsAll(byTypeAll);
    } catch {
      /* offline — the cards show what was last read */
    }
    setRowsLoaded(true);
  }

  async function removeServerRowById(rowId) {
    try {
      await deleteServerConnector(rowId);
      await refreshServerRows();
    } catch {
      /* best-effort */
    }
  }

  // A Google connector's grant, home from Google: the browser directly, the
  // desktop shell through its deep link. Claimed with this session — the
  // backend honours it only for the account whose link started the connect —
  // and stored there, never here. The card turns green from the row the claim
  // wrote, so a connection is never one this tab alone believes in.
  async function adoptConnectorGrant(connectorType, code) {
    try {
      const row = await claimOnce(code);
      await refreshServerRows();
      const provider = row?.connector_type || connectorType;
      // Activation. Only here, after the server took it: a claim that failed
      // is not a connection, and a disconnect is not an activation either.
      trackEvent(AnalyticsEvent.ConnectorConnected, { provider });
      await returnToRequester(provider, Promise.resolve());
    } catch (err) {
      setConnectError(
        err?.status === 401
          ? notSignedInHere
          : t`That connection didn't finish. The link lasts two minutes and works only for the account that started it. Please connect again.`,
      );
    }
  }

  // A connect that started from a conversation ends back in it. Only after
  // the server row is written: the agent answers "connected" by re-reading
  // the database, so returning a beat early would have it report the source
  // as still missing.
  async function returnToRequester(connectorType, pending) {
    const back = consumeConnectorReturn();
    if (!back) return;
    try {
      await pending;
    } catch {
      /* the card keeps its manual "I've connected it" button for this case */
    }
    markConnectorConnected(connectorType);
    router.replace(back);
  }

  // GitHub App (backend/service/github/app.py). A single-use link names this
  // session's user, then the same navigation every OAuth card makes.
  function connectGitHub() {
    return startConnectorOAuth("github");
  }

  // GitHub came back with a grant. Claimed by this signed-in session, which is
  // the only way an App grant is ever saved: the backend honours the code for
  // the account whose link started the connect and for nobody else.
  async function adoptGitHubGrant(code) {
    setConnectNotice("");
    try {
      const { connectors = [], omitted = 0 } = await claimGitHubGrant(code);
      await refreshServerRows();
      const count = connectors.length;
      if (!count) {
        setConnectNotice(
          t`GitHub is connected, but it granted no repositories you can read. Open the GitHub card and choose repositories on GitHub.`,
        );
        return;
      }
      trackEvent(AnalyticsEvent.ConnectorConnected, { provider: "github" });
      const connected = plural(count, {
        one: "GitHub connected: # repository.",
        other: "GitHub connected: # repositories.",
      });
      const more = omitted
        ? " " +
          plural(omitted, {
            one: "# more was left out; choose specific repositories on GitHub to reach it.",
            other: "# more were left out; choose specific repositories on GitHub to reach them.",
          })
        : "";
      setConnectNotice(connected + more);
      await returnToRequester("github", Promise.resolve());
    } catch {
      setConnectError(
        t`That GitHub connection didn't finish. The link lasts two minutes and works only for the account that started it. Please connect again.`,
      );
    }
  }

  useEffect(() => {
    const authed = hasAuthToken();
    setSignedIn(authed);
    setAuthKnown(true);
    if (authed) refreshServerRows();

    // Every sign-in connect comes home here as /connections?connector=&auth_code=:
    // the browser straight from the callback, the desktop shell through the
    // relay page and its deep link. The code is a claim ticket, not a token.
    const query = new URLSearchParams(window.location.search);
    const connectorParam = query.get("connector") || "";
    const codeParam = query.get("auth_code") || "";
    if (connectorParam === "github" && codeParam) {
      window.history.replaceState(null, "", window.location.pathname);
      setConnectError("");
      if (authed) adoptGitHubGrant(codeParam);
      else setConnectError(t`Sign in to finish connecting GitHub.`);
    } else if (connectorParam === "github" && query.get("installed")) {
      // Back from GitHub's install or configure page without our state, so
      // the backend could not tell whose it was. This page can: start the
      // connect again, which GitHub now answers without asking.
      window.history.replaceState(null, "", window.location.pathname);
      if (authed) {
        setConnectNotice(t`GitHub app installed. Finishing the connection…`);
        connectGitHub().catch(() =>
          setConnectError(t`GitHub is installed, but finishing the connection failed. Open the GitHub card and connect again.`),
        );
      } else {
        setConnectError(t`Sign in to finish connecting GitHub.`);
      }
    } else if (connectorParam === MCP_CONNECTOR) {
      // An MCP server's sign-in. McpConnectors claims it, with its own route:
      // the Google claim would not recognise its code.
    } else if (connectorParam && codeParam) {
      // Single-use and two minutes, but there is no reason to leave it in the
      // address bar or in history either.
      window.history.replaceState(null, "", window.location.pathname);
      setConnectError("");
      if (authed) adoptConnectorGrant(connectorParam, codeParam);
      else setConnectError(notSignedInHere);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    getGitHubApp()
      .then((info) => alive && setGithubApp(info))
      .catch(() => {
        /* the token form still works */
      });
    return () => {
      alive = false;
    };
  }, [signedIn]);

  // Track the header's project picker, so switching projects re-reads the
  // mappings without a reload.
  useEffect(() => {
    const sync = () => setProject(getActiveProject());
    sync();
    window.addEventListener("duct:project-changed", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("duct:project-changed", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const projectId = project?.id || "";

  async function refreshVendors() {
    const mine = ++vendorSeq.current;
    if (!signedIn || !projectId) {
      setPublishers([]);
      setApify(null);
      setVendorsFor(projectId);
      return;
    }
    // Twice. First what is stored, a database read, so these tiles draw with
    // every other one. Then whether each key still works: a live call to each
    // vendor that can take up to 8 s, and only ever changes a tile's badge.
    // Asked once with the check, the tiles appeared seconds after the page.
    for (const check of [false, true]) {
      // Each on its own: one failing leaves the other's tiles in place.
      const [schedulers, research] = await Promise.all([
        listPublishers(projectId, { check }).catch(() => null),
        getVendorKeyStatus(VENDOR.APIFY, projectId, { check }).catch(() => null),
      ]);
      if (mine !== vendorSeq.current) return;
      if (schedulers) setPublishers(schedulers);
      // A failed check keeps the tile the stored read drew.
      if (research || !check) {
        setApify(research ? { ...research, id: VENDOR.APIFY, label: "Apify", dashboard_url: VENDOR_HOME[VENDOR.APIFY] } : null);
      }
      setVendorsFor(projectId);
    }
  }
  useEffect(() => {
    refreshVendors();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, projectId]);

  async function connectVendor(vendor, apiKey) {
    await connectVendorKey(vendor.id, apiKey);
    trackEvent(AnalyticsEvent.ConnectorConnected, { provider: vendor.id });
    await refreshVendors();
  }
  async function disconnectVendor(vendor) {
    try {
      await disconnectVendorKey(vendor.id);
    } catch (e) {
      setConnectError(e.message || t`That didn't disconnect. Try again.`);
    }
    await refreshVendors();
  }

  useEffect(() => {
    if (!signedIn || !projectId) {
      setBindings({});
      return;
    }
    let alive = true;
    listProjectConnectors(projectId)
      .then((rows) => {
        if (!alive) return;
        const byType = {};
        for (const row of rows) byType[row.connector_type] = row;
        setBindings(byType);
      })
      .catch(() => {
        /* mappings are an enhancement — the account default still resolves */
      });
    return () => {
      alive = false;
    };
  }, [signedIn, projectId]);

  // Choosing an entity implies a binding: someone picking a Search Console
  // property has decided which credential this project uses, even if they never
  // touched the account row. Creating it here is what lets the account picker
  // stay hidden until a user actually has more than one account.
  const changeEntity = useCallback(
    async (connectorType, credentialId, { entityId, entityName }) => {
      if (!projectId || !credentialId) return;
      setMappingBusy(connectorType);
      try {
        const row = await bindProjectConnector(projectId, connectorType, credentialId, {
          entityId,
          entityName,
        });
        setBindings((prev) => ({ ...prev, [connectorType]: row }));
      } catch {
        /* leave the previous choice showing rather than a half-applied one */
      } finally {
        setMappingBusy("");
      }
    },
    [projectId],
  );

  const changeMapping = useCallback(
    async (connectorType, value) => {
      if (!projectId) return;
      setMappingBusy(connectorType);
      try {
        if (value === DEFAULT_VALUE) {
          // No binding to remove is the normal case when the select was
          // already showing "Account default" — don't ask the API to 404.
          if (!bindings[connectorType]) return;
          await unbindProjectConnector(projectId, connectorType);
          setBindings((prev) => {
            const next = { ...prev };
            delete next[connectorType];
            return next;
          });
        } else {
          const kept = bindings[connectorType];
          const row = await bindProjectConnector(projectId, connectorType, value, {
            entityId: kept?.entity_id || "",
            entityName: kept?.entity_name || "",
          });
          setBindings((prev) => ({ ...prev, [connectorType]: row }));
        }
      } catch {
        /* leave the previous mapping showing rather than a half-applied one */
      } finally {
        setMappingBusy("");
      }
    },
    [projectId, bindings],
  );

  function mappingProps(type) {
    return {
      projectName: signedIn ? project?.name || "" : "",
      binding: bindings[type],
      onMappingChange: (value) => changeMapping(type, value),
      onEntityChange: (credentialId, choice) => changeEntity(type, credentialId, choice),
      mappingBusy: mappingBusy === type,
    };
  }

  // The manager (MCC) id lives on the stored Google Ads row beside the token,
  // so every device and every scheduled read uses the same one. The field
  // shows the stored value until someone types; a save merges it on the
  // server without touching the token.
  const gadsRow = serverRows.google_ads;
  const mccInput = mccDraft ?? (gadsRow?.settings?.login_customer_id || "");

  async function saveGadsManagerAccount(event) {
    event.preventDefault();
    if (!gadsRow) return;
    // Google Ads shows manager ids dashed and its API refuses them that way.
    const mcc = mccInput.replace(/-/g, "").trim();
    try {
      await updateConnectorSettings(gadsRow.id, { login_customer_id: mcc });
      await refreshServerRows();
      setMccDraft(null);
    } catch (err) {
      setConnectError(t`The manager account wasn't saved.` + (err?.message ? ` (${err.message})` : ""));
    }
  }

  // Disconnect forgets every stored account of the connector, not just the
  // first: picking a property stores a row per account, and one left behind
  // would keep the card green over a connection the user just removed.
  async function disconnect(connectorType) {
    try {
      await Promise.all((serverRowsAll[connectorType] || []).map((row) => deleteServerConnector(row.id)));
    } catch {
      /* the refresh below shows whatever is still stored */
    }
    if (connectorType === "google_ads") setMccDraft(null);
    await refreshServerRows();
  }

  // Connected means stored on the account. It used to also mean "this tab
  // holds a token", which is how a card read green in one tab and "Not
  // connected" in the next, and how a failed sync still turned it green.
  const gadsAuthorized = !!serverRows.google_ads;
  const ga4Authorized = !!serverRows.ga4;
  const gscAuthorized = !!serverRows.gsc;
  const gtmAuthorized = !!serverRows.gtm;

  // Authorized is not the same as fully permitted. Google's consent screen has
  // a tickbox per scope, so a connector can hold a valid token and still be
  // missing half of what it asked for — GA4 asks for analytics.edit alongside
  // readonly, GTM asks for three. Green there would claim access we do not
  // have, and the first sign of it would be a 403 mid-run.
  function scopeProps(type) {
    const row = serverRows[type] || {};
    return { scopes: row.scopes || [], scopeStatus: row.scope_status || "" };
  }

  // Stored is not the same as working, either: Google can refuse a sign-in
  // it issued (revoked, expired, or minted for another of Duct's clients), and
  // the server marks the row when a read meets that. A green "Connected"
  // over a sign-in every read fails on is the card lying.
  const needsReconnect = (type) => !!serverRows[type]?.needs_reconnect;

  function toneFor(authorized, type) {
    if (!authorized) return "off";
    if (needsReconnect(type)) return "partial";
    return serverRows[type]?.scope_status === "partial" ? "partial" : "on";
  }

  function connectionStatusFor(authorized, type) {
    if (!authorized) return t`Not connected`;
    // The tile's amber dot says something is wrong; these words say what.
    if (needsReconnect(type)) return t`Sign-in expired`;
    const missing = serverRows[type]?.missing_scopes?.length || 0;
    if (!missing) return t`Connected`;
    return plural(missing, {
      one: "# permission missing",
      other: "# permissions missing",
    });
  }

  const projectName = project?.name || t`this project`;

  // The MCP tiles report into the same two lines as every other connector.
  const showMcpMessage = useCallback(({ error = "", notice = "" }) => {
    setConnectError(error);
    setConnectNotice(notice);
  }, []);
  // The registry is asked only where its servers could answer the question:
  // none is connected yet, and none is Duct's, a vendor's preset or yours.
  const registryAsked = true;
  const mcp = useMcpConnectors({ signedIn, search: registryAsked ? filters.query : "", onMessage: showMcpMessage });

  // Every native connector, by type. A function per connector so the page can
  // place each one in the section its state puts it in, and hand the first-run
  // tiles `featured` without a second copy of any card.
  // Each native connector's name and line, once: its card shows them and the
  // catalogue searches them, in the reader's language.
  const copy = {
    google_ads: { title: t`Google Ads`, description: t`Spend, clicks, impressions, conversions and ROAS, per campaign.` },
    gsc: { title: t`Google Search Console`, description: t`Search queries, clicks, impressions and average position.` },
    ga4: { title: t`Google Analytics`, description: t`Traffic, sessions, engagement and conversions.` },
    gtm: { title: t`Google Tag Manager`, description: t`Tags, variables and container versions — staged, with rollback.` },
    meta_ads: { title: t`Meta Ads`, description: t`Facebook and Instagram spend, reach, conversions and CPA.` },
    stripe: { title: "Stripe", description: t`Settled revenue, subscriptions, refunds and payment outcomes.` },
    apple_ads: { title: t`Apple Search Ads`, description: t`Spend, taps and installs, by campaign and search term.` },
    revenuecat: { title: t`RevenueCat`, description: t`Trials, renewals, refunds and MRR across the App Store and Play.` },
    openai_ads: { title: t`OpenAI Ads`, description: t`Impressions, clicks and spend. Conversions stay in Ads Manager.` },
    mixpanel: { title: "Mixpanel", description: t`Signups, logins and upgrades, one name across web and app.` },
    clarity: { title: t`Microsoft Clarity`, description: t`Rage clicks, dead clicks, quick-backs and script errors, per page.` },
    growthbook: { title: "GrowthBook", description: t`Which tests are live, whether they still bucket, per-metric results.` },
    github: { title: "GitHub", description: t`Merged pull requests, releases, closed issues and doc changes, by date.` },
    rss: { title: t`RSS and Atom feeds`, description: t`What you published: a blog, a Substack, a changelog page, YouTube uploads.` },
  };

  const CONNECTORS = {
    google_ads: (extra) => (
        <OAuthConnectorCard
          {...extra}
          {...copy.google_ads}
          logo={LOGOS.google_ads}
          connected={gadsAuthorized && !needsReconnect("google_ads")}
          oauthConnected={gadsAuthorized}
          tone={toneFor(gadsAuthorized, "google_ads")}
          {...scopeProps("google_ads")}
          status={connectionStatusFor(gadsAuthorized, "google_ads")}
          connectorType="google_ads"
          onDisconnect={() => disconnect("google_ads")}
          rows={serverRowsAll.google_ads || []}
          {...mappingProps("google_ads")}
        >
          <form onSubmit={saveGadsManagerAccount} style={{ display: "grid", gap: 10 }}>
            <p className="conn-hint">
              <Trans>
                Signing in with Google is all Duct needs. If your accounts sit under a manager
                account, name it here so Duct reads the child accounts through it.
              </Trans>
            </p>
            <div className="conn-field">
              <Label htmlFor="gads-mcc"><Trans>Manager account ID (MCC, optional)</Trans></Label>
              <Input
                id="gads-mcc"
                inputMode="numeric"
                placeholder="e.g. 1234567890"
                value={mccInput}
                onChange={(e) => setMccDraft(e.target.value)}
              />
            </div>
            <div>
              <Button type="submit" size="sm" variant="secondary" disabled={!gadsAuthorized}>
                <Trans>Save manager account</Trans>
              </Button>
            </div>
          </form>
        </OAuthConnectorCard>
    ),
    gsc: (extra) => (
        <OAuthConnectorCard
          {...extra}
          {...copy.gsc}
          logo={LOGOS.gsc}
          connected={gscAuthorized && !needsReconnect("gsc")}
          oauthConnected={gscAuthorized}
          tone={toneFor(gscAuthorized, "gsc")}
          status={connectionStatusFor(gscAuthorized, "gsc")}
          {...scopeProps("gsc")}
          connectorType="gsc"
          onDisconnect={() => disconnect("gsc")}
          rows={serverRowsAll.gsc || []}
          {...mappingProps("gsc")}
        />
    ),
    ga4: (extra) => (
        <OAuthConnectorCard
          {...extra}
          {...copy.ga4}
          logo={LOGOS.ga4}
          connected={ga4Authorized && !needsReconnect("ga4")}
          oauthConnected={ga4Authorized}
          tone={toneFor(ga4Authorized, "ga4")}
          status={connectionStatusFor(ga4Authorized, "ga4")}
          {...scopeProps("ga4")}
          connectorType="ga4"
          onDisconnect={() => disconnect("ga4")}
          rows={serverRowsAll.ga4 || []}
          {...mappingProps("ga4")}
        />
    ),
    gtm: (extra) => (
        <OAuthConnectorCard
          {...extra}
          {...copy.gtm}
          logo={LOGOS.gtm}
          connected={gtmAuthorized && !needsReconnect("gtm")}
          oauthConnected={gtmAuthorized}
          tone={toneFor(gtmAuthorized, "gtm")}
          status={connectionStatusFor(gtmAuthorized, "gtm")}
          {...scopeProps("gtm")}
          connectorType="gtm"
          onDisconnect={() => disconnect("gtm")}
          rows={serverRowsAll.gtm || []}
          {...mappingProps("gtm")}
        />
    ),
    meta_ads: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="meta_ads"
          {...copy.meta_ads}
          logo={LOGOS.meta_ads}
          fields={[
            {
              key: "access_token",
              label: t`System User access token`,
              placeholder: "EAA…",
              secret: true,
              hint: t`Business settings → Users → System users → Generate token with scope ads_read (+ business_management for account discovery). System User tokens don't expire; regular user tokens die in ~60 days.`,
            },
            {
              key: "account_id",
              label: t`Ad account id`,
              placeholder: "act_1234567890",
              optional: true,
              hint: t`Needed only if the token lacks business_management (no account discovery).`,
            },
            { key: "app_secret", label: t`App secret`, placeholder: t`Only if 'Require App Secret' is on`, secret: true, optional: true },
          ]}
          accountField="account_id"
          docsUrl="https://business.facebook.com/settings/system-users"
          docsLabel={t`Create a System User token (Business settings)`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.meta_ads || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("meta_ads")}
        />
    ),
    stripe: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="stripe"
          {...copy.stripe}
          logo={LOGOS.stripe}
          fields={[
            {
              key: "api_key",
              label: t`Restricted API key`,
              placeholder: "rk_live_…",
              secret: true,
              hint: t`Create a RESTRICTED key with read access to Subscriptions, Charges, Invoices, Customers, Products and Prices. Duct only ever reads.`,
            },
          ]}
          docsUrl="https://dashboard.stripe.com/apikeys"
          docsLabel={t`Create a restricted key (Stripe dashboard)`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.stripe || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("stripe")}
        />
    ),
    apple_ads: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="apple_ads"
          {...copy.apple_ads}
          logo={LOGOS.apple_ads}
          fields={[
            { key: "client_id", label: t`Client ID`, placeholder: "SEARCHADS.xxxxxxxx-…" },
            { key: "team_id", label: t`Team ID`, placeholder: "SEARCHADS.xxxxxxxx-…" },
            { key: "key_id", label: t`Key ID`, placeholder: "xxxxxxxx-xxxx-…" },
            {
              key: "private_key",
              label: t`EC private key (PEM)`,
              placeholder: "-----BEGIN PRIVATE KEY-----…",
              multiline: true,
              hint: t`Generate an EC P-256 key pair, upload the PUBLIC half at ads.apple.com → Account Settings → API, then paste the private key here. Apple has no browser sign-in for this — key material is the official method.`,
            },
          ]}
          accountField="org_id"
          docsUrl="https://searchads.apple.com/help/campaigns/0022-use-the-campaign-management-api"
          docsLabel={t`Apple's API access guide`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.apple_ads || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("apple_ads")}
        />
    ),
    revenuecat: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="revenuecat"
          {...copy.revenuecat}
          logo={LOGOS.revenuecat}
          fields={[
            {
              key: "api_key",
              label: t`Secret API key (V2)`,
              placeholder: "sk_…",
              secret: true,
              hint: t`Project settings → API keys → Secret API key (V2) with the read scopes. Public SDK keys (appl_/goog_) cannot read the REST API.`,
            },
          ]}
          accountField="project_id"
          docsUrl="https://www.revenuecat.com/docs/projects/authentication"
          docsLabel={t`RevenueCat API keys guide`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.revenuecat || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("revenuecat")}
        />
    ),
    openai_ads: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="openai_ads"
          {...copy.openai_ads}
          logo={LOGOS.openai_ads}
          fields={[
            {
              key: "api_key",
              label: t`Ads API key`,
              placeholder: t`From Ads Manager → Settings → API keys`,
              secret: true,
              hint: t`A key is scoped to ONE ad account — make sure it's the right one.`,
            },
          ]}
          docsUrl="https://developers.openai.com/ads/api-quickstart"
          docsLabel={t`OpenAI Ads API quickstart`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.openai_ads || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("openai_ads")}
        />
    ),
    mixpanel: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="mixpanel"
          {...copy.mixpanel}
          logo={LOGOS.mixpanel}
          fields={[
            { key: "service_account_username", label: t`Service account username`, placeholder: "duct.xxxxxx.mp-service-account" },
            {
              key: "service_account_secret",
              label: t`Service account secret`,
              placeholder: t`Shown once when the account is created`,
              secret: true,
              hint: t`Organization settings → Service Accounts → Add. Grant it the project(s) Duct should read. Project tokens and API secrets cannot read the Query API.`,
            },
            {
              key: "region",
              label: t`Data residency`,
              placeholder: "us | eu | in",
              optional: true,
              hint: t`EU and India projects live on their own hosts — a wrong region looks like a bad secret.`,
            },
            {
              key: "internal_patterns",
              label: t`Internal-traffic patterns`,
              placeholder: t`qa-, @yourcompany.com, test-account`,
              optional: true,
              hint: t`Comma-separated distinct_id substrings to exclude. Mixpanel has no internal-traffic filter — QA accounts corrupt every funnel until excluded.`,
            },
          ]}
          accountField="project_id"
          docsUrl="https://docs.mixpanel.com/docs/other-bits/service-accounts"
          docsLabel={t`Mixpanel service accounts guide`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.mixpanel || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("mixpanel")}
        />
    ),
    clarity: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="clarity"
          {...copy.clarity}
          logo={LOGOS.clarity}
          fields={[
            {
              key: "api_token",
              label: t`Data Export API token`,
              placeholder: t`From Clarity → Settings → Data Export`,
              secret: true,
              hint: t`The token IS the project. Clarity allows 10 API requests per project per day; verifying spends 1 and each Duct pull spends 2.`,
            },
            {
              key: "project_id",
              label: t`Project id`,
              placeholder: t`e.g. tbnrkp3gk9 (from the Clarity URL)`,
              optional: true,
              hint: t`Label only — the token already selects the project.`,
            },
          ]}
          accountField="project_id"
          docsUrl="https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-data-export-api"
          docsLabel={t`Clarity Data Export API docs`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.clarity || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("clarity")}
        />
    ),
    growthbook: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="growthbook"
          {...copy.growthbook}
          logo={LOGOS.growthbook}
          fields={[
            {
              key: "api_key",
              label: t`API key`,
              placeholder: "secret_…",
              secret: true,
              hint: t`Settings → API Keys. A read-only key is enough — Duct never flips flags.`,
            },
            {
              key: "base_url",
              label: t`Self-hosted API URL`,
              placeholder: t`https://growthbook.example.com (leave empty for GrowthBook Cloud)`,
              optional: true,
            },
          ]}
          accountField="project_id"
          docsUrl="https://docs.growthbook.io/api"
          docsLabel={t`GrowthBook REST API docs`}
          signedIn={signedIn}
          serverRowList={serverRowsAll.growthbook || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("growthbook")}
        />
    ),
    rss: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="rss"
          {...copy.rss}
          logo={LOGOS.rss}
          fields={[
            {
              key: "feeds",
              label: t`Feed addresses`,
              placeholder: "https://yourblog.com/feed.xml",
              multiline: true,
              hint: t`One per line, up to ten: a blog, a Substack (/feed), a YouTube channel (videos.xml), a repository's releases.atom. Duct reads each once to check it.`,
            },
          ]}
          signedIn={signedIn}
          serverRowList={serverRowsAll.rss || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          {...mappingProps("rss")}
        />
    ),
    github: (extra) => (
        <ManualConnectorCard
          {...extra}
          type="github"
          {...copy.github}
          logo={LOGOS.github}
          fields={[
            {
              key: "token",
              label: t`Fine-grained personal access token`,
              placeholder: "github_pat_…",
              secret: true,
              hint: t`Choose "Only select repositories", then read-only access to Contents, Pull requests, Issues and Metadata. Duct only ever reads.`,
            },
          ]}
          accountField="repo"
          docsUrl="https://github.com/settings/personal-access-tokens/new"
          docsLabel={t`Create a fine-grained token (GitHub settings)`}
          oneClick={
            githubApp?.available
              ? {
                  label: t`Connect GitHub`,
                  againLabel: t`Refresh from GitHub`,
                  blurb: t`Choose the repositories on GitHub. Duct gets read-only access to those and nothing else.`,
                  waiting: t`Finish on GitHub in your browser. Your repositories appear here when you come back.`,
                  onStart: connectGitHub,
                  manageUrl: githubApp.manage_url,
                  manageLabel: t`Choose repositories on GitHub`,
                  tokenLabel: t`Use a token instead`,
                }
              : null
          }
          signedIn={signedIn}
          serverRowList={serverRowsAll.github || []}
          onSaved={refreshServerRows}
          onRemoveRow={removeServerRowById}
          onDisconnect={() => disconnect("github")}
          {...mappingProps("github")}
        />
    ),
  };

  const isConnected = (type) =>
    OAUTH_TYPES.has(type) ? !!serverRows[type] : (serverRowsAll[type] || []).length > 0;
  const available = Object.keys(CONNECTORS);
  const connectedTypes = available.filter(isConnected);
  const connectedCount = connectedTypes.length;

  // Every source as one catalogue (lib/connectorCatalog.js): the native
  // connectors here, the MCP servers from their hook. Each keeps its own card.
  const statusOf = (type) =>
    !isConnected(type)
      ? ConnectionStatus.AVAILABLE
      : serverRows[type]?.scope_status === "partial"
        ? ConnectionStatus.ATTENTION
        : ConnectionStatus.CONNECTED;
  const vendorEntries = [
    ...publishers.map((p) => ({
      vendor: p,
      category: Category.PUBLISHING,
      logo: LOGOS[p.id] || <Send className="text-muted-foreground" />,
      description: t`Publishes approved posts to your social accounts, on schedule.`,
      usage: t`Pick it as the scheduler a project posts through in Content Studio, under Accounts.`,
      forget: t`Duct forgets your API key and stops publishing through your ${p.label} account. Your accounts stay connected in ${p.label}, and posts already scheduled there still go out.`,
      keywords: ["scheduler", "social", "post", ...(p.reports || [])],
    })),
    ...(apify
      ? [{
          vendor: apify,
          category: Category.RESEARCH,
          logo: LOGOS.apify,
          description: t`Searches TikTok by hashtag or a region's trending feed, on your own Apify account.`,
          usage: t`Search TikTok in Content Studio, under Discover. Searches are billed to your Apify account.`,
          forget: t`Duct forgets your Apify token and stops searching through your account. References you saved stay saved.`,
          keywords: ["tiktok", "scraper", "trends", "research"],
        }]
      : []),
  ];

  const catalog = [
    ...available.map((type) => ({
      id: type,
      ...copy[type],
      category: NATIVE_CATEGORY[type],
      status: statusOf(type),
      origin: Origin.DUCT,
      publisher: DUCT_PUBLISHER,
      keywords: NATIVE_KEYWORDS[type] || [],
      render: () => <Fragment key={type}>{CONNECTORS[type]({})}</Fragment>,
    })),
    // Vendors on the owner's own key sit beside the native connectors: the
    // schedulers under Publishing, Apify under Research. A key today; OAuth
    // or MCP vendors later are entries here too.
    ...vendorEntries.map(({ vendor, ...card }) => ({
      id: `vendor:${vendor.id}`,
      title: vendor.label,
      description: card.description,
      category: card.category,
      status: !vendor.connected
        ? ConnectionStatus.AVAILABLE
        : vendor.key_status === KEY_REJECTED
          ? ConnectionStatus.ATTENTION
          : ConnectionStatus.CONNECTED,
      origin: Origin.DUCT,
      publisher: DUCT_PUBLISHER,
      keywords: card.keywords,
      render: () => (
        <VendorKeyConnectorCard
          key={`vendor:${vendor.id}`}
          vendor={vendor}
          logo={card.logo}
          description={card.description}
          usage={card.usage}
          forget={card.forget}
          onConnect={connectVendor}
          onDisconnect={disconnectVendor}
        />
      ),
    })),
    ...mcp.entries,
  ];

  // The header's one line: how much is connected, and how much of it needs
  // the person. Folders count as sources here, as they do on the page.
  // Held until every read that decides a card's place has answered: the
  // stored rows, the MCP servers, the vendor keys (unchecked) and this
  // computer's folders. Only the vendor key check lands after, as a badge.
  const loading =
    !authKnown ||
    !folders.known ||
    (signedIn && (!rowsLoaded || mcp.phase === McpPhase.LOADING || vendorsFor !== projectId));

  const summary = connectedSummary(catalog);
  const folderGrants = folders.supported && Array.isArray(folders.grants) ? folders.grants : [];
  const reachable = summary.connected + folderGrants.length;
  const needsYou = summary.attention + folderGrants.filter((g) => g.available === false).length;
  // The sidebar's badge shows this same number (lib/toolboxCount.js).
  useEffect(() => {
    if (!loading && signedIn) reportToolboxCount(projectId, reachable);
  }, [loading, signedIn, projectId, reachable]);
  const connectedWords = plural(reachable, { one: "# connected", other: "# connected" });
  const needsWords = plural(needsYou, { one: "# needs you", other: "# need you" });
  const toolboxStatus = !reachable
    ? t`Connect a source and Duct starts reading it the same minute.`
    : needsYou
      ? t`${connectedWords} · ${needsWords}`
      : plural(reachable, { one: "# source connected", other: "# sources connected" });

  return (
    <Page>
      <PageHeader
        title={<Trans>Toolbox</Trans>}
        status={loading ? <span className="skeleton inline-block h-3.5 w-44 rounded align-middle" /> : toolboxStatus}
        help={
          <div className="flex flex-col gap-2">
            <p>
              <Trans>
                Connect an account once and every project can use it. Open a source to pick which of
                your accounts {projectName} reads from.
              </Trans>
            </p>
            <p>
              <Trans>
                Duct builds and maintains the built-in sources, and they feed briefs, alerts and the
                chat. MCP sources are each company&rsquo;s own server; the chat calls their tools.{" "}
                <a className="app-link underline underline-offset-2" href={MCP_GUIDE_URL} target="_blank" rel="noreferrer">
                  How MCP works
                </a>
              </Trans>
            </p>
            <p>
              <Trans>
                A skill is a job Duct knows how to do with those sources. Nothing to connect or turn
                on: ask for it on the canvas.
              </Trans>
            </p>
          </div>
        }
      />

      {connectError && (
        <p role="alert" className="-mt-6 text-sm text-destructive">
          {connectError}
        </p>
      )}
      {connectNotice && !connectError && (
        <p role="status" className="-mt-6 text-sm text-muted-foreground">
          {connectNotice}
        </p>
      )}

      <FirstSourceCelebration connectedTypes={connectedTypes} ready={signedIn && !loading} />

      <ConnectorBrowser
        entries={catalog}
        loading={loading}
        filters={filters}
        onFiltersChange={setFilters}
        featured={STARTER_IDS}
        renderFeatured={(type) => (
          <Fragment key={type}>
            {CONNECTORS[type]({ featured: true, benefit: i18n._(STARTER_BENEFIT[type]) })}
          </Fragment>
        )}
        hero={
          mcp.phase === McpPhase.READY
            ? (searchFor) => (
                <ToolboxHero
                  anyConnected={reachable > 0}
                  onAddServer={mcp.addServer}
                  onSearch={mcp.registryAvailable ? searchFor : null}
                  folders={folders}
                  onAddFolder={folders.add}
                />
              )
            : null
        }
        extras={folderTiles(folders)}
        skills={SKILL_TILES}
        trailing={mcp.phase === McpPhase.READY ? mcp.addTile() : mcp.placeholder}
        moreResults={mcp.registry}
        searchPlaceholder={registryAsked && mcp.registryAvailable ? t`Search any tool or MCP server` : ""}
      />
      {mcp.overlays}
    </Page>
  );
}
