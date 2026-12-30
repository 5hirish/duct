"use client";

// Activity — the project's audit trail, read as a person reads it: what waits
// for them first (WaitingChanges, the one hero), then what happened, by day,
// one sentence a line. The log writes a row per lifecycle transition; a change
// set's transitions fold into one line with its trail (lib/activityFeed.js).
// Filter by category, or scope to a single conversation via ?conversation_id=
// (linked from audit chats) to read that chat's proposals, auto-applies,
// rollbacks, and artifacts as one timeline.

import Link from "next/link";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { History, LockKeyhole } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { getActiveProject } from "../../../lib/projects";
import { hasAuthToken, isSessionExpired } from "../../../lib/authFetch";
import LoadError from "@/components/LoadError";
import EmptyState from "@/components/ui/empty-state";
import { listActivity } from "../../../lib/activityApi";
import { listChangeSets } from "../../../lib/executionApi";
import { FILTERS, toEntries, todayCount, waitingChangeSets } from "../../../lib/activityFeed";
import { Button } from "@/components/ui/button";
import { SkeletonList } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Page, PageHeader } from "@/components/ui/page";
import ActivityDays from "@/components/activity/ActivityDays";
import WaitingChanges from "@/components/activity/WaitingChanges";

// The user's words for the three views ("Changes", as the sidebar says, not
// the backend's "execution"); the categories they map to are lib/activityFeed's.
const FILTER_LABELS = {
  all: msg`Everything`,
  changes: msg`Changes`,
  documents: msg`Documents`,
};

function ActivityFeed() {
  const { t, i18n } = useLingui();
  const searchParams = useSearchParams();
  const conversationId = searchParams.get("conversation_id") || "";

  const [project, setProject] = useState(null);
  const [signedIn, setSignedIn] = useState(true);
  const [category, setCategory] = useState("");
  const [items, setItems] = useState(null); // null = loading
  const [nextBefore, setNextBefore] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setProject(getActiveProject());
    setSignedIn(hasAuthToken());
  }, []);

  // Bumped by the error panel's retry — the load lives in an effect, so a
  // dependency is how you ask it to run again.
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  useEffect(() => {
    if (!project?.id || !signedIn) {
      if (project !== null) setItems([]);
      return;
    }
    let alive = true;
    setItems(null);
    setError("");
    listActivity({ projectId: project.id, conversationId, category })
      .then((body) => {
        if (!alive) return;
        setItems(body.items);
        setNextBefore(body.next_before);
      })
      .catch((err) => {
        // A retired session is already redirecting to sign-in; anything shown
        // here would only flash past on the way out.
        if (!alive || isSessionExpired(err)) return;
        setItems([]);
        setError(err.message || "");
      });
    return () => {
      alive = false;
    };
  }, [project, signedIn, conversationId, category, reloadKey]);

  const loadMore = useCallback(() => {
    if (!nextBefore || !project?.id) return;
    setLoadingMore(true);
    listActivity({ projectId: project.id, conversationId, category, before: nextBefore })
      .then((body) => {
        setItems((prev) => [...(prev || []), ...body.items]);
        setNextBefore(body.next_before);
      })
      .catch((err) => {
        if (isSessionExpired(err)) return;
        setError(err.message || "");
      })
      .finally(() => setLoadingMore(false));
  }, [nextBefore, project, conversationId, category]);

  // The proposals still waiting, for the card above the trail. Read from the
  // review queue, not the log: the log says a change was proposed, only the
  // change set says it is still unanswered. A failure here costs the card and
  // nothing else, so it is not an error on the page.
  const [changeSets, setChangeSets] = useState([]);
  useEffect(() => {
    if (!project?.id || !signedIn || conversationId) return;
    let alive = true;
    listChangeSets()
      .then((rows) => alive && setChangeSets(Array.isArray(rows) ? rows : []))
      .catch(() => alive && setChangeSets([]));
    return () => {
      alive = false;
    };
  }, [project, signedIn, conversationId, reloadKey]);

  // One clock per render pass, so a group heading and its rows agree on "today".
  const now = useMemo(() => new Date(), [items]);
  const entries = useMemo(() => toEntries(items || []), [items]);
  const waiting = useMemo(() => waitingChangeSets(changeSets, project?.id), [changeSets, project]);
  const today = todayCount(entries, { hasOlder: Boolean(nextBefore), now });
  const filter = FILTERS.find((f) => f.category === category) || FILTERS[0];

  return (
    <Page width="reading" className="gap-6">
      <PageHeader
        title={<Trans>Activity</Trans>}
        status={
          conversationId ? (
            <Trans>
              One conversation ·{" "}
              <Link href="/activity" className="underline underline-offset-2">
                show all
              </Link>
            </Trans>
          ) : items === null ? null : today.count === 0 ? (
            <Trans>Nothing yet today</Trans>
          ) : today.capped ? (
            <Plural value={today.count} other="#+ things today" />
          ) : (
            <Plural value={today.count} one="# thing today" other="# things today" />
          )
        }
      />

      {/* A filter on the feed, so the feed's first row and not the bar's. */}
      <Tabs
        value={filter.id}
        onValueChange={(id) => setCategory((FILTERS.find((f) => f.id === id) || FILTERS[0]).category)}
      >
        <TabsList>
          {FILTERS.map((f) => (
            <TabsTrigger key={f.id} value={f.id}>
              {i18n._(FILTER_LABELS[f.id])}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {!conversationId && <WaitingChanges sets={waiting} />}

      {!signedIn && (
        <div>
          <EmptyState
            icon={LockKeyhole}
            title={t`Sign in to see project activity`}
            actions={
              <Button size="sm" asChild>
                <Link href="/"><Trans>Sign in</Trans></Link>
              </Button>
            }
          >
            <Trans>
              Every entry names who did it, so the trail starts once there is an account to
              name.
            </Trans>
          </EmptyState>
        </div>
      )}

      {signedIn && items === null && (
        <SkeletonList rows={5} label={t`Loading activity`} />
      )}

      {signedIn && error && (
        <LoadError what={t`this project's activity`} detail={error} onRetry={reload} />
      )}

      {signedIn && !error && items && items.length === 0 && (
        <div>
          <EmptyState
            icon={History}
            title={t`No activity yet`}
            // One action, not two. The obvious second was "see what needs
            // approval", and on a project with no activity there is nothing
            // to approve — a button that lands on another empty page is worse
            // than no button, because it spends the reader's trust as well as
            // their click.
            actions={
              <Button size="sm" asChild>
                <Link href="/insights/organic-growth"><Trans>Ask a question</Trans></Link>
              </Button>
            }
          >
            <Trans>Proposals, approvals and rollbacks land here.</Trans>
          </EmptyState>
        </div>
      )}

      {signedIn && entries.length > 0 && <ActivityDays entries={entries} now={now} />}

      {signedIn && nextBefore && (
        <Button variant="ghost" size="sm" className="self-center" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? <Trans>Loading…</Trans> : <Trans>Show older</Trans>}
        </Button>
      )}
    </Page>
  );
}

export default function ActivityPage() {
  const { t } = useLingui();

  // useSearchParams requires a Suspense boundary in the App Router.
  return (
    <Suspense
      fallback={
        <Page>
          <PageHeader title={<Trans>Activity</Trans>} />
          <SkeletonList rows={5} label={t`Loading activity`} />
        </Page>
      }
    >
      <ActivityFeed />
    </Suspense>
  );
}
