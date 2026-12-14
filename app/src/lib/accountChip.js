/**
 * How an account the agent asks about is drawn on its chip
 * (components/insights/AccountSelect.jsx): one line, the name a person
 * knows, and the provider's id only when it tells them something.
 */

// The parts of a provider's id a person never typed: Search Console's
// property kinds, a scheme, a trailing slash.
const ID_NOISE = /^(sc-domain:|sc-creator-profile:|https?:\/\/)|\/$/g;

/** What a chip says, and its id only when the id tells them something the
 *  name does not. "getduct.ai sc-domain:getduct.ai" said one thing twice,
 *  and a creator profile, named by its id, said it twice at full length. */
export function chipText(candidate, { twin = false } = {}) {
  const id = String(candidate.account_id || "");
  const raw = String(candidate.account_name || "") || id;
  const name = raw.replace(ID_NOISE, "") || raw;
  const plainId = id.replace(ID_NOISE, "");
  // Two chips with one name (a domain property and a URL property of the
  // same site) keep their ids, or the two read the same.
  const detail = twin || (plainId && plainId.toLowerCase() !== name.toLowerCase()) ? id : "";
  return { name, detail, full: id && id !== name ? `${name} · ${id}` : name };
}

/** How many candidates share each shown name. */
export function nameCounts(candidates) {
  const counts = new Map();
  for (const c of candidates) {
    const { name } = chipText(c);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return counts;
}

/** Past this many, the card is a searchable list rather than chips: an agency
 *  can see hundreds of Ads accounts, and a wall of chips hides the one they
 *  want. Five fit on a glance. */
export const CHIPS_UP_TO = 5;

/** Whether a candidate answers what was typed: any word of it in the name or
 *  the id, case and the id's noise ignored, so "duct", "getduct.ai" and
 *  "528408137" each find their property. */
export function matchesAccount(candidate, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const { name, full } = chipText(candidate);
  const hay = `${name} ${full} ${String(candidate.account_id || "").replace(ID_NOISE, "")}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}
