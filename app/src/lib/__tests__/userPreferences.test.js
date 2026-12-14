import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PREFS_KEY, loadPreferences, messageDials, preferencesForMessage, savePreferences } from "../userPreferences.js";

// The thinking dial's default moved from Auto ("") to Balanced on 2026-12-08.
// Every save writes all the dials, so a browser that had ever changed its
// tier or its brief format holds a stored "" nobody chose. These hold the two
// halves of reading that right: the old default follows the new one, and an
// Auto picked afterwards stays picked.

function fakeLocalStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

function browser(initial) {
  vi.stubGlobal("localStorage", fakeLocalStorage(initial));
  vi.stubGlobal("window", { dispatchEvent: () => true });
  vi.stubGlobal("StorageEvent", class { constructor(type, init) { Object.assign(this, { type }, init); } });
}

describe("the thinking dial's default", () => {
  beforeEach(() => browser());
  afterEach(() => vi.unstubAllGlobals());

  it("is balanced for a browser that stored nothing", () => {
    expect(loadPreferences().thinking).toBe("balanced");
  });

  it("replaces an Auto stored before the default moved", () => {
    browser({ [PREFS_KEY]: JSON.stringify({ thinking: "", tier: "light" }) });
    const prefs = loadPreferences();
    expect(prefs.thinking).toBe("balanced");
    expect(prefs.tier).toBe("light");
  });

  it("keeps a rung the person chose before the default moved", () => {
    browser({ [PREFS_KEY]: JSON.stringify({ thinking: "deep" }) });
    expect(loadPreferences().thinking).toBe("deep");
  });

  it("keeps an Auto picked after it", () => {
    browser({ [PREFS_KEY]: JSON.stringify({ thinking: "" }) });
    savePreferences({ ...loadPreferences(), thinking: "" });
    expect(loadPreferences().thinking).toBe("");
  });

  it("sends no bookkeeping with the dials", () => {
    savePreferences({ ...loadPreferences(), tier: "heavy" });
    expect(Object.keys(JSON.parse(localStorage.getItem(PREFS_KEY)))).not.toContain("defaults");
    expect(Object.keys(loadPreferences()).sort()).toEqual(
      ["communication_style", "context_compression", "preferred_artifact_format", "report_depth", "role", "thinking", "tier"],
    );
  });
});

describe("what a message carries", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is the tier and the effort as they stand when it is sent", () => {
    browser();
    expect(messageDials()).toEqual({ tier: "", thinking: "balanced" });
    savePreferences({ ...loadPreferences(), tier: "heavy", thinking: "" });
    expect(messageDials()).toEqual({ tier: "heavy", thinking: "" });
  });
});

// Max is the vendor's top model at several times Heavy's price, so it answers
// the message it was picked for and the dial goes back to Auto.
describe("the one-message tier", () => {
  beforeEach(() => browser());
  afterEach(() => vi.unstubAllGlobals());

  it("goes with one message, then the dial is back on Auto", () => {
    savePreferences({ ...loadPreferences(), tier: "max" });
    expect(messageDials().tier).toBe("max");
    expect(messageDials().tier).toBe("");
    expect(loadPreferences().tier).toBe("");
  });

  it("goes with the message that opens a chat the same way", () => {
    savePreferences({ ...loadPreferences(), tier: "max" });
    expect(preferencesForMessage().tier).toBe("max");
    expect(loadPreferences().tier).toBe("");
  });

  it("leaves every other tier where the person put it", () => {
    savePreferences({ ...loadPreferences(), tier: "heavy" });
    expect(messageDials().tier).toBe("heavy");
    expect(preferencesForMessage().tier).toBe("heavy");
    expect(loadPreferences().tier).toBe("heavy");
  });
});
