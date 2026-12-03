import { afterEach, describe, expect, it, vi } from "vitest";
import { getSlideRun, postSlideRender } from "../contentApi";

// The agent's render_slide bridge against a backend older than the app (a
// deploy where the app goes live first): it must still draw the slide.
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("the slide render bridge", () => {
  it("draws with the old engine when the backend has no slide-run route", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(404, { detail: "Not Found" })));
    expect(await getSlideRun("s1", "p1", "slide-01")).toBeNull();
  });

  it("still fails when the route says the post or slide is not there", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(404, { detail: "Slide slide-09 not found on this post" })));
    await expect(getSlideRun("s1", "p1", "slide-09")).rejects.toBeTruthy();
  });

  it("sends other frames only when there are some, which an older backend refuses", async () => {
    const fetch = vi.fn(async () => reply(200, { ok: true }));
    vi.stubGlobal("fetch", fetch);
    await postSlideRender("s1", { render_id: "r1", image_base64: "AAAA" });
    await postSlideRender("s1", { render_id: "r2", image_base64: "AAAA", sizes: { "1080x1350": "BBBB" } });
    const sent = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(sent[0]).toEqual({ render_id: "r1", image_base64: "AAAA" });
    expect(sent[1].sizes).toEqual({ "1080x1350": "BBBB" });
  });
});
