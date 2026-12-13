import { describe, expect, it } from "vitest";
import { boardPostIds, heldPlan } from "../canvasFrames";
import { changePost, drawPostEvent } from "../postStream";

const event = (id, caption, extra = {}) => ({
  event: "post_draft_updated", post_id: id,
  payload: { id, caption, slides: [{ slide_id: "slide-01", image_url: "" }] }, ...extra,
});

/** The canvas's posts after a run of events, as its workspace folds them. */
function board(events) {
  let posts = [];
  for (const e of events) drawPostEvent(e, (draw) => { posts = changePost(posts, e.post_id, draw); });
  return posts;
}

describe("posts on the board", () => {
  it("puts a new post first and changes one already there in place", () => {
    const posts = board([event("a", "One"), event("b", "Two"), event("a", "One, shorter")]);
    expect(posts.map((p) => [p.id, p.caption])).toEqual([["b", "Two"], ["a", "One, shorter"]]);
  });

  it("shows a fresh picture at once, on the slide it belongs to", () => {
    const preview = { slide_id: "slide-01", item_index: null, data_uri: "data:image/png;base64,AA" };
    const [post] = board([event("a", "One", { inline_preview: preview })]);
    expect(post.slides[0]._preview_uri).toBe(preview.data_uri);
    expect(post._focus.slide_id).toBe("slide-01");
  });

  it("has nothing to redraw for a post it does not hold", () => {
    expect(changePost([], "a", (post) => post && { ...post })).toEqual([]);
  });
});

describe("a canvas opened again", () => {
  it("reads back the plan that waits and the posts, newest first", () => {
    const meta = { plan_proposal: { proposal_id: "p1", name: "Two weeks", days: [] }, board_posts: ["a", "b"] };
    expect(heldPlan(meta)).toMatchObject({ type: "plan", id: null, status: "proposed", proposal_id: "p1" });
    expect(boardPostIds(meta)).toEqual(["b", "a"]);
  });

  it("starts empty when the chat kept neither", () => {
    expect(heldPlan(undefined)).toBe(null);
    expect(boardPostIds({})).toEqual([]);
  });
});
