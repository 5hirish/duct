// The artifact format's rules, as code.
//
// An artifact is a small thing Duct can show and keep: a report, a widget, an
// app. The audit report is the first (src/artifacts/site-health). This module
// is what every artifact is held to, whoever made it, and it is where five
// decisions live so they are made once:
//
//   1. An artifact is one self-contained folder: its manifest, its entry,
//      every file the entry needs and its icons. Nothing in it points
//      outside the folder (`checkBundle`). That folder is what is saved,
//      published and, later, installed.
//   2. The data is the contract and the view is free. A run of an artifact
//      is plain data held to the artifact's own schema (`validate`); the
//      layout binds to it by JSON Pointer (`resolve`). A refresh writes data
//      and nothing else, so two runs can be compared in code, and a run that
//      breaks the contract is never shown (`FAILURE.contract`).
//   3. The manifest's own fields carry everything a W3C web app manifest
//      needs (`toWebAppManifest`), and `display` already has "window", so
//      "add to home screen" and "its own window" are a transform at install
//      time, never a second manifest or a re-publish.
//   4. A page that is the artifact's own talks to its host in MCP Apps
//      messages (spec 2026-01-26: JSON-RPC 2.0 over postMessage), so the same
//      page runs in a frame, a desktop window or another MCP Apps host. What
//      the spec has no word for travels under Duct's own prefix and is safe
//      for any other host to ignore.
//   5. A carousel and a video are not new kinds of artifact. They are any
//      artifact with a `stage`: a fixed frame that runs along pages or along
//      time (`stageOf`). What it can be saved as is a list of media types
//      (`exports`), so the manifest never names a file format as what the
//      artifact is. The host moves it with one request (`SEEK`), and the
//      preview, a check and an export all use that same request.
//
// The reference for people is docs/engineering/artifact-format.md.
//
// Plain module, no imports: `npm test` exercises it under Node.

/** Where an artifact may be shown. "window" is reserved (see 3 above). */
export const DISPLAY = ["tile", "page", "window"];

/**
 * What a manifest's `app` can be. "react" is source the host builds into
 * `entry`, a page like a "static" app's (lib/reactApp.js).
 */
export const APP_KINDS = ["layout", "static", "react"];

/**
 * What a stage runs along: the seconds of a video, or the pages of a
 * carousel. One word per way of moving, so a later one ("steps" for a
 * tap-through story) is an addition here and a host that does not know it
 * refuses the artifact.
 */
export const STAGE_ALONG = ["time", "pages"];

// --- The manifest ------------------------------------------------------------------

const NAME = "[a-z0-9][a-z0-9-]*";
const RANGE = "(@[\\^~]?\\d+(\\.\\d+){0,2})?";
// A path inside the folder: relative, no "..", no scheme.
const PATH = "^(?!/)(?!.*\\.\\.)(?![A-Za-z][A-Za-z0-9+.-]*:)[A-Za-z0-9_./-]+$";
const CONNECTOR = `^${NAME}/(connector|mcp)/${NAME}$`;
// Any CSS colour, as a browser and a web app manifest both take it. Whether a
// pair is legible on the host's cards is the host's check, not the schema's.
const COLOUR = "^[#a-zA-Z][^;{}<>]{2,63}$";
// A frame in pixels, written as the web app manifest writes an icon's size.
const SIZE = "^[1-9]\\d{1,4}x[1-9]\\d{1,4}$";
// An IANA media type an artifact can be saved as.
const MEDIA_TYPE = "^(video|image|audio|application)/[a-z0-9][a-z0-9.+-]*$";

