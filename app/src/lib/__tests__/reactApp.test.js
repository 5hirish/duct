import { describe, expect, it } from "vitest";
import { transform } from "sucrase";

import { checkBundle, validate, validateManifest } from "../artifactFormat";
import fixture from "../__fixtures__/react-app.json";
import { designedArtifact } from "../designedReport";
import { readFileSync } from "node:fs";
import { compile } from "tailwindcss";
import { FRAME_KIT } from "../frameKit.gen";
import { framePolicy, withFramePolicy } from "../framePolicy";
import { appStyles, candidatesOf } from "../frameStyles";
import { APP_RUNTIME, appBuildKey, appFolder, compileApp, createAppBuildCache, documentFor, kitSources, needsCharts, requiredBy, resolveFile } from "../reactApp";

const ORIGIN = "https://getduct.ai";

// An app the canvas agent built (issue 795), as the backend stored it
// (backend/agents/artifacts/app.py; test_react_apps.py builds the fixture
// again and fails when it differs). The app builds it at draw time.
const { row } = fixture;

const build = (app, manifest = row.meta.manifest) => {
  const { modules, problems } = compileApp(app, transform);
  const page = problems.length ? "" : documentFor({ modules, entry: app.entry, kit: { origin: ORIGIN }, title: manifest.title });
  return { modules, problems, page };
};

