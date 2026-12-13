// The kit's second file: `duct/charts`, which is shadcn's chart wrapper and
// all of Recharts. Loaded after core.js, and only by a frame whose app
// imports it; its React is the core's (scripts/build-frame-kit.mjs maps the
// React imports to the registry), so one tree, one set of hooks.

import * as charts from "./charts.tsx";

window.__duct.modules["duct/charts"] = charts;
window.__duct.modules.recharts = charts;
