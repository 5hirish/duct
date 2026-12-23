import { afterEach, describe, expect, it, vi } from "vitest";

import { beforeSend, REPLAY_ADDRESSES, scrubPath, scrubUrl } from "../analytics/scrub.js";

// What must never leave the browser in an event: an OAuth code, an invitation
// token, a shared audit's id. Each is a credential that works for whoever
// holds the URL.
describe("scrub", () => {
  it("drops query strings and fragments", () => {
    expect(scrubUrl("https://app.getduct.ai/?auth_code=abc#x")).toBe("https://app.getduct.ai/");
    expect(scrubPath("/start?url=example.com")).toBe("/start");
  });

  it("replaces credentials that live in a path", () => {
    expect(scrubPath("/invite/s3cr3t")).toBe("/invite/[token]");
    // A public share link's address is the link (#838).
    expect(scrubUrl("https://app.getduct.ai/r/N25frwW8aUNA7wX5ju1uD4Cj8P9Ko5TN")).toBe("https://app.getduct.ai/r/[token]");
    expect(scrubUrl("https://app.getduct.ai/open/audit/9f1c/report")).toBe(
      "https://app.getduct.ai/open/audit/[token]/report",
    );
    expect(scrubPath("/insights/session")).toBe("/insights/session");
  });

  it("cleans every URL and path property, including person properties", () => {
    const event = beforeSend({
      event: "$pageview",
      properties: {
        $current_url: "https://app.getduct.ai/invite/abc?x=1",
        $referrer: "https://getduct.ai/?utm_source=x",
        $pathname: "/invite/abc",
        utm_source: "x",
      },
      $set_once: { $initial_current_url: "https://app.getduct.ai/?auth_code=1" },
    });
    expect(event.properties).toEqual({
      $current_url: "https://app.getduct.ai/invite/[token]",
      $referrer: "https://getduct.ai/",
      $pathname: "/invite/[token]",
      utm_source: "x",
    });
    expect(event.$set_once.$initial_current_url).toBe("https://app.getduct.ai/");
  });

  it("cleans the address each page-timing metric repeats", () => {
    const address = "https://app.getduct.ai/invite/s3cr3t?auth_code=abc";
    const event = beforeSend({
      event: "$web_vitals",
      properties: {
        $current_url: address,
        $web_vitals_LCP_event: { name: "LCP", value: 900, $current_url: address, navigationURL: address },
        $web_vitals_LCP_value: 900,
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/s3cr3t|auth_code/);
    expect(event.properties.$web_vitals_LCP_event).toMatchObject({
      name: "LCP",
      value: 900,
      $current_url: "https://app.getduct.ai/invite/[token]",
    });
  });

  it("files heatmap points under the clean address", () => {
    const event = beforeSend({
      event: "$$heatmap",
      properties: {
        $heatmap_data: {
          "https://app.getduct.ai/invite/s3cr3t": [{ x: 1 }],
          "https://app.getduct.ai/invite/other?auth_code=abc": [{ x: 2 }],
        },
      },
    });
    expect(event.properties.$heatmap_data).toEqual({ "https://app.getduct.ai/invite/[token]": [{ x: 1 }, { x: 2 }] });
  });

  it("cleans clicked links and error frames, wherever the address sits", () => {
    const event = beforeSend({
      event: "$autocapture",
      properties: {
        $elements_chain: 'a.nav:attr__href="/invite/s3cr3t?x=1"href="/invite/s3cr3t"nth-child="1";a:href="?auth_code=abc"',
        $exception_list: [
          { value: "Failed at https://app.getduct.ai/?auth_code=abc today", stacktrace: { frames: [{ filename: "https://app.getduct.ai/open/audit/s3cr3t?x=1", lineno: 3 }] } },
        ],
        chunk: "https://app.getduct.ai/_next/static/chunks/app/invite/%5Btoken%5D/page.js",
        utm_source: "x",
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/s3cr3t|auth_code/);
    expect(event.properties.$exception_list[0]).toEqual({
      value: "Failed at https://app.getduct.ai/ today",
      stacktrace: { frames: [{ filename: "https://app.getduct.ai/open/audit/[token]", lineno: 3 }] },
    });
    expect(event.properties.chunk).toMatch(/%5Btoken%5D\/page\.js$/);
    expect(event.properties.utm_source).toBe("x");
  });

  it.each([
    ["https://app.getduct.ai/start?name=(x)&auth_code=abc", "https://app.getduct.ai/start"],
    ["https://app.getduct.ai/a(b)'c?auth_code=abc", "https://app.getduct.ai/a(b)'c"],
    ["load@https://app.getduct.ai/start#it's&auth_code=abc", "load@https://app.getduct.ai/start"],
    ["android-app://com.example/x?auth_code=abc", "android-app://com.example/x"],
    ["Is 3/4 enough? Yes #1", "Is 3/4 enough? Yes #1"],
  ])("cuts the whole tail of %s", (value, clean) => {
    expect(beforeSend({ properties: { value } }).properties.value).toBe(clean);
  });

  it("cleans the addresses a recording notes, and leaves stylesheets whole", () => {
    const { maskCapturedNetworkRequestFn: request, maskAttributeFn: attribute } = REPLAY_ADDRESSES;
    const address = "https://app.getduct.ai/invite/s3cr3t#main-content";
    expect(request({ name: address, status: 200 })).toEqual({ name: "https://app.getduct.ai/invite/[token]", status: 200 });
    expect(attribute("href", address, { tagName: "A" })).toBe("https://app.getduct.ai/invite/[token]");
    expect(attribute("href", "mailto:help@example.com", { tagName: "A" })).toBe("mailto:help@example.com");
    expect(attribute("href", "/app.css?v=2", { tagName: "LINK" })).toBe("/app.css?v=2");
  });
});

// Several providers run as one; the consent flow never learns how many.
describe("provider selection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function load(env) {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    vi.resetModules();
    return (await import("../analytics/index.js")).analytics;
  }

  it("measures nothing when nothing is configured", async () => {
    const analytics = await load({ NEXT_PUBLIC_POSTHOG_KEY: "", NEXT_PUBLIC_ANALYTICS_PROVIDER: "" });
    expect(analytics.id).toBe("none");
  });

  it("runs PostHog when its key is set", async () => {
    const analytics = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_x", NEXT_PUBLIC_ANALYTICS_PROVIDER: "" });
    expect(analytics.id).toBe("posthog");
  });

  it("honours an explicit list", async () => {
    const analytics = await load({ NEXT_PUBLIC_POSTHOG_KEY: "phc_x", NEXT_PUBLIC_ANALYTICS_PROVIDER: "none" });
    expect(analytics.id).toBe("none");
  });
});
