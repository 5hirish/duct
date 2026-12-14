"use client";

// What the desk loads, and the two things it writes.
//
// Seven independent reads, issued together rather than in sequence: a page that
// awaits each in turn spends seven round-trips before it paints anything. When
// one source fails the rest still render — a project with no change sets, or a
// user whose execution scope is missing, must not blank the whole page. A
// single `GET /projects/{id}/desk` is the right end state; this keeps the
// aggregation in the client until the shape has settled.

import { listAgentConversations, patchAgentConversation } from "./api";
import { authedRequest } from "./authFetch";
import { listActivity } from "./activityApi";
import { listArtifacts } from "./artifactsApi";
import { listChangeSets } from "./executionApi";
import { listMemory } from "./memoryApi";
import { listSchedules } from "./schedulesApi";
import { countToolbox } from "./toolboxCount";
import { generateAnalyticsReport, getAnalyticsReport } from "./contentApi";
import { TEMPLATE_IDS } from "./homeReports";

/** The agent whose threads and documents this desk is for. */
export const INSIGHTS_AGENT = "insights";

export function listInsightsConversations(projectId, { includeArchived = false } = {}) {
  return listAgentConversations(INSIGHTS_AGENT, { projectId, includeArchived });
}

/** Pin or unpin a thread. Applies to the conversation; nothing else changes. */
export function pinConversation(conversationId, pinned) {
  return patchAgentConversation(INSIGHTS_AGENT, conversationId, { pinned });
}

/** Pin or unpin a document. The backend applies it to the whole version group. */
export function pinArtifact(artifactId, pinned) {
  return authedRequest(`/api/user/artifacts/${artifactId}`, {
    method: "PATCH",
    body: { pinned },
  });
}

/** Resolve a promise to a fallback rather than letting one source blank the page. */
async function orEmpty(promise, fallback) {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

/**
 * Everything the desk shows, in one await.
 *
 * Change sets come back user-scoped rather than project-scoped, so they are
 * filtered here; every other source is already asked for one project. The
 * change-set read is every status, so the applied ones Home lists as done
 * arrive with the proposed ones. Schedules feed Up next; a failed read leaves
 * it empty rather than taking the page down.
 */
// Home no longer lists the activity log (What's done says the top of it in
// plain words, and /activity holds the rest), so only the newest entry is
// read: it says when Duct last looked.
export async function loadDesk({ projectId, activityLimit = 1, memoryLimit = 60 }) {
  // Asked before the project guard below, not inside it: someone who has
  // connected three sources but not yet created a project still has three
  // sources, and the checklist asks them to do those two things in that order —
  // so a hardcoded zero here told the truest possible beginner they had
  // connected nothing.
  // The Toolbox's own count (lib/toolboxCount.js): Home said "3 sources
  // connected" under a Toolbox that said 8, because it left out MCP servers,
  // schedulers and folders (2026-12-14). One number, one rule.
  const sources = countToolbox(projectId).catch(() => 0);

  if (!projectId) {
    return {
      memories: [],
      conversations: [],
      artifacts: [],
      activity: [],
      changeSets: [],
      schedules: [],
      sourceCount: await sources,
    };
  }

  const [memory, conversations, artifacts, activity, changeSets, schedules, connected] = await Promise.all([
    orEmpty(listMemory({ projectId, limit: memoryLimit, includeSuperseded: false }), { items: [] }),
    orEmpty(listInsightsConversations(projectId), []),
    orEmpty(listArtifacts({ projectId, agentType: INSIGHTS_AGENT, limit: 50 }), []),
    orEmpty(listActivity({ projectId, limit: activityLimit }), { items: [] }),
    orEmpty(listChangeSets(), []),
    orEmpty(listSchedules(projectId), []),
    sources,
  ]);

  return {
    memories: memory?.items || [],
    conversations: Array.isArray(conversations) ? conversations : [],
    artifacts: Array.isArray(artifacts) ? artifacts : [],
    activity: activity?.items || [],
    changeSets: (Array.isArray(changeSets) ? changeSets : []).filter(
      (c) => !c.project_id || c.project_id === projectId
    ),
    schedules: Array.isArray(schedules) ? schedules : [],
    sourceCount: connected,
  };
}

/** The kind only the site audit writes (CreateArtifact refuses it to agents). */
const AUDIT_KIND = "report";

/**
 * What Home's report row needs, in one await: the project's latest site
 * audit, and each report template's answer (its sources, its latest report,
 * whether a run is writing one). Every template is read, not only the two on
 * screen, so changing the goal redraws the row without another round trip.
 * Reading never starts a run (routes/content_reports.py); a template that
 * fails to answer is simply not buildable.
 */
export async function loadHomeReports({ projectId }) {
  if (!projectId) return { audit: null, states: {} };
  const [audits, ...answers] = await Promise.all([
    // The library's own read of this kind (same query, so one cached answer
    // serves both), newest first; the first row of the kind is the latest.
    orEmpty(listArtifacts({ projectId, kind: AUDIT_KIND }), []),
    ...TEMPLATE_IDS.map((template) => orEmpty(getAnalyticsReport(projectId, { template }), null)),
  ]);
  const states = {};
  TEMPLATE_IDS.forEach((id, i) => {
    if (answers[i]) states[id] = answers[i];
  });
  const audit = Array.isArray(audits) ? audits.find((a) => a?.kind === AUDIT_KIND) || null : null;
  return { audit, states };
}

/**
 * Start writing one template's report on every ready source. A run on the
 * person's own model: only a click calls this. Answers with the template's
 * new state, `generating` true; a 402 means no model is set up.
 */
export function buildHomeReport(projectId, template) {
  return generateAnalyticsReport(projectId, { template });
}
