"use client";

// Artifact library — durable agent outputs (reports first) for the active
// project. Lists the newest version per artifact group as the same thumbnail
// cards a thread's pane shows, so a document is recognised by its own first
// screen rather than by an icon; click through to the viewer at
// /artifacts/[artifactId].

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FileText, LockKeyhole } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { ArtifactGallery } from "@/components/artifacts/ArtifactCards";
import { getActiveProject } from "../../../lib/projects";
import { hasAuthToken, isSessionExpired } from "../../../lib/authFetch";
import LoadError from "@/components/LoadError";
import EmptyState from "@/components/ui/empty-state";
import { listArtifacts } from "../../../lib/artifactsApi";
import { listAssets } from "../../../lib/contentApi";
import { isClip } from "../../../lib/mediaAssets";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Page, PageHeader } from "@/components/ui/page";

// The row's `type` (service/artifact_store.py `artifact_type`): the kinds of
// job the canvas takes on, and the pictures and clips Duct made (content
// assets, read beside the artifacts). A filter shows only when the project
// has one of its type, so no tab opens onto an empty page.
const TYPE_TABS = [
  { value: "report", label: msg`Reports` },
  { value: "dashboard", label: msg`Dashboards` },
  { value: "app", label: msg`Apps` },
  { value: "document", label: msg`Documents` },
  { value: "media", label: msg`Media` },
];
const TYPE_LABEL = {
  report: msg`Report`,
  dashboard: msg`Dashboard`,
  app: msg`App`,
  document: msg`Document`,
  media: msg`Picture`,
};
// backend service/generated_media.py: every picture and clip a tool made.
const GENERATED = "generated";

/** A picture or clip as a library row, dated for the shared order. */
const mediaRow = (asset) => ({ id: asset.id, type: "media", asset, created_at: asset.created_at });
// The whole library in one read, so a filter is instant and its count true.
const LIBRARY_LIMIT = 200;

export default function ArtifactsPage() {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const [project, setProject] = useState(null);
  const [signedIn, setSignedIn] = useState(true);
  const [type, setType] = useState("");
  const [items, setItems] = useState(null); // null = loading
  const [error, setError] = useState("");

  useEffect(() => {
    setProject(getActiveProject());
    setSignedIn(hasAuthToken());
  }, []);

  useEffect(() => {
    if (!project?.id || !signedIn) {
      if (project !== null) setItems([]);
      return;
    }
    let alive = true;
    setItems(null);
    setError("");
    // Media is a second list: one that fails leaves the documents standing.
    Promise.all([
      listArtifacts({ projectId: project.id, limit: LIBRARY_LIMIT }),
      listAssets(project.id, { assetType: GENERATED }).catch(() => []),
    ])
      .then(([rows, assets]) => {
        if (!alive) return;
        const media = (Array.isArray(assets) ? assets : []).map(mediaRow);
        const at = (row) => Date.parse(row.created_at) || 0;
        setItems([...rows, ...media].sort((a, b) => at(b) - at(a)));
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
  }, [project, signedIn]);

  const projectName = project?.name || t`this project`;
  const counts = {};
  for (const row of items || []) counts[row.type] = (counts[row.type] || 0) + 1;
  const filters = TYPE_TABS.filter((tab) => counts[tab.value]);
  const shown = type && counts[type] ? items.filter((row) => row.type === type) : items;
  const label = (doc) => {
    if (doc.asset && isClip(doc.asset)) return t`Clip`;
    const name = TYPE_LABEL[doc.type] ? i18n._(TYPE_LABEL[doc.type]) : "";
    return Number.isFinite(doc.meta?.overall_score) ? `${name || doc.kind} · ${doc.meta.overall_score}` : name;
  };

  return (
    <Page>
      <PageHeader
        title={<Trans>Documents</Trans>}
        status={<Trans>Everything Duct made for {projectName}</Trans>}
        actions={
          filters.length > 1 && (
            <Tabs value={type && counts[type] ? type : ""} onValueChange={setType}>
              <TabsList>
                <TabsTrigger value=""><Trans>All</Trans></TabsTrigger>
                {filters.map((tab) => (
                  <TabsTrigger key={tab.value} value={tab.value}>
                    {i18n._(tab.label)}
                    <span className="ml-1.5 tabular-nums text-muted-foreground">{counts[tab.value]}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          )
        }
      />

      {!signedIn && (
        <div>
          <EmptyState
            icon={LockKeyhole}
            title={t`Sign in to see your saved documents`}
            actions={
              <Button size="sm" asChild>
                <Link href="/"><Trans>Sign in</Trans></Link>
              </Button>
            }
          >
            <Trans>Reports are stored against your account, so they survive the tab that made them.</Trans>
          </EmptyState>
        </div>
      )}

      {signedIn && items === null && (
        <div
          className="@container grid grid-cols-2 gap-3 @lg:grid-cols-3 @2xl:grid-cols-4"
          role="status"
          aria-label={t`Loading artifacts`}
        >
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-[3/4] rounded-xl" />
          ))}
        </div>
      )}

      {signedIn && error && <LoadError what={t`your artifacts`} detail={error} />}

      {signedIn && !error && items && items.length === 0 && (
        <div>
          <EmptyState
            icon={FileText}
            title={t`No documents yet`}
            actions={
              <>
                <Button size="sm" asChild>
                  <Link href="/audit/seo"><Trans>Run an SEO audit</Trans></Link>
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link href="/insights/organic-growth"><Trans>Ask a question</Trans></Link>
                </Button>
              </>
            }
          >
            <Trans>Every report Duct writes lands here, with each version kept.</Trans>
          </EmptyState>
        </div>
      )}

      {signedIn && items && items.length > 0 && (
        // `@container` because the gallery sizes its columns by its parent,
        // the way it does inside a split pane, not by the window.
        <div className="@container">
          <ArtifactGallery
            docs={shown}
            onOpen={(doc) => router.push(`/artifacts/${doc.id}`)}
            labelFor={label}
          />
        </div>
      )}
    </Page>
  );
}
