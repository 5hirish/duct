import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostError, callTool } from "../../frame-kit/host.js";

// The kit's side of the bridge runs in a frame: it posts to `parent` and
// listens on its own window. Here both are stubs, and `answer` is what the
// host says back to the one call that is out.
describe("callTool, in the kit an app imports", () => {
  let listener;
  let answer;
  const kept = {};

  beforeEach(() => {
    for (const name of ["window", "parent", "addEventListener"]) kept[name] = globalThis[name];
    const host = { postMessage: (message) => queueMicrotask(() => listener({ source: host, data: { id: message.id, result: answer } })) };
    globalThis.window = globalThis;
    globalThis.parent = host;
    globalThis.addEventListener = (_type, heard) => {
      listener = heard;
    };
  });
  afterEach(() => {
    for (const name of Object.keys(kept)) {
      if (kept[name] === undefined) delete globalThis[name];
      else globalThis[name] = kept[name];
    }
  });

  it("resolves to a tool's structured answer", async () => {
    answer = { content: [], structuredContent: { status: "checked" }, isError: false };
    await expect(callTool("site_check", {})).resolves.toEqual({ status: "checked" });
  });

  it("throws a refusal with its sentence, its code and whatever else the tool said", async () => {
    answer = { content: [{ type: "text", text: "Too many calls." }], structuredContent: { error: "Too many calls.", code: "rate_limited", retry_after: 1412 }, isError: true };
    const refusal = await callTool("site_check", {}).catch((error) => error);
    expect(refusal).toBeInstanceOf(HostError);
    expect(refusal).toMatchObject({ message: "Too many calls.", code: "rate_limited", data: { retry_after: 1412 } });
  });

  it("gives a refusal that said nothing more an empty `data`, never none", async () => {
    answer = { content: [{ type: "text", text: "No." }], isError: true };
    const refusal = await callTool("site_check", {}).catch((error) => error);
    expect(refusal).toMatchObject({ message: "No.", code: "tool_error", data: {} });
    expect(new HostError("x").data).toEqual({});
  });
});
