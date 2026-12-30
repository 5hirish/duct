/**
 * The language a video's caption file is in, as the person says it when they
 * publish (issue #965).
 *
 * Nothing in Duct knows what was spoken: neither speech model reports it. A
 * platform labels a caption track by its language, so the publish card asks,
 * with the app's own language picked to begin with and the last answer
 * remembered on this computer, because a person records in one language far
 * more often than they change it.
 */

// The languages offered: the ones the speech models here transcribe well, by
// the two-letter code a platform labels a track with. Named and sorted in the
// reader's language (`captionLanguages`), so this order means nothing.
export const CAPTION_LANGUAGES = Object.freeze([
  "ar", "bg", "bn", "ca", "cs", "da", "de", "el", "en", "es", "et", "fa", "fi", "fr", "he", "hi", "hr", "hu", "id", "it", "ja", "ko",
  "lt", "lv", "ms", "mt", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sr", "sv", "ta", "th", "tr", "uk", "ur", "vi", "zh",
]);

const FALLBACK = "en";
const KEY = "duct:editor-caption-language";

/** A language's name in the reader's own (`locale`); its code where the browser has no name for it. */
export function languageName(code, locale) {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) || code;
  } catch {
    return code;
  }
}

/** Every offered language as `{ code, name }`, by name in the reader's language. */
export function captionLanguages(locale) {
  const collator = new Intl.Collator(locale);
  return CAPTION_LANGUAGES.map((code) => ({ code, name: languageName(code, locale) })).sort((a, b) => collator.compare(a.name, b.name));
}

const offered = (code) => (CAPTION_LANGUAGES.includes(code) ? code : null);

/**
 * The language picked before the person picks: the one they last published
 * captions in on this computer, else the app's own ("pt-BR" reads as "pt").
 */
export function startingLanguage(locale, { storage = safeStorage() } = {}) {
  let last = null;
  try {
    last = storage?.getItem(KEY);
  } catch {
    /* storage unavailable: the app's language is the guess */
  }
  return offered(last) || offered(String(locale || "").split("-")[0].toLowerCase()) || FALLBACK;
}

/** Keep the language the person published captions in, for the next video. */
export function rememberLanguage(code, { storage = safeStorage() } = {}) {
  if (!offered(code)) return;
  try {
    storage?.setItem(KEY, code);
  } catch {
    /* storage unavailable: the next video starts from the app's language */
  }
}

function safeStorage() {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
