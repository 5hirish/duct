// What a host knows that a sandboxed page cannot read for itself.
//
// Browser only: it reads the app's stylesheet. Shared by everything that
// frames a page an artifact brought: a block of its own
// (components/artifacts/host/OwnBlock.jsx) and a stage (lib/stageHost.js).

import { hostContext } from "./artifactFormat.js";

/**
 * The theme, as MCP Apps passes it, and the two accent colours. `theme` is
 * the artifact's own pair (`{ primary, secondary }`): an artifact that names
 * its own two colours gets them; one that names none takes Duct's.
 */
export function readHost(theme) {
  const css = getComputedStyle(document.documentElement);
  const token = (name) => css.getPropertyValue(name).trim();
  return {
    context: hostContext({
      theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
      locale: document.documentElement.lang || "en",
      display: "page",
      tokens: {
        card: token("--card"),
        muted: token("--muted"),
        foreground: token("--foreground"),
        mutedForeground: token("--muted-foreground"),
        success: token("--success"),
        destructive: token("--destructive"),
        border: token("--border"),
      },
    }),
    accents: {
      primary: theme?.primary || token("--primary"),
      onPrimary: token("--primary-foreground"),
      secondary: theme?.secondary || token("--chart-5"),
    },
  };
}
