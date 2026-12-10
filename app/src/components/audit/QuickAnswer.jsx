"use client";

/**
 * The first answer: what the twelve free checks found, said the way the
 * person already pictures it. Their link as a search result, then the three
 * fixes worth making first, then the count of the rest.
 *
 * Reader: `solo`. Nothing here is written by a model, because none runs at
 * this step: the title, the address and any sentence are the person's own,
 * read by `agents/audit/quick_check.py` and the prefetch. The rules (which
 * fixes lead, what the link shows) are `lib/quickCheck.js`, so they are
 * tested without a browser.
 *
 * `QuickCheckScore` on the SEO page draws the same facts as a ring and four
 * bars, for someone who came for a score. This is for someone who asked a
 * question ("why isn't my site showing up?") and should get it answered.
 */

import { useId, useState } from "react";
import { Search } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Headline, QuickCheckGroups, useFixWords } from "@/components/audit/QuickCheck";
import { CheckStatus, headlineCode, linkFacts, tally, topFixes } from "@/lib/quickCheck";

/** What is wrong, in the person's words. The fix sentence comes from
 *  `useFixWords`, which the full list of checks shares. */
function problemTitle(check) {
  const f = check.facts || {};
  switch (check.id) {
    case "indexable": return msg`Google is told to stay away`;
    case "https": return msg`The address is not secure`;
    case "sitemap": return f.empty ? msg`Your list of pages for Google is empty` : msg`No list of your pages for Google`;
    case "rendered": return msg`Google sees an almost empty page`;
    case "title":
      if (!f.length) return msg`No title on your link`;
      return f.bound === "long" ? msg`The title gets cut off` : msg`The title says too little`;
    case "description":
      if (!f.length) return msg`No line under your link on Google`;
      return f.bound === "long" ? msg`The line under your link gets cut off` : msg`The line under your link says too little`;
    case "heading": return (f.count ?? 0) > 1 ? msg`More than one headline on the page` : msg`No headline on the page`;
    case "structured": return msg`Nothing tells Google your name and logo`;
    case "speed": return msg`The page is slow to answer`;
    case "redirects": return msg`Visitors take a detour to reach you`;
    case "share": return msg`Shared links show no picture`;
    case "alt": return msg`Pictures have no description`;
    default: return msg`Check`;
  }
}

// Which small picture a check gets: where the gap is, not what the check is
// called. Six pictures for twelve checks; a picture per check would be twelve
// things to learn.
const PICTURE = {
  title: "result",
  description: "result",
  heading: "page",
  rendered: "page",
  structured: "page",
  alt: "page",
  sitemap: "list",
  indexable: "gate",
  https: "gate",
  redirects: "gate",
  speed: "clock",
  share: "card",
};

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

/** A 28px drawing of where the gap is. The missing part is the dashed one. */
function FixPicture({ id }) {
  const kind = PICTURE[id] || "page";
  return (
    <span className="qa-pic" aria-hidden="true">
      <svg viewBox="0 0 28 28" width="28" height="28" {...STROKE} focusable="false">
        {kind === "result" && (
          <>
            <path d="M4.5 8h13" className="qa-pic-link" strokeWidth="2.6" />
            <path d="M4.5 14.5h19M4.5 19.5h12" className="qa-pic-gap" strokeDasharray="2.2 2.6" strokeWidth="1.8" />
          </>
        )}
        {kind === "page" && (
          <>
            <rect x="3.5" y="3.5" width="21" height="21" rx="3" />
            <rect x="7" y="7.5" width="14" height="5" rx="1.5" className="qa-pic-gap" strokeDasharray="2.2 2.2" />
            <path d="M7 17h14M7 20.8h9" />
          </>
        )}
        {kind === "list" && (
          <>
            <rect x="4" y="4.5" width="5.5" height="7.5" rx="1.2" />
            <rect x="11.25" y="4.5" width="5.5" height="7.5" rx="1.2" />
            <rect x="18.5" y="4.5" width="5.5" height="7.5" rx="1.2" />
            <rect x="4" y="16" width="20" height="7.5" rx="1.8" className="qa-pic-gap" strokeDasharray="2.2 2.2" />
          </>
        )}
        {kind === "gate" && (
          <>
            <path d="M4 23.5V9a10 10 0 0 1 20 0v14.5" />
            <path d="M9.5 23.5v-9M14 23.5v-11M18.5 23.5v-9" className="qa-pic-gap" strokeDasharray="2.2 2.2" />
          </>
        )}
        {kind === "clock" && (
          <>
            <circle cx="14" cy="14" r="10" />
            <path d="M14 8v6l4.5 3" className="qa-pic-gap" strokeDasharray="2.2 2.2" />
          </>
        )}
        {kind === "card" && (
          <>
            <rect x="3.5" y="4.5" width="21" height="19" rx="3" />
            <rect x="7" y="8" width="14" height="7.5" rx="1.5" className="qa-pic-gap" strokeDasharray="2.2 2.2" />
            <path d="M7 19.5h10" />
          </>
        )}
      </svg>
    </span>
  );
}

/**
 * The person's link, drawn the way a search result is: the name and address,
 * the title in link blue, the description under it. A title or description
 * that fell short carries a small tag saying how. A missing description is an
 * empty, dashed space; when the person already wrote a sentence for link
 * previews, the space fills with it and empties again, on a loop, so the
 * picture shows the fix as well as the gap. With motion reduced it stays on
 * today.
 *
 * Google's look, not Google's logo: the search box and the result are a
 * layout anyone may draw; the mark is theirs.
 */
