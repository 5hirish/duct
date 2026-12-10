import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api.js", () => ({ postDeviceCallResult: vi.fn() }));
vi.mock("../shell.js", () => ({ isDesktopShell: () => false }));
vi.mock("../analytics/index.js", () => ({
  AnalyticsEvent: { FolderFileRead: "folder_file_read", FolderFileWritten: "folder_file_written" },
  trackEvent: vi.fn(),
}));

import { trackEvent } from "../analytics/index.js";

import { DEVICE_COMMAND, DeviceCode, _resetDeviceBridge, answerDeviceCall, runDeviceCall } from "../deviceBridge.js";

const event = (over = {}) => ({
  event: "device_call",
  call_id: "c1",
  op: "read",
  grant_id: "grant-exports",
  path: "q3/signups.csv",
  args: { offset: 0, limit: 50 },
  ...over,
});

describe("running a device call", () => {
  it("answers at once in a browser, so the agent says to open the desktop app", async () => {
    const invoke = vi.fn();
    const result = await runDeviceCall(event(), { invoke, desktop: () => false });
    expect(result).toEqual({ ok: false, code: DeviceCode.DESKTOP_REQUIRED });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("sends the shell one fixed command with the grant and the path inside it, never a directory", async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, content: "week,signups" });
    const result = await runDeviceCall(event(), { invoke, desktop: () => true });
    expect(result.ok).toBe(true);
    expect(invoke).toHaveBeenCalledWith(DEVICE_COMMAND, {
      request: { op: "read", grant_id: "grant-exports", path: "q3/signups.csv", args: { offset: 0, limit: 50 } },
    });
  });

  it("reads a shell without the command as no desktop app, and any other throw as a failure", async () => {
    const old = vi.fn().mockRejectedValue(new Error("command device_call not found"));
    const broken = vi.fn().mockRejectedValue(new Error("disk on fire"));
    expect((await runDeviceCall(event(), { invoke: old, desktop: () => true })).code).toBe(DeviceCode.DESKTOP_REQUIRED);
    expect((await runDeviceCall(event(), { invoke: broken, desktop: () => true })).code).toBe(DeviceCode.FAILED);
  });

  it("never hands back something that is not a result", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    expect(await runDeviceCall(event(), { invoke, desktop: () => true })).toEqual({ ok: false, code: DeviceCode.FAILED });
  });
});

describe("answering a device call", () => {
  beforeEach(() => _resetDeviceBridge());

  it("posts the result to the call it belongs to", async () => {
    const post = vi.fn().mockResolvedValue(200);
    const invoke = vi.fn().mockResolvedValue({ ok: true, entries: [] });
    await answerDeviceCall(event({ op: "ls", path: "" }), { agentType: "insights", sessionId: "s1", invoke, desktop: () => true, post });
    expect(post).toHaveBeenCalledWith("insights", "s1", "c1", { ok: true, entries: [] });
  });

  it("runs a call once, however often a reattached stream delivers it", async () => {
    const post = vi.fn().mockResolvedValue(200);
    const invoke = vi.fn().mockResolvedValue({ ok: true });
    const write = event({ op: "write", args: { content: "x" } });
    await answerDeviceCall(write, { agentType: "insights", sessionId: "s1", invoke, desktop: () => true, post });
    await answerDeviceCall(write, { agentType: "insights", sessionId: "s1", invoke, desktop: () => true, post });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("never throws when the answer cannot be posted", async () => {
    const post = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(
      answerDeviceCall(event(), { agentType: "insights", sessionId: "s1", desktop: () => false, post }),
    ).resolves.toBeUndefined();
  });

  it("ignores an event with nothing to answer to", async () => {
    const post = vi.fn();
    await answerDeviceCall(event({ call_id: "" }), { agentType: "insights", sessionId: "s1", post });
    await answerDeviceCall(event(), { agentType: "", sessionId: "s1", post });
    expect(post).not.toHaveBeenCalled();
  });

  it("counts a read or a write the computer did, a file in pieces once, and nothing it refused or only searched", async () => {
    trackEvent.mockClear();
    const post = vi.fn();
    const opts = (result) => ({ agentType: "insights", sessionId: "s1", desktop: () => true, post, invoke: vi.fn().mockResolvedValue(result) });
    await answerDeviceCall(event({ call_id: "r1" }), opts({ ok: true, content: "x" }));
    await answerDeviceCall(event({ call_id: "r2", op: "bytes", args: { offset: 0 } }), opts({ ok: true, data: "eA==", size: 9 }));
    await answerDeviceCall(event({ call_id: "r3", op: "bytes", args: { offset: 4 } }), opts({ ok: true, data: "eA==", size: 9 }));
    await answerDeviceCall(event({ call_id: "w1", op: "write" }), opts({ ok: true }));
    await answerDeviceCall(event({ call_id: "w2", op: "write" }), opts({ ok: false, code: "exists" }));
    await answerDeviceCall(event({ call_id: "g1", op: "grep" }), opts({ ok: true, matches: [] }));
    expect(trackEvent.mock.calls).toEqual([
      ["folder_file_read", { bytes: false, agent_type: "insights" }],
      ["folder_file_read", { bytes: true, agent_type: "insights" }],
      ["folder_file_written", { agent_type: "insights" }],
    ]);
  });
});