export const ARTIFACT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://getduct.ai/schemas/artifact/v1.json",
  type: "object",
  required: ["id", "version", "title", "description"],
  // Its own app, or a template it is a version of: never both. A brand's
  // version brings values, not code.
  oneOf: [{ required: ["app"] }, { required: ["template"] }],
  additionalProperties: false,
  properties: {
    $schema: { type: "string" },
    id: { type: "string", pattern: `^${NAME}/artifacts/${NAME}$` },
    version: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" },
    // The tile's name and the installed app's: short enough for both.
    title: { type: "string", minLength: 1, maxLength: 60 },
    // For the model and for search: what it does and when to use it.
    description: { type: "string", minLength: 1, maxLength: 1024 },
    author: {
      type: "object",
      required: ["name", "handle"],
      additionalProperties: false,
      properties: { name: { type: "string" }, handle: { type: "string", pattern: `^${NAME}$` }, url: { type: "string" } },
    },
    license: { type: "string" },
    // An open vocabulary: a North Star value Duct knows matches in code, any
    // other string is a keyword.
    goals: { type: "array", items: { type: "string", minLength: 1 } },
    // The web app manifest's shape, so they pass straight through.
    icons: {
      type: "array",
      items: {
        type: "object",
        required: ["src", "sizes"],
        additionalProperties: false,
        properties: {
          src: { type: "string", pattern: PATH },
          sizes: { type: "string" },
          type: { type: "string" },
          purpose: { enum: ["any", "maskable", "monochrome"] },
        },
      },
    },
    display: { type: "array", minItems: 1, items: { enum: DISPLAY } },
    theme: {
      type: "object",
      additionalProperties: false,
      properties: { primary: { $ref: "#/$defs/colour" }, secondary: { $ref: "#/$defs/colour" } },
    },
    app: { oneOf: [{ $ref: "#/$defs/layout" }, { $ref: "#/$defs/static" }, { $ref: "#/$defs/react" }] },
    // A fixed frame, and what the artifact runs along inside it. `sizes` are
    // the frames it can be drawn at, the first the default (TikTok's 9:16,
    // Instagram's 4:5). `length` points into the run: seconds for "time", a
    // list or a count for "pages". `fps` is for "time" alone.
    stage: {
      type: "object",
      required: ["sizes", "along", "length"],
      additionalProperties: false,
      properties: {
        sizes: { type: "array", minItems: 1, items: { type: "string", pattern: SIZE } },
        along: { enum: STAGE_ALONG },
        fps: { type: "integer" },
        length: { $ref: "#/$defs/bound" },
        // Along time only: the clips that play under the page, as the run
        // lists them (`stageUnder`). The host plays them and the page draws
        // only what goes over them, on a clear ground: a page in a sandbox
        // cannot be handed a film, and a still of words alone needs none.
        under: { $ref: "#/$defs/bound" },
      },
    },
    // What it can be saved as. For a stage along pages, an image type is one
    // file per page; along time, one still.
    exports: { type: "array", minItems: 1, items: { type: "string", pattern: MEDIA_TYPE } },
    // A version of another artifact: the template by publisher, name and
    // range, and the file of values this version sets. The lock pins the
    // exact template, and a shared folder carries it, so nothing is fetched.
    template: {
      type: "object",
      required: ["ref"],
      additionalProperties: false,
      properties: {
        ref: { type: "string", pattern: `^${NAME}/artifacts/${NAME}${RANGE}$` },
        values: { type: "string", pattern: PATH },
      },
    },
    // On a template: the schema of what a version of it may set (its colours
    // beyond the theme, a font, a closing slide). Its file names stay its own
    // business, so renaming one breaks no version built on it.
    values: { type: "string", pattern: PATH },
    // The ladder: what it may read, whether it may spend the person's model,
    // whether it may act. Shown at install, asked again on update.
    permissions: {
      type: "object",
      additionalProperties: false,
      properties: {
        connectors: {
          type: "object",
          additionalProperties: false,
          properties: {
            required: { type: "array", items: { $ref: "#/$defs/need" } },
            optional: { type: "array", items: { $ref: "#/$defs/need" } },
          },
        },
        model: { type: "boolean" },
        actions: { type: "boolean" },
      },
    },
    // What an app the agent built may ask its host for (lib/appHost.js):
    // the tools it calls through MCP Apps' `tools/call`, the FetchData
    // entities `fetch_data` may read, the names of their sources, which
    // Duct fills, and why it needs each tool, which the person is shown. Checked by the backend at build and again on each call.
    capabilities: {
      type: "object",
      additionalProperties: false,
      properties: {
        tools: { type: "array", maxItems: 12, items: { type: "string", pattern: "^([a-z][a-z0-9_]{0,40}|mcp/[a-z0-9][a-z0-9_.-]{0,40}/[A-Za-z0-9_.-]{1,64})$" } },
        entities: { type: "array", maxItems: 8, items: { type: "string", pattern: "^[a-z][a-z0-9_]{0,63}$" } },
        sources: { type: "array", maxItems: 8, items: { type: "string", minLength: 1, maxLength: 80 } },
        reasons: { type: "object", additionalProperties: { type: "string", minLength: 1, maxLength: 120 } },
      },
    },
    skills: {
      type: "array",
      items: {
        type: "object",
        required: ["ref"],
        additionalProperties: false,
        properties: {
          // One somebody published ("duct/skills/seo-basics@^1"), or one the
          // artifact carries in its own folder ("skills/fill-search-growth").
          ref: { type: "string", pattern: `^(${NAME}/skills/${NAME}${RANGE}|skills/${NAME})$` },
          when: { type: "array", items: { type: "string", pattern: CONNECTOR } },
        },
      },
    },
    state: { type: "boolean" },
    refresh: {
      type: "object",
      additionalProperties: false,
      properties: {
        manual: { type: "boolean" },
        // ISO 8601 duration: "P7D".
        suggestAfter: { type: "string", pattern: "^P(\\d+[YMWD])+$" },
        // Five-field cron, or null for none.
        schedule: { type: ["string", "null"] },
        compare: { enum: ["previous", "none"] },
      },
    },
    sample: { type: "string", pattern: PATH },
    cover: { type: "string" },
    cost: { enum: ["light", "medium", "heavy"] },
  },
  $defs: {
    // A value read from the run by JSON Pointer, as a layout binds one.
    bound: {
      type: "object",
      required: ["@path"],
      additionalProperties: false,
      properties: { "@path": { type: "string", pattern: "^(/[^/]*)*$" } },
    },
    colour: {
      type: "object",
      required: ["light", "dark"],
      additionalProperties: false,
      properties: { light: { type: "string", pattern: COLOUR }, dark: { type: "string", pattern: COLOUR } },
    },
    need: {
      oneOf: [
        {
          type: "object",
          required: ["ref"],
          additionalProperties: false,
          properties: { ref: { type: "string", pattern: CONNECTOR }, adds: { type: "string" } },
        },
        {
          type: "object",
          required: ["anyOf"],
          additionalProperties: false,
          properties: { anyOf: { type: "array", minItems: 2, items: { type: "string", pattern: CONNECTOR } }, adds: { type: "string" } },
        },
      ],
    },
    // Blocks and data, no code of its own beyond the blocks it names.
    layout: {
      type: "object",
      required: ["kind", "entry", "data"],
      additionalProperties: false,
      properties: {
        kind: { const: "layout" },
        entry: { type: "string", pattern: PATH },
        data: { type: "string", pattern: PATH },
        blocks: { type: "array", items: { type: "string", pattern: PATH } },
      },
    },
    // Files that run as they are.
    static: {
      type: "object",
      required: ["kind", "entry"],
      additionalProperties: false,
      properties: { kind: { const: "static" }, entry: { type: "string", pattern: PATH }, data: { type: "string", pattern: PATH } },
    },
    // Source plus its built output. The host runs `entry` and nothing else.
    react: {
      type: "object",
      required: ["kind", "source", "runtime", "entry"],
      additionalProperties: false,
      properties: {
        kind: { const: "react" },
        source: { type: "string", pattern: PATH },
        runtime: { type: "string", pattern: "^react@\\d+(\\.\\d+){0,2}$" },
        libs: { type: "array", items: { type: "string", pattern: "^(@[a-z0-9-]+/)?[a-z0-9.-]+@\\d+(\\.\\d+){0,2}$" } },
        bundled: { type: "boolean" },
        entry: { type: "string", pattern: PATH },
        data: { type: "string", pattern: PATH },
      },
    },
  },
};

