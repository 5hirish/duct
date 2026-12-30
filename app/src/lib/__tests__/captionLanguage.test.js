import { describe, expect, it } from "vitest";
import { CAPTION_LANGUAGES, captionLanguages, languageName, rememberLanguage, startingLanguage } from "../captionLanguage.js";

const store = (held = {}) => ({ getItem: (key) => held[key] ?? null, setItem: (key, value) => { held[key] = value; } });
const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };

describe("the language a caption file is in", () => {
  it("starts as the app's own, by its two letters", () => {
    expect(startingLanguage("de", { storage: store() })).toBe("de");
    expect(startingLanguage("pt-BR", { storage: store() })).toBe("pt");
    expect(startingLanguage("zh-CN", { storage: store() })).toBe("zh");
    // A language Duct is read in and does not offer, or none at all: English.
    for (const locale of ["pseudo", "", undefined]) expect(startingLanguage(locale, { storage: store() })).toBe("en");
  });

  it("starts as the one last published in, once there is one", () => {
    const storage = store();
    rememberLanguage("nl", { storage });
    expect(startingLanguage("de", { storage })).toBe("nl");
    // Only a language on the list is kept, or believed when read back.
    rememberLanguage("tlh", { storage });
    expect(startingLanguage("de", { storage })).toBe("nl");
    expect(startingLanguage("de", { storage: store({ "duct:editor-caption-language": "<script>" }) })).toBe("de");
  });

  it("does without storage that is blocked", () => {
    expect(() => rememberLanguage("nl", { storage: broken })).not.toThrow();
    expect(startingLanguage("es", { storage: broken })).toBe("es");
    expect(startingLanguage("es", { storage: null })).toBe("es");
  });

  it("is offered by name in the reader's language, in that language's order", () => {
    const english = captionLanguages("en");
    expect(english).toHaveLength(CAPTION_LANGUAGES.length);
    expect(english.find((l) => l.code === "de").name).toBe("German");
    expect(english.map((l) => l.name)).toEqual([...english.map((l) => l.name)].sort((a, b) => a.localeCompare(b, "en")));
    expect(captionLanguages("de").find((l) => l.code === "de").name).toBe("Deutsch");
    expect(languageName("pt-BR", "en")).toBe("Brazilian Portuguese");
  });

  it("offers each language once, by a code a platform labels a track with", () => {
    expect(new Set(CAPTION_LANGUAGES).size).toBe(CAPTION_LANGUAGES.length);
    for (const code of CAPTION_LANGUAGES) expect(code).toMatch(/^[a-z]{2}$/);
  });
});
