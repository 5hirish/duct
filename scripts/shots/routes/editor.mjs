// Editor Studio, answered from the story: Maya's walkthrough of the tax pot
// with its cut list waiting for her, and the changelog recording she added
// that morning (app/src/lib/__fixtures__/editorStory.mjs).
//
// Shapes are the backend's (routes/editor.py): the list is `_summary` rows,
// one video is `_full`. The recordings themselves are on Maya's computer, so
// the screens that need them (New video, the review) stand a desktop shell in
// for the browser: design/tools/screens.mjs `desktopShell`.
import { EDITOR_FOLDER, EDITOR_LOOKS, EDITOR_NEW, EDITOR_OUTLETS, EDITOR_PROPOSED, EDITOR_RECORDINGS, EDITOR_RENDERED, editorSummary } from "../../../app/src/lib/__fixtures__/editorStory.mjs";

/** The video the review screen opens: cuts proposed, nothing applied. */
export const PROPOSED_ID = EDITOR_PROPOSED.id;

/** The video the publish screen opens: the same recording, a list applied and rendered. */
export const RENDERED_ID = "ed170000-0000-4000-8000-000000000003";

/** What the stand-in shell knows: the folder Maya attached, its recordings, and what each is at a glance. */
export const SHELL = Object.freeze({ folder: EDITOR_FOLDER, recordings: [...EDITOR_RECORDINGS], looks: EDITOR_LOOKS });

export function routes(story) {
  const rendered = { ...EDITOR_RENDERED, id: RENDERED_ID, title: "Tax pot walkthrough · short cut" };
  return {
    [`GET /api/editor/videos?project_id=${story.STORY.project.id}`]: [EDITOR_NEW, EDITOR_PROPOSED, rendered].map(editorSummary),
    [`GET /api/editor/videos/${EDITOR_PROPOSED.id}`]: EDITOR_PROPOSED,
    [`GET /api/editor/videos/${EDITOR_NEW.id}`]: EDITOR_NEW,
    [`GET /api/editor/videos/${RENDERED_ID}`]: rendered,
    // Where the rendered file can go: one channel, through a scheduler the story invents.
    [`GET /api/editor/videos/${RENDERED_ID}/publish`]: { ...EDITOR_OUTLETS, publish: null },
  };
}