/** Every JSON Schema keyword `validate` enforces or reads past on purpose. */
export const SCHEMA_KEYWORDS = [
  "$schema", "$id", "$ref", "$defs", "title", "description",
  "type", "required", "properties", "additionalProperties", "items",
  "enum", "const", "pattern", "minLength", "maxLength", "minItems", "maxItems",
  "minimum", "maximum", "oneOf",
];

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const isType = (v, t) => typeOf(v) === t || (t === "number" && typeOf(v) === "integer");

/**
 * `value` against a JSON Schema, as a list of what is wrong ("" paths are the
 * root). Only the keywords the schemas here use: type, required,
 * properties, additionalProperties: false, items, enum, const, pattern,
 * min/maxLength, min/maxItems, minimum/maximum, oneOf and local $ref.
 * `SCHEMA_KEYWORDS` is that list, and a test holds every artifact's schema
 * to it: the backend checks runs with a full validator, so a keyword this
 * one skipped would be enforced on one side only. A real validator
 * replaces this when the format ships; the schemas are standard and will not
 * change for it.
 */
export function validate(schema, value, root = schema, at = "") {
  if (schema.$ref) return validate(root.$defs[schema.$ref.replace("#/$defs/", "")], value, root, at);
  const errors = [];
  const fail = (what) => errors.push(`${at || "/"}: ${what}`);
  if (schema.oneOf) {
    const passing = schema.oneOf.filter((s) => validate(s, value, root, at).length === 0).length;
    if (passing !== 1) fail(`matches ${passing} of the allowed shapes, not exactly one`);
    // A schema that is only a choice ends here; one that also describes the
    // value (the manifest: these fields, and an app or a template) goes on.
    if (!schema.type && !schema.properties) return errors;
  }
  if ("const" in schema && value !== schema.const) fail(`must be ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(", ")}`);
  if (schema.type) {
    const types = [].concat(schema.type);
    if (!types.some((t) => isType(value, t))) {
      fail(`must be ${types.join(" or ")}`);
      return errors;
    }
  }
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) fail(`less than ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) fail(`more than ${schema.maximum}`);
  }
  if (typeof value === "string") {
    if (schema.minLength != null && value.length < schema.minLength) fail(`shorter than ${schema.minLength}`);
    if (schema.maxLength != null && value.length > schema.maxLength) fail(`longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`"${value}" is not in the expected form`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) fail(`fewer than ${schema.minItems} items`);
    if (schema.maxItems != null && value.length > schema.maxItems) fail(`more than ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => errors.push(...validate(schema.items, v, root, `${at}/${i}`)));
  }
  if (typeOf(value) === "object") {
    for (const key of schema.required || []) if (!(key in value)) fail(`"${key}" is missing`);
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      if (sub) errors.push(...validate(sub, v, root, `${at}/${key}`));
      else if (schema.additionalProperties === false) fail(`"${key}" is not a field`);
    }
  }
  return errors;
}

/**
 * What a schema cannot say about a stage: a stage along time has a frame
 * rate and one along pages has none, and only a stage along time can be saved
 * as a video or as sound.
 */
export function checkStage(manifest) {
  const { stage, exports: saves = [] } = manifest || {};
  const errors = [];
  if (!stage) {
    if (saves.length) errors.push("/exports: only an artifact with a stage can be saved as a file");
    return errors;
  }
  if (new Set(stage.sizes).size !== (stage.sizes || []).length) errors.push("/stage/sizes: the same size twice");
  if (stage.along === "time" && !(stage.fps >= 1 && stage.fps <= 120)) errors.push("/stage/fps: a stage along time needs a frame rate from 1 to 120");
  if (stage.along === "pages" && "fps" in stage) errors.push("/stage/fps: a stage along pages has no frame rate");
  if (stage.along === "pages" && "under" in stage) errors.push("/stage/under: only a stage along time plays clips under it");
  for (const type of saves) {
    if (/^(video|audio)\//.test(type) && stage.along !== "time") errors.push(`/exports: ${type} needs a stage along time`);
  }
  return errors;
}

export const validateManifest = (manifest) => {
  const errors = validate(ARTIFACT_SCHEMA, manifest);
  return errors.length ? errors : checkStage(manifest);
};

// --- The folder ----------------------------------------------------------------------

/** Every file the manifest names, by its path in the folder. */
export function referencedPaths(manifest) {
  const { app = {} } = manifest;
  return [
    app.entry,
    app.data,
    app.source,
    ...(app.blocks || []),
    ...(manifest.icons || []).map((i) => i.src),
    manifest.sample,
    manifest.values,
    manifest.template?.values,
    ...ownSkills(manifest).map((dir) => `${dir}/SKILL.md`),
  ].filter(Boolean);
}

/**
 * The skills an artifact carries in its own folder, as folder paths
 * ("skills/fill-search-growth"). A skill is how the agent that fills the
 * artifact learns to: an Agent Skills folder (agentskills.io), `SKILL.md`
 * with its `name` and `description` up top and reference files beside it.
 * It travels with the artifact because it is written against this exact
 * data schema, and the two change in one commit under one lock.
 */
export const ownSkills = (manifest) => (manifest.skills || []).map((s) => s.ref).filter((ref) => /^skills\//.test(ref));

/** `name` and `description` from a SKILL.md's front matter; empty when there is none. */
export function skillMeta(text) {
  const head = /^---\n([\s\S]*?)\n---\n/.exec(text || "");
  if (!head) return {};
  return Object.fromEntries(
    head[1].split("\n").map((line) => /^([a-z-]+):\s*(.*)$/.exec(line)).filter(Boolean).map(([, key, value]) => [key, value.trim()]),
  );
}

/**
 * Each skill an artifact carries, ready for whoever reads skills:
 * `{ name, description, files: { "SKILL.md": "…", "references/…": "…" } }`.
 */
export function skillsOf(manifest, files) {
  return ownSkills(manifest).map((dir) => {
    const own = Object.entries(files).filter(([path]) => path.startsWith(`${dir}/`));
    const { name = "", description = "" } = skillMeta(files[`${dir}/SKILL.md`]);
    return { name, description, files: Object.fromEntries(own.map(([path, text]) => [path.slice(dir.length + 1), text])) };
  });
}

// Where a page reaches out: a tag's src or href, a stylesheet's url() or
// @import, a script's import or fetch. An xmlns or a link in prose is not one.
const OUTSIDE = [
  /\b(?:src|href|action|poster|data)\s*=\s*["']?\s*(?:https?:)?\/\//i,
  /url\(\s*["']?\s*(?:https?:)?\/\//i,
  /@import\s+["']?\s*(?:https?:)?\/\//i,
  /\bimport\s*(?:\(|[^;]*?from)\s*["']\s*(?:https?:)?\/\//,
  /\b(?:fetch|importScripts|EventSource|WebSocket|sendBeacon)\s*\(/,
  /\bXMLHttpRequest\b/,
];

/** Whether a page, script or stylesheet loads or calls anything outside itself. */
export const reachesOutside = (text) => OUTSIDE.some((re) => re.test(String(text ?? "")));

/**
 * How large a folder may be, in characters of text. An artifact loads with
 * the screen it is on, and a frame's page is written into the document, so
 * this is a budget and not a courtesy. Raising it is a decision.
 */
export const BUNDLE_BUDGET = 400_000;

/**
 * What stops a folder being one artifact, as a list (empty means it is one).
 * `files` maps each path in the folder to its text. The folder must hold
 * `artifact.json` and everything the manifest names, and no page, script or
 * stylesheet in it may load or call anything outside it, except the exact
 * addresses in `allow`.
 */
export function checkBundle(manifest, files, { allow = [] } = {}) {
  const errors = [];
  const size = Object.values(files).reduce((n, text) => n + (typeof text === "string" ? text.length : 0), 0);
  if (size > BUNDLE_BUDGET) errors.push(`the folder is ${size} characters, over the ${BUNDLE_BUDGET} budget`);
  if (!("artifact.json" in files)) errors.push("artifact.json is missing");
  for (const path of referencedPaths(manifest)) {
    if (!new RegExp(PATH).test(path)) errors.push(`${path}: not a path inside the folder`);
    else if (!(path in files)) errors.push(`${path}: named by the manifest, not in the folder`);
  }
  for (const [path, text] of Object.entries(files)) {
    // A React app's sources are scanned as they were written, before a build
    // turns `<a href="//…">` into a property no pattern here reads.
    if (!/\.(html?|css|m?[jt]sx?|svg)$/i.test(path) || typeof text !== "string") continue;
    // `allow` is the app kit's files on Duct's origin (lib/reactApp.js
    // `kitSources`): the one thing outside a folder its page may load, by
    // exact address.
    const own = allow.reduce((rest, url) => rest.split(url).join(""), text);
    if (reachesOutside(own)) errors.push(`${path}: reaches outside the folder`);
  }
  // A skill is words: instructions and reference files. One that carried a
  // script would be code the agent's host runs, which is a different promise
  // and a different review; nothing here runs one, so none is accepted.
  for (const dir of ownSkills(manifest)) {
    const meta = skillMeta(files[`${dir}/SKILL.md`]);
    if (meta.name !== dir.slice("skills/".length)) errors.push(`${dir}/SKILL.md: its name must be its folder's name`);
    if (!meta.description) errors.push(`${dir}/SKILL.md: needs a description, which is how an agent decides to read it`);
    for (const path of Object.keys(files)) {
      if (path.startsWith(`${dir}/`) && !/\.md$/i.test(path)) errors.push(`${path}: a skill holds markdown only`);
    }
  }
  return errors;
}

