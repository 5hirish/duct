import { describe, expect, it } from "vitest";
import {
  ARTIFACT_SCHEMA,
  DISPLAY,
  PICK,
  UI,
  checkBundle,
  hostContext,
  installable,
  referencedPaths,
  toWebAppManifest,
  validate,
  validateManifest,
} from "../artifactFormat";
import { BUNDLE, DATA_SCHEMA, FIRST_RUN, MANIFEST, OWN_BLOCKS, SECOND_RUN } from "../__fixtures__/siteHealth.mjs";

const with_ = (patch) => ({ ...MANIFEST, ...patch });

describe("the manifest", () => {
  it("accepts the site-health artifact as written", () => {
    expect(validateManifest(MANIFEST)).toEqual([]);
  });

  it("has a window among the places an artifact may be shown, reserved from day one", () => {
    expect(DISPLAY).toEqual(["tile", "page", "window"]);
    expect(validateManifest(with_({ display: ["tile", "page", "window"] }))).toEqual([]);
    expect(validateManifest(with_({ display: ["billboard"] }))).not.toEqual([]);
    expect(validateManifest(with_({ display: [] }))).not.toEqual([]);
  });

  it("takes a static app and a React app in the same manifest, differing only in `app`", () => {
    expect(validateManifest(with_({ app: { kind: "static", entry: "index.html" } }))).toEqual([]);
    const react = { kind: "react", source: "src/App.jsx", runtime: "react@19", libs: ["recharts@3.10.1", "three@0.187"], bundled: true, entry: "dist/index.html" };
    expect(validateManifest(with_({ app: react }))).toEqual([]);
    // A React app with no built output is not runnable: the host only runs `entry`.
    const { entry, ...unbuilt } = react;
    expect(entry).toBe("dist/index.html");
    expect(validateManifest(with_({ app: unbuilt }))).not.toEqual([]);
    expect(validateManifest(with_({ app: { kind: "flutter", entry: "main.dart" } }))).not.toEqual([]);
  });

  it("refuses a path that leaves the folder", () => {
    for (const entry of ["../report.json", "/etc/passwd", "https://example.com/report.json"]) {
      expect(validateManifest(with_({ app: { ...MANIFEST.app, entry } }))).not.toEqual([]);
    }
  });

  it("names connectors and skills by publisher, and takes a choice between connectors", () => {
    const choice = { anyOf: ["duct/connector/ga4", "duct/mcp/posthog"], adds: "Signups per landing page." };
    expect(validateManifest(with_({ permissions: { connectors: { required: [choice], optional: [] }, model: false, actions: false } }))).toEqual([]);
    expect(validateManifest(with_({ permissions: { connectors: { required: [{ ref: "gsc" }] } } }))).not.toEqual([]);
    expect(validateManifest(with_({ skills: [{ ref: "fix-plan" }] }))).not.toEqual([]);
  });

  it("refuses a field it does not know, so a typo is not a silent no-op", () => {
    expect(validateManifest(with_({ entry: "report.json" }))).toEqual(['/: "entry" is not a field']);
    expect(validateManifest({ ...MANIFEST, title: undefined })).not.toEqual([]);
  });

  it("is a standard schema with an address", () => {
    expect(ARTIFACT_SCHEMA.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(ARTIFACT_SCHEMA.$id).toBe(MANIFEST.$schema);
  });
});

describe("the folder", () => {
  it("holds everything the manifest names, and nothing in it reaches outside", () => {
    expect(checkBundle(MANIFEST, BUNDLE)).toEqual([]);
    expect(referencedPaths(MANIFEST).sort()).toEqual(
      ["blocks/gain-bar.html", "blocks/health-wheel.html", "data.schema.json", "icons/icon.svg", "report.json", "sample.json"],
    );
    expect(JSON.parse(BUNDLE["artifact.json"])).toEqual(MANIFEST);
  });

  it("says which file is missing", () => {
    const { "icons/icon.svg": _icon, ...noIcon } = BUNDLE;
    expect(checkBundle(MANIFEST, noIcon)).toEqual(["icons/icon.svg: named by the manifest, not in the folder"]);
    const { "artifact.json": _manifest, ...noManifest } = BUNDLE;
    expect(checkBundle(MANIFEST, noManifest)).toEqual(["artifact.json is missing"]);
  });

  it("refuses a page that loads or calls anything outside it", () => {
    const outside = [
      '<script src="https://cdn.example.com/chart.js"></script>',
      '<link rel="stylesheet" href="//fonts.example.com/a.css">',
      "<style>body{background:url(https://example.com/a.png)}</style>",
      '<script>fetch("/api/anything")</script>',
      '<script>import("https://esm.example.com/three")</script>',
      "<script>new WebSocket(u)</script>",
    ];
    for (const html of outside) {
      expect(checkBundle(MANIFEST, { ...BUNDLE, "blocks/gain-bar.html": html })).toEqual(["blocks/gain-bar.html: reaches outside the folder"]);
    }
    // An SVG namespace and a link in prose are not requests.
    const fine = '<svg xmlns="http://www.w3.org/2000/svg"></svg><p>See https://example.com for more.</p>';
    expect(checkBundle(MANIFEST, { ...BUNDLE, "blocks/gain-bar.html": fine })).toEqual([]);
  });
});

describe("the run's contract", () => {
  it("holds both runs, so a refresh can only write what the layout can draw", () => {
    expect(validate(DATA_SCHEMA, FIRST_RUN)).toEqual([]);
    expect(validate(DATA_SCHEMA, SECOND_RUN)).toEqual([]);
  });

  it("refuses a run that breaks it", () => {
    expect(validate(DATA_SCHEMA, { ...FIRST_RUN, fixes: [] })).toEqual(["/fixes: fewer than 1 items"]);
    const worded = { ...FIRST_RUN, score: { ...FIRST_RUN.score, value: "68" } };
    expect(validate(DATA_SCHEMA, worded)).toEqual(["/score/value: must be integer"]);
    const six = { ...SECOND_RUN, fixes: [...SECOND_RUN.fixes, SECOND_RUN.fixes[0]] };
    expect(validate(DATA_SCHEMA, six)).toEqual(["/fixes: more than 5 items"]);
  });
});

describe("installing", () => {
  it("builds a web app manifest from fields the artifact already has", () => {
    const web = toWebAppManifest(MANIFEST, { startUrl: "/a/site-health/" });
    expect(web).toMatchObject({
      id: "duct/artifacts/site-health",
      name: "Site health for search",
      short_name: "Site health",
      start_url: "/a/site-health/",
      scope: "/a/site-health/",
      display: "standalone",
      icons: [{ src: "icons/icon.svg", sizes: "any", type: "image/svg+xml" }],
    });
    expect(web.short_name.length).toBeLessThanOrEqual(12);
  });

  it("takes the artifact's own colour when it names one, the host's when it does not", () => {
    const colours = { theme: "oklch(0.58 0.18 45)", background: "white" };
    expect(toWebAppManifest(MANIFEST, { colours })).toMatchObject({ theme_color: colours.theme, background_color: "white" });
    expect(toWebAppManifest(MANIFEST)).not.toHaveProperty("theme_color");
    const own = with_({ theme: { primary: { light: "rgb(15 118 110)", dark: "rgb(45 212 191)" } } });
    expect(validateManifest(own)).toEqual([]);
    expect(toWebAppManifest(own, { colours }).theme_color).toBe("rgb(15 118 110)");
    // A colour is one CSS value, never a way to write more style.
    expect(validateManifest(with_({ theme: { primary: { light: "red; background: url(x)", dark: "red" } } }))).not.toEqual([]);
  });

  it("is installable only when it asks for a window and has an icon", () => {
    expect(installable(MANIFEST)).toBe(false);
    expect(installable(with_({ display: ["tile", "page", "window"] }))).toBe(true);
    expect(installable(with_({ display: ["window"], icons: [] }))).toBe(false);
  });
});

describe("talking to an own block", () => {
  it("uses MCP Apps' names, and Duct's prefix only for what the spec lacks", () => {
    expect(UI).toMatchObject({
      initialize: "ui/initialize",
      initialized: "ui/notifications/initialized",
      toolResult: "ui/notifications/tool-result",
      contextChanged: "ui/notifications/host-context-changed",
      teardown: "ui/resource-teardown",
    });
    expect(PICK.startsWith("ai.getduct/")).toBe(true);
  });

  it("hands the theme over as the spec's style variables", () => {
    const tokens = { card: "white", muted: "whitesmoke", foreground: "oklch(0.2 0.012 55)", mutedForeground: "gray", success: "green", destructive: "red", border: "gainsboro" };
    const context = hostContext({ theme: "light", tokens, locale: "en", display: "tile" });
    expect(context).toMatchObject({ theme: "light", displayMode: "inline", locale: "en", platform: "web" });
    expect(context.styles.variables["--color-text-primary"]).toBe("oklch(0.2 0.012 55)");
    expect(Object.keys(context.styles.variables).every((k) => /^--(color|font|border|shadow)-/.test(k))).toBe(true);
    expect(hostContext({ theme: "dark", tokens, locale: "en", display: "window" }).displayMode).toBe("fullscreen");
  });

  it("every own block shakes hands and waits to be sent its data: nothing is pasted in", () => {
    for (const [path, page] of Object.entries(OWN_BLOCKS)) {
      expect(page, path).toContain(`request('${UI.initialize}'`);
      expect(page, path).toContain(UI.initialized);
      expect(page, path).toContain(UI.toolResult);
      expect(page, path).toContain(UI.contextChanged);
      expect(page, path).toContain(UI.teardown);
      expect(page, path).not.toContain("__INPUT__");
    }
  });
});
