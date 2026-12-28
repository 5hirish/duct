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
  {
    name: "report",
    publisher: DUCT_PUBLISHER,
    title: msg`Report`,
    description: msg`Writes an answer as a short page: the verdict first, the one picture that proves it, and what to do.`,
    ask: msg`Where should I start improving my site?`,
    waits: msg`The report appears on your canvas. Set it to refresh weekly and the same page shows the new numbers.`,
  },
  {
    name: "site-audit",
    publisher: DUCT_PUBLISHER,
    title: msg`Site audit`,
    description: msg`Checks your website the way a search engine reads it, scores it, and ranks what to fix first.`,
    ask: msg`Audit my website and tell me what to fix first.`,
    waits: msg`The report appears on your canvas. Press Draft the fix on any fix and Duct works out that one change with you. Your site is never changed for you.`,
  },
  {
    name: "dashboard",
    publisher: DUCT_PUBLISHER,
    title: msg`Dashboard`,
    description: msg`Builds an interactive dashboard to check every week: the few numbers you watch, what changed, and filters to look closer.`,
    ask: msg`Give me a weekly view of sign-ups and ad spend.`,
    waits: msg`The dashboard appears on your canvas. Set it to refresh weekly and the same page redraws with each week's numbers.`,
  },
  {
    name: "app",
    publisher: DUCT_PUBLISHER,
    title: msg`App`,
    description: msg`Builds an interactive app on your canvas, one you use rather than read: explore your own data, compare options and try what-ifs.`,
    ask: msg`Give me something to explore which search terms are worth a blog post.`,
    waits: msg`The app appears on your canvas. It only reads the numbers Duct gave it, and a weekly refresh brings it new ones.`,
  },
  {
    name: "design",
    publisher: DUCT_PUBLISHER,
    title: msg`Design`,
    description: msg`Designs something to show: a landing page, a client deck, or the screens of an app, in your brand and at its real size.`,
    ask: msg`Design a landing page for our new plan.`,
    waits: msg`The design appears on your canvas. Comment on any part to change it, and Duct says which words are placeholders.`,
  },
  {
    name: "document",
    publisher: DUCT_PUBLISHER,
    title: msg`Document`,
    description: msg`Writes the memo, one-pager or page to send that you ask for, with the answer in its first two sentences.`,
    ask: msg`Write a one-page memo to my accountant about last month's ad spend.`,
    waits: msg`The document appears on your canvas. Ask for a change and Duct writes the next version.`,
  },
  {
    name: "readability",
    publisher: DUCT_PUBLISHER,
    title: msg`Readability`,
    description: msg`Keeps every page Duct writes short enough to finish: the answer on the first screen, each number once, a sentence where a chart would repeat itself.`,
    ask: msg`This report is too long. Cut it to what I need.`,
    waits: msg`Duct uses it whenever it writes a report, a dashboard or a document; there is nothing to turn on.`,
  },
  {
    name: "accessibility",
    publisher: DUCT_PUBLISHER,
    title: msg`Accessibility`,
    description: msg`Holds every page and app Duct makes to readable contrast, named controls, keyboard use and large touch targets, in light and dark.`,
    ask: msg`Check this report works for someone using a screen reader.`,
    waits: msg`Duct uses it whenever it writes a page or builds an app; there is nothing to turn on.`,
  },
  {
    name: "ui-ux",
    publisher: DUCT_PUBLISHER,
    title: msg`Design craft`,
    description: msg`Holds every page Duct writes to clear type, one accent colour, honest charts, large touch targets, and light and dark.`,
    ask: msg`Make this report easier to read on my phone.`,
    waits: msg`Duct uses it whenever it writes a report or a dashboard; there is nothing to turn on.`,
  },
];