export function GoogleLink({ host, address, name, favicon, facts }) {
  const { t } = useLingui();
  const { title, description, ownLine } = facts;
  // `length` in each block, so the description's two lines reuse the wording
  // the full list of checks already has in every language.
  let titleFlag = null;
  if (title.status === CheckStatus.WARN) {
    const length = title.length;
    titleFlag =
      title.bound === "long"
        ? t`${length} characters, Google cuts it near 60`
        : t`${length} characters, too short to say much`;
  }
  let descriptionFlag = null;
  if (description.status === CheckStatus.WARN) {
    const length = description.length;
    descriptionFlag =
      description.bound === "long"
        ? t`${length} characters, Google cuts it near 155`
        : t`${length} characters, room to say more`;
  }
  const fills = Boolean(ownLine);

  return (
    <div className="qa-link">
      <div className="qa-link-head">
        <p className="qa-link-label"><Trans>Your link on Google</Trans></p>
        {description.missing && (
          <span className="qa-chip" data-fills={fills ? "" : undefined}>
            <span className="qa-chip-now"><Trans>Today</Trans></span>
            {fills && <span className="qa-chip-then" aria-hidden="true"><Trans>With the line you already wrote</Trans></span>}
          </span>
        )}
      </div>
      <div className="gs" data-fills={fills ? "" : undefined}>
        <div className="gs-bar" aria-hidden="true">
          <Search className="size-4" />
          <span>{host}</span>
        </div>
        <div className="gs-result">
          <span className="gs-favicon" aria-hidden="true">
            {favicon ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={favicon} alt="" />
            ) : (
              (name || host).slice(0, 1).toUpperCase()
            )}
          </span>
          <span className="min-w-0">
            <span className="gs-site">{name || host}</span>
            <span className="gs-url">{address || host}</span>
          </span>
          <p className="gs-title">
            <span className="gs-title-text">{title.text || t`No title`}</span>
            {titleFlag && <span className="gs-flag">{titleFlag}</span>}
          </p>
          {description.missing ? (
            <div className="gs-snippet">
              <div className="gs-empty">
                <i />
                <i />
                <span className="sr-only"><Trans>No description under your link</Trans></span>
              </div>
              {fills && (
                <p className="gs-fill" aria-hidden="true">
                  <mark>{ownLine}</mark>
                </p>
              )}
            </div>
          ) : (
            <p className="gs-text">
              {description.text}
              {descriptionFlag && <span className="gs-flag">{descriptionFlag}</span>}
            </p>
          )}
        </div>
      </div>
      {description.missing && (
        <p className="qa-caption">
          {fills ? (
            <Trans><b>You wrote this line for link previews.</b> Google needs it here too.</Trans>
          ) : (
            <Trans><b>That empty space is yours to fill.</b> Until you do, Google writes its own line.</Trans>
          )}
        </p>
      )}
    </div>
  );
}

/**
 * The answer card. `site` is the prefetch's site card (`title`,
 * `description`, `favicon`); `pages` and `reading` say how far the crawl has
 * got, for the line that leads on to the full audit.
 */
export default function QuickAnswer({ result, site, host, name, pages = 0, reading = false }) {
  const { i18n, t } = useLingui();
  const fix = useFixWords();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const checks = result?.checks || [];
  const fixes = topFixes(checks);
  const counts = tally(checks);
  const more = counts.warn + counts.fail - fixes.length;
  const fine = counts.pass;
  const total = checks.length;

  return (
    <section className="qa" aria-labelledby={`${listId}-h`}>
      <p className="qa-kicker"><Trans>Your answer</Trans></p>
      <h2 className="qa-headline" id={`${listId}-h`}>
        <Headline code={headlineCode(checks)} host={host} />
      </h2>

      <GoogleLink
        host={host}
        // The address as it really answered, so a site without HTTPS shows as one.
        address={(site?.url || "").replace(/\/$/, "")}
        name={name}
        favicon={site?.favicon}
        facts={linkFacts(checks, site)}
      />

      {fixes.length > 0 && (
        <ol className="qa-fixes" aria-label={t`What to fix first`}>
          {fixes.map((check) => (
            <li key={check.id}>
              <FixPicture id={check.id} />
              <strong>{i18n._(problemTitle(check))}</strong>
              <span>{fix(check)}</span>
            </li>
          ))}
        </ol>
      )}

      <p className="qa-tally">
        <span className="qa-bar" aria-hidden="true">
          {[CheckStatus.FAIL, CheckStatus.WARN, CheckStatus.PASS].flatMap((status) =>
            checks.filter((check) => check.status === status).map((check) => <i key={check.id} data-status={status} />),
          )}
        </span>
        <span>
          {more > 0 ? <Trans>{more} more to look at, {fine} fine.</Trans> : <Trans>{fine} fine.</Trans>}{" "}
          <button type="button" className="qa-all" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
            {open ? <Trans>Hide the checks</Trans> : <Trans>See all {total} checks</Trans>}
          </button>
        </span>
      </p>
      {open && (
        <div id={listId} className="qa-groups @container">
          <QuickCheckGroups checks={checks} />
        </div>
      )}

      <p className="qa-next">
        <b><Trans>That was your homepage.</Trans></b>{" "}
        {reading ? (
          <Trans>Duct is still reading the rest.</Trans>
        ) : pages > 1 ? (
          <Trans>Duct has read {pages} pages.</Trans>
        ) : null}{" "}
        <Trans>The full audit finds the searches you could win, and the page to write for each.</Trans>
      </p>
    </section>
  );
}
