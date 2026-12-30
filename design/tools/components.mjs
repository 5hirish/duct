// The design system's components: every part in app/src/components/ui that a
// screen picks between, plus the canon patterns built from them. `scene` is the
// /preview scene the preview is captured from; `canon` names the rows of
// app/DESIGN.md's canon table whose rule becomes the README, word for word.
// `summary` is the README's first sentence, which the system's page shows as
// the component's one line. `example` is the markup that mounts it from the
// system's bundle: ds-bundle.mjs puts it on the component's API card, and the
// specimen board renders every one. `parts` narrows a card to some of a
// file's components when two cards share the file.

// The values an example's {{ holes }} read: a board that mounts the examples
// (ds-check.mjs, the Components page) returns these from its renderVals. A
// slider's value is an array, which a hole cannot write as a literal.
export const EXAMPLE_VALS = { level: [2] };

export const COMPONENTS = [
  // Actions
  { name: "Button", group: "Actions", scene: "ui-button", canon: ["Destructive action (the button that opens that confirm)"], source: ["app/src/components/ui/button.tsx"], summary: "Six variants and four sizes, chosen by name at the call site: one primary per screen, destructive tinted red at rest.", example: `<div class="flex flex-wrap items-center gap-2">
  <x-import component-from-global-scope="Duct.Button"><x-import component-from-global-scope="Duct.Icon" name="Plus"></x-import>New project</x-import>
  <x-import component-from-global-scope="Duct.Button" variant="outline" size="sm">Cancel</x-import>
  <x-import component-from-global-scope="Duct.Button" variant="destructive">Delete project</x-import>
  <x-import component-from-global-scope="Duct.Button" variant="ghost" size="icon" aria-label="More actions"><x-import component-from-global-scope="Duct.Icon" name="MoreHorizontal"></x-import></x-import>
</div>`, },

  // Forms
  { name: "Input", group: "Forms", scene: "ui-input", source: ["app/src/components/ui/input.tsx", "app/src/components/ui/label.tsx"], summary: "A single-line field: a rectangle at the control radius with a visible label above it, never a placeholder standing in for one.", example: `<div class="flex flex-col gap-2">
  <x-import component-from-global-scope="Duct.Label" html-for="project-name">Project name</x-import>
  <x-import component-from-global-scope="Duct.Input" id="project-name" default-value="Acme Coffee"></x-import>
</div>`, },
  { name: "Textarea", group: "Forms", scene: "ui-textarea", canon: ["Multi-line field"], source: ["app/src/components/ui/textarea.tsx"], summary: "The one multi-line field: the field radius, growing with its text to a cap and then scrolling.", example: `<div class="flex flex-col gap-2">
  <x-import component-from-global-scope="Duct.Label" html-for="brief">What should the brief cover?</x-import>
  <x-import component-from-global-scope="Duct.Textarea" id="brief" default-value="Last week&#39;s paid search, and why sign-ups dipped on Tuesday."></x-import>
</div>`, },
  { name: "Select", group: "Forms", scene: "ui-select", source: ["app/src/components/ui/select.tsx"], summary: "A Radix select drawn in the app's own surface, never the OS menu; opens as a popper below its trigger.", example: `<x-import component-from-global-scope="Duct.Select" default-value="28">
  <x-import component-from-global-scope="Duct.SelectTrigger" class="w-48" aria-label="Date range"><x-import component-from-global-scope="Duct.SelectValue"></x-import></x-import>
  <x-import component-from-global-scope="Duct.SelectContent">
    <x-import component-from-global-scope="Duct.SelectItem" value="7">Last 7 days</x-import>
    <x-import component-from-global-scope="Duct.SelectItem" value="28">Last 28 days</x-import>
  </x-import>
</x-import>`, },
  { name: "Checkbox", group: "Forms", scene: "ui-checkbox", source: ["app/src/components/ui/checkbox.tsx"], summary: "A square check filled with the primary orange when on, always beside its label.", example: `<div class="flex items-center gap-2">
  <x-import component-from-global-scope="Duct.Checkbox" id="weekly" default-checked="{{ true }}"></x-import>
  <x-import component-from-global-scope="Duct.Label" html-for="weekly">Send me the weekly brief</x-import>
</div>`, },
  { name: "Switch", group: "Forms", scene: "ui-switch", source: ["app/src/components/ui/switch.tsx"], summary: "An on/off setting that takes effect at once; the word beside it says what on means.", example: `<div class="flex items-center gap-2">
  <x-import component-from-global-scope="Duct.Switch" id="auto" default-checked="{{ true }}"></x-import>
  <x-import component-from-global-scope="Duct.Label" html-for="auto">Apply small fixes without asking</x-import>
</div>`, },
  { name: "Slider", group: "Forms", scene: "ui-slider", source: ["app/src/components/ui/slider.tsx"], summary: "A stepped or continuous range; a stepped one shows a dot per stop and names the current stop beside its title.", example: `<!-- renderVals() returns { level: [2] } -->
<x-import component-from-global-scope="Duct.Slider" default-value="{{ level }}" max="{{ 4 }}" step="{{ 1 }}" marks="{{ true }}" aria-label="How much Duct does alone" class="w-64"></x-import>`, },

  // Navigation
  { name: "Tabs", group: "Navigation", scene: "ui-tabs", source: ["app/src/components/ui/tabs.tsx"], summary: "Views of one thing, side by side: a hub's sections (Content Studio) or a settings page's parts.", example: `<x-import component-from-global-scope="Duct.Tabs" default-value="plan">
  <x-import component-from-global-scope="Duct.TabsList">
    <x-import component-from-global-scope="Duct.TabsTrigger" value="plan">Plan</x-import>
    <x-import component-from-global-scope="Duct.TabsTrigger" value="posts">Posts</x-import>
    <x-import component-from-global-scope="Duct.TabsTrigger" value="analytics">Analytics</x-import>
  </x-import>
  <x-import component-from-global-scope="Duct.TabsContent" value="plan"><p class="text-sm text-muted-foreground">This week&#39;s plan.</p></x-import>
</x-import>`, },
  { name: "Breadcrumb", group: "Navigation", scene: "ui-breadcrumb", source: ["app/src/components/ui/breadcrumb.tsx"], summary: "A trail of links. The app's own top bar draws its way back through PageHeader (back, trail), so this is for a trail inside content.", example: `<x-import component-from-global-scope="Duct.Breadcrumb"><x-import component-from-global-scope="Duct.BreadcrumbList">
  <x-import component-from-global-scope="Duct.BreadcrumbItem"><x-import component-from-global-scope="Duct.BreadcrumbLink" href="#">Content Studio</x-import></x-import>
  <x-import component-from-global-scope="Duct.BreadcrumbSeparator"></x-import>
  <x-import component-from-global-scope="Duct.BreadcrumbItem"><x-import component-from-global-scope="Duct.BreadcrumbPage">Plan</x-import></x-import>
</x-import></x-import>`, },
  { name: "DropdownMenu", group: "Navigation", scene: "ui-menu", source: ["app/src/components/ui/dropdown-menu.tsx"], summary: "A list of commands under a trigger; it roves focus and swallows Tab, so a form goes in a Popover instead.", example: `<x-import component-from-global-scope="Duct.DropdownMenu" open="{{ true }}" modal="{{ false }}">
  <x-import component-from-global-scope="Duct.DropdownMenuTrigger" class="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-3 text-sm">Sort</x-import>
  <x-import component-from-global-scope="Duct.DropdownMenuContent" align="start">
    <x-import component-from-global-scope="Duct.DropdownMenuItem">Newest first</x-import>
    <x-import component-from-global-scope="Duct.DropdownMenuItem">Needs you first</x-import>
    <x-import component-from-global-scope="Duct.DropdownMenuSeparator"></x-import>
    <x-import component-from-global-scope="Duct.DropdownMenuItem" variant="destructive">Clear filters</x-import>
  </x-import>
</x-import>`, },

  // Layout
  { name: "Page", group: "Layout", scene: "ui-page", canon: ["Page frame"], source: ["app/src/components/ui/page.jsx"], summary: "The page frame every routed screen is built from: Page, PageHeader (the one h1, one line of status, actions, help behind a \"?\"; in the app it is drawn in the top bar, so the page starts with its work) and Section.", parts: ["Page", "PageHeader", "Section", "HelpTip"], example: `<x-import component-from-global-scope="Duct.Page">
  <x-import component-from-global-scope="Duct.PageHeader" title="Projects" status="3 projects · 1 needs you">
    <div dc-slot="actions"><x-import component-from-global-scope="Duct.Button">New project</x-import></div>
  </x-import>
  <x-import component-from-global-scope="Duct.Section" title="Still open" count="{{ 2 }}"><p class="text-sm text-muted-foreground">Rows go here, inside one Card.</p></x-import>
</x-import>`, },
  { name: "TileGrid", group: "Layout", scene: "canon-grid-of-cards", canon: ["Grid of cards"], source: ["app/src/components/ui/page.jsx"], summary: "Every grid of cards: columns from the container, so a known set of four lands 2×2, never three and an orphan.", parts: ["TileGrid"], example: `<x-import component-from-global-scope="Duct.TileGrid" cols="2">
  <x-import component-from-global-scope="Duct.Card">…</x-import>
  <x-import component-from-global-scope="Duct.Card">…</x-import>
</x-import>`, },
  { name: "Card", group: "Layout", scene: "ui-card", canon: ["Card"], source: ["app/src/components/ui/card.tsx"], summary: "The one bordered group: rounded-xl, 24px padding, a footer pinned to the bottom so a row of cards shares a baseline.", example: `<x-import component-from-global-scope="Duct.Card" variant="hero">
  <x-import component-from-global-scope="Duct.CardHeader">
    <x-import component-from-global-scope="Duct.CardTitle">Connect Search Console</x-import>
    <x-import component-from-global-scope="Duct.CardDescription">See which searches bring people in.</x-import>
  </x-import>
  <x-import component-from-global-scope="Duct.CardFooter"><x-import component-from-global-scope="Duct.Button" size="sm">Connect</x-import></x-import>
</x-import>`, },
  { name: "ResponsiveLayout", group: "Layout", scene: "canon-responsive-layout", canon: ["Responsive layout"], source: ["app/src/app/styles/base.css", "app/src/app/styles/app-shell.css", "app/src/components/workspace/SplitWorkspace.jsx", "design/tools/screens.mjs"], summary: "One layout from a phone to a 4K screen: a drawer below 48rem, rows and grids sized by their own container, a centred 81rem column past a laptop, and a bigger root on 4K at 100%." },
  { name: "Table", group: "Layout", scene: "ui-table", source: ["app/src/components/ui/table.tsx"], summary: "For comparing: tabular figures, right-aligned numbers, a sticky header inside its own scroll box.", example: `<x-import component-from-global-scope="Duct.Table">
  <x-import component-from-global-scope="Duct.TableHeader"><x-import component-from-global-scope="Duct.TableRow"><x-import component-from-global-scope="Duct.TableHead">Campaign</x-import><x-import component-from-global-scope="Duct.TableHead" class="text-right">Spend</x-import></x-import></x-import>
  <x-import component-from-global-scope="Duct.TableBody"><x-import component-from-global-scope="Duct.TableRow"><x-import component-from-global-scope="Duct.TableCell">Spring sale</x-import><x-import component-from-global-scope="Duct.TableCell" class="numeric text-right">€1,240</x-import></x-import></x-import>
</x-import>`, },

  // Overlays
  { name: "Popover", group: "Overlays", scene: "ui-popover", source: ["app/src/components/ui/popover.tsx"], summary: "A small form anchored to its trigger (a slider, a radio group), where Tab walks every control and Escape returns.", example: `<x-import component-from-global-scope="Duct.Popover" open="{{ true }}">
  <x-import component-from-global-scope="Duct.PopoverTrigger" class="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm">Budget</x-import>
  <x-import component-from-global-scope="Duct.PopoverContent" align="start"><p class="text-sm">A small form goes here.</p></x-import>
</x-import>`, },
  { name: "Tooltip", group: "Overlays", scene: "ui-tooltip", source: ["app/src/components/ui/tooltip.tsx"], summary: "The name of an icon-only button, or the whole of a clamped line; opens on hover and on keyboard focus.", example: `<x-import component-from-global-scope="Duct.Tooltip" open="{{ true }}">
  <x-import component-from-global-scope="Duct.TooltipTrigger" class="inline-flex size-8 items-center justify-center rounded-lg" aria-label="Refresh"><x-import component-from-global-scope="Duct.Icon" name="RefreshCw"></x-import></x-import>
  <x-import component-from-global-scope="Duct.TooltipContent">Refresh</x-import>
</x-import>`, },
  { name: "Dialog", group: "Overlays", scene: "canon-dialog-actions", canon: ["Dialog actions"], source: ["app/src/components/ui/dialog.tsx", "app/src/components/ui/sheet.tsx"], summary: "A Radix dialog at rounded-2xl with its actions in the footer, below what they act on, primary rightmost.", example: `<x-import component-from-global-scope="Duct.Dialog" open="{{ true }}">
  <x-import component-from-global-scope="Duct.DialogContent">
    <x-import component-from-global-scope="Duct.DialogHeader"><x-import component-from-global-scope="Duct.DialogTitle">Rename project</x-import><x-import component-from-global-scope="Duct.DialogDescription">People on the project see the new name.</x-import></x-import>
    <x-import component-from-global-scope="Duct.Input" default-value="Acme Coffee" aria-label="Project name"></x-import>
    <x-import component-from-global-scope="Duct.DialogFooter"><x-import component-from-global-scope="Duct.Button" variant="outline">Cancel</x-import><x-import component-from-global-scope="Duct.Button">Save</x-import></x-import>
  </x-import>
</x-import>`, },
  { name: "ConfirmDialog", group: "Overlays", scene: "canon-destructive-confirm", canon: ["Destructive confirm"], source: ["app/src/components/ui/confirm-dialog.jsx", "app/src/components/ui/alert-dialog.tsx"], summary: "\"Are you sure?\" for anything that cannot be undone: the title quotes the object, the action is verb + noun.", example: `<x-import component-from-global-scope="Duct.ConfirmDialog" open="{{ true }}" title="Delete “Acme Coffee”?" description="Its briefs, plans and connections go with it. This can&#39;t be undone." action="Delete project" destructive="{{ true }}"></x-import>`, },
  { name: "Lightbox", group: "Overlays", scene: "ui-lightbox", source: ["app/src/components/ui/lightbox.jsx"], summary: "A picture at full size over a dimmed app, closed by Escape, a click outside or its close button.", example: `<x-import component-from-global-scope="Duct.Lightbox" open="{{ true }}" src="/_blob/…" alt="The plan, full size"></x-import>`, },
  { name: "CornerNotice", group: "Overlays", scene: "canon-corner-notification", canon: ["Corner notification"], source: ["app/src/components/ui/corner-notice.jsx"], summary: "The bottom-right card that tells you something without interrupting; a notice that tells outranks one that asks.", example: `<x-import component-from-global-scope="Duct.CornerNotice" icon="CheckCircle2" title="Brief ready">Last week&#39;s numbers are in.
  <div dc-slot="actions"><x-import component-from-global-scope="Duct.Button" size="sm">Open</x-import></div>
</x-import>`, },

  // Status
  { name: "Badge", group: "Status", scene: "ui-badge", canon: ["Status badge"], source: ["app/src/components/ui/badge.tsx"], summary: "A word of state in a capsule: success, warning, info or destructive tint the ground and colour the text.", example: `<div class="flex items-center gap-2">
  <x-import component-from-global-scope="Duct.Badge" variant="success">Live</x-import>
  <x-import component-from-global-scope="Duct.Badge" variant="warning">Needs you</x-import>
</div>`, },
  { name: "Progress", group: "Status", scene: "ui-progress", source: ["app/src/components/ui/progress.tsx"], summary: "How far through a known amount of work, in the primary orange on a muted track.", example: `<x-import component-from-global-scope="Duct.Progress" value="{{ 60 }}" aria-label="Import progress" class="w-64"></x-import>`, },
  { name: "Spinner", group: "Status", scene: "canon-busy-indicator", canon: ["Busy indicator"], source: ["app/src/components/ui/spinner.jsx"], summary: "A request in flight from an action (a button, a poll); never for content that has a shape.", example: `<x-import component-from-global-scope="Duct.Button" disabled="{{ true }}"><x-import component-from-global-scope="Duct.Spinner"></x-import>Saving…</x-import>`, },
  { name: "Skeleton", group: "Status", scene: "canon-loading-a-page", canon: ["Loading a page or a pane", "Content reveal after a load"], source: ["app/src/components/ui/skeleton.tsx", "app/src/components/ui/reveal.jsx"], summary: "The loaded layout's shape in muted blocks under one sheen, swapped for the content with a short fade.", example: `<x-import component-from-global-scope="Duct.SkeletonList" rows="{{ 3 }}" label="Loading projects"></x-import>`, },
  { name: "PipelineProgress", group: "Status", scene: "canon-long-running-agent-work", canon: ["Long-running agent work"], source: ["app/src/components/PipelineProgress.jsx"], summary: "An agent's run as a ladder of steps with a rotating subtitle: done steps dim, nothing moves." },
  { name: "InlineError", group: "Status", scene: "canon-inline-error", canon: ["Inline error"], source: ["app/DESIGN.md (a pattern of utilities; no component of its own)"], summary: "A failure said where it happened: one destructive line with role=\"alert\", or the boxed variant for a section." },

  // Empty and first-run
  { name: "EmptyState", group: "Empty states", scene: "canon-empty-state-whole-surface", canon: ["Empty state (whole surface)", "Empty state (inside a stable layout)"], source: ["app/src/components/ui/empty-state.jsx"], summary: "A dashed panel with one icon, one line and a verb-first action; its example slot shows the filled surface below.", example: `<x-import component-from-global-scope="Duct.EmptyState" icon="Inbox" title="Nothing needs you.">Duct checks your sources every morning.
  <div dc-slot="actions"><x-import component-from-global-scope="Duct.Button" variant="outline">Connect a source</x-import></div>
</x-import>`, },
  { name: "FirstRun", group: "Empty states", scene: "canon-first-run", canon: ["First-run"], source: ["app/src/components/insights/desk/DeskDayOne.jsx", "app/src/components/content/ConnectorGate.jsx"], summary: "A first visit shows what Duct already knows and a short checklist, never \"No X yet\": an empty board teaches nothing." },

  // Agent
  { name: "QuestionsCard", group: "Agent", scene: "canon-agent-question-pick-from-options", canon: ["Agent question (pick from options)"], source: ["app/src/components/workspace/QuestionsCard.jsx", "app/src/components/workspace/PauseCard.jsx"], summary: "An agent's question as full-width option rows, a label and one clause each, with an Other row that opens in place." },

  // Text
  { name: "ClampText", group: "Text", scene: "canon-truncated-text-2-lines", canon: ["Truncated text (2+ lines)"], source: ["app/src/components/ui/clamp-text.tsx"], summary: "Model-written text held to N lines, with the whole string in a tooltip on hover and focus.", example: `<x-import component-from-global-scope="Duct.ClampText" lines="{{ 2 }}" text="Sign-ups fell 18% on Tuesday after the Google Ads budget ran out at 2 pm; the campaign restarted Wednesday."></x-import>`, },
];