/**
 * Every string a layout shows a person as written: each block's title and
 * label, and each table column's title. What an artifact Duct ships must
 * have a translation for (lib/artifactCopy.js).
 */
export function layoutStrings(layout) {
  const strings = (layout?.components || []).flatMap((c) => [c.title, c.label, ...(Array.isArray(c.columns) ? c.columns.map((col) => col.title) : [])]);
  return [...new Set(strings.filter((v) => typeof v === "string" && v))];
}

// --- Installing ----------------------------------------------------------------------

/** Whether an artifact has asked for a window of its own and can be given an icon. */
export const installable = (manifest) => (manifest.display || []).includes("window") && (manifest.icons || []).length > 0;

/**
 * The W3C web app manifest for an artifact, built from fields its own
 * manifest already has. `startUrl` is where the host serves it; `colours`
 * are the host's own (`{ theme, background }`), used where the artifact
 * names none. The host passes them: this module holds no colour of its own.
 */
export function toWebAppManifest(manifest, { startUrl = "./", colours = {} } = {}) {
  const words = manifest.title.split(/\s+/);
  let short = words[0];
  for (const w of words.slice(1)) {
    if (`${short} ${w}`.length > 12) break;
    short = `${short} ${w}`;
  }
  return {
    id: manifest.id,
    name: manifest.title,
    short_name: short,
    description: manifest.description,
    start_url: startUrl,
    scope: startUrl,
    // iOS honours "standalone" and nothing else for a home-screen web app.
    display: "standalone",
    ...(manifest.theme?.primary?.light || colours.theme ? { theme_color: manifest.theme?.primary?.light || colours.theme } : {}),
    ...(colours.background ? { background_color: colours.background } : {}),
    icons: (manifest.icons || []).map(({ src, sizes, type, purpose }) => ({
      src,
      sizes,
      ...(type ? { type } : {}),
      ...(purpose ? { purpose } : {}),
    })),
  };
}

