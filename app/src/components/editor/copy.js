/**
 * Editor Studio's words that are looked up by a value: a reason, a level, a
 * problem's code. Lingui descriptors, not strings: render one with
 * `i18n._(x)` from `useLingui()`, so it is read in the reader's language at
 * render and not once at module load.
 */

import { msg } from "@lingui/core/macro";
import { EditorProblem } from "@/hooks/useEditorVideo";
import { CutLevel, CutReason, EditorRefusal, EditorStatus, PublishState } from "@/lib/editorEnums";
import { PLAIN_LOOK } from "@/lib/editorLooks";
import { HelperState, JobCode } from "@/lib/editorShell";

/** One cut, named for why it goes. */
export const REASON_LABEL = {
  [CutReason.FILLER]: msg`Filler`,
  [CutReason.RETAKE]: msg`Retake`,
  [CutReason.CLARITY]: msg`False start`,
  [CutReason.TIC]: msg`Habit word`,
  [CutReason.AWKWARD]: msg`Stumble`,
  [CutReason.EARLY_GOODBYE]: msg`Early sign-off`,
  [CutReason.YOURS]: msg`Your cut`,
};

/** A reason's colour (`styles/editor.css`): the same on the player's bar, in the list and around the words. */
export const cutColor = (why) => `var(--cut-${why})`;

/** The same reasons as a row of the summary, in the order they are listed. */
export const REASON_ROWS = [
  [CutReason.FILLER, msg`Fillers`],
  [CutReason.RETAKE, msg`Retakes`],
  [CutReason.CLARITY, msg`False starts`],
  [CutReason.TIC, msg`Habit words`],
  [CutReason.AWKWARD, msg`Stumbles`],
  [CutReason.EARLY_GOODBYE, msg`Early sign-offs`],
  [CutReason.YOURS, msg`Your cuts`],
];

// "Light" is also a theme and a model tier; a cut level is neither, and in
// most languages it is a different word. Hence the context, which the macro
// wants spelled out each time.
export const LEVELS = [
  { value: CutLevel.LIGHT, label: msg({ message: "Light", context: "how hard to cut" }), says: msg`Light: fillers, long pauses and retakes. Every sentence stays.` },
  { value: CutLevel.MEDIUM, label: msg({ message: "Medium", context: "how hard to cut" }), says: msg`Medium: fillers, long pauses, retakes and false starts` },
  { value: CutLevel.HEAVY, label: msg({ message: "Heavy", context: "how hard to cut" }), says: msg`Heavy: all of that, plus asides and points made twice` },
];

/**
 * A look's name and what it feels like, by the id the helper lists it under
 * (`lib/editorLooks.js`). A look the helper lists and this table does not
 * know is shown by its id (`lookWords`), so a newer helper is never hidden.
 */
export const LOOK_WORDS = {
  [PLAIN_LOOK]: { name: msg({ message: "Plain", context: "a video with no look" }), says: msg`Your screen, just as you recorded it.` },
  "sky-card": { name: msg`Sky card`, says: msg`Bright and light. Your screen on a card over a soft sky.` },
};

/** Who can see a published video. The values are the backend's `Visibility`. */
export const VISIBILITIES = [
  { value: "private", label: msg({ message: "Private", context: "who can see a video" }), says: msg`Only you can see it.` },
  { value: "unlisted", label: msg({ message: "Unlisted", context: "who can see a video" }), says: msg`Anyone with the link can watch.` },
  { value: "public", label: msg({ message: "Public", context: "who can see a video" }), says: msg`Live for everyone once it is processed.` },
];

export const PUBLISH_STATE_LABEL = {
  [PublishState.PUBLISHING]: msg`Going up`,
  [PublishState.PUBLISHED]: msg`Published`,
  [PublishState.FAILED]: msg`Not published`,
};

export const STATUS_LABEL = {
  [EditorStatus.NEW]: msg`Not transcribed`,
  [EditorStatus.TRANSCRIBED]: msg`Transcribed`,
  [EditorStatus.PROPOSED]: msg`Cuts ready to review`,
  [EditorStatus.APPLIED]: msg`Cuts applied`,
  [EditorStatus.RENDERED]: msg`Rendered`,
};

/** Why this computer cannot edit yet. `no_desktop` has a page of its own. */
export const HELPER_SAYS = {
  [HelperState.NOT_PUBLISHED]: msg`This version of Duct does not include the editor yet. Update Duct to edit video.`,
  [HelperState.NOT_INSTALLED]: msg`This version of Duct does not include the editor yet. Update Duct to edit video.`,
  [HelperState.CHANGED]: msg`The editor on this computer was changed, so Duct will not run it. Install Duct again.`,
  [HelperState.HELPER_OUTDATED]: msg`The editor on this computer is older than the app. Update Duct.`,
  [HelperState.NO_FFMPEG]: msg`Editing needs ffmpeg, and it is not installed on this computer. Install it, then open Duct again.`,
  [HelperState.FAILED]: msg`The editor could not start on this computer.`,
};

