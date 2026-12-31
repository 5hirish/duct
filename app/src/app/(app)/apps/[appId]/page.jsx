"use client";

// One app on its own screen (#915): the newest version of a listed app,
// drawn whole, with its Pin beside its name.
//
// The address holds the app's group id, which every version shares, so a pin
// and a bookmark both survive a new version of the app. The list says which
// version this person is served (`artifact_id`: the newest, or their own
// version of it, #982), and the page reads that row (`getArtifact`, which
// carries the source and the run the view needs).
//
// Only what is listed under Apps opens here. An id that is not on the
// project's list (unlisted since, another project's, a report's) gets the
// same "not here" as one that never existed: the list is the page's answer
// to "is this an app of yours".
//
// Duct's chat is beside the app, closed until Ask Duct is pressed (#981):
// the Canvas agent, told which app this is (`AppChat`, in the split every
// workspace uses, `AppBeside`). Whether it is open is remembered per app in
// this browser. Nothing about it is asked of the server, and nothing runs,
// until it is first opened; with it closed the page is what it was.
// A request the app hands over (`ask_duct`) opens it and is typed there for
// the person to send, and when Duct finishes a turn the app is told the
// project changed and reads again (`AppPageContext`).
//
// She can have the app itself changed from that chat (#982). Her version
// takes the app's place for her alone, here, at this address: one line above
// the app says so and holds Undo (`AppChangeLine`). While a new version is
// read the one on screen stays, so the chat beside it is never torn down.

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import AppBeside, { AskDuctButton } from "@/components/apps/AppBeside";
import { AppAccessLine } from "@/components/apps/AppCard";
import AppChangeLine from "@/components/apps/AppChangeLine";
import AppChat from "@/components/apps/AppChat";
import PinToggle, { PinRefusalNote } from "@/components/apps/PinToggle";
import { AppPageContext } from "@/components/artifacts/host/AppView";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import LoadError from "@/components/LoadError";
import { Button } from "@/components/ui/button";
import EmptyState from "@/components/ui/empty-state";
import { Page, PageHeader } from "@/components/ui/page";
import { Reveal } from "@/components/ui/reveal";
import { SkeletonDocument } from "@/components/ui/skeleton";
import { useLeaveOnProjectSwitch } from "@/hooks/useActiveProjectId";
import { useApps } from "@/hooks/useApps";
import { useChatBeside } from "@/hooks/useChatBeside";
import { APPS_ROUTE, isPinned, pinCount } from "@/lib/appPins";
import { answerOwnVersion, notifyAppsChanged } from "@/lib/appsApi";
import { VersionAction, changeLine } from "@/lib/ownVersion";
import { getArtifact } from "@/lib/artifactsApi";
import { isSessionExpired } from "@/lib/authFetch";
import { cn } from "@/lib/utils";

