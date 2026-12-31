// The Apps section (#915), answered from the story: the nine small tools Solo
// keeps, three of them pinned to Maya's sidebar, so the Apps page, an app's
// own page and the sidebar's Apps row all draw with something on them.
//
// Shapes are the backend's:
//   the list        routes/apps.py list_apps (service/apps.py): listed apps
//                   with the newest version's id, the caller's pins in the
//                   order they chose, the cap, and the project's head count
//   an app's row    routes/artifacts.py _serialize, + structured_json on
//                   GET /{id}; resolve answers a group id with its head
//   an app's call   routes/app_host.py: a `CallToolResult`. Three of the apps
//                   Duct ships are answered, so a screen drawn from this
//                   story finds them working: SEO audit (#950) with its
//                   homepage check, which /audit/seo sends a person on to,
//                   Planner (#962) with its week and Post studio (#963) with
//                   its posts. Whatever one asks is answered the same: the
//                   story has one site and one day, and no post changes.
//
// The apps and their rows are the app's own fixtures, which /preview draws
// too: one set of nine, told the same way in both places.

import { SOLO_APPS, SOLO_APP_ROWS, appsResponse } from "../../../app/src/lib/__fixtures__/apps.mjs";
import { PLANNER } from "../../../app/src/lib/__fixtures__/planner.mjs";
import { POST_STUDIO } from "../../../app/src/lib/__fixtures__/postStudio.mjs";
import { SEO_AUDIT } from "../../../app/src/lib/__fixtures__/seoAudit.mjs";

// What each shipped app's call is answered with, by the key it ships under.
const CALLS = { "seo-audit": SEO_AUDIT.seven, planner: PLANNER.week, "post-studio": POST_STUDIO.waiting };

// The app the canvas shows on its own page: pinned, and not Duct's own.
export const SHOWCASE_APP_ID = SOLO_APPS.find((app) => app.source !== "duct").app_id;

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
    // Nobody has talked to Duct beside an app yet: its chat opens empty, and asking costs nothing.
    out[`GET /api/user/apps/${app.app_id}/chat?${query({})}`] = { conversation_id: null };
    if (Object.hasOwn(CALLS, app.shipped)) out[`POST /api/user/apps/${row.id}/call`] = { content: [], structuredContent: CALLS[app.shipped], isError: false };
  }
  return out;
}