describe("an app the agent built", () => {
  it("is read off its row as a react artifact with its source", () => {
    const artifact = designedArtifact(row);
    expect(artifact.broken).toBe("");
    expect(artifact.manifest.app).toMatchObject({ kind: "react", runtime: APP_RUNTIME, entry: "index.html", source: "src/App.jsx" });
    expect(validateManifest(artifact.manifest)).toEqual([]);
    expect(Object.keys(artifact.app.files).sort()).toEqual(["App.jsx", "Bars.jsx"]);
  });

  it("holds its run to the schema the backend derived, as a page report does", () => {
    expect(validate(row.meta.schema, row.structured_json)).toEqual([]);
    expect(validate(row.meta.schema, { ...row.structured_json, queries: "thirty" }).length).toBeGreaterThan(0);
  });

  it("compiles to modules that need only React and each other", () => {
    const { modules, problems } = build(row.meta.app);
    expect(problems).toEqual([]);
    expect(requiredBy(modules["App.jsx"])).toEqual(expect.arrayContaining(["react", "./Bars"]));
    expect(modules["App.jsx"]).toContain("React.createElement");
  });

  it("builds into one page that passes the format's folder check", () => {
    const { page } = build(row.meta.app);
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain("ui/notifications/tool-result");
    expect(checkBundle(row.meta.manifest, appFolder({ manifest: row.meta.manifest, app: row.meta.app, schema: row.meta.schema, page }), { allow: kitSources(ORIGIN) })).toEqual([]);
  });

  it("links the kit by exact address and hash, and the charts only when imported", () => {
    const { page } = build(row.meta.app);
    expect(page).toContain(`<script src="${ORIGIN}${FRAME_KIT.core.path}" integrity="${FRAME_KIT.core.integrity}" crossorigin="anonymous">`);
    expect(page).toContain(`href="${ORIGIN}${FRAME_KIT.css.path}"`);
    expect(page).not.toContain(FRAME_KIT.charts.path);
    const charted = build({ entry: "App.jsx", files: { "App.jsx": 'import { BarChart } from "duct/charts";\nexport default () => <BarChart />;' } });
    expect(needsCharts(charted.modules)).toBe(true);
    expect(charted.page).toContain(FRAME_KIT.charts.path);
  });

  it("takes every module of the kit, and the kit's files are the only way out", () => {
    const app = { entry: "App.jsx", files: { "App.jsx": 'import { Button } from "duct/ui";\nimport { DataTable } from "duct/blocks";\nimport { Search } from "lucide-react";\nexport default () => <Button><Search /></Button>;' } };
    const { problems, page } = build(app);
    expect(problems).toEqual([]);
    const folder = appFolder({ manifest: row.meta.manifest, app, schema: row.meta.schema, page });
    expect(checkBundle(row.meta.manifest, folder)).toContain("index.html: reaches outside the folder");
    expect(checkBundle(row.meta.manifest, folder, { allow: kitSources(ORIGIN) })).toEqual([]);
    expect(checkBundle(row.meta.manifest, folder, { allow: kitSources("https://elsewhere.example") })).toContain("index.html: reaches outside the folder");
  });

  it("carries the kit inline for a page drawn alone", () => {
    const { modules } = build(row.meta.app);
    const page = documentFor({ modules, entry: "App.jsx", kit: { texts: { core: "window.__duct={modules:{}}</script>", charts: "", css: "p{}</style>" } } });
    expect(page).not.toContain(FRAME_KIT.core.path);
    expect(page).toContain("<\\/script>");
    expect(page).toContain("p{}<\\/style>");
  });

  it("keeps a script tag in the source from ending the page's script early", () => {
    const app = { entry: "App.jsx", files: { "App.jsx": 'export default () => <p>{"</script><b>x</b>"}</p>;' } };
    const { page } = build(app);
    const inline = page.split("<script>")[1];
    expect(inline.indexOf("</script>")).toBe(inline.length - "</script>\n</body></html>".length);
  });

  it("names the file and the line when a file does not compile", () => {
    const { problems } = build({ entry: "App.jsx", files: { "App.jsx": "export default function App() { return <div>; }" } });
    expect(problems[0]).toMatch(/^App\.jsx: /);
  });

  it("refuses an import that is neither the kit nor one of its files", () => {
    const { problems } = build({ entry: "App.jsx", files: { "App.jsx": 'import x from "lodash";\nexport default () => <p>{x}</p>;' } });
    expect(problems).toEqual(["App.jsx: imports lodash, which is neither the kit nor a file of the app"]);
    expect(resolveFile("./Bars", ["App.jsx", "Bars.jsx"])).toBe("Bars.jsx");
    expect(resolveFile("../Bars", ["Bars.jsx"])).toBeNull();
  });

  it("is refused when its source reaches outside the frame", () => {
    const app = { entry: "App.jsx", files: { "App.jsx": 'export default () => <img src="https://example.com/x.png" />;' } };
    const { page } = build(app);
    const broken = checkBundle(row.meta.manifest, appFolder({ manifest: row.meta.manifest, app, schema: row.meta.schema, page }));
    expect(broken).toContain("src/App.jsx: reaches outside the folder");
  });

  it("is refused when its row says it is anything but a react app", () => {
    const staticRow = { ...row, meta: { ...row.meta, manifest: { ...row.meta.manifest, app: { kind: "static", entry: "index.html" } } } };
    expect(designedArtifact(staticRow).broken).toMatch(/react app/);
  });

  it("gets the host's font after the frame policy and before anything it wrote", () => {
    const font = "<style>@font-face{font-family:\"DM Sans\"}</style>";
    const doc = withFramePolicy(build(row.meta.app).page, font);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf(font));
    expect(doc.indexOf(font)).toBeLessThan(doc.indexOf("<html"));
  });

  it("caches compiled app builds by content key and evicts failures or oldest entries", async () => {
    const k1 = appBuildKey({ manifest: row.meta.manifest, app: row.meta.app, schema: row.meta.schema, strings: { a: "1" }, origin: ORIGIN });
    const k2 = appBuildKey({ manifest: row.meta.manifest, app: row.meta.app, schema: row.meta.schema, strings: { a: "1" }, origin: ORIGIN });
    const k3 = appBuildKey({ manifest: row.meta.manifest, app: { ...row.meta.app, files: { ...row.meta.app.files, "App.jsx": "// changed" } }, schema: row.meta.schema, strings: { a: "1" }, origin: ORIGIN });
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);

    const cache = createAppBuildCache(2);
    let runs = 0;
    const hit1 = await cache.get("a", () => ({ page: `v${++runs}` }));
    const hit2 = await cache.get("a", () => ({ page: `v${++runs}` }));
    expect(hit1).toEqual({ page: "v1" });
    expect(hit2).toEqual({ page: "v1" });
    expect(runs).toBe(1);

    await expect(cache.get("bad", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await cache.get("b", () => ({ page: "b" }));
    await cache.get("c", () => ({ page: "c" }));
    expect(cache.size()).toBe(2);
    const rebuilt = await cache.get("a", () => ({ page: `v${++runs}` }));
    expect(rebuilt).toEqual({ page: "v2" });
  });
});