// --- Talking to a page that is the artifact's own: MCP Apps ----------------------------

/** The MCP Apps revision these names are from. */
export const APPS_PROTOCOL = "2026-01-26";

export const UI = {
  initialize: "ui/initialize",
  initialized: "ui/notifications/initialized",
  toolInput: "ui/notifications/tool-input",
  toolResult: "ui/notifications/tool-result",
  contextChanged: "ui/notifications/host-context-changed",
  sizeChanged: "ui/notifications/size-changed",
  teardown: "ui/resource-teardown",
  sandboxProxyReady: "ui/notifications/sandbox-proxy-ready",
  sandboxResourceReady: "ui/notifications/sandbox-resource-ready",
};

// Two things the spec has no word for. Its 76 style variables hold no accent
// colour, so the artifact's own two colours ride in the result's `_meta`
// under Duct's prefix; and a page saying what the pointer is on is a
// notification under the same prefix. Any other host drops both.
export const META_THEME = "ai.getduct/theme";
export const PICK = "ai.getduct/notifications/pick";
export const ASSETS_HYDRATE = "ai.getduct/assets/hydrate";
export const ASSETS_REQUEST = "ai.getduct/assets/request";
export const DIAGRAM_RENDER = "ai.getduct/diagrams/render";
// The page that holds an app tells it the project changed under it (Duct
// finished a job in the chat beside it, #981). It says that and nothing more:
// the app reads again through its own tools, as it read the first time.
export const PROJECT_CHANGED = "ai.getduct/notifications/project-changed";
// And what Duct is doing there now: `{ working, post }`, the post being the
// one it has open, by the reference the app already holds, or "". So the one
// thing Duct is changing can say so and hold its buttons.
export const DUCT_WORKING = "ai.getduct/notifications/duct-working";

// A stage is the third. MCP keeps what its spec does not name under
// `experimental` in the capabilities each side declares at `ui/initialize`,
// so a host that can drive a stage says so there (`STAGE`), and one that
// cannot is told apart from a broken artifact (`missing`). The host moves a
// stage with one request and waits for its reply: `{ at }` is seconds along
// time and a page number, from 0, along pages; the reply comes once that
// frame is drawn. A run's media reaches the page beside its data, under
// `META_MEDIA`: each link's `uri` to something the page may load.
export const STAGE = "ai.getduct/stage";
export const SEEK = "ai.getduct/stage/seek";
export const META_MEDIA = "ai.getduct/media";
// What a brand's version of a template sets, beside the run: the values its
// template's own schema allows (`fromTemplate`).
export const META_VALUES = "ai.getduct/values";

/** How MCP Apps names the place an artifact is being shown. */
export const DISPLAY_MODE = { tile: "inline", page: "fullscreen", window: "fullscreen" };

/**
 * The `hostContext` a page is given: the theme as the spec's own style
 * variables (a subset; a host may pass any), and where it is running.
 * `tokens` are the host's colours, read from its stylesheet.
 */
export function hostContext({ theme, tokens, locale, platform = "web", display = "tile" }) {
  return {
    theme,
    displayMode: DISPLAY_MODE[display],
    availableDisplayModes: ["inline"],
    locale,
    platform,
    styles: {
      variables: {
        "--color-background-primary": tokens.card,
        "--color-background-secondary": tokens.muted,
        "--color-text-primary": tokens.foreground,
        "--color-text-secondary": tokens.mutedForeground,
        "--color-text-success": tokens.success,
        ...(tokens.warning ? { "--color-text-warning": tokens.warning } : {}),
        "--color-text-danger": tokens.destructive,
        "--color-border-primary": tokens.border,
      },
    },
  };
}

// The two other things a page may tell its host (MCP's own names): that
// something went wrong inside it, and what the person is looking at.
export const LOG = "notifications/message";
export const UPDATE_CONTEXT = "ui/update-model-context";

/**
 * A page's own words, made safe to keep or to show a model: one line, clipped.
 * What a page writes is data from a stranger, never an instruction, so it is
 * cut to a fixed size before it goes anywhere.
 */
export function clipLog(value, max = 200) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

// --- Drawing a run ---------------------------------------------------------------------

/**
 * What an app's page reports when Duct's own kit never reached it: the
 * network's doing or Duct's, never the app's (lib/reactApp.js says it,
 * lib/ownVersion.js tells it from an app that broke).
 */
export const KIT_MISSING = "Duct's kit did not load";

/**
 * Why an artifact could not be shown, as a code. The person gets a sentence
 * for it and an agent gets the code with its facts; nobody parses a message.
 */
export const FAILURE = {
  // The run does not match the artifact's data schema.
  contract: "contract_failed",
  // One of the artifact's own blocks threw, or never said it was ready.
  block: "block_failed",
  // The artifact's own block took too long to answer.
  timeout: "timed_out",
  // An app stopped answering the host's `ping` after it was drawn: a loop
  // that never yields, or a frame that hung (host/OwnBlock.jsx's watchdog).
  unresponsive: "unresponsive",
  // It asked its host for something its manifest does not allow.
  permission: "permission_refused",
  // The folder is not a whole artifact (`checkBundle`).
  bundle: "bundle_invalid",
  // The artifact is sound and this host is older than it: it needs something
  // the host cannot do (`missing`) or names a field the host has not learned
  // (`newerThanHost`). The person is told to update, not that it is broken.
  host: "host_too_old",
};

