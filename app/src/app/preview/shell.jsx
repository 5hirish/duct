"use client";

import { AppBar, AppBarProvider } from "@/components/ui/app-bar";
import { cn } from "@/lib/utils";

/**
 * The app's top bar over a scene, as the shell draws it.
 *
 * The bar is every screen's header (ui/app-bar.jsx): a screen's name, state
 * and buttons are drawn there by its PageHeader, so a scene of a whole screen
 * without the bar is a screen with no header. `page` is the column a framed
 * page sits in (`.app-main`; `"wide"` for a tool surface, `"fill"` for an app
 * on its own page); without it the scene is a workspace, edge to edge.
 */
export function BarFrame({ page = "", className, children }) {
  const column = { main: "app-main", wide: "app-main-wide", fill: "app-main app-main-fill" }[page === true ? "main" : page];
  return (
    <AppBarProvider>
      <AppBar />
      <div className={cn(column ? `${column} w-full bg-background` : "@container", className)}>{children}</div>
    </AppBarProvider>
  );
}
