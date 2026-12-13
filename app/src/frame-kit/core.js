// The kit's first file: the React API, `duct/ui`, `duct/blocks`,
// `duct/host` and the icons, put where Duct's glue finds them (lib/reactApp.js), by the name an
// app imports them by. scripts/build-frame-kit.mjs bundles this with
// Preact's compat layer standing in for React; charts.entry.js adds
// Recharts to the same registry, on the same React, when an app needs it.

import { createElement, forwardRef } from "react";
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as Client from "react-dom/client";
import * as JSX from "react/jsx-runtime";
import * as ui from "./ui.js";
import * as blocks from "./blocks.jsx";
import * as icons from "./icons.js";
import * as host from "./host.js";

// An icon the kit does not carry draws as an empty square, not a crash.
const told = new Set();
const Missing = forwardRef(function Missing({ size = 24, ...props }, ref) {
  return createElement("svg", { ref, width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, "aria-hidden": "true", ...props }, createElement("rect", { x: 4, y: 4, width: 16, height: 16, rx: 2 }));
});
const iconModule = new Proxy(icons, {
  get(target, name) {
    if (name === "__esModule") return true;
    if (typeof name !== "string" || name in target || name === "then") return target[name];
    if (!told.has(name)) {
      told.add(name);
      console.warn(`lucide-react: ${name} is not in Duct's kit; drawn as a square`);
    }
    return Missing;
  },
});

window.__duct = {
  modules: {
    react: React,
    "react-dom": ReactDOM,
    "react-dom/client": Client,
    "react/jsx-runtime": JSX,
    "duct/ui": ui,
    "duct/blocks": blocks,
    "duct/host": host,
    "lucide-react": iconModule,
  },
};
