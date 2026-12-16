import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { UI } from "../artifactFormat.js";
import { resolveSandboxProxy, sandboxFrameOrigin } from "../sandboxProxy.js";

describe("cross-origin sandbox proxy", () => {
  it("accepts a distinct http(s) origin and extracts its frame-src origin", () => {
    const url = "https://sandbox.getduct.ai/sandbox.html";
    expect(resolveSandboxProxy(url, "https://app.getduct.ai")).toEqual({
      url,
      origin: "https://sandbox.getduct.ai",
    });
    expect(sandboxFrameOrigin(url)).toBe("https://sandbox.getduct.ai");
  });

  it("refuses same-origin, blank, or non-http(s) URLs so allow-same-origin never runs on the host", () => {
    expect(resolveSandboxProxy("", "https://app.getduct.ai")).toBeNull();
    expect(resolveSandboxProxy("   ", "https://app.getduct.ai")).toBeNull();
    expect(resolveSandboxProxy("https://app.getduct.ai/sandbox.html", "https://app.getduct.ai")).toBeNull();
    expect(resolveSandboxProxy("javascript:alert(1)", "https://app.getduct.ai")).toBeNull();
    expect(resolveSandboxProxy("data:text/html,hi", "https://app.getduct.ai")).toBeNull();
    expect(sandboxFrameOrigin("not-a-url")).toBe("");
  });

  it("ships public/sandbox.html with an inner allow-scripts-only srcdoc iframe", () => {
    const html = readFileSync(resolve(process.cwd(), "public/sandbox.html"), "utf8");
    expect(html).toContain(UI.sandboxProxyReady);
    expect(html).toContain(UI.sandboxResourceReady);
    expect(html).toContain('inner.setAttribute("sandbox", "allow-scripts")');
    expect(html).not.toContain("allow-same-origin");
  });
});
