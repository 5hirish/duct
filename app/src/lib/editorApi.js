"use client";

// Editor Studio (#599), from the app's side: /api/editor/*. A video here is
// text about a recording that stays on the person's computer, so nothing in
// this file carries a file: a finished video goes to a scheduler from the
// computer itself, and these calls only ask where and say when to post. The one
// exception is a recording's voice, a few minutes at a time, on its way to the
// person's speech model. No localStorage mirror: the list a person applied is the
// server's record, and a stale copy of it would be a wrong cut.

import { AnalyticsEvent, AnalyticsParam, trackEvent } from "./analytics";
import { authedFetch, authedRequest } from "./authFetch";
import { wordsPlaced } from "./editor";
import { lookOf } from "./editorLooks";
import { providerKeyHeaders } from "./providerKeys";

const PATH = "/api/editor/videos";

// The calls a model answers (the words, the cut list, the kit) run on the
// person's own provider key, which travels as a header from this computer's keychain.
async function onOwnKey(path, body) {
  const res = await authedFetch(path, { method: "POST", body, headers: await providerKeyHeaders() });
  return res.json();
}

// Counted once the server has the step, so an event is always something that
// happened; `params` reads the numbers off the video that came back.
async function counted(event, request, params) {
  const video = await request;
  trackEvent(event, params?.(video));
  return video;
}

export function listVideos(projectId) {
  return authedRequest(`${PATH}?project_id=${encodeURIComponent(projectId)}`);
}

export function addVideo({ projectId, title, folder, path, probe }) {
  const request = authedRequest(PATH, {
    method: "POST",
    body: { project_id: projectId, title, folder: { grant_id: folder.grant_id, name: folder.name }, path, probe },
  });
  return counted(AnalyticsEvent.EditorVideoAdded, request, () => ({ [AnalyticsParam.Duration]: Math.round(probe.seconds) }));
}

export function getVideo(id) {
  return authedRequest(`${PATH}/${id}`);
}

export function deleteVideo(id) {
  return authedRequest(`${PATH}/${id}`, { method: "DELETE" });
}

/** The words this computer transcribed: `{ model, seconds, captions }`. */
/**
 * Which of the person's keys a transcript would run on: `{ provider, label,
 * works_with }`, `provider` null when none of theirs can. `works_with` is the
 * providers that would do, by name.
 */
export async function speechReady() {
  const res = await authedFetch("/api/editor/speech", { headers: await providerKeyHeaders() });
  return res.json();
}

/** The words in one piece of a recording's voice (base64 MP3), timed from its start: `{ model, words }`. */
export function speechPiece(mp3) {
  return onOwnKey("/api/editor/speech", { mp3 });
}

/**
 * Save a recording's words. `made` is where and how they were made, for the
 * count alone (`{ here, fellBack, aligned }`); it is not sent to the server.
 */
export function putTranscript(id, transcript, made = {}) {
  const request = authedRequest(`${PATH}/${id}/transcript`, { method: "PUT", body: transcript });
  return counted(AnalyticsEvent.EditorVideoTranscribed, request, () => ({
    [AnalyticsParam.Words]: transcript.captions.length,
    [AnalyticsParam.Duration]: Math.round(transcript.seconds),
    [AnalyticsParam.Place]: made.here ? "here" : "online",
    [AnalyticsParam.FellBack]: String(Boolean(made.fellBack)),
    [AnalyticsParam.Aligned]: String(Boolean(made.aligned)),
  }));
}

/** Ask for a cut list at `level`. It replaces the list on screen and cuts nothing. */
/** Words the speech model got wrong, as the person spells them: `[{ at, text }]`. No cut moves. */
export function correctWords(id, words) {
  return authedRequest(`${PATH}/${id}/transcript`, { method: "PATCH", body: { words } });
}

export function proposeCut(id, level, marks = []) {
  // The moments marked while recording, in milliseconds: the model is shown where each falls (#968).
  // Left out when there are none, so a recording nobody marked is asked for exactly as before.
  const body = marks.length ? { level, marks } : { level };
  return counted(AnalyticsEvent.EditorCutProposed, onOwnKey(`${PATH}/${id}/cut/propose`, body), (video) => ({
    [AnalyticsParam.Level]: level,
    [AnalyticsParam.Cuts]: video.cut.cuts.length,
    [AnalyticsParam.Marks]: marks.length,
    [AnalyticsParam.Aligned]: String(wordsPlaced(video)),
  }));
}

/** The list as the person left it (`editBody` in `lib/editor.js`). */
export function putCut(id, body) {
  return authedRequest(`${PATH}/${id}/cut`, { method: "PUT", body });
}

/** The person pressed Apply on the list named `listId`, compiled on this computer. */
export function applyCut(id, listId, compiled) {
  const request = authedRequest(`${PATH}/${id}/apply`, { method: "POST", body: { list_id: listId, compiled } });
  return counted(AnalyticsEvent.EditorCutApplied, request, (video) => {
    const refused = video.cut.cuts.filter((c) => c.off).length;
    return {
      [AnalyticsParam.Level]: video.cut.level,
      [AnalyticsParam.Cuts]: video.cut.cuts.length - refused,
      [AnalyticsParam.SwitchedOff]: refused,
      [AnalyticsParam.Look]: lookOf(video.cut),
      [AnalyticsParam.DurationBefore]: Math.round(compiled.seconds.source),
      [AnalyticsParam.Duration]: Math.round(compiled.seconds.cut),
      // Whether the cut was made on words this computer placed, so finished videos can be compared (#966).
      [AnalyticsParam.Aligned]: String(wordsPlaced(video)),
    };
  });
}

/**
 * This computer finished the file at `out`, a path inside the folder, `startedAt` (ms) being when it began.
 * `captions` says what became of the words, for the count (`captionsOf`); `srt` is the caption file the
 * render wrote beside it (`captionFileOf`), kept on the record so the Publish tab can name it and send it.
 */
export function recordRender(id, out, seconds, startedAt, captions = "off", srt = null) {
  const took = Math.round((Date.now() - startedAt) / 1000);
  const request = authedRequest(`${PATH}/${id}/render`, { method: "POST", body: { out, seconds, ...(srt ? { srt } : {}) } });
  return counted(AnalyticsEvent.EditorVideoRendered, request, (video) => ({
    [AnalyticsParam.Duration]: Math.round(seconds),
    [AnalyticsParam.Took]: took,
    [AnalyticsParam.Captions]: captions,
    // Renders per video, placed against not, is the sign cleaner cuts worked: a bad join is fixed and rendered again.
    [AnalyticsParam.Aligned]: String(wordsPlaced(video)),
  }));
}

export function writeKit(id) {
  return counted(AnalyticsEvent.EditorKitWritten, onOwnKey(`${PATH}/${id}/kit`));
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

/**
 * The person pressed Publish: post the file this computer sent, with the words on the card. Counted
 * with whether its caption file went too (`sent`), never the language or a word of it.
 */
export function publishVideo(id, card) {
  return counted(AnalyticsEvent.EditorPublished, authedRequest(`${PATH}/${id}/publish`, { method: "POST", body: card }), (video) => ({
    [AnalyticsParam.Destination]: video.publish?.platform,
    [AnalyticsParam.State]: video.publish?.state,
    [AnalyticsParam.Captions]: video.publish?.captions ? "sent" : "off",
  }));
}
