// The artifact format's rules, as code.
//
// An artifact is a small thing Duct can show and keep: a report, a widget, an
// app. The audit report is the first (src/artifacts/site-health). This module
// is what every artifact is held to, whoever made it, and it is where four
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
//
// The reference for people is docs/engineering/artifact-format.md.
//
// Plain module, no imports: `npm test` exercises it under Node.

/** Where an artifact may be shown. "window" is reserved (see 3 above). */
export const DISPLAY = ["tile", "page", "window"];

/** What a manifest's `app` can be. After a build, "react" is a "static" app. */
export const APP_KINDS = ["layout", "static", "react"];

// --- The manifest ------------------------------------------------------------------

const NAME = "[a-z0-9][a-z0-9-]*";
const RANGE = "(@[\\^~]?\\d+(\\.\\d+){0,2})?";
// A path inside the folder: relative, no "..", no scheme.
const PATH = "^(?!/)(?!.*\\.\\.)(?![A-Za-z][A-Za-z0-9+.-]*:)[A-Za-z0-9_./-]+$";
const CONNECTOR = `^${NAME}/(connector|mcp)/${NAME}$`;
// Any CSS colour, as a browser and a web app manifest both take it. Whether a
// pair is legible on the host's cards is the host's check, not the schema's.
const COLOUR = "^[#a-zA-Z][^;{}<>]{2,63}$";

export const ARTIFACT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://getduct.ai/schemas/artifact/v1.json",
  type: "object",
  required: ["id", "version", "title", "description", "app"],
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
    return errors;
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

export const validateManifest = (manifest) => validate(ARTIFACT_SCHEMA, manifest);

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
 * stylesheet in it may load or call anything outside it.
 */
export function checkBundle(manifest, files) {
  const errors = [];
  const size = Object.values(files).reduce((n, text) => n + (typeof text === "string" ? text.length : 0), 0);
  if (size > BUNDLE_BUDGET) errors.push(`the folder is ${size} characters, over the ${BUNDLE_BUDGET} budget`);
  if (!("artifact.json" in files)) errors.push("artifact.json is missing");
  for (const path of referencedPaths(manifest)) {
    if (!new RegExp(PATH).test(path)) errors.push(`${path}: not a path inside the folder`);
    else if (!(path in files)) errors.push(`${path}: named by the manifest, not in the folder`);
  }
  for (const [path, text] of Object.entries(files)) {
    if (!/\.(html?|css|m?js|svg)$/i.test(path) || typeof text !== "string") continue;
    if (OUTSIDE.some((re) => re.test(text))) errors.push(`${path}: reaches outside the folder`);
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
};

// Two things the spec has no word for. Its 76 style variables hold no accent
// colour, so the artifact's own two colours ride in the result's `_meta`
// under Duct's prefix; and a page saying what the pointer is on is a
// notification under the same prefix. Any other host drops both.
export const META_THEME = "ai.getduct/theme";
export const PICK = "ai.getduct/notifications/pick";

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
  // It asked its host for something its manifest does not allow.
  permission: "permission_refused",
  // The folder is not a whole artifact (`checkBundle`).
  bundle: "bundle_invalid",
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
 */
export function runChecks({ layout, schema, checks, runs }) {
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
    const visible = shownBlocks(layout, data);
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