/** A step that did not finish, in words the person can act on. */
export const PROBLEM_SAYS = {
  [JobCode.NO_KEY]: msg`None of your keys can transcribe a recording yet.`,
  [JobCode.BAD_KEY]: msg`Your speech model did not accept its key. Check it in Settings.`,
  [JobCode.NO_CREDIT]: msg`The account behind your speech model is out of credit. Top it up, then try again.`,
  [JobCode.RATE_LIMITED]: msg`Your speech model is limiting your key. Try again in a minute.`,
  [JobCode.OFFLINE]: msg`Duct could not reach your speech model. Check your connection, then try again.`,
  [JobCode.SPEECH_FAILED]: msg`Your speech model did not answer. Try again.`,
  [JobCode.HERE_NOT_READY]: msg`This computer is not set up for transcripts yet. Set it up below, and the recording stays here.`,
  [JobCode.HERE_UNKNOWN]: msg`Duct could not check what this computer can do, so nothing was sent anywhere. Try again.`,
  [JobCode.NO_SPEECH]: msg`No speech was found in this recording.`,
  [JobCode.NO_AUDIO]: msg`This recording has no audio to transcribe.`,
  [JobCode.NOT_FOUND]: msg`The recording is no longer in its folder. Put it back, or add it again.`,
  [JobCode.REVOKED]: msg`The folder this recording is in is no longer attached on this computer. Add the recording again from its folder.`,
  [JobCode.BUSY]: msg`Another edit is running on this computer. Wait for it to finish, then try again.`,
  [JobCode.EXISTS]: msg`Duct could not find a free name for the render in this folder.`,
  [JobCode.NO_ASSETS]: msg`This video's look needs a newer Duct than this computer has. Update Duct, or choose Plain on the Look tab and apply.`,
  [JobCode.FAILED]: msg`That did not work on this computer. Try again.`,
  [EditorRefusal.STALE]: msg`The cut list changed while it was being applied. Review it and apply again.`,
  [EditorRefusal.HAS_CUTS]: msg`This video already has a cut list.`,
  [EditorRefusal.NO_TRANSCRIPT]: msg`Transcribe the video first.`,
  [EditorRefusal.NO_CUT]: msg`There is no cut list to apply yet.`,
  [EditorRefusal.NOT_APPLIED]: msg`Apply a cut list first.`,
  [EditorRefusal.NOT_RENDERED]: msg`The cut list changed since this file was rendered. Render again, then publish.`,
  [EditorRefusal.NO_DESTINATION]: msg`That account is no longer linked to this project. Pick another, or link it again.`,
  [EditorRefusal.TOO_LONG]: msg`This video is longer than that account's scheduler can carry.`,
  [EditorRefusal.TOO_LARGE]: msg`This file is larger than that account's scheduler can carry.`,
  [EditorRefusal.UNSUPPORTED]: msg`Only an MP4 or MOV file can be published from here.`,
  [EditorRefusal.NOT_UPLOADED]: msg`The video did not finish sending. Publish again to send it.`,
  [JobCode.DECLINED]: msg`Nothing was sent: you chose not to send the video when your computer asked.`,
  [JobCode.UPLOAD_REFUSED]: msg`The scheduler did not take the file. Publish again to get a fresh upload address.`,
  [EditorProblem.UPLOAD_OFFLINE]: msg`Duct could not reach the scheduler to send the video. Check your connection, then publish again.`,
  [EditorProblem.SCHEDULER_REFUSED]: msg`The scheduler did not publish the video. It said:`,
  [EditorProblem.PUBLISH_FAILED]: msg`The video was not published. Check your connection, then publish again.`,
  [EditorProblem.NOT_ADDED]: msg`Duct could not add that file. It takes a video or a sound: mp4, mov, m4v, mkv, webm, mp3, m4a or wav.`,
  [EditorProblem.NO_MODEL_KEY]: msg`This runs on your own model key, and none is set.`,
  [EditorProblem.MODEL_FAILED]: msg`The model did not answer. Try again.`,
  [EditorProblem.SAVE_FAILED]: msg`Your last change was not saved. Check your connection.`,
};

/** The problems whose fix is a key in Settings. */
export const NEEDS_KEY = [JobCode.NO_KEY, JobCode.BAD_KEY, EditorProblem.NO_MODEL_KEY];

export const PROVIDERS_HREF = "/settings/models?tab=accounts";
/** Your AI's first tab: what she has, and the one step that turns on what is missing. */
export const YOUR_AI_HREF = "/settings/models";
/** Where this computer's transcript model is turned on (Your AI, Transcripts). */
export const TRANSCRIPTS_HREF = "/settings/models?job=transcripts";
/** Where a scheduler is connected and a project's accounts are linked. */
export const ACCOUNTS_HREF = "/content?tab=accounts";
