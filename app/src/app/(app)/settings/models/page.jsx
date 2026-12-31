"use client";

/**
 * Your AI: what you have, what Duct can do with it, and what it has cost.
 *
 * This page was "Models & providers", three tabs named after how Duct is
 * built: Tiers, Providers, Usage. It answered "which model runs my work" well
 * and the question people actually arrive with not at all: someone signed in
 * with a ChatGPT plan, chat worked, a picture failed, and nothing here said a
 * plan cannot make one or which key would. The three ways to bring AI (a plan,
 * a key, a server) differ in what they can do, and the page made the reader
 * work that out from model names.
 *
 * So the first tab is two lists (`YourAiOverview`): a card per thing you
 * have, with its cost, and the five things Duct does, each set up or with the
 * one step that sets it up. Accounts is the old Providers grid, split into
 * what you have and what you could add, each tile saying what it adds. Usage
 * is unchanged in substance and leads with money.
 *
 * Nothing that could be chosen before was removed. The three modes, the
 * picture and video models and the advanced switches are one level down,
 * behind the job they belong to (`?job=`), which is where someone looking for them
 * is already standing. The old links still land: `?tab=tiers` and
 * `?tab=providers` are aliases (`lib/yourAi.js`).
 *
 * Three rules this page keeps from the one it replaces, each learned once:
 *  * it never computes what will run. `/providers/status` and
 *    `/models/preview` answer, from the code the run uses, and the page draws
 *    the answer;
 *  * whose account pays is said once, on the first tab's cards, and the
 *    fall-through rule only on the row it applies to (`ModeList`);
 *  * the tab lives in the URL, so a refresh in the middle of pasting a key
 *    lands where you were.
 */

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import ProviderCard from "@/components/connections/ProviderCard";
import InstanceProviderCard from "@/components/connections/InstanceProviderCard";
import EndpointProviderCard from "@/components/connections/EndpointProviderCard";
import TelemetryCard from "@/components/TelemetryCard.jsx";
import AdvancedSettings from "@/components/models/AdvancedSettings";
import JobPlaces from "@/components/models/JobPlaces";
import ModeList from "@/components/models/ModeList";
import { ProviderMark } from "@/components/models/ModelPicker";
import UsagePanel from "@/components/models/UsagePanel";
import { JobList, SourceCards, Welcome } from "@/components/models/YourAiOverview";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { LOGOS } from "@/components/connections/logos";
import { ENDPOINT_PROVIDER, INSTANCE_PROVIDERS, PROVIDERS } from "@/lib/providerKeys";
import { chatgptAuthAvailable } from "@/lib/chatgpt";
import {
  MODEL_MAP_CHANGED,
  TIERS,
  fetchModelCatalogue,
  fetchProviderStatus,
  fetchTierPreview,
  loadModelMap,
  saveModelMap,
  tierPicks,
} from "@/lib/modelTiers";
import { fetchModelSettings, saveModelSettings } from "@/lib/modelSettings";
import { DEFAULT_ENGINE } from "@/lib/engines";
import { JOB_EDGES, LocalState, PLACE_MAC, fallbackAllowed, removeLocalSetUp, saveLocalFallback, saveLocalUse } from "@/lib/localModels";
import { AnalyticsEvent, AnalyticsParam, trackEvent } from "@/lib/analytics";
import { useLocalModels } from "@/hooks/useLocalModels";
import { isMac } from "@/lib/shell";
import { SETUP_REFUSED, sentenceFor } from "@/components/models/localCopy";
import { PLACE_JOBS } from "@/lib/jobModels";
import { Page, PageHeader, Section, TileGrid } from "@/components/ui/page";
import {
  FIX_SIGN_IN,
  addsLine,
  costOf,
  jobFor,
  jobStates,
  setUpCount,
  sourceName,
  sources,
  splitAccounts,
  tabFor,
} from "@/lib/yourAi";

