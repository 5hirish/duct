// A public share link (#838): `/r/<token>`, for anyone who has the address.
//
// Outside the `(app)` group, like the invitation page: the reader has no
// account, and nothing here asks for one. The report itself is drawn in the
// browser (components/share/SharedReport.jsx), from the reader's own address,
// so a per-address limit on the API means something.
//
// The server's part is what a browser cannot do after the fact: the tags a
// pasted link unfurls into (the title and the verdict, from the same copy the
// page shows, so a sample's card quotes the sample), and none at all for a
// link that is off, taken down or never existed, which gets the not-found
// page beside this file. That page is a 404 only where the response has not
// started; a streamed one keeps its 200, and Next marks it `noindex` (the API
// itself always answers 404). The app's root metadata already keeps every
// page out of search; it is repeated here because for this page it is a
// promise made to the sharer.

import { cache } from "react";
import { notFound } from "next/navigation";
import { msg } from "@lingui/core/macro";
import SharedReport from "@/components/share/SharedReport";
import { activateRequestI18n } from "@/i18n/server";

const API_BASE = (process.env.NEXT_PUBLIC_API_BASE?.trim() || (process.env.NODE_ENV === "production" ? "" : "http://localhost:8002")).replace(/\/+$/, "");
/** The card is two strings; a backend that takes longer than this is not worth holding the page for. */
const CARD_TIMEOUT_MS = 4000;
const GONE = Symbol("gone");

/** The link's title and verdict, `GONE` for a 404, or null when the backend could not be asked. */
const linkCard = cache(async (token) => {
  if (!API_BASE) return null;
  try {
    const res = await fetch(`${API_BASE}/api/public/shares/${encodeURIComponent(token)}/card`, {
      headers: { "X-API-Key": process.env.NEXT_PUBLIC_DUCT_API_KEY || "" },
      cache: "no-store",
      signal: AbortSignal.timeout(CARD_TIMEOUT_MS),
    });
    if (res.status === 404) return GONE;
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
});

export async function generateMetadata({ params }) {
  const { token } = await params;
  const card = await linkCard(token);
  const robots = { index: false, follow: false };
  if (!card || card === GONE) return { robots };
  const i18n = await activateRequestI18n();
  const title = card.title || i18n._(msg`A shared report`);
  const description = [card.verdict, card.sample ? i18n._(msg`Sample numbers.`) : ""].filter(Boolean).join(" ");
  return {
    title,
    description,
    robots,
    openGraph: { title, description, type: "article", siteName: "Duct" },
    twitter: { card: "summary", title, description },
  };
}

export default async function SharedReportPage({ params }) {
  const { token } = await params;
  // Unreachable is not gone: the page still tries from the browser.
  if ((await linkCard(token)) === GONE) notFound();
  return <SharedReport token={token} />;
}
