/**
 * Mirrors of the backend's Editor Studio enums (issue #599), held in step by
 * `backend/tests/test_editor_enum_parity.py`.
 *
 * `EditorStatus` is `models/editor.py`; `CutReason` and `CutLevel` are
 * `agents/tools/video/cut_list.py`; `PublishState` is `models/editor.py`;
 * `EditorRefusal` is the `reason` a refused step carries (`_CONFLICTS` in
 * `routes/editor.py`). The helper's codes are the
 * shell's own and live beside the calls that return them (`editorShell.js`).
 */

export const EditorStatus = Object.freeze({
  NEW: "new",
  TRANSCRIBED: "transcribed",
  PROPOSED: "proposed",
  APPLIED: "applied",
  RENDERED: "rendered",
});

export const CutReason = Object.freeze({
  FILLER: "filler",
  RETAKE: "retake",
  CLARITY: "clarity",
  TIC: "tic",
  AWKWARD: "awkward",
  EARLY_GOODBYE: "early-goodbye",
  YOURS: "yours",
});

export const CutLevel = Object.freeze({
  LIGHT: "light",
  MEDIUM: "medium",
  HEAVY: "heavy",
});

export const EditorRefusal = Object.freeze({
  HAS_CUTS: "has_cuts",
  NO_TRANSCRIPT: "no_transcript",
  NO_CUT: "no_cut",
  STALE: "stale",
  NOT_APPLIED: "not_applied",
  NOT_RENDERED: "not_rendered",
  NO_DESTINATION: "no_destination",
  TOO_LONG: "too_long",
  TOO_LARGE: "too_large",
  UNSUPPORTED: "unsupported",
  NOT_UPLOADED: "not_uploaded",
});

export const PublishState = Object.freeze({
  UPLOADING: "uploading",
  PUBLISHING: "publishing",
  PUBLISHED: "published",
  FAILED: "failed",
});
