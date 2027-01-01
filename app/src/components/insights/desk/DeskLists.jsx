"use client";

// Threads and the documents they produced, in two tabs.
//
// They are not the same list at two zoom levels: a THREAD has a state (paused,
// answered, ran unattended) and a DOCUMENT has a type and a version. Both are
// pinnable, and a pin means one thing in both places — float to the top of your
// own tab. Not a shared shelf: mixing types in one pinned strip makes "pinned"
// mean something different from the list it sits above.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, FileBarChart2, Table2, Image as ImageIcon, Pin } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/page";
import { canvasThreadHref } from "@/lib/canvasLinks";
import { artifactLook, pinnedFirst } from "@/lib/desk";
import { capitalize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useRelativeTime } from "./useRelativeTime";

// A document says what it is before you read its name.
const LOOKS = {
  brief: { Icon: FileText, className: "bg-primary/15 text-brand" },
  report: { Icon: FileBarChart2, className: "bg-info/15 text-info" },
  data: { Icon: Table2, className: "bg-success/15 text-success" },
  image: { Icon: ImageIcon, className: "bg-muted text-muted-foreground" },
};

// The words for artifactLook()'s codes; `kind` is the artifact's own kind
// string, an enum the catalogue does not translate.
const LOOK_LABEL = {
  brief: msg`Brief`,
  report: msg`Report`,
  data: msg`Data`,
  image: msg`Image`,
  document: msg`Document`,
};

function lookLabel(look, i18n) {
  if (look.code === "kind") return capitalize(look.kind);
  return LOOK_LABEL[look.code] ? i18n._(LOOK_LABEL[look.code]) : "";
}

/** A thread's state, in the words someone would use out loud. The run status
 *  comes from the list route, so a thread stuck on a question or a rejected
 *  key says so here, before anyone opens it. */
function threadState(conv, i18n) {
  if (conv.status === "archived") return { label: i18n._(msg`Closed`), className: "text-muted-foreground" };
  switch (conv.run_status) {
    case "running":
      return { label: i18n._(msg`Working…`), className: "text-brand animate-pulse" };
    case "paused":
      return { label: i18n._(msg`Needs you`), className: "text-warning font-medium" };
    case "failed":
      return { label: i18n._(msg`Failed`), className: "text-destructive font-medium" };
    case "cancelled":
      return { label: i18n._(msg`Stopped`), className: "text-muted-foreground" };
    default:
      break;
  }
  if (conv.last_seq === 0) return { label: i18n._(msg`Not started`), className: "text-muted-foreground" };
  return { label: i18n._(msg`Open`), className: "text-brand" };
}

function PinButton({ pinned, onToggle, label }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      aria-pressed={pinned}
      aria-label={pinned ? t`Unpin ${label}` : t`Pin ${label}`}
      className={cn(
        "rounded p-0.5 transition-opacity",
        pinned
          ? "text-brand opacity-100"
          // Revealed by hover, so shown outright where there is none (touch),
          // the same rule RowMeta follows in the transcript.
          : "text-muted-foreground opacity-0 group-hover:opacity-70 focus-visible:opacity-100 [@media(hover:none)]:opacity-70"
      )}
    >
      <Pin className="size-3.5" fill={pinned ? "currentColor" : "none"} />
    </button>
  );
}

// A row asks its own list how wide it is, not the page: on a tablet the desk
// puts this list in a column half the page wide, and the page's width said
// "five columns" while the row had 520px, crushing every title to two
// letters (check:layout at 820 and 1180, 2026-11-23). The four columns past
// the title need ~490px of their own, so they appear from 42rem of list.
function Row({ children, onClick }) {
  return (
    <div
      role="link"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="group grid cursor-pointer grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 border-b border-border px-4 py-3 outline-none transition-colors last:border-0 hover:bg-accent/50 focus-visible:bg-accent/50 @2xl/rows:grid-cols-[20px_minmax(0,1fr)_130px_110px_150px]"
    >
      {children}
    </div>
  );
}

// Rows a tab shows before "Show all". The desk is a summary: a project with a
// year of threads must not make Home a year long (DESIGN.md, "Content
// awareness": rank and bound).
const RECENT_LIMIT = 5;

function ShowAll({ total, open, onToggle }) {
  if (total <= RECENT_LIMIT) return null;
  return (
    <div className="pt-2">
      <Button variant="ghost" size="sm" onClick={onToggle} aria-expanded={open}>
        {open ? <Trans>Show fewer</Trans> : <Plural value={total} one="Show all #" other="Show all #" />}
      </Button>
    </div>
  );
}

