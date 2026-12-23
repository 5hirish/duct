// The Apps section (#915), answered from the story: the six small tools Solo
// keeps, three of them pinned to Maya's sidebar, so the Apps page, an app's
// own page and the sidebar's Apps row all draw with something on them.
//
// Shapes are the backend's:
//   the list        routes/apps.py list_apps (service/apps.py): listed apps
//                   with the newest version's id, the caller's pins in the
//                   order they chose, the cap, and the project's head count
//   an app's row    routes/artifacts.py _serialize, + structured_json on
//                   GET /{id}; resolve answers a group id with its head
//
// The apps and their rows are the app's own fixtures, which /preview draws
// too: one set of six, told the same way in both places.

import { SOLO_APPS, SOLO_APP_ROWS, appsResponse } from "../../../app/src/lib/__fixtures__/apps.mjs";

// The app the canvas shows on its own page: pinned, and not Duct's own.
export const SHOWCASE_APP_ID = SOLO_APPS[1].app_id;

export function routes(story) {
  const projectId = story.STORY.project.id;
  const query = (params) => new URLSearchParams({ project_id: projectId, ...params });
  const out = {
    // Maya works alone on Solo: every card reads "Only you".
    [`GET /api/user/apps?${query({})}`]: appsResponse({ pinned: 3, members: 1 }),
  };
  for (const app of SOLO_APPS) {
    const row = { ...SOLO_APP_ROWS[app.artifact_id], project_id: projectId };
    const { structured_json: _run, ...head } = row;
    out[`GET /api/user/artifacts/resolve?${query({ ref: app.app_id })}`] = head;
    out[`GET /api/user/artifacts/${row.id}`] = row;
  }
  return out;
}