/** RFC 6901: "/fixes/0/title" into the run. Undefined when any step is missing. */
export function pointer(data, path) {
  if (path === "" || path === "/") return data;
  return path
    .slice(1)
    .split("/")
    .reduce((at, key) => (at == null ? undefined : at[key.replace(/~1/g, "/").replace(/~0/g, "~")]), data);
}

/** A layout value with its bindings (`{ "@path": "/score" }`) filled in from the run. */
export function resolve(value, data) {
  if (Array.isArray(value)) return value.map((v) => resolve(v, data));
  if (value && typeof value === "object") {
    if (typeof value["@path"] === "string") return pointer(data, value["@path"]);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolve(v, data)]));
  }
  return value;
}

/**
 * Whether a block is drawn for this run: every source it `needs` is among
 * the run's `connected`, and the data its `when` points at is there (an
 * empty list counts as not there).
 */
export function shown(block, data) {
  if (!(block.needs || []).every((ref) => (data.connected || []).includes(ref))) return false;
  if ("when" in block) {
    const there = resolve(block.when, data);
    // An empty list is nothing to draw, the same as no list.
    if (there == null || (Array.isArray(there) && there.length === 0)) return false;
  }
  return true;
}

/** The ids of the blocks a layout draws for a run, in order, boxes included. */
export function shownBlocks(layout, data) {
  const byId = Object.fromEntries(layout.components.map((c) => [c.id, c]));
  const out = [];
  const walk = (id) => {
    const block = byId[id];
    if (!block || !shown(block, data)) return;
    out.push(id);
    (block.children || []).forEach(walk);
    // A block may hold others by name (a picture inside a hero).
    for (const [key, value] of Object.entries(block)) {
      if (key !== "id" && key !== "children" && typeof value === "string" && byId[value] && byId[value].component === "Own") walk(value);
    }
  };
  walk("root");
  return out;
}

// --- A stage: a fixed frame along pages or time ----------------------------------------

/**
 * The stage an artifact is drawn on for one run, or null: it has none, or the
 * run does not say how long it is (which the host treats as a broken
 * contract, like any run its schema refuses). `size` is one of the
 * manifest's sizes; any other value gives the first.
 */
export function stageOf(manifest, run, size) {
  const stage = manifest?.stage;
  if (!stage) return null;
  const chosen = stage.sizes.includes(size) ? size : stage.sizes[0];
  const [width, height] = chosen.split("x").map(Number);
  const at = pointer(run, stage.length["@path"]);
  const pages = stage.along === "pages";
  const length = pages && Array.isArray(at) ? at.length : at;
  if (typeof length !== "number" || !Number.isFinite(length) || length <= 0) return null;
  if (pages && !Number.isInteger(length)) return null;
  return { size: chosen, width, height, along: stage.along, fps: stage.fps ?? null, length };
}

/**
 * The clips that play under a stage along time, in order: each a shot the
 * run lists as `{ from, to, media }`, its media an MCP resource link to a
 * video. A shot that is not in that shape, runs backwards or starts past the
 * end is left out; none listed is an empty list, and the page stands on black.
 */
