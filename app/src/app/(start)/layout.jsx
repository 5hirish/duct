import Link from "next/link";
import { Trans } from "@lingui/react/macro";

import { activateRequestI18n } from "@/i18n/server";
import LocalBackendGate from "../../components/LocalBackendGate.jsx";
import LanguageMenu from "../../components/LanguageMenu.jsx";

// The logo is the wordmark: lowercase serif "duct" and the orange dot, as on
// the site and the sign-in page (FrontDoor.jsx). It is a name, not copy.
const WORDMARK = "duct";

// The threshold. No AuthGuard — `/start` is where someone arrives before they
// have an account — and none of the app shell, which needs a project to mean
// anything.
//
// It does need `LocalBackendGate`, though. `/start` mints a guest
// (`lib/guest.js`) and stores its token under the same key the desktop
// session uses, so rendering before the API base is settled minted that guest
// against the *hosted* API while the shell's own requests go to the bundled
// sidecar. The sidecar answers the resulting token with 401 "Invalid token",
// which `authFetch` reads as a dead session — so clicking "Audit a site" from
// inside the app signed the user out.
export const metadata = {
  robots: { index: false, follow: false },
};

export default async function StartLayout({ children }) {
  // A client-side navigation renders this layout without the root one, so
  // the request's catalogue has to be activated here too or "Sign in" is
  // English on a Spanish page.
  await activateRequestI18n();
  return (
    <div className="start-shell flex min-h-dvh flex-col bg-background">
      <header className="flex min-h-[calc(3.5rem+env(safe-area-inset-top,0px))] shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border/70 bg-background/90 px-4 pt-[calc(0.5rem+env(safe-area-inset-top,0px))] pb-2 backdrop-blur-xl">
        <Link
          href="/start"
          className="logo transition-opacity hover:opacity-80"
        >
          {WORDMARK}
          <span className="logo-mark" aria-hidden="true" />
        </Link>
        <div className="flex-1" />
        <LanguageMenu compact />
        {/* A button, the front door's own: for someone who already has an
            account this is the one thing on the page for them, and as grey
            text beside the language menu it read as a footnote (#750). */}
        <Link href="/" className="front-header-signin">
          <Trans>Sign in</Trans>
        </Link>
      </header>
      <main id="main-content" className="flex flex-1 flex-col" tabIndex={-1}>
        <LocalBackendGate>{children}</LocalBackendGate>
      </main>
    </div>
  );
}
