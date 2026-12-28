"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import AppNav from "../../components/AppNav";
import AppSidebar from "../../components/AppSidebar";
import { AuthProvider, AuthGuard } from "../../lib/auth";
import { hydrateProjectsFromBackend, migrateFromLegacyProfile } from "../../lib/projects";
import { fetchProfile, mirrorInterfaceLanguage } from "../../lib/userProfile";
import { startMemoryCatchUp } from "../../lib/memoryCatchUp";
import { SidebarProvider, SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { AppBar, AppBarProvider } from "@/components/ui/app-bar";
import { cn } from "@/lib/utils";
import { AuditNavProvider } from "../../lib/auditNavContext";
import LocalBackendGate from "../../components/LocalBackendGate.jsx";
import UpdateToast from "../../components/UpdateToast.jsx";
import ReloadToast from "../../components/ReloadToast.jsx";
import StarAsk from "../../components/StarAsk.jsx";
import ConnectionBanner from "../../components/ConnectionBanner.jsx";
import DailyDraftsReminder from "../../components/content/DailyDraftsReminder.jsx";
import { CommandProvider } from "../../components/commands/CommandRegistry";
import CommandPalette from "../../components/commands/CommandPalette";
import AppCommands from "../../components/commands/AppCommands";
import CommandPaletteTrigger from "../../components/commands/CommandPaletteTrigger";

// Routes whose main content must fill the remaining viewport (no scroll, no padding)
const FULL_BLEED_PREFIXES = [
  "/audit/seo/",
  "/content/sessions/",
  "/content/posts/",
  "/content/plan",
  "/insights/session",
  "/canvas",
];

// Routes that use the full viewport width (fluid) but still scroll with padding
const WIDE_PREFIXES = ["/content"];

// One app on its own page: the top bar is its header (ui/app-bar.jsx) and the
// app has the rest of the window, scrolling inside its frame (.app-main-fill).
const FILLS = /^\/apps\/[^/]+/;

// The gate must wrap the layout rather than sit inside it: this component's
// own effects hit the API, so they must not run until the base URL is settled.
export default function AppLayout({ children }) {
  return (
    <LocalBackendGate>
      <AppLayoutInner>{children}</AppLayoutInner>
      {/* Outside AppLayoutInner so these survive route changes and are not
          clipped by the sidebar's overflow handling. Both render nothing until
          they have something to say. */}
      <UpdateToast />
      {/* Desktop and web never both speak: UpdateToast is shell-only,
          ReloadToast browser-only. */}
      <ReloadToast />
      {/* The one notice that asks rather than tells: it yields the corner to
          all of the others (ui/corner-notice.jsx has the rule). */}
      <StarAsk />
      <ConnectionBanner />
    </LocalBackendGate>
  );
}

function AppLayoutInner({ children }) {
  const pathname = usePathname();
  const router = useRouter();
  const isFullBleed = FULL_BLEED_PREFIXES.some((p) => pathname?.startsWith(p));
  const isWide = !isFullBleed && WIDE_PREFIXES.some((p) => pathname?.startsWith(p));
  const fills = !isFullBleed && FILLS.test(pathname || "");

  useEffect(() => {
    // Migrate any legacy local profile, then reconcile with the backend
    // (pulls server projects down, pushes local-only ones up). Self-gates on
    // a valid auth token, so it's a no-op when signed out.
    migrateFromLegacyProfile();
    hydrateProjectsFromBackend();
    // A project can be made outside this tab — by a coding agent over MCP, or
    // on another device — and the list was only pulled at mount, so it stayed
    // missing from the switcher until a reload. Coming back to the tab is
    // when someone would look for it.
    const onVisible = () => {
      if (document.visibilityState === "visible") hydrateProjectsFromBackend();
    };
    document.addEventListener("visibilitychange", onVisible);
    // The profile's interface language, on a device that has not seen it
    // yet: the server frame rendered from the cookie (or the browser), so if
    // the profile says otherwise, write the cookie and re-render once.
    let alive = true;
    fetchProfile().then((profile) => {
      if (alive && mirrorInterfaceLanguage(profile)) router.refresh();
    });
    // Keys that live only on this device (the keychain, a browser tab) reach
    // memory consolidation only while the app is open to lend them.
    const stopCatchUp = startMemoryCatchUp();
    return () => {
      alive = false;
      stopCatchUp();
      document.removeEventListener("visibilitychange", onVisible);
    };
    // `router` is stable; this runs once per mount on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthProvider>
      <AuthGuard>
        <AuditNavProvider>
        {/* CommandProvider wraps the shell so any surface inside it can
            contribute commands with useRegisterCommands. */}
        <CommandProvider>
        <SidebarProvider>
          <AppSidebar />
          <SidebarInset
            className={
              isFullBleed
                ? "h-svh flex flex-col overflow-hidden"
                : "min-h-svh flex flex-col"
            }
          >
            {/* One provider over the bar and the page: a screen draws its
                header into the bar from inside the page (ui/app-bar.jsx). */}
            <AppBarProvider>
            <AppBar
              start={
                <>
                  <SidebarTrigger className="-ml-1 text-muted-foreground hover:text-foreground" />
                  {/* AppNav draws its own divider: on a framed screen at rest it
                      has nothing to say, and a rule beside the toggle then
                      separates the toggle from nothing. */}
                  <AppNav framed={!isFullBleed} />
                </>
              }
              end={<CommandPaletteTrigger className="ml-auto" />}
            />

            {/* @container on both: a full-bleed route skips .app-main, and a
                component whose `@` variants find no container ancestor silently
                renders its narrowest layout forever. */}
            {isFullBleed ? (
              <div id="main-content" className="@container flex-1 min-h-0 overflow-hidden" tabIndex={-1}>
                {children}
              </div>
            ) : (
              <div
                id="main-content"
                className={cn(isWide ? "app-main-wide" : "app-main", fills && "app-main-fill")}
                tabIndex={-1}
              >
                {children}
              </div>
            )}
            </AppBarProvider>
          </SidebarInset>
          <AppCommands />
          <CommandPalette />
          {/* The drafts queue's one notice a day, from wherever the app is
              open. Inside AuthGuard: signed out, its read would be a 401,
              and a 401 ends the session it does not have. */}
          <DailyDraftsReminder />
        </SidebarProvider>
        </CommandProvider>
        </AuditNavProvider>
      </AuthGuard>
    </AuthProvider>
  );
}
