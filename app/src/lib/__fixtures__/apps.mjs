// Solo's apps (#915): nine small tools as the Apps page lists them and as the
// artifact store holds them, for /preview and for the fixture backend
// (scripts/shots/routes/apps.mjs). Solo is the fictional budgeting app for
// freelancers of solo-story.mjs; nothing here is real.
//
// Each app is a stored row of the `react` kind (lib/designedReport.js
// `appArtifact`): a manifest, a schema, the source the host builds when it
// draws the app, and the run that source is handed as `data`.
//
// Daily brief, Planner, Post studio and SEO audit are the real ones: the apps Duct ships
// (src/shipped-apps, through lib/shippedApps.gen.js), with the tools they
// declare, so each card shows the cover the app really draws where it has no
// host. The other five are a few lines each, enough for a card's look inside
// to be recognisably one app and not another, and declare no tool.
//
// No JSON import: Node reads this file as plainly as the app's bundler does.

import { SHIPPED_APPS } from "../shippedApps.gen.js";

const DAILY_BRIEF = SHIPPED_APPS["daily-brief"];
const PLANNER = SHIPPED_APPS.planner;
const POST_STUDIO = SHIPPED_APPS["post-studio"];
const SEO_AUDIT = SHIPPED_APPS["seo-audit"];

/** The cap the fixtures answer with (`max_pins`; MAX_PINNED_APPS in backend service/apps.py). */
export const FIXTURE_MAX_PINS = 5;

const RUN_CONTENT_TYPE = "application/vnd.duct.artifact-run+json";
const RUNTIME_ARTIFACT_ID = "duct/artifacts/runtime";
const PROJECT_ID = "solo";

const uuid = (prefix, n) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const versionId = (n) => uuid("a995c0de", n);
const groupId = (n) => uuid("a9959000", n);

// What every one of these apps is handed: its title and the one sentence it
// opens on. The numbers an app shows are written into its source.
const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "A small tool Duct's agent built",
  type: "object",
  required: ["title", "verdict"],
  additionalProperties: false,
  properties: {
    title: { type: "string", minLength: 1, maxLength: 240 },
    verdict: { type: "string", minLength: 1, maxLength: 640 },
  },
};

const BUDGET = `import { useState } from "react";
export default function App({ data }) {
  const [moved, setMoved] = useState(300);
  const lost = Math.round(moved / 20);
  const gained = Math.round(moved / 8.8);
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight">{data.verdict}</h1>
      <label className="flex flex-col gap-2 text-muted-foreground">
        Move €{moved} a month from Performance Max
        <input type="range" min="0" max="600" step="50" value={moved} onChange={(e) => setMoved(Number(e.target.value))} />
      </label>
      <div className="flex items-end justify-between gap-6">
        <dl className="flex flex-col gap-3 text-lg">
          <div className="flex gap-6"><dt className="w-24 text-muted-foreground">Lost</dt><dd><b>{lost}</b></dd></div>
          <div className="flex gap-6"><dt className="w-24 text-muted-foreground">Gained</dt><dd><b>{gained}</b></dd></div>
        </dl>
        <p className="rounded-2xl bg-muted px-8 py-5 text-center"><b className="block text-4xl">+{gained - lost}</b>signups</p>
      </div>
    </main>
  );
}
`;

const LATE_FEE = `import { useState } from "react";
export default function App({ data }) {
  const [invoice, setInvoice] = useState(1200);
  const [days, setDays] = useState(18);
  const [rate, setRate] = useState(8);
  const interest = (invoice * (rate / 100) * days) / 365;
  const money = (n) => "€" + n.toFixed(2);
  const field = (label, value, set) => (
    <label className="flex flex-1 flex-col gap-1 text-sm text-muted-foreground">
      {label}
      <input className="rounded-lg border px-3 py-2 text-base text-foreground" type="number" value={value} onChange={(e) => set(Number(e.target.value))} />
    </label>
  );
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight">{data.verdict}</h1>
      <p className="text-muted-foreground">For freelancers in the EU. Three numbers in, one out.</p>
      <div className="flex gap-4">
        {field("Invoice", invoice, setInvoice)}
        {field("Days late", days, setDays)}
        {field("Rate a year, %", rate, setRate)}
      </div>
      <p className="rounded-2xl bg-muted px-6 py-5">
        <span className="text-sm text-muted-foreground">You can add</span>
        <b className="block text-4xl">{money(interest + 40)}</b>
        <span className="text-sm text-muted-foreground">{money(interest)} interest, plus the €40 flat fee.</span>
      </p>
    </main>
  );
}
`;