export default function DeskLists({ conversations, artifacts, onPinThread, onPinArtifact }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const [tab, setTab] = useState("threads");
  const [allThreads, setAllThreads] = useState(false);
  const [allDocs, setAllDocs] = useState(false);

  const threads = pinnedFirst(conversations, (c) => c.last_active_at || c.created_at);
  const docs = pinnedFirst(artifacts, (a) => a.created_at);
  const ago = useRelativeTime();

  // Nothing yet on either list: say nothing. The composer below is the
  // invitation, and two empty tabs above it explaining that they are empty
  // were the noise the 2026-11-02 audit counted.
  if (threads.length === 0 && docs.length === 0) return null;

  return (
    <Section title={<Trans>Recent</Trans>}>
    <Tabs value={tab} onValueChange={setTab} className="gap-3">
      <TabsList>
        <TabsTrigger value="threads"><Trans>Conversations</Trans></TabsTrigger>
        <TabsTrigger value="artifacts"><Trans>Documents</Trans></TabsTrigger>
      </TabsList>

      <TabsContent value="threads">
        {threads.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            <Trans>No conversations yet.</Trans>
          </p>
        ) : (
          <Card className="@container/rows gap-0 overflow-hidden p-0">
            {(allThreads ? threads : threads.slice(0, RECENT_LIMIT)).map((conv) => {
              const state = threadState(conv, i18n);
              const title = conv.title || t`Untitled thread`;
              const messageCount = conv.last_seq;
              return (
                <Row
                  key={conv.id}
                  onClick={() => router.push(canvasThreadHref(conv.id))}
                >
                  <PinButton
                    pinned={Boolean(conv.pinned)}
                    label={conv.title || t`thread`}
                    onToggle={() => onPinThread(conv)}
                  />
                  <span className="truncate text-sm font-medium" title={title}>
                    {title}
                  </span>
                  <span className={cn("hidden text-xs @2xl/rows:block", state.className)}>
                    {state.label}
                  </span>
                  <span className="hidden text-xs text-muted-foreground @2xl/rows:block">
                    {ago(conv.last_active_at || conv.created_at)}
                  </span>
                  <span className="hidden text-xs text-muted-foreground @2xl/rows:block">
                    {messageCount ? <Plural value={messageCount} one="# message" other="# messages" /> : "—"}
                  </span>
                </Row>
              );
            })}
          </Card>
        )}
        <ShowAll total={threads.length} open={allThreads} onToggle={() => setAllThreads((v) => !v)} />
      </TabsContent>

      <TabsContent value="artifacts">
        {docs.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            <Trans>No documents yet.</Trans>
          </p>
        ) : (
          <Card className="@container/rows gap-0 overflow-hidden p-0">
            {(allDocs ? docs : docs.slice(0, RECENT_LIMIT)).map((doc) => {
              const look = artifactLook(doc);
              const { Icon, className } = LOOKS[look.tone] || LOOKS.data;
              // Opening a document opens the thread that wrote it on the
              // canvas, with the document already on screen — a brief you
              // cannot question is just a PDF.
              const href = doc.conversation_id
                ? canvasThreadHref(doc.conversation_id, doc.id)
                : `/artifacts/${doc.id}`;
              const title = doc.title || doc.filename || t`Untitled`;
              const version = doc.version;
              const versionCount = doc.version_count;
              return (
                <Row key={doc.id} onClick={() => router.push(href)}>
                  <PinButton
                    pinned={Boolean(doc.pinned)}
                    label={doc.title || t`document`}
                    onToggle={() => onPinArtifact(doc)}
                  />
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-lg",
                        className
                      )}
                      aria-hidden
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <span
                      className="truncate text-sm font-medium"
                      title={title}
                    >
                      {title}
                    </span>
                  </span>
                  <span className="hidden text-xs text-muted-foreground @2xl/rows:block">
                    {lookLabel(look, i18n)}
                  </span>
                  <span className="hidden text-xs text-muted-foreground @2xl/rows:block">
                    {versionCount > 1 ? t`v${version} of ${versionCount}` : t`v${version}`}
                  </span>
                  <span className="hidden text-xs text-muted-foreground @2xl/rows:block">
                    {ago(doc.created_at)}
                  </span>
                </Row>
              );
            })}
          </Card>
        )}
        <ShowAll total={docs.length} open={allDocs} onToggle={() => setAllDocs((v) => !v)} />
      </TabsContent>
    </Tabs>
    </Section>
  );
}
