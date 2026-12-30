"use client";

// One live example per canon row in DESIGN.md.
//
// The rule text is NOT here — it is parsed out of DESIGN.md by `canon.js`, and
// joined to these by `id`. This file only answers "what does the rule look
// like", using the real components with real props.
//
// A row with no entry here is a GAP, and the catalogue says so rather than
// quietly listing twelve of thirteen. That is the same move as the type-scale
// ratchet: make the shortfall a number on screen, and closing it becomes a
// task instead of a good intention.
//
// Every example must be the pattern as DESIGN.md states it, not an
// approximation. An example that drifts is worse than a missing one — a
// missing one is honest.

import { useState } from "react";
import { CalendarDays, CircleAlert, Inbox, LayoutGrid, List } from "lucide-react";

import DeskDayOne from "@/components/insights/desk/DeskDayOne";
import PipelineProgress from "@/components/PipelineProgress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Page, PageHeader, Section, TileGrid } from "@/components/ui/page";
import { BarFrame } from "./shell";
import { Textarea } from "@/components/ui/textarea";
import { Button, buttonVariants } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorCard } from "@/components/ui/error-card";
import { PinCard } from "@/components/artifacts/PinCard";
import DocEditor from "@/components/docs/DocEditor";
import { ASK_TINT, AskHeading } from "@/components/workspace/AskCard";
import EntityAvatar from "@/components/connections/EntityAvatar";
import EmptyState from "@/components/ui/empty-state";
import { ClampText, ClampTooltipContent, clampClass } from "@/components/ui/clamp-text";
import { DialogFooter } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton, SkeletonDocument, SkeletonList } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { StepStatus } from "@/lib/agentSteps";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import PauseCard from "@/components/workspace/PauseCard";
import { AgentEvent } from "@/lib/agentEvents";
import { canonId } from "./canon";

// One object for good: the editor takes a new one for a newer version.
const CATALOGUE_DOC = { id: "v1", groupId: "g", version: 1, title: "Signups brief", content: "# Signups are down\n\nClick and type. It saves itself.\n" };

/** `Segmented` holding its own choice, so the arrow keys can be tried. */
function SegmentedDemo({ options, ...props }) {
  const [value, setValue] = useState(options[0].value);
  return <Segmented {...props} options={options} value={value} onChange={setValue} />;
}

const PLAN_VIEWS = [
  { value: "list", label: "List", icon: List },
  { value: "kanban", label: "Kanban", icon: LayoutGrid },
  { value: "calendar", label: "Calendar", icon: CalendarDays },
];

