/**
 * The skills Duct ships, as a person meets them on the Toolbox.
 *
 * A skill is how Duct does one kind of job: the steps, the rules and the tools
 * for it. The agent on the canvas loads one when the job comes up; nobody
 * turns it on. What each one tells the agent is its file in
 * `backend/agents/skills/`; only the words for people are here, where they are
 * translated. `backend/tests/test_skills.py` fails when the two lists differ.
 */

import { msg } from "@lingui/core/macro";
import { DUCT_PUBLISHER } from "./connectorSource";

export const SKILLS = [
  {
    name: "content-planner",
    publisher: DUCT_PUBLISHER,
    title: msg`Content planner`,
    description: msg`Plans what to post and when, from what your posts, searches and ads already earned.`,
    ask: msg`Plan my posts for the next two weeks.`,
    waits: msg`The plan appears on your canvas. Nothing is saved until you accept it, and nothing is ever posted from it without you.`,
  },
  {
    name: "post-writer",
    publisher: DUCT_PUBLISHER,
    title: msg`Post writer`,
    description: msg`Writes a post for any channel you post on, then has your audience personas read it before you do.`,
    ask: msg`Write a LinkedIn post about what we learned this month.`,
    waits: msg`The post appears on your canvas as a draft you can edit. It goes out only when you press Publish.`,
  },
  {
    name: "video-editor",
    publisher: DUCT_PUBLISHER,
    title: msg`Video editor`,
    description: msg`Cuts your own videos: a short out of a long recording, a vertical version, clips joined with music, the ums taken out.`,
    ask: msg`Make a 30 second vertical short from the recording in my folder.`,
    waits: msg`It works in Duct for desktop and always makes a new file, so your recording stays as it was. A cut list waits for your Apply.`,
  },
  {
    name: "visuals",
    publisher: DUCT_PUBLISHER,
    title: msg`Visuals`,
    description: msg`Makes pictures and short clips for a post, a report or your canvas, one at a time, and fixes the ones that are off.`,
    ask: msg`Make a picture for the top of this report.`,
    waits: msg`You see each picture before the next is made. They are paid for on your own picture and video keys.`,
  },
];
