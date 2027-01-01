"use client";

// After the free score: the way to the answer the homepage promised.
//
// People arrive on "see which ad is wasting money" and the free check answers
// a different question, about their website. This card, under the score, is
// the bridge: one press to Google's own sign-in and back to this page, with
// no stop in the Toolbox. Quieter than the full-audit card above it, which
// stays the screen's one filled button.
//
// Shown only while Google Ads is not connected, or when it has just come
// home; someone who connected it last month did not come here to be told so.
// A guest can connect: the connection is theirs, and moves with them when
// they sign in (backend/service/user_store.py, absorb_guest).

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { LOGOS } from "@/components/connections/logos";
import { sendToCanvas } from "@/lib/canvasLinks";
import { CONNECTOR_CONNECTED_EVENT, consumeConnectorConnected, startConnectorOAuth } from "@/lib/connectorAuth";
import { listAccountDataSources, listProjectDataSources } from "@/lib/connectorsApi";
import { isConnected } from "@/lib/dataSources";

const CONNECTOR = "google_ads";

/** Whether Google Ads is connected for this project, or the account before there is one. */
async function readAdsConnected(projectId) {
  const rows = await (projectId ? listProjectDataSources(projectId) : listAccountDataSources());
  const list = Array.isArray(rows) ? rows : rows?.sources || [];
  return list.some((row) => row.connector_id === CONNECTOR && isConnected(row));
}

/**
 * `returnTo` is this page's own address, crawl included, so the score is
 * still here after Google. `hasModel` decides the last step: with an AI set
 * up the question can be asked, without one the card says what is missing.
 * Asking is a press on a button that reads the question, so it is the
 * person's own send: the canvas opens already working on it, as it does for
 * a question from Home (lib/canvasLinks.js).
 * `loadConnected` and `defaultJustConnected` are for the preview.
 */
export default function AdsNextCard({ projectId = "", hasModel, returnTo = "", loadConnected = readAdsConnected, defaultJustConnected = false }) {
  const { t } = useLingui();
  const router = useRouter();
  const [offer, setOffer] = useState(false);
  const [justConnected, setJustConnected] = useState(defaultJustConnected);
  // "" | "starting" | "browser": the desktop app waits on the system browser.
  const [phase, setPhase] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    // Unknown is not "not connected": a failed read shows nothing.
    loadConnected(projectId).then((connected) => live && setOffer(!connected)).catch(() => {});
    return () => { live = false; };
  }, [projectId, loadConnected]);

  useEffect(() => {
    const arrived = () => { if (consumeConnectorConnected(CONNECTOR)) setJustConnected(true); };
    arrived();
    window.addEventListener(CONNECTOR_CONNECTED_EVENT, arrived);
    return () => window.removeEventListener(CONNECTOR_CONNECTED_EVENT, arrived);
  }, []);

  async function connect() {
    setPhase("starting");
    setFailed(false);
    try {
      // A redirect is already leaving this page, so the button stays busy.
      if ((await startConnectorOAuth(CONNECTOR, { returnTo })) === "browser") setPhase("browser");
    } catch {
      setPhase("");
      setFailed(true);
    }
  }

  if (!justConnected && !offer) return null;
  const question = t`Which ad is wasting my money?`;

  return (
    <Card size="lg" className="@container">
      <div className="flex flex-col gap-4 @xl:flex-row @xl:items-center">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background [&_img]:size-6 [&_svg]:size-6" aria-hidden>
          {LOGOS[CONNECTOR]}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">
            {justConnected ? <Trans>Google Ads is connected</Trans> : <Trans>Now see which ad is wasting your money</Trans>}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground" role={justConnected ? "status" : undefined}>
            {!justConnected ? (
              <Trans>Connect Google Ads and Duct reads what each ad costs and what it brings back. Nothing changes until you say yes.</Trans>
            ) : hasModel ? (
              <Trans>Ask Duct about your ads. The answer shows the numbers it used.</Trans>
            ) : (
              <Trans>Pick your AI in the card above, then ask Duct which ad is wasting your money.</Trans>
            )}
          </p>
          {failed && (
            <p className="mt-1 text-sm text-destructive" role="alert"><Trans>Google didn&rsquo;t open. Please try again.</Trans></p>
          )}
        </div>
        {!justConnected ? (
          <Button type="button" variant="outline" className="shrink-0 self-start @xl:self-center" onClick={connect} disabled={phase === "starting"}>
            {phase === "starting" && <Spinner className="size-4" />}
            {phase === "browser" ? <Trans>Waiting for your browser…</Trans> : <Trans>Connect Google Ads</Trans>}
          </Button>
        ) : hasModel ? (
          <Button type="button" variant="outline" className="shrink-0 self-start @xl:self-center" onClick={() => router.push(sendToCanvas(question))}>
            {question} <ArrowRight aria-hidden />
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
