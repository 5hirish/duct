export const PREFS_KEY = "duct_user_preferences";

// What is left here after the profile moved to the server
// (`lib/userProfile.js`): the three per-run dials the composer writes, which
// are per-device on purpose — "think harder on this laptop" is a statement
// about this session, not about the person.
//
// `role`, `communication_style` and `report_depth` are still sent on each
// agent request for older clients and signed-out runs, seeded from the profile
// rather than edited here. `primary_outcome` is gone: it folds into the
// profile's notes on upgrade (`migrateLegacyPreferences`).
// `preferred_artifact_format` left once and came back as a composer dial: it
// is a cost-and-shape choice like thinking and tier, not an identity, so it
// lives beside them rather than on the profile row.
export const PREFS_DEFAULTS = {
  role: "",
  communication_style: "practitioner",
  report_depth: "balanced",
  // How hard the model should think, in Duct's four rungs rather than the
  // provider's words. Balanced since 2026-12-08: a chat waits on every answer,
  // and the providers' own default is their slowest everyday rung (high on
  // Sonnet 5.5 and Gemini 3.1 Pro), which a lookup paid for in full. "" is
  // still a stop on the dial (Auto: send nothing, the model's own default) —
  // see backend/agents/thinking.py for why the server never fills it in.
  thinking: "balanced",
  // Which tier the run's main job starts on: "heavy" | "standard" | "light",
  // or "" for Duct's own job→tier pick (backend/agents/tiers.py). A lift only
  // moves the starting rung; a tier that cannot run still steps down. "max"
  // is the vendor's top model for one message (`preferencesForMessage`).
  tier: "",
  // Whether connector rows reach the model folded to a compact table instead
  // of raw JSON. On by default because off is not "the model sees everything":
  // off is the mid-structure cut in backend/agents/insights/data_tools.py,
  // which drops rows from a large pull. The fold is lossless and verified per
  // payload, so this changes how rows are written, never which numbers they
  // carry.
  context_compression: true,
  // The shape of a brief: "html" (default; a styled page with its own charts,
  // more output tokens), "markdown" (faster and cheaper, plain text and
  // tables) or "auto" (the agent picks per brief). The backend reads it as
  // `preferred_artifact_format` (backend/agents/preferences.py).
  preferred_artifact_format: "html",
};

// Which generation of defaults this browser's stored dials were saved under.
// Kept beside the preferences, not inside them: the object is sent whole on
// every agent request, and a bookkeeping field does not belong on the wire.
export const PREFS_DEFAULTS_KEY = "duct_user_preferences_defaults";
// 2: thinking's default moved from "" (Auto) to "balanced".
const DEFAULTS_GENERATION = "2";

export function loadPreferences() {
  if (typeof window === "undefined") return { ...PREFS_DEFAULTS };
  try {
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}");
    // Every save writes all the dials, so a "" stored before the default
    // moved is the old default riding along with some other choice, not
    // somebody picking Auto. Read it as unset once; a save from here on
    // stamps the generation, and an Auto chosen after that is kept.
    if (stored.thinking === "" && localStorage.getItem(PREFS_DEFAULTS_KEY) !== DEFAULTS_GENERATION) {
      delete stored.thinking;
    }
    return { ...PREFS_DEFAULTS, ...stored };
  } catch {
    return { ...PREFS_DEFAULTS };
  }
}

/**
 * The composer's dials as a message carries them: the tier and the effort that
 * answer it (backend/agents/core/dials.py). On every message of every agent,
 * so a dial moved in the middle of a chat counts from the next one.
 */
export function messageDials() {
  const { tier, thinking } = preferencesForMessage();
  return { tier: tier || "", thinking: thinking || "" };
}

/** The composer's one-message tier: the vendor's top model, at several times
 *  Heavy's price (backend/agents/tiers.py MAX_TIER). */
export const ONE_MESSAGE_TIER = "max";

/**
 * The preferences a message is sent with. The same as `loadPreferences`,
 * except that Max answers only the message it was picked for: sending one
 * puts the dial back on Auto, so a price several times Heavy's never carries
 * on into a chat nobody is watching the dial of.
 */
export function preferencesForMessage() {
  const prefs = loadPreferences();
  if (prefs.tier === ONE_MESSAGE_TIER) savePreferences({ ...prefs, tier: "" });
  return prefs;
}

export function savePreferences(prefs) {
  const value = JSON.stringify(prefs);
  localStorage.setItem(PREFS_KEY, value);
  localStorage.setItem(PREFS_DEFAULTS_KEY, DEFAULTS_GENERATION);
  window.dispatchEvent(
    new StorageEvent("storage", { key: PREFS_KEY, newValue: value, storageArea: localStorage })
  );
}