describe("the frame kit's rules", () => {
  it("allows the kit's exact files in the frame policy and nothing beside them", () => {
    const policy = framePolicy(kitSources(ORIGIN));
    expect(policy).toContain(`script-src 'unsafe-inline' ${ORIGIN}${FRAME_KIT.core.path} ${ORIGIN}${FRAME_KIT.charts.path}`);
    expect(policy).toContain(`style-src 'unsafe-inline' ${ORIGIN}${FRAME_KIT.css.path}`);
    expect(policy).toContain("default-src 'none'");
    expect(framePolicy(["https://x.example/a.js; script-src *"])).not.toContain("*");
    expect(withFramePolicy("<p>", "", kitSources(ORIGIN))).toContain(FRAME_KIT.core.path);
  });

  it("compiles an app's own Tailwind classes, and only those", async () => {
    const theme = readFileSync("node_modules/tailwindcss/theme.css", "utf8");
    const tailwind = { input: '@import "tailwindcss/theme.css" layer(theme);\n@tailwind utilities;', sheets: { "tailwindcss/theme.css": theme } };
    const css = await appStyles(['<div className="grid gap-4 underline">{x ? "p-2" : `rounded-xl`}</div>'], { compile, tailwind });
    for (const cls of [".grid", ".gap-4", ".underline", ".p-2", ".rounded-xl"]) expect(css).toContain(cls);
    expect(css).not.toContain(".gap-8");
    expect(candidatesOf('cn("a b", c ? "d" : "e")')).toEqual(expect.arrayContaining(["a", "b", "d", "e"]));
  });

  // #986: these were cut at the bracket's commas and parentheses, so the rule
  // was missing and nobody was told. They are the classes a layout that
  // adapts is written in.
  it("keeps a class whose square bracket holds a comma, a parenthesis or a quote", async () => {
    const theme = readFileSync("node_modules/tailwindcss/theme.css", "utf8");
    const tailwind = { input: '@import "tailwindcss/theme.css" layer(theme);\n@tailwind utilities;', sheets: { "tailwindcss/theme.css": theme } };
    const source = [
      '<div className="grid grid-cols-[minmax(0,1fr)_17rem] w-[calc(100%-2rem)] [grid-template-columns:repeat(3,minmax(0,1fr))]">',
      "<p>Don't</p><i className={wide ? \"@min-[30rem]:max-w-[min(100%,40rem)]\" : `after:content-['*']`}>it's</i>",
      'const sizes = ["h-4","h-[calc(1rem+2px)]"];',
    ].join("\n");
    const css = await appStyles([source], { compile, tailwind });
    for (const rule of [
      "grid-template-columns: minmax(0,1fr) 17rem",
      "width: calc(100% - 2rem)",
      "grid-template-columns: repeat(3,minmax(0,1fr))",
      "max-width: min(100%, 40rem)",
      "content: '*'",
      "height: calc(1rem + 2px)",
      ".h-4",
    ]) expect(css.replace(/\s+/g, " ")).toContain(rule);
    // A bracket that never closes before a space is code, not a class.
    expect(candidatesOf('const a = [ "flex", "gap-2" ]')).toEqual(expect.arrayContaining(["flex", "gap-2"]));
  });

  it("compiles an app importing Combobox from duct/ui alongside CategoryBar, Tracker, and Diagram from duct/blocks plus useAsset from duct/host", () => {
    const app = {
      entry: "App.jsx",
      files: {
        "App.jsx": [
          'import { useState } from "react";',
          'import { useAsset } from "duct/host";',
          'import { Combobox } from "duct/ui";',
          'import { CategoryBar, Diagram, Tracker } from "duct/blocks";',
          "export default function App() {",
          '  const [picked, setPicked] = useState([]);',
          '  const asset = useAsset("duct://assets/11111111-1111-4111-8111-111111111111");',
          "  return (",
          "    <div>",
          '      {asset.url && <img src={asset.url} alt="demo" />}',
          '      <Combobox multiple options={["Search", "Social"]} value={picked} onValueChange={setPicked} />',
          '      <CategoryBar rows="mix" />',
          '      <Tracker rows="days" />',
          '      <Diagram chart={"flowchart LR\\nA-->B"} />',
          "    </div>",
          "  );",
          "}",
        ].join("\n"),
      },
    };
    const { problems, page } = build(app);
    expect(problems).toEqual([]);
    expect(page).toContain("--duct-font-body");
    expect(page).toContain("--duct-font-heading");
  });
});