export function stageUnder(manifest, run) {
  const path = manifest?.stage?.under?.["@path"];
  const shots = typeof path === "string" ? pointer(run, path) : null;
  const length = stageOf(manifest, run)?.length ?? 0;
  if (!Array.isArray(shots)) return [];
  return shots
    .filter((s) => s && typeof s === "object" && s.media?.type === RESOURCE_LINK && typeof s.media.uri === "string")
    .filter((s) => /^video\//.test(String(s.media.mimeType || "")))
    .filter((s) => Number.isFinite(s.from) && Number.isFinite(s.to) && s.from >= 0 && s.to > s.from && s.from < length)
    .map((s) => ({ from: s.from, to: Math.min(s.to, length), uri: s.media.uri, mimeType: s.media.mimeType }))
    .sort((a, b) => a.from - b.from);
}

/** A frame size as the ratio people call it: "1080x1920" is "9:16". */
export function sizeRatio(size) {
  const [width, height] = String(size).split("x").map(Number);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(width, height) || 1;
  return `${width / g}:${height / g}`;
}

/**
 * Every position an export seeks to, in order: each page, or each frame's
 * second. Always forwards: a page built on a timeline is only exact when it
 * is reached going forward, which is also how it is watched.
 */
export function stagePositions(stage) {
  if (stage.along === "pages") return Array.from({ length: stage.length }, (_, i) => i);
  const frames = Math.round(stage.length * stage.fps);
  return Array.from({ length: frames }, (_, i) => i / stage.fps);
}

/** What a host must be able to do to show this artifact, as capability names. */
export const needs = (manifest) => (manifest?.stage ? [STAGE] : []);

/**
 * What a host that drives a stage declares at `ui/initialize`: the ways of
 * moving one it knows. A host says "pages" until it can also play time.
 */
export const stageCapability = (along = STAGE_ALONG) => ({ [STAGE]: { along } });

/**
 * The needs a host does not meet, from the capabilities it declared at
 * `ui/initialize`. A host that drives a stage and lists the ways it knows
 * does not meet a stage along any other.
 */
export function missing(manifest, hostCapabilities = {}) {
  return needs(manifest).filter((name) => {
    const can = hostCapabilities.experimental?.[name];
    if (!can) return true;
    return name === STAGE && Array.isArray(can.along) && !can.along.includes(manifest.stage.along);
  });
}

/**
 * Whether a manifest is refused only for fields this host does not know: a
 * newer artifact on an older host. Any other fault is the artifact's.
 */
export function newerThanHost(manifest) {
  const errors = validate(ARTIFACT_SCHEMA, manifest);
  return errors.length > 0 && errors.every((e) => e.endsWith(" is not a field"));
}

// --- Moving a stage, and taking a still of it -------------------------------------------

/**
 * What a host asks a frame as when it wants a picture of it: markup with no
 * script, which the host draws to a picture itself. A sandboxed page cannot
 * be photographed from outside and has no way to photograph itself, so it
 * hands the frame over as a document and the host holds that document to
 * `stillElement`, `stillAttribute` and `stillCss` before drawing it.
 */
export const STILL = "text/html";

/** How large a still may be, in characters. Its pictures are named, not carried. */
export const STILL_BUDGET = 1_000_000;

/** The `SEEK` request for one position of a stage, asking for a still or not. */
export function seekParams(stage, at, { still = false } = {}) {
  return { at, size: stage.size, ...(still ? { frame: STILL } : {}) };
}

/**
 * A `SEEK` reply held to what was asked: `{ at }`, and `html` when a still
 * was asked for. Null when it answers another position, or brings no still,
 * one of another type, or one over the budget.
 */
export function seekResult(result, params) {
  if (!result || result.at !== params.at) return null;
  if (!params.frame) return { at: result.at };
  const frame = result.frame;
  if (!frame || frame.mimeType !== params.frame || typeof frame.text !== "string") return null;
  if (frame.text.length === 0 || frame.text.length > STILL_BUDGET) return null;
  return { at: result.at, html: frame.text };
}

// A still is drawn in the host's own document, where nothing stops a
// request. So it is held to an allowlist and refused whole when it breaks
// it: nothing in it may run, and the only things it may load are a picture
// written into it, a part of itself, or one of the run's own media by `uri`
// (which the host swaps for the file it holds).
const STILL_TAGS = /^(script|iframe|frame|object|embed|base|meta|link|form|input|button|textarea|select|video|audio|source|track|canvas|animate|set|animatetransform|animatemotion|foreignobject|template|slot)$/i;
/** The attributes of a still that may name something to load. */
export const STILL_LOADS = ["src", "href", "xlink:href"];
const STILL_NEVER = ["srcset", "imagesrcset", "poster", "data", "action", "formaction", "background", "ping", "manifest", "srcdoc", "codebase", "archive", "longdesc", "lowsrc", "dynsrc"];

/** Why a still may not hold this element, or null. */
export const stillElement = (tag) => (STILL_TAGS.test(tag) ? `<${String(tag).toLowerCase()}>: not part of a still` : null);

/**
 * Why a still's markup may not be parsed at all, or null. The parser turns
 * `<template shadowrootmode>` into a shadow root, and a walk of the document
 * never enters one: what is inside would be drawn unchecked, and load what
 * it names. An attribute's name cannot be written as an entity, so the text
 * says whether the markup asks for one. (`shadowroot` was Chromium's first
 * name for it.)
 */
export const stillMarkup = (html) => (/shadowroot/i.test(String(html ?? "")) ? "a shadow root: not part of a still" : null);

/** Why a still may not hold this attribute, or null. `uris` are the run's media. */
export function stillAttribute(name, value, uris = []) {
  const n = String(name).toLowerCase();
  if (n.startsWith("on")) return `${n}: a still runs nothing`;
  if (STILL_NEVER.includes(n)) return `${n}: not part of a still`;
  if (STILL_LOADS.includes(n)) {
    // A browser reads a scheme through whitespace and control characters.
    const v = String(value ?? "").replace(/[\u0000-\u0020]+/g, "").toLowerCase();
    if (v === "" || v.startsWith("#") || v.startsWith("data:image/") || uris.includes(value)) return null;
    return `${n}: reaches outside the still`;
  }
  // An inline style is read back from the parser by whoever walks the
  // still, and words for a person are never read as a stylesheet.
  if (n === "style" || STILL_WORDS.test(n)) return null;
  // Every other attribute may be one a browser reads as a style: on a
  // drawing, `mask`, `filter`, `fill`, `cursor` and their kin take url()
  // like any declaration. Nothing reads these back from a parser, so an
  // escape, which could spell `url` unseen, is refused outright.
  const raw = String(value ?? "");
  if (raw.includes("\\")) return `${n}: an escape is not part of a still`;
  const css = stillCss(raw);
  return css.length ? `${n}: ${css[0]}` : null;
}

// Attributes whose value is words for a person, or the still's own notes.
const STILL_WORDS = /^(alt|title|lang|dir|aria-[a-z]+|data-[a-z0-9-]+)$/;

/**
 * What stops a stylesheet being part of a still, as a list. Pass the text a
 * browser serialised (a rule's `cssText`), not the text the page wrote: an
 * escape can spell `url` in ways only a parser reads.
 */
export function stillCss(cssText) {
  const text = String(cssText ?? "");
  const errors = [];
  // A custom property keeps the words it was written in, escapes and all,
  // and var() puts them back where a browser reads them: `--x: \75rl(...)`
  // serialises without the letters "url" and loads as one in Chromium. No
  // still needs an escape, so none is allowed anywhere.
  if (text.includes("\\")) errors.push("an escape is not part of a still");
  if (/@import\b/i.test(text)) errors.push("@import: a still loads no stylesheet");
  // What is inside a picture written into the stylesheet is the picture's,
  // not the stylesheet's: a film grain drawn as `data:image/svg+xml,…`
  // holds its own `url(%23n)`, and a picture loads nothing. With no escape
  // allowed, a quoted data URL ends at the next quote of its kind.
  const own = text.replace(/url\(\s*(?:"data:[^"]*"|'data:[^']*')\s*\)/gi, "url(data:)");
  // The two ways to name a picture without url().
  if (/(?:^|[^a-z-])(?:-webkit-)?image(?:-set)?\(/i.test(own)) errors.push("image-set(): not part of a still");
  for (const m of own.matchAll(/url\(\s*["']?\s*([^"')\s]*)/gi)) {
    const v = m[1].toLowerCase();
    if (!v.startsWith("data:") && !v.startsWith("#")) {
      errors.push("url(): reaches outside the still");
      break;
    }
  }
  return errors;
}

// A run's pictures, clips and sound are not in the artifact's folder: they
// are the person's, made or uploaded for one post. The run names each as an
// MCP resource link, and the host hands the page something it may load for
// each `uri`. `digitalSourceType` is IPTC's word for how a file was made;
// `AI_MADE` is the value the platforms' "AI-generated" labels read.
export const RESOURCE_LINK = "resource_link";
export const AI_MADE = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";

/** Every media link in a run, once each, in the order the run names them. */
export function mediaLinks(run) {
  const seen = new Map();
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      if (value.type === RESOURCE_LINK && typeof value.uri === "string") {
        if (!seen.has(value.uri)) seen.set(value.uri, value);
      } else Object.values(value).forEach(walk);
    }
  };
  walk(run);
  return [...seen.values()];
}

/** Whether any of a run's media was made by a model, so an export says so. */
export const madeByModel = (run) => mediaLinks(run).some((link) => link.digitalSourceType === AI_MADE);

// --- A version of a template ------------------------------------------------------------

/**
 * Whether a version meets a range as a manifest writes one: none (any),
 * "1" or "1.2" (that line), "^1.2" (same major, or same minor below 1.0,
 * and not older), "~1.2" (same minor, and not older).
 */
export function satisfies(version, range = "") {
  const v = version.split(".").map(Number);
  const op = /^[\^~]/.test(range) ? range[0] : "";
  const r = range.slice(op.length).split(".").filter(Boolean).map(Number);
  if (r.length === 0) return true;
  if (!op) return r.every((n, i) => v[i] === n);
  // Not older than the range's own version, missing parts read as 0.
  const gap = [0, 1, 2].map((i) => v[i] - (r[i] ?? 0)).find((d) => d !== 0) ?? 0;
  if (gap < 0 || v[0] !== r[0]) return false;
  const sameMinor = r.length < 2 || v[1] === r[1];
  return op === "~" ? sameMinor : r[0] > 0 || sameMinor;
}

/**
 * A brand's version of a template, as the one manifest the host draws: the
 * template's app, stage and exports, under the version's own name, words
 * and theme. Returns `{ manifest, values, errors }`; with errors the version
 * is not shown. One level only: a version of a version is refused, so what
 * the lock has to pin stays one template.
 */
export function fromTemplate({ version, template, values = {}, valuesSchema }) {
  const errors = [];
  const [id, range = ""] = version.template.ref.split("@");
  if (template.id !== id) errors.push(`the template is ${template.id}, not ${id}`);
  else if (!satisfies(template.version, range)) errors.push(`${id} ${template.version} is outside ${range}`);
  if (template.template) errors.push(`${template.id} is itself a version of a template`);
  if (!valuesSchema && Object.keys(values).length) errors.push(`${template.id} takes no values`);
  if (valuesSchema) errors.push(...validate(valuesSchema, values).map((e) => `values${e}`));
  const own = Object.fromEntries(VERSION_OWNS.filter((key) => key in version).map((key) => [key, version[key]]));
  const { values: _schema, ...base } = template;
  return { manifest: { ...base, ...own }, values, errors };
}

// What a version says for itself: who it is and how it looks. What it runs,
// reads and may do stays the template's, so a version can never ask for more
// than the template it draws with was given.
const VERSION_OWNS = ["$schema", "id", "version", "title", "description", "author", "license", "goals", "icons", "theme", "cover"];

/**
 * An artifact's own tests (`tests/checks.json`), run against its fixture
 * runs: each names a run and what must hold for it. Returns what failed, as
 * a list. Run with the app's unit tests, so a change to the app's blocks or
 * to the artifact that breaks one fails the build.
 *
 *   { "run": "tests/runs/first.json", "valid": true,
 *     "shows": ["overview"], "hides": ["proof"],
 *     "expect": [{ "path": "/fixes/0/rank", "equals": 1 },
 *                { "path": "/fixes", "length": 5 }] }
 *
 * An artifact with a stage passes its `manifest` too, and a check may say how
 * long the run's stage is: `"stage": { "length": 7 }`. A page of its own has
 * no layout, so `shows` and `hides` are for layouts alone.
 */
export function runChecks({ layout, schema, checks, runs, manifest }) {
  const errors = [];
  for (const check of checks) {
    const data = runs[check.run];
    const fail = (what) => errors.push(`${check.run}: ${what}`);
    if (!data) {
      fail("no such run in the folder");
      continue;
    }
    const problems = validate(schema, data);
    if ((check.valid ?? true) !== (problems.length === 0)) {
      fail(check.valid === false ? "passes the data schema and should not" : `breaks the data schema (${problems[0]})`);
    }
    if (problems.length > 0) continue;
    if (check.stage) {
      const stage = stageOf(manifest, data);
      if (!stage) fail("has no stage for this run");
      else if ("length" in check.stage && stage.length !== check.stage.length) fail(`the stage is ${stage.length} long, not ${check.stage.length}`);
    }
    const visible = layout ? shownBlocks(layout, data) : [];
    for (const id of check.shows || []) if (!visible.includes(id)) fail(`"${id}" should be shown`);
    for (const id of check.hides || []) if (visible.includes(id)) fail(`"${id}" should be hidden`);
    for (const e of check.expect || []) {
      const got = pointer(data, e.path);
      if ("equals" in e && got !== e.equals) fail(`${e.path} is ${JSON.stringify(got)}, not ${JSON.stringify(e.equals)}`);
      if ("length" in e && (got?.length ?? -1) !== e.length) fail(`${e.path} has ${got?.length} items, not ${e.length}`);
    }
  }
  return errors;
}