/** A labelled specimen, so several variants of one rule read as one rule. */
function Specimen({ label, children }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

// The screen bands of "Responsive layout", drawn to scale (a tenth of the
// window's width): where the navigation is, how wide the page column runs,
// and whether a rail sits beside it. A schematic of regions, not a screen:
// the real screens at each size are the canvas's "As built" page.
const LAYOUT_BANDS = [
  { w: 390, label: "390 · phone", note: "Drawer behind the top bar; one column", nav: "bar", column: 1 },
  { w: 820, label: "820 · iPad portrait", note: "Sidebar; one column, a rail drops below it", nav: "side", column: 1 },
  { w: 1100, label: "1100 · desktop app", note: "Sidebar; a rail beside the column once it fits", nav: "side", column: 1, rail: true },
  { w: 1180, label: "1180 · iPad landscape", note: "Sidebar; a workspace splits chat and document", nav: "side", column: 1, rail: true },
  { w: 1440, label: "1440 · laptop", note: "Sidebar; the page fills its 81rem cap", nav: "side", column: 1, rail: true },
  { w: 2560, label: "2560 · 4K at 150%", note: "The 81rem column centres; a board keeps the edge", nav: "side", column: 1296 / 2304, rail: true },
  { w: 3840, label: "3840 · 4K at 100%", note: "Root ×1.5: reads as the 2560 screen", nav: "side", scale: 1.5, column: (1296 * 1.5) / 3456, rail: true },
];

function LayoutBand({ band }) {
  const k = 0.1;
  const side = band.nav === "side" ? 256 * (band.scale || 1) * k : 0;
  // The page column inside the main area's padding: the whole width up to
  // the cap, then the capped share of it, centred.
  const block = (band.w * k - side - 8) * band.column;
  const rail = band.rail ? Math.max(block * 0.25, 4) : 0;
  return (
    <Specimen label={band.label}>
      <div className="flex overflow-hidden rounded-md border bg-background" style={{ width: band.w * k, height: 96 }} aria-hidden>
        {band.nav === "side" && <div className="shrink-0 border-r bg-muted" style={{ width: side }} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {band.nav === "bar" && <div className="h-2.5 shrink-0 border-b bg-muted" />}
          <div className="flex flex-1 justify-center p-1">
            <div className="flex gap-0.5" style={{ width: block }}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="h-1.5 w-2/3 rounded-sm bg-foreground/60" />
                <div className="flex-1 rounded-sm bg-primary/25" />
                {!band.rail && band.w >= 640 && <div className="h-3 rounded-sm bg-muted-foreground/25" />}
              </div>
              {band.rail && <div className="shrink-0 rounded-sm bg-muted-foreground/25" style={{ width: rail }} />}
            </div>
          </div>
        </div>
      </div>
      <span className="text-xs text-muted-foreground">{band.note}</span>
    </Specimen>
  );
}

const EXAMPLES = {
  "Responsive layout": () => (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-5">
      {LAYOUT_BANDS.map((band) => <LayoutBand key={band.w} band={band} />)}
    </div>
  ),

  // The specimens render the primitives, never a copy of their markup: a
  // catalogue entry that hand-rolls the thing it documents is how forks start.
  "Page frame": () => (
    <BarFrame page>
    <Page>
      <PageHeader title="Changes" status="1 change set waiting for you" help="Agents propose, you approve." />
      <Section title="All changes">
        <Card className="gap-0 p-0">
          <div className="border-b px-4 py-3 text-sm">Pause Performance Max, keep brand search</div>
          <div className="px-4 py-3 text-sm">Add negatives from last week&rsquo;s search terms</div>
        </Card>
      </Section>
    </Page>
    </BarFrame>
  ),

  Card: () => (
    <Card>
      <CardHeader>
        <CardTitle>Home</CardTitle>
        <CardDescription>Nine sources connected. Last brief two days ago.</CardDescription>
      </CardHeader>
      <CardFooter className="text-xs text-muted-foreground">Updated 2 hours ago</CardFooter>
    </Card>
  ),

  "Grid of cards": () => (
    <TileGrid cols={2}>
      <Card size="sm">
        <CardTitle>Search Console</CardTitle>
        <CardDescription>Which searches bring people in, and which ones stopped.</CardDescription>
        <CardFooter className="text-xs text-muted-foreground">Not connected</CardFooter>
      </Card>
      <Card size="sm">
        <CardTitle>Stripe</CardTitle>
        <CardDescription>The revenue every other number should answer to.</CardDescription>
        <CardFooter className="text-xs text-muted-foreground">Not connected</CardFooter>
      </Card>
    </TileGrid>
  ),

  "Multi-line field": () => (
    <Textarea
      aria-label="Short description"
      defaultValue="AI interior design and virtual staging. Upload a photo of any room and get a photorealistic redesign in seconds."
    />
  ),

  "Busy indicator": () => (
    <div className="flex flex-wrap items-center gap-6">
      <Specimen label="On its own">
        <Spinner label="Loading connectors" />
      </Specimen>
      <Specimen label="Inheriting currentColor in a button">
        <Button size="sm" variant="secondary" disabled>
          <Spinner />
          Checking…
        </Button>
      </Specimen>
    </div>
  ),

  "Long-running agent work": () => (
    <PipelineProgress
      stages={[
        { id: "collect", label: "Collecting data" },
        { id: "check", label: "Checking the numbers" },
        { id: "synthesise", label: "Synthesising", virtual: true },
      ]}
      steps={[
        { step_id: "collect", status: StepStatus.SUCCESS },
        { step_id: "check", status: StepStatus.RUNNING },
      ]}
      activeId="synthesise"
      synthesising
      lines={[
        "Reading Search Console…",
        "Reconciling spend against conversions…",
        "Looking for the number that moved…",
      ]}
    />
  ),

  // Two containers, one set of components: the second is what a phone at 150%
  // text leaves a card. German, because its labels are the longest we ship.
  "Label in a narrow space": () => (
    <div className="flex flex-wrap items-start gap-6">
      {["26rem", "11rem"].map((width) => (
        <Specimen key={width} label={width}>
          <div className="@container max-w-full" style={{ width }}>
            <Card size="sm" className="items-start gap-3">
              <Button size="lg">Suchanfragen finden, die ich gewinnen kann</Button>
              <Badge variant="outline">Noch nicht verbunden</Badge>
              <Tabs defaultValue="all">
                <TabsList>
                  <TabsTrigger value="all">Alles</TabsTrigger>
                  <TabsTrigger value="changes">Änderungen</TabsTrigger>
                  <TabsTrigger value="documents">Dokumente</TabsTrigger>
                </TabsList>
              </Tabs>
            </Card>
          </div>
        </Specimen>
      ))}
    </div>
  ),

  "One of a few, applied at once (a view, a period, a level)": () => (
    <div className="flex flex-wrap items-start gap-6">
      <Specimen label="default, beside a small button">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedDemo aria-label="Plan view" options={PLAN_VIEWS} />
          <Button size="sm" variant="outline">New plan</Button>
        </div>
      </Specimen>
      <Specimen label='size="sm"'>
        <SegmentedDemo size="sm" aria-label="Zoom" options={[1.25, 1.5, 2].map((n) => ({ value: n, label: `${n}×` }))} />
      </Specimen>
      <Specimen label="disabled">
        <SegmentedDemo disabled aria-label="Plan view" options={PLAN_VIEWS} />
      </Specimen>
      <Specimen label="11rem, German">
        <div className="@container w-44">
          <SegmentedDemo
            aria-label="Zeitraum"
            options={[
              { value: "since", label: "Seit dem letzten Mal" },
              { value: 7, label: "7 Tage" },
              { value: 14, label: "14 Tage" },
            ]}
          />
        </div>
      </Specimen>
    </div>
  ),

  "Status badge": () => (
    <div className="flex flex-wrap gap-2">
      <Badge>Connected</Badge>
      <Badge variant="secondary">Draft</Badge>
      <Badge variant="destructive">Failed</Badge>
      <Badge variant="outline">Coming soon</Badge>
    </div>
  ),

  "Destructive confirm": () => (
    // Always open: a confirm nobody can see is not a specimen — which is also
    // why four `window.confirm` calls survived a design pass, since /preview
    // could not render one. The anatomy is the rule: title quotes the object,
    // body states scope and irreversibility, action is verb + noun.
    <ConfirmDialog
      open
      title="Disconnect “Google Search Console”?"
      description="Duct forgets these credentials. Reports and scheduled runs that read from Search Console stop working until you connect it again, and reconnecting means signing in with Google once more."
      cancel="Keep it"
      action="Disconnect"
      destructive
    />
  ),

  "Destructive action (the button that opens that confirm)": () => (
    <div className="flex flex-wrap items-center gap-6">
      <Specimen label="Button">
        <Button size="sm" variant="destructive">
          Delete project
        </Button>
      </Specimen>
      <Specimen label="AlertDialogAction, which defaults to primary">
        <button type="button" className={buttonVariants({ variant: "destructive" })}>
          Disconnect
        </button>
      </Specimen>
    </div>
  ),

  "Dialog actions": () => (
    <div className="rounded-xl border bg-card p-4">
      <p className="text-sm font-medium">Rename project</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Everyone on the project sees the new name.
      </p>
      {/* Destructive/secondary left, primary rightmost — and it reverses to
          primary-first when the row stacks, which the phone frame shows. */}
      <DialogFooter className="mt-4">
        <Button size="sm" variant="secondary">
          Cancel
        </Button>
        <Button size="sm">Save name</Button>
      </DialogFooter>
    </div>
  ),

  // The specimen renders `ui/empty-state` rather than restating its markup:
  // this row is the reason the component exists, and a catalogue entry that
  // hand-rolls the thing it documents is how the four forks started.
  "Empty state (whole surface)": () => (
    <EmptyState
      icon={Inbox}
      title="No briefs yet"
      actions={<Button size="sm">Connect a source</Button>}
    >
      Connect a source and Duct writes the first one for you.
    </EmptyState>
  ),

  // Same component, teaching instead of reporting: the `example` slot takes
  // the real filled component over invented props, dimmed and out of the
  // accessibility tree.
  "Empty state (with an example)": () => (
    <EmptyState
      icon={Inbox}
      title="No briefs yet"
      exampleLabel="Example brief"
      actions={<Button size="sm">Connect a source</Button>}
      example={
        <div className="rounded-xl border bg-card p-5">
          <p className="text-sm font-medium">Ads says 4,212. Stripe settled 1,890.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Nobody had compared them. The gap is refunds and failed cards.
          </p>
        </div>
      }
    >
      Connect a source and Duct writes the first one for you.
    </EmptyState>
  ),

  "Empty state (inside a stable layout)": () => (
    <div className="rounded-xl border bg-card p-5">
      <p className="text-sm font-medium">Needs you</p>
      {/* One muted line in place, so the surrounding layout does not jump
          between the empty and the loaded state. */}
      <p className="mt-2 text-xs text-muted-foreground">Nothing needs you right now.</p>
    </div>
  ),

  "First-run": () => (
    <DeskDayOne hasProject sourceCount={0} hasThread={false} onAsk={() => {}} />
  ),

  "Inline error": () => (
    <div className="flex flex-col gap-4">
      <Specimen label="Field or row level">
        <p role="alert" className="text-sm text-destructive">
          That project name is already taken.
        </p>
      </Specimen>
      <Specimen label="Section level">
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          <CircleAlert className="mb-1.5 size-4" aria-hidden="true" />
          Search Console rejected the credentials. Reconnect it to keep this report running.
        </div>
      </Specimen>
    </div>
  ),

  "Something failed where a piece of work would be (a frame, a pane)": () => (
    <ErrorCard title="This report did not load" action={<Button size="sm" variant="outline">Try again</Button>}>
      Duct could not be reached. Nothing is lost.
    </ErrorCard>
  ),

  "Comment on the work": () => (
    <div className="flex flex-wrap items-start gap-6">
      <PinCard className="static w-80" style={{}} label="the headline" text="" onText={() => {}} onSend={() => {}} still />
      <PinCard
        className="static w-80"
        style={{}}
        label="the headline"
        still
        text=""
        onText={() => {}}
        onSend={() => {}}
        onResolve={() => {}}
        onClose={() => {}}
        thread={{ messages: [{ role: "user", text: "Is this the whole month?" }, { role: "assistant", text: "Up to the 14th. I put the date in." }] }}
      />
    </div>
  ),

  "Asking before a tool runs": () => (
    <div className={`max-w-sm space-y-3 rounded-xl border p-4 ${ASK_TINT}`}>
      <AskHeading mark={<EntityAvatar name="OpenSEO" />} reason="It shows how often “budget app” is searched.">
        Let this app read keyword volume in OpenSEO?
      </AskHeading>
      <div className="flex gap-2 pl-7.5">
        <Button size="sm">Allow</Button>
        <Button size="sm" variant="secondary">Don’t allow</Button>
      </div>
    </div>
  ),

  "A document (Markdown)": () => (
    <div className="@container h-96 overflow-y-auto rounded-lg border border-border">
      <div className="flex min-h-full flex-col *:flex-1">
        <DocEditor doc={CATALOGUE_DOC} revise={async () => ({ id: "v2", version: 2 })} />
      </div>
    </div>
  ),

  "Corner notification": () => (
    // Rendered in place rather than fixed to the corner, so it can be measured
    // beside the others. The `toast` SURFACE puts it where it really sits.
    <div className="w-[min(24rem,100%)] rounded-xl border bg-card p-4 shadow-lg" role="status">
      <p className="text-sm font-medium">Update ready</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Restart Duct to pick up version 1.4.
      </p>
      <div className="mt-3 flex gap-2">
        <Button size="sm">Restart now</Button>
        <Button size="sm" variant="ghost">
          Later
        </Button>
      </div>
    </div>
  ),

  "Loading a page": () => (
    <div className="flex flex-col gap-4">
      <Specimen label="Skeleton mirroring the loaded layout">
        <div className="rounded-xl border bg-card p-5">
          <div className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-lg" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-1/3" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          </div>
          <Skeleton className="mt-4 h-24 w-full rounded-lg" />
        </div>
      </Specimen>
      <Specimen label="A list (SkeletonList)">
        <SkeletonList rows={3} />
      </Specimen>
      <Specimen label="A document (SkeletonDocument)">
        <div className="rounded-xl border bg-card p-5">
          <SkeletonDocument />
        </div>
      </Specimen>
    </div>
  ),

  "Agent question (pick from options)": () => (
    <PauseCard
      pause={{
        event: AgentEvent.QUESTIONS_REQUIRED,
        interrupt_id: "catalogue-question",
        questions: [
          {
            question: "Where should next month's plan go?",
            multiSelect: false,
            options: [
              { label: "Keep the current plan", description: "The 23 days as scheduled." },
              { label: "Change the mix", description: "More cheat sheets, fewer talking heads." },
              { label: "Start over", description: "A new angle for one audience." },
            ],
          },
        ],
      }}
      onAnswer={() => {}}
    />
  ),

  "Truncated text (2+ lines)": () => (
    // The case the rule exists for: an agent-written finding title long
    // enough to run a fixed-height card or rail off-screen if it isn't capped.
    <div className="flex max-w-sm flex-col gap-6">
      <Specimen label="Self-contained — its own tab stop, clamp and tooltip trigger">
        <ClampText
          text="North-star window: Next 90 days: get net new MRR positive and keep it there. Measured 30-day position — $219.95 of new MRR against $297.86 lost to failed payments plus $209.88 sitting past-due, so the window is still net negative."
          className="text-sm"
        />
      </Specimen>
      <Specimen label="Inside an existing Link — clampClass + ClampTooltipContent on that element, no second tab stop">
        <Tooltip>
          <TooltipTrigger asChild>
            <a href="#" className="text-sm font-medium underline-offset-2 hover:underline">
              <span className={clampClass(2)}>
                Checked Search Console: organic clicks up 18% week over week, led by
                three pages that moved onto page one after last month&rsquo;s content
                refresh landed in the index.
              </span>
            </a>
          </TooltipTrigger>
          <ClampTooltipContent text="Checked Search Console: organic clicks up 18% week over week, led by three pages that moved onto page one after last month's content refresh landed in the index." />
        </Tooltip>
      </Specimen>
    </div>
  ),
};

/**
 * Scene-shaped entries, so the frame resolves `?scene=canon-…` with no special
 * case and every device, theme, lens and inspection call works unchanged.
 */
export const CATALOGUE = Object.entries(EXAMPLES).map(([job, render]) => ({
  id: canonId(job),
  group: "Canon",
  title: job,
  state: "canonical",
  render,
}));

export const CATALOGUE_BY_ID = new Map(CATALOGUE.map((c) => [c.id, c]));