const TOPICS = `export default function App({ data }) {
  const topics = [
    [1300, "quarterly tax estimate freelancer"],
    [880, "invoice template for designers"],
    [590, "how much to set aside for tax"],
  ];
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight">{data.verdict}</h1>
      <table className="w-full text-left text-lg">
        <tbody>
          {topics.map(([searches, query]) => (
            <tr key={query} className="border-t">
              <td className="w-28 py-3"><b>{searches.toLocaleString("en")}</b></td>
              <td className="py-3">{query}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-sm text-muted-foreground">Searches a month · Search Console</p>
    </main>
  );
}
`;

const HASHTAGS = `export default function App({ data }) {
  const tags = ["#freelancelife", "#latepayments", "#invoicing", "#selfemployed", "#smallbusiness"];
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight">{data.verdict}</h1>
      <p className="rounded-2xl bg-muted px-6 py-5 text-lg">Client paying late again? Three things that get you paid this week.</p>
      <ul className="flex flex-wrap gap-3">
        {tags.map((tag) => <li key={tag} className="rounded-full border px-4 py-2 text-lg">{tag}</li>)}
      </ul>
    </main>
  );
}
`;

const NUMBERS = `export default function App({ data }) {
  const weeks = [["Trials", 61, 48], ["Signups", 34, 27], ["Spend", 70, 82]];
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <h1 className="text-3xl font-bold leading-tight">{data.verdict}</h1>
      <p className="text-muted-foreground">8–14 Sep · Google Ads, Stripe</p>
      <div className="flex flex-col gap-5">
        {weeks.map(([name, before, now]) => (
          <div key={name} className="flex flex-col gap-2">
            <span className="flex justify-between text-lg"><b>{name}</b><span>{now > before ? "+" : ""}{Math.round(((now - before) / before) * 100)}%</span></span>
            <span className="block h-3 rounded-full bg-muted"><span className="block h-3 rounded-full bg-foreground" style={{ width: now + "%" }} /></span>
          </div>
        ))}
      </div>
    </main>
  );
}
`;

