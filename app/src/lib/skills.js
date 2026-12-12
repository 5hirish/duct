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
];
