import { describe, expect, it } from "vitest";
import { ExportFormat, assetsIn, exportName, exportsFor, inlineAssets, printable, sealedFile, standInHost, standalonePage, tableCsv, tablesOf } from "../artifactExport";

const ID = "0b7e6c1a-1111-4222-8333-444455556661";
const layout = {
  components: [
    { id: "root", component: "Page" },
    { id: "spend", component: "Table", title: { "@path": "/spend/title" }, rows: { "@path": "/spend/rows" }, columns: [
      { field: "name", title: "Campaign", format: "text" },
      { field: "cost", title: "Cost", format: "number" },
      { field: "cost", against: "before", title: "Change", format: "change" },
    ] },
    { id: "empty", component: "Table", title: "Nothing", rows: { "@path": "/gone/rows" }, columns: [{ field: "a", title: "A" }] },
  ],
};
const run = { spend: { title: "Spend", rows: [{ name: "Brand", cost: 902.4, before: 640 }, { name: "Generic", cost: 610 }] } };

describe("a report's tables as CSV", () => {
  it("finds the ones with rows, and writes the run's own numbers", () => {
    const [table, ...rest] = tablesOf(layout, run);
    expect(rest).toEqual([]);
    expect(table.title).toBe("Spend");
    expect(tableCsv(table)).toBe("\uFEFFCampaign,Cost,Change\r\nBrand,902.4,262.4\r\nGeneric,610,\r\n");
  });

  it("keeps a stranger's words from being a formula, and numbers from being words", () => {
    const csv = tableCsv({ columns: [{ field: "q", title: "Query" }, { field: "n", title: "N" }], rows: [
      { q: '=HYPERLINK("https://x.example","hi")', n: -4 }, { q: "two, words", n: null },
    ] });
    expect(csv).toContain(`"'=HYPERLINK(""https://x.example"",""hi"")",-4`);
    expect(csv).toContain('"two, words",');
  });
});

describe("a page as one file", () => {
  it("carries its policy first, then its type, its data and its pictures", () => {
    const html = standalonePage({
      page: `<!doctype html><html><body><img src="duct://assets/${ID.toUpperCase()}"></body></html>`,
      run: { verdict: "Pause it", clip: `duct://assets/${ID}` }, head: "<style>f</style>", urls: { [ID]: "data:image/png;base64,AA" },
    });
    expect(html.startsWith('<!doctype html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(html.indexOf("<style>f</style>")).toBeLessThan(html.indexOf("Pause it"));
    expect(html).not.toContain("duct://assets");
    expect(html.match(/data:image\/png;base64,AA/g)).toHaveLength(2);
    expect(html).toContain('<meta charset="utf-8">');
  });

  it("holds no data for a brief, and cannot be ended by what the run says", () => {
    expect(standalonePage({ page: "<p>hi</p>" })).not.toContain("<script");
    expect(standInHost({ run: { a: "</script><script>alert(1)" } }).match(/<\/script>/g)).toHaveLength(1);
  });

  it("is saved inside a frame that may go nowhere, and cannot end it", () => {
    const file = sealedFile('<p title="a">hi</p></iframe><script>x()</script>', 'A "plan" <b>');
    expect(file).toMatch(/Content-Security-Policy" content="[^"]*frame-src 'none'/);
    expect(file).toContain('<iframe sandbox="allow-scripts"');
    expect(file.match(/<\/iframe>/g)).toHaveLength(1);
    expect(file).not.toContain("<script>");
    expect(file).toContain("<title>A &quot;plan&quot; &lt;b></title>");
  });

  it("leaves a picture that would not load empty", () => {
    expect(inlineAssets(`duct://assets/${ID}`, {})).toBe("data:,");
    expect(assetsIn(`duct://assets/${ID}`, { a: `duct://assets/${ID}` })).toEqual([ID]);
  });

  it("prints a deck a slide to a sheet, and a report on paper", () => {
    expect(printable("", "slides")).toContain('"1280px 720px"');
    expect(printable("", "phone")).toContain('"390px "');
    expect(printable("")).toContain("@page{margin:12mm}");
  });
});

describe("what a document can leave as", () => {
  const { SOURCE, HTML, PDF, CSV } = ExportFormat;
  it("is what its kind allows", () => {
    expect(exportsFor({ format: "markdown" })).toEqual([SOURCE, PDF]);
    expect(exportsFor({ format: "html" })).toEqual([HTML, PDF]);
    expect(exportsFor({ format: "run", tables: [{}] })).toEqual([PDF, CSV]);
    expect(exportsFor({ format: "run", page: "<p>" })).toEqual([HTML, PDF]);
    expect(exportsFor({ format: "run", isApp: true })).toEqual([]);
  });
  it("is named for the document, and the table when there are several", () => {
    expect(exportName({ title: "Next month's budget", version: 2 }, "html")).toBe("next-month-s-budget-v2.html");
    expect(exportName({ title: "Spend", version: 1 }, "csv", "By campaign")).toBe("spend-by-campaign-v1.csv");
  });
});
