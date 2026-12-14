---
trigger: glob
globs: backend/agents/content/**, backend/agents/editor/**, backend/agents/tools/**, backend/agents/core/device.py, backend/agents/core/device_backend.py, backend/service/editor.py, backend/service/editor_publish.py, backend/service/images/**, backend/service/videos/**, backend/routes/content.py, backend/routes/editor.py
paths:
  - "backend/agents/content/**"
  - "backend/agents/editor/**"
  - "backend/agents/tools/**"
  - "backend/agents/core/device.py"
  - "backend/agents/core/device_backend.py"
  - "backend/service/editor.py"
  - "backend/service/editor_publish.py"
  - "backend/service/images/**"
  - "backend/service/videos/**"
  - "backend/routes/content.py"
  - "backend/routes/editor.py"
---

# Backend: Content Studio, Editor Studio, media and the person's folders

Moved from `backend/AGENTS.md`. Code paths are relative to `backend/`. How a
Content chat sizes its work is in `.agents/rules/backend-agents.md`; schedulers
and the "nothing goes live without a click" rule stay in `backend/AGENTS.md`.

## Posts

- **A post nobody named is asked about, not drafted.** "New post" carries a
  channel only, so the opening turn is one question with angles, and the
  recovery nudge stays out of it; an unattended draft still writes
  (`ContentRunner.run_draft`, `tests/test_content_v1_runner.py`).
- **A figure in a post has a source**, or the writer sends the draft back once
  and then names it (`agents/content/claims.py`). What a session was told comes
  off its thread through `tool_sources_middleware`, and the agent's own words
  are never in it: a tool that quotes the post back joins `OWN_WORDS`.
- **A content tool's failure reaches the model scrubbed, and a locked database
  is tried again in code.** `_failed` is every tool's last exit; only a read or
  a one-row upsert reruns (`_RUNS_AGAIN`), never a tool that spends or posts
  (`agents/content/tools.py`).

## Pictures and clips

- **A picture or clip belongs to whatever names its id**: a slide, a frame on
  the board, a report's Media section, a Markdown brief (`duct://assets/<id>`).
  The tools make them on the person's own key, whatever model the chat runs on,
  and a run or a brief never holds an address: the app asks
  `GET /api/content/assets/{id}`, as a member (`app/src/lib/mediaAssets.js`,
  `tests/test_canvas_media.py`).
- **Video is edited before it is generated.** The canvas's `video-editor` skill
  cuts real footage with the render helper on the person's computer: free, and
  always a new file beside the old one, so no card. `visuals` makes a shot
  nobody filmed and is paid by the second; the skill says which job is which.
  An agent may start five of the helper's jobs (`DeviceJob`), never the two
  that take a key or send a file out, and a cut list it proposes waits for the
  person's Apply in Editor Studio (`agents/tools/video`,
  `agents/content/v1/video.py`, `tests/test_video_tools.py`, whose `live` tests
  render for real).

## Folders on the person's computer

- **The cloud never holds a path on the disk**, only a mount name and the
  shell's grant id; each file operation is one `device_call` on an in-process
  Future, never an interrupt; there is no shell and no delete for good, and a
  failure reaches the model as a code. Moving a file to the Trash and editing
  one Duct did not make wait for the person's yes on the approval card (a
  pause, `agents/core/device_backend.py`). A chat's folders are kept in its
  conversation's `meta`, so a reopened chat has them again
  (`agents/core/device.py`, `tests/test_device_bridge.py`). The insights and
  Content chats have them.
- **A picture or clip comes out of a folder only through Content's
  `import_from_folder`**, which saves it beside what Duct generates; a picture
  is redrawn first, which drops where it was taken
  (`agents/content/folder_import.py`).

## Editor Studio

- **The recording stays on the person's computer, so a video row is text**:
  never the file, never a path outside the attached folder. A cut list is a
  proposal until a member's `POST .../apply`, which names the list their
  computer compiled and is refused when the list on record is another
  (`service/editor.py`, `tests/test_editor.py`).
- **A finished video goes to a scheduler from that computer**: Duct asks where
  the file goes (`Publisher.upload_ticket`), keeps the scheduler's name for it
  on the row and never takes it back from the page, and posts on a member's
  click. Which scheduler carries which video is `PublisherSpec.video`; the
  editor names none (`service/editor_publish.py`,
  `tests/test_editor_publish.py`).