// In the order the server lists them: Duct's own first, then by title. `n`
// makes an app's ids, so each app Duct ships later takes the next number and
// no other app's id moves.
const APPS = [
  {
    n: 1, title: DAILY_BRIEF.title, source: "duct", shipped: DAILY_BRIEF.key, icon: DAILY_BRIEF.icon, version: 3,
    description: DAILY_BRIEF.manifest.description,
    verdict: DAILY_BRIEF.run.verdict, app: DAILY_BRIEF.app, capabilities: DAILY_BRIEF.manifest.capabilities,
  },
  {
    n: 8, title: PLANNER.title, source: "duct", shipped: PLANNER.key, icon: PLANNER.icon, version: 1,
    description: PLANNER.manifest.description,
    verdict: PLANNER.run.verdict, app: PLANNER.app, capabilities: PLANNER.manifest.capabilities,
  },
  {
    n: 9, title: POST_STUDIO.title, source: "duct", shipped: POST_STUDIO.key, icon: POST_STUDIO.icon, version: 1,
    description: POST_STUDIO.manifest.description,
    verdict: POST_STUDIO.run.verdict, app: POST_STUDIO.app, capabilities: POST_STUDIO.manifest.capabilities,
  },
  {
    n: 7, title: SEO_AUDIT.title, source: "duct", shipped: SEO_AUDIT.key, icon: SEO_AUDIT.icon, version: 1,
    description: SEO_AUDIT.manifest.description,
    verdict: SEO_AUDIT.run.verdict, app: SEO_AUDIT.app, capabilities: SEO_AUDIT.manifest.capabilities,
  },
  {
    n: 2, title: "Ad budget planner", source: "member", icon: "chart-pie", version: 4,
    description: "A plan for next month’s ad spend. It changes nothing.",
    verdict: "Move €300 to brand search?", code: BUDGET,
  },
  {
    n: 3, title: "Blog topic finder", source: "member", icon: "search", version: 2,
    description: "Topics people search for that you haven’t covered.",
    verdict: "3 topics you haven’t covered", code: TOPICS,
  },
  {
    n: 4, title: "Hashtag helper", source: "member", icon: "hash", version: 7,
    description: "Picks the tags for a post you wrote. Made by Dana Reyes.",
    verdict: "Tags for this post", code: HASHTAGS,
  },
  {
    n: 5, title: "Late-fee calculator", source: "member", icon: "calculator", version: 3,
    description: "Blog readers work out what a late invoice owes them.",
    verdict: "What does a late invoice owe you?", code: LATE_FEE,
  },
  {
    n: 6, title: "Weekly numbers", source: "member", icon: "chart-column", version: 1,
    description: "Trials, signups and spend on one page.",
    verdict: "Returns up, signups down", code: NUMBERS,
  },
];

const UPDATED_AT = "2026-09-14T07:05:00+00:00";

/** The nine apps as `GET /api/user/apps` lists them. `shipped` is the key an app of Duct's ships under, "" for one a member made. */
export const SOLO_APPS = APPS.map((app) => ({
  app_id: groupId(app.n),
  artifact_id: versionId(app.n),
  title: app.title,
  description: app.description,
  source: app.source,
  shipped: app.shipped || "",
  icon: app.icon,
  version: app.version,
  updated_at: UPDATED_AT,
}));

/** Each app's newest version as `GET /api/user/artifacts/{id}` returns it, by that id. */
export const SOLO_APP_ROWS = Object.fromEntries(APPS.map((app) => [versionId(app.n), {
  id: versionId(app.n),
  group_id: groupId(app.n),
  project_id: PROJECT_ID,
  kind: "custom-report",
  type: "app",
  content_type: RUN_CONTENT_TYPE,
  title: app.title,
  version: app.version,
  has_content: false,
  created_at: UPDATED_AT,
  meta: {
    artifact_id: RUNTIME_ARTIFACT_ID,
    artifact_version: "1.1.0",
    layout: null,
    schema: SCHEMA,
    sections: [],
    app: app.app || { entry: "App.jsx", files: { "App.jsx": app.code } },
    manifest: {
      $schema: "https://getduct.ai/schemas/artifact/v1.json",
      id: RUNTIME_ARTIFACT_ID,
      version: "1.1.0",
      title: app.title,
      description: app.description,
      display: ["page"],
      app: { kind: "react", source: "src/App.jsx", runtime: "react@18", entry: "index.html", data: "data.schema.json" },
      // Only an app that calls its host declares anything.
      ...(app.capabilities ? { capabilities: app.capabilities } : {}),
    },
  },
  structured_json: { title: app.title, verdict: app.verdict },
}]));

// The order Maya pinned them in, which is not the order they are listed in:
// the sidebar keeps hers.
const PINNED_IN_ORDER = [1, 7, 8, 2, 5].map(groupId);

/**
 * `GET /api/user/apps` for Solo, with the first `pinned` of Maya's pins.
 * `members` is the project's head count: 1 reads "Only you" on a card.
 */
export function appsResponse({ pinned = 3, members = 1, apps = SOLO_APPS } = {}) {
  const listed = new Set(apps.map((app) => app.app_id));
  return {
    apps,
    pins: PINNED_IN_ORDER.slice(0, pinned).filter((id) => listed.has(id)),
    max_pins: FIXTURE_MAX_PINS,
    members,
  };
}