const HTTP_NOT_FOUND = 404;
// As wide as StoredArtifactRun lets a document be, and starting under the title.
const APP_COLUMN = "max-w-6xl";
// The line above the app: the app's column, less the rem an app pads its own content with.
const LINE_COLUMN = "mx-4 mt-3 max-w-[70rem]";
// The page is a window (.app-main-fill): each box down to the app's frame passes on the height that is left.
const FILLS = "min-h-0 flex-1";
export default function AppPage() {
  const { t } = useLingui();
  const { appId } = useParams();
  const { apps, pins, maxPins, members, projectId, loading, error, refusal, togglePin, retry } = useApps();
  const [row, setRow] = useState(null);
  const [problem, setProblem] = useState(null); // { missing, detail } once the row's read has failed
  const [attempt, setAttempt] = useState(0);
  // An app belongs to one project: switching under it would leave another
  // project's app on screen beside the new project's name.
  useLeaveOnProjectSwitch(APPS_ROUTE);

  const app = apps.find((listed) => listed.app_id === appId) || null;
  const listedId = app?.app_id || "";
  // Read again when the list names another version than the one on screen:
  // a newer one, her own in its place, or the app as made after an Undo.
  const served = app?.artifact_id || "";
  const onScreen = useRef("");

  useEffect(() => {
    if (!projectId || !listedId || !served) return undefined;
    let alive = true;
    // Another app, or another project's: nothing of the last one stays. A new
    // version of the same app replaces the one on screen when it has arrived.
    const sameApp = onScreen.current === `${projectId}:${listedId}`;
    onScreen.current = `${projectId}:${listedId}`;
    if (!sameApp) setRow(null);
    setProblem(null);
    getArtifact(served)
      .then((stored) => { if (alive) setRow(stored); })
      .catch((err) => {
        // A retired session is already on its way to sign-in.
        if (!alive || isSessionExpired(err)) return;
        setProblem({ missing: err?.status === HTTP_NOT_FOUND, detail: err?.message || "" });
      });
    return () => { alive = false; };
  }, [projectId, listedId, served, attempt]);

  const missing = (!loading && !error && !app) || Boolean(problem?.missing);
  const failed = !missing && Boolean(error || problem);
  const title = app?.title || row?.title || t`App`;
  const { full } = pinCount(pins, maxPins);
  const shown = !missing && !failed && Boolean(row);
  const chat = useChatBeside(listedId, projectId);
  // Her own version of this app (#982): which line stands above it, and her answers to it.
  const [undone, setUndone] = useState(false);
  useEffect(() => setUndone(false), [listedId, projectId]);
  const line = shown ? changeLine(app, { making: chat.session.making, undone }) : "";
  const shownVersion = app?.changed?.artifactId || "";
  const answerVersion = useCallback(async (action) => {
    await answerOwnVersion(projectId, listedId, action, shownVersion);
    setUndone(action === VersionAction.UNDO);
  }, [projectId, listedId, shownVersion]);
  // A turn ended, or a version was stored mid-turn: ask which version she is served now.
  const { turnEnded } = chat;
  const afterTurn = useCallback(() => {
    turnEnded();
    notifyAppsChanged();
  }, [turnEnded]);

  return (
    // The top bar is this page's header, so under it the app starts at once; anything else gets a page's air.
    <Page className={cn(FILLS, !shown && "pt-8")}>
      <PageHeader
        back={{ href: APPS_ROUTE, label: t`Apps` }}
        title={title}
        status={app && !missing ? <AppAccessLine app={app} members={members} className="text-sm" /> : null}
        actions={app && !missing && (
          <>
            {/* The one way to Duct from here: kept on a phone, where the other controls fold. */}
            {shown && <AskDuctButton open={chat.open} onToggle={chat.toggle} />}
            <PinToggle compact title={title} pinned={isPinned(pins, app.app_id)} full={full} onToggle={() => togglePin(app.app_id)} />
          </>
        )}
        // The app's Access list opens on this line where the bar has no room for it (AppAccess).
        stateListed={shown}
      />

      {missing && (
        <EmptyState
          icon={LayoutGrid}
          title={t`That app isn’t here`}
          actions={
            <Button size="sm" asChild>
              <Link href={APPS_ROUTE}><Trans>See your apps</Trans></Link>
            </Button>
          }
        >
          <Trans>It may have been removed, or it belongs to another project.</Trans>
        </EmptyState>
      )}

      {failed && (
        <LoadError
          what={t`this app`}
          detail={error || problem?.detail}
          onRetry={error ? retry : () => setAttempt((n) => n + 1)}
        />
      )}

      {!missing && !failed && !row && <SkeletonDocument label={t`Loading the app`} />}

      {shown && (
        <AppBeside
          name={title}
          open={chat.open}
          bring={chat.bring}
          working={chat.session.working}
          chat={chat.opened && (
            <AppChat
              projectId={projectId}
              app={app}
              draft={chat.asked}
              fresh={chat.fresh}
              onExample={chat.type}
              onNew={chat.startNew}
              onCanvas={chat.onCanvas}
              onTurnEnded={afterTurn}
              onAppChanged={notifyAppsChanged}
              onSession={chat.setSession}
              stopper={chat.stopper}
            />
          )}
        >
          <AppPageContext.Provider value={chat.forApp}>
            <Reveal className={cn("flex flex-col gap-3", FILLS)}>
              <PinRefusalNote refusal={refusal} max={maxPins} className="mt-3" />
              {/* On the column the app's own content keeps inside its frame (a rem in from each
                  side of it), so it reads as a line about what is under it. */}
              <AppChangeLine line={line} app={app} onAnswer={answerVersion} className={LINE_COLUMN} />
              {/* The cap is given here too: StoredArtifactRun centres its column
                  in whatever holds it, which on a wide screen moved the app's
                  left edge off its title's (check:layout, at 2560 and 3840). */}
              <StoredArtifactRun artifact={row} className={APP_COLUMN} fill />
            </Reveal>
          </AppPageContext.Provider>
        </AppBeside>
      )}
    </Page>
  );
}
