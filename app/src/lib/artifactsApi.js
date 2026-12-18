"use client";

// Artifact library client (/api/user/artifacts) — durable agent outputs.
// Listing returns the newest version per artifact group; content bytes are
// served only through these authed endpoints (Bearer JWT), never a public URL.

import { authedFetch, authedRequest } from "./authFetch";
import { saveBlob } from "./download";
import { invalidateOfflinePrefix, readThroughImmutable, readWithOfflineFallback } from "./offlineCache";

export function listArtifacts({ projectId, kind = "", agentType = "", conversationId = "", limit = 50 } = {}) {
  const params = new URLSearchParams({ project_id: projectId });
  if (kind) params.set("kind", kind);
  if (agentType) params.set("agent_type", agentType);
  if (conversationId) params.set("conversation_id", conversationId);
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  return readWithOfflineFallback(`artifacts:list:${qs}`, () => authedRequest(`/api/user/artifacts?${qs}`));
}

export function getArtifact(artifactId) {
  return readThroughImmutable(`artifact:row:${artifactId}`, () => authedRequest(`/api/user/artifacts/${artifactId}`));
}

export function listArtifactVersions(artifactId) {
  return readWithOfflineFallback(
    `artifacts:versions:${artifactId}`,
    () => authedRequest(`/api/user/artifacts/${artifactId}/versions`),
  );
}

export async function deleteArtifact(artifactId) {
  const out = await authedRequest(`/api/user/artifacts/${artifactId}`, { method: "DELETE" });
  await Promise.all([
    invalidateOfflinePrefix(`artifact:row:${artifactId}`),
    invalidateOfflinePrefix(`artifact:content:${artifactId}`),
    invalidateOfflinePrefix(`artifact:blob:${artifactId}`),
    invalidateOfflinePrefix(`artifacts:versions:${artifactId}`),
    invalidateOfflinePrefix("artifacts:list:"),
  ]);
  return out;
}

/** Resolve a slug / group id / version id / pasted URL to the latest version. */
export function resolveArtifact(projectId, ref) {
  const params = new URLSearchParams({ project_id: projectId, ref });
  return authedRequest(`/api/user/artifacts/resolve?${params}`);
}

/** Promote an old snapshot to a new head version (history preserved). */
export function restoreArtifactVersion(artifactId) {
  return authedRequest(`/api/user/artifacts/${artifactId}/restore`, { method: "POST" });
}

/** The person's own edit of a Markdown document, as its next version, or in
 *  place of `replaces`, their save before it in one sitting. Throws with `status` 409 when a newer version than `expectedVersion` exists. */
export async function reviseArtifact(artifactId, { content, expectedVersion, replaces = "" }) {
  const row = await authedRequest(`/api/user/artifacts/${artifactId}/revise`, {
    method: "POST",
    body: { content, expected_version: expectedVersion, ...(replaces ? { replaces } : {}) },
  });
  await Promise.all([invalidateOfflinePrefix("artifacts:versions:"), invalidateOfflinePrefix("artifacts:list:")]);
  return row;
}

/** Unified diff of a version against another ("prev" = previous version). */
export function diffArtifact(artifactId, against = "prev") {
  const params = new URLSearchParams({ against });
  return authedRequest(`/api/user/artifacts/${artifactId}/diff?${params}`);
}

/** Derived export (pdf | csv | md) of one version — triggers a browser download. */
export async function exportArtifact(artifact, format) {
  const res = await authedFetch(
    `/api/user/artifacts/${artifact.id}/export?format=${format}`
  );
  const stem = (artifact.filename || artifact.slug || "artifact").replace(/\.[a-z0-9]+$/i, "");
  saveBlob(await res.blob(), `${stem}.${format}`);
}

/** Raw stored bytes as text (freehand HTML, markdown, …). Throws on 404. */
export async function getArtifactContent(artifactId) {
  return readThroughImmutable(`artifact:content:${artifactId}`, async () => {
    const res = await authedFetch(`/api/user/artifacts/${artifactId}/content`);
    return res.text();
  });
}

/** Trigger a browser download of the artifact's stored file. */
export async function downloadArtifact(artifact) {
  const res = await authedFetch(`/api/user/artifacts/${artifact.id}/download`);
  saveBlob(await res.blob(), artifact.filename || "artifact");
}

/** A stored file's bytes as a Blob of its own type (a file on the canvas's
 *  board, lib/filePreview.js). The type is the row's, never sniffed. */
export async function getArtifactBlob(artifact) {
  const cached = await readThroughImmutable(`artifact:blob:${artifact.id}`, async () => {
    const res = await authedFetch(`/api/user/artifacts/${artifact.id}/content`);
    const buffer = await res.arrayBuffer();
    return {
      buffer,
      mimeType: artifact.content_type || "application/octet-stream",
    };
  });
  return new Blob([cached.buffer], { type: cached.mimeType || "application/octet-stream" });
}
