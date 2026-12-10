"use client";

// Editor Studio (#599), from the app's side: /api/editor/*. A video here is
// text about a recording that stays on the person's computer, so nothing in
// this file carries a file: a finished video goes to a scheduler from the
// computer itself, and these calls only ask where and say when to post. No localStorage mirror: the list a person applied
// is the server's record, and a stale copy of it would be a wrong cut.

import { authedFetch, authedRequest } from "./authFetch";
import { providerKeyHeaders } from "./providerKeys";

const PATH = "/api/editor/videos";

// The two calls a model answers (the cut list, the kit) run on the person's
// own provider key, which travels as a header from this computer's keychain.
async function onOwnKey(path, body) {
  const res = await authedFetch(path, { method: "POST", body, headers: await providerKeyHeaders() });
  return res.json();
}

export function listVideos(projectId) {
  return authedRequest(`${PATH}?project_id=${encodeURIComponent(projectId)}`);
}

export function addVideo({ projectId, title, folder, path, probe }) {
  return authedRequest(PATH, {
    method: "POST",
    body: { project_id: projectId, title, folder: { grant_id: folder.grant_id, name: folder.name }, path, probe },
  });
}

export function getVideo(id) {
  return authedRequest(`${PATH}/${id}`);
}

export function deleteVideo(id) {
  return authedRequest(`${PATH}/${id}`, { method: "DELETE" });
}

/** The words this computer transcribed: `{ model, seconds, captions }`. */
export function putTranscript(id, transcript) {
  return authedRequest(`${PATH}/${id}/transcript`, { method: "PUT", body: transcript });
}

/** Ask for a cut list at `level`. It replaces the list on screen and cuts nothing. */
export function proposeCut(id, level) {
  return onOwnKey(`${PATH}/${id}/cut/propose`, { level });
}

/** The list as the person left it (`editBody` in `lib/editor.js`). */
export function putCut(id, body) {
  return authedRequest(`${PATH}/${id}/cut`, { method: "PUT", body });
}

/** The person pressed Apply on the list named `listId`, compiled on this computer. */
export function applyCut(id, listId, compiled) {
  return authedRequest(`${PATH}/${id}/apply`, { method: "POST", body: { list_id: listId, compiled } });
}

/** This computer finished the file at `out`, a path inside the folder. */
export function recordRender(id, out, seconds) {
  return authedRequest(`${PATH}/${id}/render`, { method: "POST", body: { out, seconds } });
}

export function writeKit(id) {
  return onOwnKey(`${PATH}/${id}/kit`);
}

export function putKit(id, kit) {
  return authedRequest(`${PATH}/${id}/kit`, { method: "PUT", body: kit });
}

/**
 * Where the finished video can go and what became of it:
 * `{ destinations, carriers, connected, publish }`. A post still going up is
 * asked about on the way, so this is also how the page learns it landed.
 */
export function publishOptions(id) {
  return authedRequest(`${PATH}/${id}/publish`);
}

/** Where this computer sends the file for `account`: `{ ticket: { url, headers, host }, video }`. */
export function uploadTicket(id, account, bytes) {
  return authedRequest(`${PATH}/${id}/publish/ticket`, { method: "POST", body: { account, bytes } });
}

/** The person pressed Publish: post the file this computer sent, with the words on the card. */
export function publishVideo(id, card) {
  return authedRequest(`${PATH}/${id}/publish`, { method: "POST", body: card });
}
