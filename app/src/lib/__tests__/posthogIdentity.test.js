import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Errors mode and the desktop shell keep nothing on the device, so the SDK
// starts every page load with a made-up id. Naming the person after that is a
// merge, one per page load, and it was: 90 for 6 people in a month. What must
// hold: a person the page already named is who the SDK starts as.
let sdk;
let distinctId;

vi.mock("posthog-js/dist/exception-autocapture", () => ({}));
vi.mock("posthog-js/dist/web-vitals", () => ({}));
vi.mock("posthog-js/dist/module.no-external", () => ({ default: new Proxy({}, { get: (_, key) => sdk[key] }) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
  distinctId = "made-up";
  sdk = {
    init: vi.fn((_, config) => { distinctId = config.bootstrap?.distinctID || distinctId; }),
    get_distinct_id: () => distinctId,
    identify: vi.fn((id) => { distinctId = id; }),
    reset: vi.fn(() => { distinctId = "made-up-again"; }),
    register: vi.fn(),
  };
  vi.stubGlobal("window", { location: { hostname: "app.getduct.ai" }, addEventListener() {}, removeEventListener() {}, setTimeout: (fn, ms) => setTimeout(fn, ms) });
  vi.stubGlobal("document", { documentElement: { dataset: {}, lang: "en" }, cookie: "" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function started(before = () => {}) {
  const { posthog } = await import("../analytics/posthog.js");
  posthog.startErrorReporting();
  before(posthog);
  await vi.runAllTimersAsync();
  await vi.waitFor(() => expect(sdk.register).toHaveBeenCalled());
  return posthog;
}

describe("who PostHog starts as", () => {
  it("starts as the person the page already named, and merges nothing", async () => {
    await started((posthog) => posthog.identify("user-1"));
    expect(sdk.init.mock.calls[0][1].bootstrap).toEqual({ distinctID: "user-1", isIdentifiedID: true });
    expect(sdk.identify).not.toHaveBeenCalled();
  });

  it("names someone who signs in later, once", async () => {
    const posthog = await started();
    expect(sdk.init.mock.calls[0][1].bootstrap).toBeUndefined();
    posthog.identify("user-1");
    posthog.identify("user-1");
    expect(sdk.identify).toHaveBeenCalledTimes(1);
  });

  it("names the next person after a sign-out", async () => {
    const posthog = await started((ph) => ph.identify("user-1"));
    posthog.reset();
    posthog.identify("user-2");
    expect(sdk.identify).toHaveBeenCalledWith("user-2", {});
  });
});

// The app sent no page timing for its first two months: the SDK asked for a
// web-vitals build this bundle does not carry, and gave up in silence.
describe("page timing", () => {
  it("asks for the web-vitals build the app bundles", async () => {
    await started();
    expect(sdk.init.mock.calls[0][1].capture_performance).toMatchObject({ web_vitals: true, web_vitals_attribution: false });
  });
});