const ROUTE = "/settings/models";
const TAB_QUERY = "tab";
// One job opened: its own view, one level down.
const JOB_QUERY = "job";
// A provider whose dialog a link asks to open on Accounts.
const CONNECT_QUERY = "connect";
// The ChatGPT sign-in lives in OpenAI's card: one company, one card.
const PLAN_PROVIDER = "openai";
// A status row's id to the id its card answers to in `?connect=`. They differ
// for Gemini and for a server of your own, and a link built from the status id
// landed on Accounts with nothing open.
const ACCOUNT_IDS = Object.fromEntries(
  [...PROVIDERS, ENDPOINT_PROVIDER, ...INSTANCE_PROVIDERS].map((provider) => [provider.statusId, provider.id])
);

function YourAi() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = tabFor(searchParams.get(TAB_QUERY));
  const job = jobFor(searchParams.get(JOB_QUERY));
  const connect = searchParams.get(CONNECT_QUERY) || "";

  // Every link on this page is this route seen another way, so each names
  // the whole view it wants and nothing carries over by accident: a job left
  // open in the URL would otherwise follow you onto the Accounts tab.
  const hrefFor = useCallback(
    ({ tab: nextTab, job: nextJob, connect: nextConnect } = {}) => {
      const params = new URLSearchParams();
      if (nextTab && nextTab !== "where") params.set(TAB_QUERY, nextTab);
      if (nextJob) params.set(JOB_QUERY, nextJob);
      if (nextConnect) params.set(CONNECT_QUERY, nextConnect);
      const query = params.toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [pathname]
  );

  const [map, setMap] = useState({});
  const [catalogue, setCatalogue] = useState(null);
  // null until the server answers, not []. An empty array is a real answer
  // ("no providers"), and the cards rendered it as "Not set" — a definite
  // claim about every provider, made before anything had been asked.
  const [providers, setProviders] = useState(null);
  // The server's pick for the image tools, or null until it answers.
  const [images, setImages] = useState(null);
  // …and for the video tool.
  const [videos, setVideos] = useState(null);
  // Which key a transcript would run on, and what a run nobody starts would
  // spend. Same endpoint, same rule: the server answers, the page draws.
  const [speech, setSpeech] = useState(null);
  const [scheduled, setScheduled] = useState(null);
  // The transcript model she picked among her keys, or "" for whichever can.
  const [speechPick, setSpeechPick] = useState("");
  // Whether this app can run "Continue with ChatGPT" at all (the desktop
  // shell, a build that has it). Asked in an effect: the first render has to
  // match the server's.
  const [planAvailable, setPlanAvailable] = useState(false);
  // The backend's kill switch for the ChatGPT tile; off until it answers.
  const [chatgptAuthEnabled, setChatgptAuthEnabled] = useState(false);
  const [preview, setPreview] = useState(null);
  const [saved, setSaved] = useState("");
  const savedTimer = useRef(null);
  // What this computer can run and has on its disk: the desktop shell's own
  // answer, asked again while a download is under way. null in a browser.
  // Where each job runs on this computer, and whether it may go online when
  // the computer cannot. Read in an effect: the first render matches the server's.
  // False until the status has answered, and after an ask that failed: what
  // her keys can do is then not known, which is not "nothing".
  const [statusKnown, setStatusKnown] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirm();

  // The catalogue reloads with the status: a connected endpoint's models are
  // the caller's own, so connecting or disconnecting one changes the pickers.
  const reloadProviders = useCallback(() => {
    fetchModelCatalogue().then(setCatalogue);
    fetchProviderStatus().then((status) => {
      setStatusKnown(!status.unknown);
      setProviders(status.providers);
      setImages(status.images);
      setVideos(status.videos);
      setSpeech(status.speech);
      setScheduled(status.scheduled);
      setChatgptAuthEnabled(Boolean(status.chatgptAuthEnabled));
    });
  }, []);

  // A key or a sign-in changed in a tile's dialog. The tier preview is asked
  // again too: which keys exist is half of what it resolves, and the row that
  // just said "Add a key" has to stop saying it without a reload.
  const accountChanged = useCallback(() => {
    reloadProviders();
    fetchTierPreview(tierPicks(loadModelMap()), DEFAULT_ENGINE).then((next) => {
      if (next) setPreview(next);
    });
  }, [reloadProviders]);

  // First paint: everything the page renders is server-owned except the map.
  useEffect(() => {
    setMap(loadModelMap());
    // The server's copy is the one every run reads — including the scheduled
    // brief, which has no browser. localStorage paints first so the page is
    // never blank; this corrects it a moment later, and a stale tab loses.
    fetchModelSettings().then((settings) => {
      setSpeechPick(settings.speech_model || "");
      const tiers = Object.keys(settings.tiers || {}).length ? settings.tiers : null;
      if (!tiers && !settings.image_model && !settings.video_model) return;
      setMap((current) => {
        const next = { ...current };
        if (tiers) next.tiers = tiers;
        // Mirrors the tier map: the server's copy is what a run reads, and the
        // local one only paints first.
        if (settings.image_model) {
          next.modality = { ...(current.modality || {}), image: settings.image_model };
        }
        if (settings.video_model) {
          next.modality = { ...(next.modality || current.modality || {}), video: settings.video_model };
        }
        saveModelMap(next);
        return next;
      });
    });
    reloadProviders();
    chatgptAuthAvailable().then(setPlanAvailable);
  }, [reloadProviders]);

  const picks = useMemo(() => tierPicks(map), [map]);
  // Depend on the *content* of the picks, not the object identity. Reading
  // storage on mount replaces `map` with an equal-but-new object, which would
  // otherwise fire a second, identical resolve on every page load.
  const picksKey = JSON.stringify(picks);

  // Re-resolve whenever the draft changes. The page never computes what will
  // run — it asks.
  useEffect(() => {
    let alive = true;
    fetchTierPreview(JSON.parse(picksKey), DEFAULT_ENGINE).then((next) => {
      if (alive) setPreview(next);
    });
    return () => {
      alive = false;
    };
  }, [picksKey]);

  useEffect(() => () => clearTimeout(savedTimer.current), []);


  const providersById = useMemo(() => {
    const byId = {};
    for (const provider of providers ?? []) byId[provider.id] = provider;
    return byId;
  }, [providers]);

  const previewByTier = useMemo(() => {
    const byTier = {};
    for (const row of preview?.tiers ?? []) byTier[row.id] = row;
    return byTier;
  }, [preview]);

  // What each tier is actually set to, defaults filled in. Both the summary
  // and the cards read this, so neither can disagree with the other about
  // which model a tier is on.
  const effective = useMemo(() => {
    const byTier = {};
    for (const tier of TIERS) {
      byTier[tier.key] =
        picks[tier.key] ||
        (catalogue?.tiers ?? []).find((row) => row.id === tier.key)?.default_model ||
        "";
    }
    return byTier;
  }, [picks, catalogue]);

  // The whole catalogue. The picker annotates what this engine cannot serve
  // rather than hiding it — see ModelPicker for why filtering was wrong.
  const models = catalogue?.models ?? [];

  // `replace`, not `push`: the tabs are one page seen three ways, and a Back
  // button that walks back through tab switches instead of leaving is the
  // thing nobody expects. `scroll: false` because a tab change is not a
  // navigation you should be yanked to the top for.
  const selectTab = useCallback(
    (next) => {
      router.replace(hrefFor({ tab: next }), { scroll: false });
    },
    [hrefFor, router]
  );

  const flash = useCallback((message) => {
    setSaved(message);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(""), 2200);
  }, []);

  const commit = useCallback(
    (next, message) => {
      setMap(next);
      saveModelMap(next);
      // Written to both: localStorage so this tab and the composer see it at
      // once, the server so every run does — including the ones with nobody
      // watching. Fire-and-forget; the local copy is what this page renders.
      saveModelSettings({ tiers: tierPicks(next) });
      flash(message);
    },
    [flash]
  );

  function setTier(tierKey, model) {
    const defaults = Object.fromEntries(
      (catalogue?.tiers ?? []).map((row) => [row.id, row.default_model])
    );
    const nextTiers = { ...defaults, ...(map.tiers || {}), [tierKey]: model };
    commit({ ...map, tiers: nextTiers }, t`Saved`);
  }

  function setImageModel(model) {
    const modality = { ...(map.modality || {}) };
    // Absent, not empty-string: an absent key is what `modelPayload` already
    // treats as "nothing configured", and writing "" would make an untouched
    // install start sending a modality block that says nothing.
    if (model) modality.image = model;
    else delete modality.image;
    const next = { ...map, modality };
    setMap(next);
    saveModelMap(next);
    saveModelSettings({ image_model: model || "" }).then(reloadProviders);
    flash(t`Saved`);
  }

  function setVideoModel(model) {
    const modality = { ...(map.modality || {}) };
    if (model) modality.video = model;
    else delete modality.video;
    const next = { ...map, modality };
    setMap(next);
    saveModelMap(next);
    saveModelSettings({ video_model: model || "" }).then(reloadProviders);
    flash(t`Saved`);
  }

  function setSpeechModel(model) {
    setSpeechPick(model || "");
    saveModelSettings({ speech_model: model || "" }).then(reloadProviders);
    flash(t`Saved`);
  }

  // This computer's models: what it holds, a download as it runs, and the
  // presses that start and stop one (`useLocalModels`, the editor's own too).
  const said = useRef({});
  said.current = {
    flash,
    ready: isMac() ? t`This Mac is ready for transcripts` : t`This computer is ready for transcripts`,
    // The one part she fetched after the rest: what it is for, not what it is.
    cleaner: isMac() ? t`This Mac is ready to make cleaner cuts` : t`This computer is ready to make cleaner cuts`,
  };
  const whenReady = useCallback((model) => said.current.flash(model?.job === JOB_EDGES ? said.current.cleaner : said.current.ready), []);
  const { local: localAnswer, prefs: localPrefs, leftOf, setUp, stop, refresh: refreshLocal } = useLocalModels({ screen: "your-ai", onReady: whenReady });
  const local = localAnswer ?? null;

  // A press the computer refused, said in words; a download that stops later
  // says why on its own card.
  async function saidIfRefused(answer) {
    const result = await answer;
    if (!result.ok) flash(i18n._(sentenceFor(SETUP_REFUSED, result.code)));
    return result;
  }
  const setUpComputer = (model) => saidIfRefused(setUp(model));
  const stopDownload = (model) => saidIfRefused(stop(model));
  async function removeFromComputer(id) {
    const name = catalogue?.local_models?.find((model) => model.id === id)?.name || id;
    const job = local?.models?.find((model) => model.id === id)?.job;
    // What her next transcript runs on once the files are gone. Said before
    // she agrees: with a key, removing this is choosing to send sound online.
    // Until the status has answered, and after an ask that failed, whether
    // she has a key is not known: that is not "she has none", so the dialog
    // then says "may".
    const after = job !== "transcripts"
      ? ""
      : !statusKnown
        ? t`Transcripts may then use an online model, which sends the recording’s sound online.`
        : speech?.provider
          ? t`Transcripts will then use your online model, which sends the recording’s sound online.`
          : t`Transcripts will stop until you download it again or add a key.`;
    const sure = await confirm({
      title: t`Remove “${name}” from this computer?`,
      description: [t`Its files are deleted. You can download it again any time.`, after].filter(Boolean).join(" "),
      action: t`Remove model`,
      destructive: true,
    });
    if (!sure) return;
    // The transcript model takes what finds word edges with it: one set-up, one removal.
    const answer = await saidIfRefused(removeLocalSetUp(id, local));
    refreshLocal();
    if (!answer.ok) return;
    trackEvent(AnalyticsEvent.LocalModelRemoved, { [AnalyticsParam.Model]: id });
    // Removing it is also taking back "use this computer": a choice left
    // behind would stop every later transcript. Only once the files are
    // gone, so a refused removal leaves her choice as she set it.
    if (job && localPrefs.use[job] === PLACE_MAC) saveLocalUse(job, "");
  }

  function fillFromProvider(providerId) {
    const triple = catalogue?.provider_triples?.[providerId];
    if (!triple) return;
    const providerLabel = providersById[providerId]?.label || providerId;
    commit({ ...map, tiers: { ...triple } }, t`Switched to ${providerLabel}`);
  }

  function resetToDefaults() {
    const { tiers, ...rest } = map;
    commit(rest, t`Reset to defaults`);
  }

  // Re-read if another tab (or the composer) writes the map.
  useEffect(() => {
    const sync = () => setMap(loadModelMap());
    window.addEventListener(MODEL_MAP_CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(MODEL_MAP_CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const providerOfModel = useCallback(
    (id) => (catalogue?.models ?? []).find((entry) => entry.id === id)?.provider || "",
    [catalogue]
  );

  // The five rows and the cards above them: the server's answers, arranged.
  const jobs = useMemo(
    () =>
      jobStates({
        preview,
        status: providers === null ? null : { images, videos, speech, scheduled },
        providerOfModel,
        canSignIn: planAvailable && chatgptAuthEnabled,
        local,
        localUse: localPrefs.use,
        localFallback: localPrefs.fallback,
      }),
    [preview, providers, images, videos, speech, scheduled, providerOfModel, planAvailable, chatgptAuthEnabled, local, localPrefs]
  );
  const have = useMemo(() => sources(providers, jobs), [providers, jobs]);

  // Nothing she has yet, and nothing on this computer: the first visit.
  const firstVisit =
    providers !== null && have.length === 0 && !local?.models?.some((model) => model.state === LocalState.READY);

  const count = setUpCount(jobs);
  const ready = count?.ready;
  const total = count?.total;

  const configuredCount = Object.keys(picks).length;
  const fillable = (PROVIDERS || []).filter(
    (provider) => catalogue?.provider_triples?.[provider.statusId]
  );

  const savedNote = (
    <span aria-live="polite" className={`mt-saved${saved ? " mt-saved--on" : ""}`}>
      {saved}
    </span>
  );
  const accountsHref = hrefFor({ tab: "accounts" });
  // One account's own dialog, opened on Accounts.
  const accountHref = (statusId) => hrefFor({ tab: "accounts", connect: ACCOUNT_IDS[statusId] || "" });
  const fixHref = (row) =>
    hrefFor({ tab: "accounts", connect: row.fix === FIX_SIGN_IN ? PLAN_PROVIDER : "" });

  // ------------------------------------------------------------------------
  // One job, opened. The same data, one level down: what it runs on and the
  // choices that belong to it.
  if (job) {
    return (
      <Page>
        <PageHeader title={i18n._(job.label)} back={{ href: ROUTE, label: t`Your AI` }} actions={savedNote} />

        {job.id === "thinking" && (
          <div>
            <ModeList
              picks={effective}
              models={models}
              providersById={providersById}
              previewByTier={previewByTier}
              engine={DEFAULT_ENGINE}
              loading={!catalogue}
              onChange={setTier}
            />

            <AdvancedSettings ladder={TIERS.map((tier) => i18n._(tier.label))}>
              {/* The shortcut for someone who brings one key and wants its
                  recommended three, and the way back to Duct's own defaults.
                  Both are rare, so they live in the fold. */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  <Trans>Use one provider for all three</Trans>
                </span>
                {fillable.map((entry) => (
                  <Button key={entry.id} type="button" variant="outline" size="sm" onClick={() => fillFromProvider(entry.statusId)}>
                    <ProviderMark providerId={entry.statusId} className="mt-mark mt-mark--sm" />
                    {entry.label}
                  </Button>
                ))}
                {configuredCount > 0 && (
                  <Button type="button" variant="ghost" size="sm" onClick={resetToDefaults}>
                    <Trans>Reset to defaults</Trans>
                  </Button>
                )}
              </div>
            </AdvancedSettings>
          </div>
        )}

        {PLACE_JOBS.includes(job.id) && (
          <JobPlaces
            jobId={job.id}
            catalogue={catalogue}
            providersById={providersById}
            status={providers === null ? null : { images, videos, speech }}
            pick={job.id === "pictures" ? map.modality?.image || "" : job.id === "video" ? map.modality?.video || "" : speechPick}
            local={local}
            use={localPrefs.use[job.id] || ""}
            fallback={fallbackAllowed(localPrefs, job.id)}
            onPick={job.id === "pictures" ? setImageModel : job.id === "video" ? setVideoModel : setSpeechModel}
            onUse={(place) => saveLocalUse(job.id, place)}
            onFallback={(allowed) => saveLocalFallback(job.id, allowed)}
            onAddKey={(id) => router.push(accountHref(id))}
            leftOf={leftOf}
            onSetUp={setUpComputer}
            onStop={stopDownload}
            onRemove={removeFromComputer}
          />
        )}
        {confirmDialog}
      </Page>
    );
  }

  // ------------------------------------------------------------------------
  // Accounts: every way to bring AI, as the one tile the Toolbox uses, split
  // by the only question that matters on arrival: do I have it yet.
  const entries = [
    ...PROVIDERS.map((provider) => ({ provider, statusId: provider.statusId, type: "key" })),
    { provider: ENDPOINT_PROVIDER, statusId: ENDPOINT_PROVIDER.statusId, type: "endpoint" },
    ...INSTANCE_PROVIDERS.map((provider) => ({ provider, statusId: provider.statusId, type: "instance" })),
  ];
  const accounts = splitAccounts(entries, providersById);
  const doing = (statusId) => {
    const does = have.find((source) => source.id === statusId)?.does ?? [];
    return does.length ? does.map((id) => i18n._(jobs.find((row) => row.id === id).label)).join(" · ") : t`Not in use yet`;
  };
  const account = ({ provider, statusId, type }, held) => {
    const row = providersById[statusId];
    const kind = held && row?.source && row.source !== "none" ? i18n._(costOf(row)) : undefined;
    if (type === "instance") {
      // Offered by the server, not keyed by the reader; renders nothing on a
      // deployment that does not offer it.
      return <InstanceProviderCard key={provider.id} provider={provider} logo={LOGOS[provider.id]} status={row} />;
    }
    if (type === "endpoint") {
      // A server the reader brings: an address and models, not a key.
      return (
        <EndpointProviderCard
          key={provider.id}
          provider={provider}
          logo={LOGOS[provider.id]}
          status={row}
          kind={kind}
          loading={providers === null}
          onChange={accountChanged}
          onOpenTiers={() => router.push(hrefFor({ job: "thinking" }))}
        />
      );
    }
    return (
      <ProviderCard
        key={provider.id}
        provider={provider}
        logo={LOGOS[provider.id]}
        status={row}
        // The ChatGPT plan is inside the OpenAI card, not a tile of its own:
        // one company, one card. `planEnabled` is the backend's kill switch
        // for that path and only OpenAI reads it.
        planEnabled={chatgptAuthEnabled}
        loading={providers === null}
        // A plan is known by its own name once the sign-in reports it; until
        // then, and for a key, the tile says the vendor's.
        title={held && row?.source === "subscription" ? sourceName(row) : undefined}
        kind={kind}
        // What it is doing for you, or what it would add: the sentence that
        // decides whether to open the tile.
        summary={held ? doing(statusId) : addsLine(i18n, row) || undefined}
        adds={addsLine(i18n, row) || undefined}
        defaultOpen={connect === provider.id}
        // The link that opened this dialog is spent once it closes: left in
        // the URL, a refresh would open it again.
        onClose={connect === provider.id ? () => router.replace(accountsHref, { scroll: false }) : undefined}
        onChange={accountChanged}
      />
    );
  };

  return (
    <Page>
      <PageHeader
        title={<Trans>Your AI</Trans>}
        status={
          ready == null ? undefined : firstVisit ? (
            <Trans>Nothing set up yet</Trans>
          ) : ready === total ? (
            <Trans>Everything is set up</Trans>
          ) : (
            <Trans>
              {ready} of {total} set up
            </Trans>
          )
        }
        help={
          <Trans>
            Duct runs on AI you bring: a ChatGPT plan, or a key from a provider. Each can do
            different things, so this page shows what you have, what it costs you, and what Duct can
            do with it. A key is billed by its provider, never by Duct. Use one with a spending
            limit if your provider offers it.
          </Trans>
        }
        actions={savedNote}
      />

      <Tabs value={tab} onValueChange={selectTab} className="gap-6">
        <TabsList>
          <TabsTrigger value="where"><Trans>What runs where</Trans></TabsTrigger>
          <TabsTrigger value="accounts"><Trans>Accounts</Trans></TabsTrigger>
          {/* Third because it is the evidence for the first two, and reading
              it is what makes them worth changing. */}
          <TabsTrigger value="usage"><Trans>Usage</Trans></TabsTrigger>
        </TabsList>

        {/* ---------------------------------------------------------------- */}
        <TabsContent value="where">
          <div className="flex flex-col gap-10">
            <div className="flex flex-col gap-6">
              {firstVisit && <Welcome />}
              <SourceCards
                sources={have}
                jobs={jobs}
                loading={providers === null}
                accountsHref={accountsHref}
                accountHref={accountHref}
                usageHref={hrefFor({ tab: "usage" })}
                local={local}
                localMayGoOnline={fallbackAllowed(localPrefs, "transcripts")}
                planHref={planAvailable && chatgptAuthEnabled ? hrefFor({ tab: "accounts", connect: PLAN_PROVIDER }) : ""}
                jobHref={(id) => hrefFor({ job: id })}
                leftOf={leftOf}
                onSetUp={setUpComputer}
                onStop={stopDownload}
              />
            </div>
            <JobList
              jobs={jobs}
              providersById={providersById}
              hrefFor={(id) => hrefFor({ job: id })}
              fixHref={fixHref}
              onTurnOn={(id) => setUpComputer(local?.models?.find((model) => model.id === id))}
            />
          </div>
          {confirmDialog}
        </TabsContent>

        {/* ---------------------------------------------------------------- */}
        <TabsContent value="accounts">
          {providers === null ? (
            // Before the server answers, nobody knows which of these she has:
            // one unsorted grid, each tile waiting, and no heading that would
            // tell someone with three accounts to "add your AI".
            <TileGrid size="md">{entries.map((entry) => account(entry, false))}</TileGrid>
          ) : (
          <div className="flex flex-col gap-10">
            {accounts.have.length > 0 && (
              <Section title={<Trans>What you have</Trans>}>
                <TileGrid size="md">{accounts.have.map((entry) => account(entry, true))}</TileGrid>
              </Section>
            )}
            <Section title={accounts.have.length ? <Trans>Add another</Trans> : <Trans>Add your AI</Trans>}>
              <TileGrid size="md">
                {accounts.add.map((entry) => account(entry, false))}
                {/* Desktop only, and only in a build that can actually report:
                    renders nothing otherwise. It belongs on this page because
                    this is where the other "what leaves my machine" decisions
                    are made. */}
                <TelemetryCard />
              </TileGrid>
            </Section>
          </div>
          )}
        </TabsContent>

        {/* ---------------------------------------------------------------- */}
        <TabsContent value="usage">
          {/* The catalogue is already loaded for the pickers, so the rows can
              name models the same way the pickers do rather than printing the
              raw id the provider answered with. */}
          <UsagePanel catalogue={catalogue} />
        </TabsContent>
      </Tabs>
    </Page>
  );
}

export default function YourAiPage() {
  // useSearchParams needs a Suspense boundary in the App Router. The fallback
  // is the title alone: the tab it is waiting on decides everything below
  // it, so guessing one would flash the wrong half of the page.
  return (
    <Suspense
      fallback={
        <Page>
          <PageHeader title={<Trans>Your AI</Trans>} />
          <p className="text-sm text-muted-foreground"><Trans>Loading&hellip;</Trans></p>
        </Page>
      }
    >
      <YourAi />
    </Suspense>
  );
}
