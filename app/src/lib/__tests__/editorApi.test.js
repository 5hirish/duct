import { beforeEach, describe, expect, it, vi } from "vitest";

const server = vi.hoisted(() => ({
  answer: null,
  // What the last call on the person's own key was sent.
  sent: null,
  // What the last plain call was sent.
  asked: null,
  async reply() {
    if (server.answer instanceof Error) throw server.answer;
    return server.answer;
  },
}));
vi.mock("../authFetch", () => ({
  authedRequest: async (_path, options) => {
    server.asked = options?.body;
    return server.reply();
  },
  authedFetch: async (_path, options) => {
    server.sent = options?.body;
    return { json: server.reply };
  },
}));
vi.mock("../providerKeys", () => ({ providerKeyHeaders: async () => ({}) }));
vi.mock("../analytics", async (real) => ({ ...(await real()), trackEvent: vi.fn() }));

import { trackEvent } from "../analytics";
import { addVideo, applyCut, proposeCut, publishVideo, putTranscript, recordRender, writeKit } from "../editorApi.js";

const cut = { level: "medium", cuts: [{ off: false }, { off: true }, {}] };
const sent = async (answer, call) => {
  server.answer = answer;
  expect(await call()).toBe(answer);
  return trackEvent.mock.calls;
};

describe("the editor's funnel", () => {
  beforeEach(() => trackEvent.mockClear());

  it("counts a recording added by its length, never its name or where it is", async () => {
    const add = () => addVideo({ projectId: "p", title: "Secret launch", folder: { grant_id: "g", name: "Clients" }, path: "acme.mp4", probe: { seconds: 61.6 } });
    expect(await sent({ id: "v" }, add)).toEqual([["editor_video_added", { duration: 62 }]]);
  });

  it("counts the words, not what they say", async () => {
    const put = () => putTranscript("v", { model: "m", seconds: 9.8, captions: [{ text: "hello" }, { text: "there" }] });
    expect(await sent({ id: "v" }, put)).toEqual([["editor_video_transcribed", { words: 2, duration: 10, place: "online", fell_back: "false", aligned: "false" }]]);
  });

  it("counts where a transcript was made, and whether a provider had to finish it", async () => {
    const put = () => putTranscript("v", { model: "m", seconds: 9.8, captions: [{ text: "hello" }] }, { here: true, fellBack: true });
    expect(await sent({ id: "v" }, put)).toEqual([["editor_video_transcribed", { words: 1, duration: 10, place: "here", fell_back: "true", aligned: "false" }]]);
  });

  it("counts what was proposed, and what was refused before Apply", async () => {
    await sent({ cut }, () => proposeCut("v", "medium"));
    await sent({ cut }, () => applyCut("v", "list", { seconds: { source: 100.2, cut: 80.1 } }));
    expect(trackEvent.mock.calls).toEqual([
      ["editor_cut_proposed", { level: "medium", cuts: 3, marks: 0, aligned: "false" }],
      ["editor_cut_applied", { level: "medium", cuts: 2, switched_off: 1, look: "plain", duration_before: 100, duration: 80, aligned: "false" }],
    ]);
  });

  it("says whether a cut and its render were made on words this computer placed, so the two kinds can be compared", async () => {
    // A placed word says where its sound ends; that is all the count reads of the words.
    const placed = { cut, transcript: { captions: [{ text: "Hi.", startMs: 0, endMs: 400, soundEndMs: 310 }, { text: "there.", startMs: 400, endMs: 900 }] } };
    await sent(placed, () => proposeCut("v", "medium"));
    await sent(placed, () => applyCut("v", "list", { seconds: { source: 100.2, cut: 80.1 } }));
    await sent(placed, () => recordRender("v", "o.mp4", 80.1, Date.now()));
    await sent({ cut, transcript: { captions: [{ text: "Hi.", startMs: 0, endMs: 400 }] } }, () => recordRender("v", "o.mp4", 80.1, Date.now()));
    expect(trackEvent.mock.calls.map(([event, params]) => [event, params.aligned])).toEqual([
      ["editor_cut_proposed", "true"],
      ["editor_cut_applied", "true"],
      ["editor_video_rendered", "true"],
      ["editor_video_rendered", "false"],
    ]);
  });

  it("sends the moments a person marked with the ask for a cut, and nothing new when there are none", async () => {
    const bodies = [];
    const asked = async (...marks) => {
      const calls = await sent({ cut }, () => proposeCut("v", "light", ...marks));
      bodies.push(server.sent);
      return [...calls];
    };
    expect(await asked([1500, 42000])).toEqual([["editor_cut_proposed", { level: "light", cuts: 3, marks: 2, aligned: "false" }]]);
    await asked([]);
    await asked();
    expect(trackEvent.mock.calls.map((call) => call[1].marks)).toEqual([2, 0, 0]);
    expect(bodies).toEqual([{ level: "light", marks: [1500, 42000] }, { level: "light" }, { level: "light" }]);
  });

  it("says which look an applied video has, by its id", async () => {
    const calls = await sent({ cut: { ...cut, look: "sky-card" } }, () => applyCut("v", "list", { seconds: { source: 100.2, cut: 80.1 } }));
    expect(calls[0][1].look).toBe("sky-card");
  });

  it("counts how long the person waited for a render", async () => {
    vi.useFakeTimers({ now: 100_000 });
    expect(await sent({ id: "v" }, () => recordRender("v", "a.edited.mp4", 80, 10_000))).toEqual([["editor_video_rendered", { duration: 80, took: 90, captions: "off", aligned: "false" }]]);
    // A caption file written beside the video is counted with it.
    expect((await sent({ id: "v" }, () => recordRender("v", "a.edited.mp4", 80, 10_000, "file"))).at(-1)).toEqual(["editor_video_rendered", { duration: 80, took: 90, captions: "file", aligned: "false" }]);
    vi.useRealTimers();
  });

  it("tells the server where a render's caption file is, and nothing of one it did not write", async () => {
    await recordRender("v", "a.edited.mp4", 80, 10_000, "file", "a.edited.srt");
    expect(server.asked).toEqual({ out: "a.edited.mp4", seconds: 80, srt: "a.edited.srt" });
    await recordRender("v", "a.edited.mp4", 80, 10_000);
    expect(server.asked).toEqual({ out: "a.edited.mp4", seconds: 80 });
  });

  it("counts a publish by where it went, under a name the computer's platform does not use", async () => {
    await sent({ id: "v" }, () => writeKit("v"));
    await sent({ publish: { platform: "youtube", state: "publishing", title: "Secret" } }, () => publishVideo("v", {}));
    // Whether the caption file went with it, never the language it is in.
    await sent({ publish: { platform: "youtube", state: "publishing", captions: "de" } }, () => publishVideo("v", {}));
    expect(trackEvent.mock.calls).toEqual([
      ["editor_kit_written", undefined],
      ["editor_published", { destination: "youtube", state: "publishing", captions: "off" }],
      ["editor_published", { destination: "youtube", state: "publishing", captions: "sent" }],
    ]);
  });

  it("counts nothing the server refused", async () => {
    server.answer = new Error("stale");
    await expect(applyCut("v", "list", { seconds: { source: 1, cut: 1 } })).rejects.toThrow("stale");
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
