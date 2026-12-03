---
name: build-in-public
description: Build-in-public posts for X, LinkedIn and GitHub Discussions in Shirish's name, from what Duct shipped and what building it taught, each a lesson the work proves, with its visual, to win Duct stars and contributors, his standing among people building with AI, and adoption. Use for "what should I post" (this week or the last N days), "build in public", a post or thread about one feature or PR, and the daily run ("daily").
argument-hint: "[daily | days, default 7] [x|linkedin|discussion|all] [stars|standing|adoption]"
metadata:
  internal: "true"
---

Build in public, told as lessons: every post is a **free lesson that happens
to be true because we built it**. The work is the evidence, never the
subject. A changelog read aloud ("we shipped X") is the post nobody stops
for; "simulated personas agreed with each other more than with our audience,
so we made them rank instead of rate" is the one a builder saves, and "why
your Google Ads and GA4 numbers never agree" is the one a marketer saves.

**Quality over quantity.** One post he is still glad to have his name on in a
year beats five that fill a calendar. Most days the right output is nothing,
and saying so is a finished run.

> **The one rule:** delete every mention of Duct from the draft. If what is
> left is still worth reading, the post earns its slot. If nothing is left,
> it was an announcement, and announcements go in the changelog.

Read before drafting, every run:

- the **`founder-voice`** skill: every post here is in his name, and its
  rules, cut-on-sight list and pre-publish check all apply;
- the **`growth-playbook`** skill's community section and `lessons.md`;
- [`references/platforms.md`](references/platforms.md): what X and LinkedIn
  rank and demote as of its date, each claim marked primary or secondhand;
- the previous batches (Phase 5 says where), so no idea is posted twice and
  last run's "not posted, because" list is respected.

## What a post is for

Every post serves one goal, for one reader, with one ask. Name all three in
the batch.

| Goal | Reader | The lesson is about | They stop for | The one ask |
|---|---|---|---|---|
| **Stars and contributors** (`stars`) | people shipping agents, Claude Code users, open-source developers | how a piece of Duct is built: a harness decision, an eval, a guardrail, a Claude Code workflow | a failure they have in their own agent, and the move that fixed it. The dates, counts and code live in the Discussion | star the repo when the write-up helped, or one named `help wanted` issue |
| **His standing among people building with AI** (`standing`) | builders, product people and founders who follow the field | a position the work earned: research applied, a result measured, what he would do differently | a claim they can check, argued from evidence | follow, or reply with their own result |
| **Adoption** (`adoption`) | one persona from [`docs/personas/`](../../../docs/personas/README.md) (`solo`, `team` or `marketer`), in that page's "says" words | a marketing job or number | a manual job they hate, a number they cannot explain, a mistake they are making this week | one try path that works in a minute: `npx getduct check <their site>`, or the download |

No fixed mix, but never the same goal three posts running: a feed that only
teaches builders stops reaching the people Duct is for, and the reverse. A
`stars` post asks for one specific thing, never "we're looking for
contributors".

## Phase 1: what shipped

Fetch first and read `origin/main`, not the working tree (the root
`AGENTS.md`, "git hygiene"): a stale branch reports last month's work.

```bash
SINCE=$(date -v-${DAYS:-7}d +%F)     # macOS; GNU: date -d "-7 days" +%F
gh pr list --state merged --search "merged:>=$SINCE" --limit 100 \
  --json number,title,body,mergedAt,author,closingIssuesReferences
gh issue list --state closed --search "closed:>=$SINCE" --limit 100 --json number,title,labels
gh issue list --state open --label "help wanted" --json number,title,body   # contributor asks
git log origin/main --since=$SINCE --no-merges --date=short --pretty='%ad %s%n%b'
```

```bash
gh release list --limit 10                     # then gh release view <tag> for each in the window
git diff "$(git rev-list -1 --before=$SINCE origin/main)" origin/main -- CHANGELOG.md
```

Then read what already turned the work into words, because it is the best
first draft:

- the **whole body** of every PR you might keep, not its title: the why, the
  before/after table, the numbers, and its **`Launch:` line**. That line is
  the maintainer's own launch decision; "changelog only until …" means no
  post, and the item goes to "not posted, because";
- release notes for every tag in the window, and the `CHANGELOG.md` diff;
- `## Launch: what shipped` comments on closed issues (the `working-backwards`
  skill writes them: the revised press release and FAQ);
- the newest entry in `site/changelog/index.html`;
- dated records in `docs/engineering/` and blog posts in the window;
- Duct's own record of getduct.ai (briefs, applied changes, what they did) and
  its analytics, for the "our own numbers" angle;
- open issues and Discussions where someone asked a question: a question
  asked twice is a post;
- what he already posted on X and LinkedIn (his profiles through the
  `social-research` skill, when credits allow), so no idea repeats a post.

**The story is usually in the code, not the PR.** Dated failures live in
comments and `AGENTS.md` files ("on 2026-11-08 a plan put 9 of 23 days on a
hook one post had tried"). `git grep -n "2026-" -- <files the PR touched>`
finds the true story with a date and a number that the post needs.

Read the code itself when the PR body does not carry the story: the diff
(`gh pr diff <n>`), the test that pins the behaviour, the prompt in
`docs/engineering/agent-prompts.md`. A builder lesson links to a file at a
commit, so the reader can check it.

**Leads from sessions.** The corrections he typed while building are where
many lessons start:

```bash
python3 .agents/skills/build-in-public/leads.py ${DAYS:-7}
```

It prints what he typed in each Claude Code session on this repo, trimmed. A
lead says where to look and nothing more:

- every fact in a post is proven again from the public repo (a commit, a
  file, a PR, a test), and nothing is quoted from a session;
- a session about another project is skipped whole, and so is a line about a
  client, a private repository or an unreleased plan;
- a lesson that cannot be proven in public is cut.

Rank candidates by what they teach, never by how recent they are: the best
item in a window is often its oldest.

**Keep** what a user can see today, plus, for `stars` and `standing` posts,
the work builders care about (the agent harness, evals, skills, an
architecture decision with its reason), including work in progress when it
sits on a public branch, issue or PR. **Cut** dependency bumps, CI, refactors
with no story, fixes to bugs nobody experienced, and any security fix (no
detail, ever, in public). An `adoption` post never sends people to something
that is not live today.

**Done when:** the commands have run against a fetched `origin/main`, every
source above is read for the candidates (the whole body and `Launch:` line of
each PR you might keep), every lead kept is matched to its public proof, and
every candidate is kept or cut by these rules.

## Phase 2: the gate, one line each

For every survivor, write six lines. A blank line is a cut.

0. **Goal:** `stars`, `standing` or `adoption`, and the one ask.
1. **Reader and pain:** who, and what this cost them this week, in their words.
2. **The idea:** what they can do or know after reading, without clicking.
3. **Proof:** the file, test, shot or measured number that makes it true,
   opened today. A claim checked against the pitch instead of the code is
   how a past blog post nearly said the opposite of the execution policy.
   **And one source outside us:** every claim about how a tool, a model or a
   platform behaves, his own included, is checked on the web against a
   primary source (the vendor's docs, the paper, the code) and goes in the
   batch with its link and the sentence quoted, copied from the page. A
   claim the source contradicts is corrected or cut. A source that agrees
   usually belongs in the post: "Anthropic's own guide says under 200 lines"
   did more for a post about a 4,814-line instruction file than the number.
4. **The visual:** one form from Phase 4's table.
5. **The pasteable line:** the one sentence someone else would quote. Reach
   for an open-source launch came from strangers repeating one line, not
   from the founder's post (growth-playbook `lessons.md`, 2026-11-10).

**The bar:** would a stranger who never tries Duct save it, or send it to a
colleague? Unsure is a no.

**Write the take-away first:** one sentence the reader can act on tonight in
their own project, that they did not already know. It usually holds a rule or
a number from outside us and a move ("Anthropic says under 200 lines a file;
sort every line into keep, move or lint"). It fails three ways, and each is a
cut, never a rewrite:

- **They know it already.** "Put your browser test in CI." "Write tests."
  If an honest draft would say "none of this is new", there is no post. A
  thread with exactly that line reached him on 3 December and he threw it
  out, having learnt nothing from it.
- **It is our story, not their move.** What happened in this repo, in order,
  with nothing a reader can lift out and use.
- **It needs our context.** It only lands for someone who knows the code.

A true story is not a reason to post. Neither is a hard-won one.

Then choose **three to five** for a batch (the daily run takes at most one),
and pick an angle for each:

| Angle | Shape | Fits |
|---|---|---|
| **Concept explainer** | name an idea, explain it with one analogy or diagram, show where it bites, Duct in the last line | LinkedIn carousel; X post with one image |
| **How it is built** | one decision inside the agent or the harness: the failure, what the code does now, the number it moved, the file | Discussion, with an X post and a LinkedIn post pointing at it |
| **Research, applied** | a paper or a public result, what it said, what we changed because of it, what we still do not know | Discussion; LinkedIn text post |
| **Claude Code in practice** | a skill, a guardrail or a routine that changed how this repo gets built, with the file to copy | X post with a shot; Discussion |
| **The manual job, gone** | the Monday ritual before (minutes, tabs, copy-paste), the result after, one shot | X post with a shot or clip |
| **The decision and why** | a design choice, the option rejected, the failure that forced it | LinkedIn text post; X thread |
| **Our own numbers** | what happened when Duct ran getduct.ai's stack; only our numbers, never a client's | both |
| **The owned failure** | what broke, what it cost, what changed | both; the highest-trust shape |
| **The contributor seam** | one `help wanted` issue: what it unlocks for users, where the seam is, credit by name | X; link to the issue |
| **Thanks by name** | a merged outside contribution: what they built and why it matters | both, after asking them before tagging |

A thin window gives one post or none. Say so; a padded week teaches
followers to scroll past.

**Done when:** every survivor has all six lines or is cut, every one chosen
clears the bar, and three to five are chosen (fewer only for a thin window,
said so; at most one in a daily run), each with an angle from the table.

## Phase 3: write one idea natively for each place

The same idea, written once per place. Pasting one network's post into another
is the most common build-in-public mistake, and each network punishes it
differently. The evidence behind each rule is in
[`references/platforms.md`](references/platforms.md).

**Tell it the way he would tell a friend.** The first draft of a post about
trimming instruction files opened "My coding agent's instruction files had
grown to 4,814 lines". His own version: "My Claude had been acting up crazy,
forgetting skills, and I kept telling it 'hey, we already have this'… then
it dawned on me it's been forever since I reviewed my agents file, lol".
Same facts; only his is a post.

- Open on the moment it went wrong for him, in first person, with the words
  he actually said or typed. The session leads are where his phrasing is.
- The number is the punchline, not the headline: the reader should feel the
  problem before they are told its size.
- The lesson, the source and the ask come after the story (on X, in the
  replies), never in place of it.
- A line marked "his to confirm" in the batch for anything that is his
  memory of it and not provable from the repo. Never invent a feeling or a
  duration for him.

**X**

- The first line is the whole post for most readers: the moment, in his
  voice, that a reader has lived too. Plan for 280 characters a post unless
  he says he has Premium; the lesson and the link go in his own replies.
- One post with one strong visual beats a thread. Thread only when each post
  stands alone, four to seven of them, the first carrying the visual.
- One number a post, and no calendar dates, commit ids or run counts: those
  are the Discussion's. Cold readers of a thread kept "almost 5,000" and
  "200" and called every other figure noise.
- Close what the first line opened. A thread that opens on "my agent kept
  forgetting" owes the reader whether it stopped.
- Link in the post when the click is the point; X said in July 2026 links are
  no longer held back and the published ranking code has no link penalty.
  Otherwise put it in a reply. Note which in the batch, so we learn.
- Replies are the strongest action the ranker predicts, so end on a real,
  specific question only when the answers would teach us something. "Reply
  YES for the link" is bait, and mutes and "not interested" count against.
- At most one original post a day: the ranker discounts the same author's
  second and later posts in a session.

**LinkedIn**

- The first two lines (about 200 characters before "see more") carry the
  felt problem and the turn ("My Claude kept forgetting things I'd already
  told it. The culprit was a file I hadn't read in forever."); nothing about
  Duct in them. One bracketed line explains any term a product person or
  founder may not know.
- It ends on a question people can answer from their own week ("When did
  you last read yours?"), never on a poll for agreement.
- Concept explainers ship as a **document post** (a PDF carousel, Phase 4):
  6 to 10 pages, one idea a page, the outcome on the cover, the one ask last.
- Link in the first comment by default; a body link was measured at about a
  fifth less median reach (secondhand; see the reference). Note which.
- Stay on three topics, so the feed model learns who to show him to:
  marketing numbers for small teams, AI agents that ask before acting, and
  building Duct in the open.
- LinkedIn's own 2026 feed update demotes "comment to agree" prompts,
  recycled posts, videos that do not match their text, pods and automated
  comments. None of those, ever.

**GitHub Discussions** (every `stars` and `standing` idea; an `adoption` idea
only when builders would want how it works)

- The long form the social posts point at, in the repo's "Show and tell"
  category, so the click lands one button away from a star.
- The title is the lesson as a claim ("Simulated personas agree with each
  other more than with your audience"), never "Update" or "Devlog 4".
- 300 to 700 words: what we hit, with its date; what we tried; what the
  evidence says; what the code does now, linked to the file at a commit and
  to the PR; what we still do not know.
- A flow is a Mermaid block and numbers are a table: GitHub draws both, and
  the API cannot attach an image.
- It ends on one real question for people who build this kind of thing, then
  the one ask.

**All of them**

- Outcome first, in the reader's words, with their tools named (Google Ads,
  GA4, Search Console, Stripe; for builders the model, the framework, the
  failure). Never open with "Duct is…" or "We shipped…".
- One ask. A `stars` or `standing` post links to its Discussion; an
  `adoption` post links to the try path. Every link to getduct.ai carries
  `?utm_source=<x|linkedin>&utm_medium=social&utm_campaign=bip-<batch date>&utm_content=<post slug>`.
- Nothing private: no app or API host, no port, no private repository, no
  exploit detail, no client figure even anonymised, no unreleased feature.
- Stagger the pair: the LinkedIn and X versions of an idea go out on
  different days.

**Done when:** every chosen idea has its own X post and LinkedIn post, and a
Discussion where the rule above calls for one, each following its place's
rules and the "All of them" rules, with one ask, a UTM on every getduct.ai
link, the link's place noted, and the X and LinkedIn pair on different days.

## Phase 4: make the media

Every post gets exactly one visual (a carousel counts as one). It should
look like something a person made between two commits, not like a company's
template: if another company could post the image unchanged, pick another
form. For a single image, try the forms in this order.

| The idea is… | Form | How |
|---|---|---|
| a feeling every builder or marketer has had | **meme**: a template people already know, with his caption | pick from Imgflip's list (`curl -s https://api.imgflip.com/get_memes`), download the template into `media/`, caption it with a `.card.meme` in `cards.html` and render it. The template is a photo; the words are his. Never the image model for a meme: a drawn imitation of a known template reads as fake |
| a number, a before and after, a thing that broke | **receipt**: the real output | a `.card.term` in `cards.html` holding output pasted from a command you ran today (or a screenshot of the real diff, test run or file). Paste it, never type it |
| an abstract marketing principle | **mosaic illustration**: the idea as a Roman water system (a channel, a gate, a dry basin, a split aqueduct) | `mcp__gemini-image-generation__generate_image`, `gemini-3-pro-image` as the blog heroes use (about 13 US cents an image; a dollar sign followed by a digit here is read as a skill argument), `image_size: 2K`, `output_dir` set to the batch's `media/`, the absolute path of one `app/art-src/mosaic/*.jpg` in `input_image_paths` as the style reference, the `mosaic-panel` skill's stones, ground and border, **no lettering**. `aspect_ratio` `16:9` for X, `4:5` for LinkedIn. Engineering Rome, never togas or laurels. One re-roll at most |
| a flow, a comparison, a checklist that needs explaining | **card** in the site's brand | an HTML file of `.card` elements, rendered by `render.mjs` (below). The plainest form, so the last one to reach for on a single image. Never the image model for anything with words or numbers: it misspells them |
| a step-by-step explainer | **carousel** (LinkedIn document) | the same HTML, one `.card` per page, `render.mjs --pdf` |
| how something is built | **diagram card**, and the same flow as Mermaid in the Discussion | a `.card` drawn in HTML and CSS, with seed data that makes the point (five invented posts, a made-up score) and says it is an example |
| the product doing it | **product shot** | a scenario in `scripts/shots/shoot.mjs`, or a `/preview` scene on its fixtures; never a generated UI, never real customer data |
| the product moving | **15 to 30 s clip** | a composition in `design/motion` if one fits; otherwise a shot list he records himself: result in the first two seconds, captions burned in, uploaded natively |

```bash
cp .agents/skills/build-in-public/cards.html <batch>/media/1-cards.html   # edit the copy
node .agents/skills/build-in-public/render.mjs <batch>/media/1-cards.html <batch>/media/1 --pdf
```

`cards.html` holds the brand (Georgia display over system sans, navy,
off-white, the orange for the one thing that matters, the italic accent on
the second beat of a headline) at 1080×1350, plus the meme and the receipt
(commented examples at the bottom of the file). Add `wide` to a card for X's
1600×900, `cover` to centre a single headline, `dark` for the closing card,
and an `<img class="art">` to put a mosaic or shot inside one. Body text at
40 px or more, labels never under 26 px, 80 px clear of every edge: at phone
width a 1080 px card shows at about a third of its size. Look at every
rendered card; a half-empty card gets less copy at a larger size, not more
copy.

Look at every image before it goes in the batch, and write its alt text
after looking: one sentence a listener could picture, never the prompt.

**Done when:** every post has exactly one visual in the batch's `media/`,
chosen by the order above, each one looked at with alt text written after,
every card within the size rules, every receipt pasted from a real run, and
no words or numbers from the image model.

## Phase 5: hand over the batch

Drafts in his name, plans and numbers do not go in this public repository.
They go in the private GTM repository (`$DUCT_GTM_DIR` when it is set), under
`docs/gtm/social/<YYYY-MM-DD>/` (`posts.md` and `media/`). If that checkout
is not on the machine, write to the scratchpad and say so.

`posts.md` opens with the window, what shipped in it (one line per kept item,
with its PR), then each post:

```markdown
## 1 · <working title> · LinkedIn · adoption · `solo` · Tue 25 Nov
Shipped: #<PR>, <what, in one line> · Proof: <file, test or shot>, opened today
Idea: <what the reader can do afterwards, one sentence>
Pasteable line: "<the sentence someone else would quote>"

<the post, ready to paste>

Media: media/1.pdf (8 pages) · alt: "<one sentence>"
First comment: <link with UTM>
Measure at 48 h and 7 d: impressions, real comments, profile visits, link clicks (GA4 by utm_content), downloads and CLI runs that day
```

A Discussion entry is the one an agent may publish, so its shape is fixed
(`discuss.py` reads it):

```markdown
## 2 · <working title> · Discussion · stars
- [ ] Approved to post
Title: <the lesson, as a claim>
Posted:

<!-- discussion:start -->
<the body>
<!-- discussion:end -->
```

Close with a **schedule** (one table: day, place, post) and a **not posted,
because** list of the items cut in Phase 2, so the next run does not offer
them again.

**Before he sees it, two fresh readers.** The author grading the author has
passed a post he threw out and a post that was false. Both reads use
subagents with none of this run and never the batch's notes; the prompts and
the reasons are in [`references/reads.md`](references/reads.md).

1. **Cold read: what does a reader take away?** They get a reader card, how
   they arrived and the post as screens, and write what they **learnt** and
   what they would **copy tonight**. "Nothing new" or "nothing" cuts the
   post. A cut is a cut: no patching to pass, and no line admitting "none of
   this is new".
2. **Hostile read: is it true?** Only for a post that passed. A second reader
   re-derives every claim from the repo and the primary source, then writes
   the replies a sceptic would post. Each fair one is fixed, admitted or cut.
   A fix that adds a date, a count or a qualifier sends the post back to the
   cold read.

The batch carries a **Cold read** and a **Hostile read** block per idea, in
the readers' words. "Nothing today" is a good run.

He reads every post, and posts X and LinkedIn himself. A Discussion goes out
when he ticks its box (or says "approve 2" in a session, and you tick it):

```bash
python3 .agents/skills/build-in-public/discuss.py <the batches folder>   # --dry-run to look first
```

It publishes ticked entries only, writes each URL on its `Posted:` line and
refuses a body that names something private. Nothing else is published by an
agent, by any route. Run the `founder-voice` pre-publish check on every draft
before handing over; a "no" is a rewrite, not a note.

**Done when:** `posts.md` and `media/` are in the dated GTM folder (or the
scratchpad, said so), `posts.md` has the window, the shipped list, every post
in its template, the schedule and the "not posted, because" list, every idea
has its Cold read block with LEARNT and STEAL filled by a fresh reader and
its Hostile read block with each fair objection fixed, admitted or cut,
every draft passed the `founder-voice` check, and `discuss.py --dry-run`
reads every Discussion entry without refusing one.

## Phase 6: learn

At 48 hours and 7 days, ask him for the numbers (or read GA4 and PostHog for
the clicks and downloads) and fill them into the batch. A post **works** when
it beats his median of the last ten posts on that network on comments plus
link clicks; set that bar in the first batch and keep it.

After four batches, compare angles and formats. One that misses twice is
dropped, and the reason is written down:

- a lesson about any product's posts goes in `growth-playbook`'s
  `references/lessons.md`;
- one about how he sounds goes in `founder-voice`'s `references/lessons.md`;
- one about Duct's audience or numbers stays in the private GTM repository;
- a change in what a network ranks goes in `references/platforms.md`, dated,
  with its source.

**Done when:** every post has its 48-hour and 7-day numbers in the batch and
is marked as working or not against the median bar, and after four batches
every angle or format that missed twice is dropped, its reason in the file
named above.

## The daily run

`/build-in-public daily` is what the scheduled job runs each morning
(`.claude/scheduled-tasks/duct-build-in-public/run.sh`, started by launchd on
the maintainer's Mac). It is the same six phases held to one idea, and it
asks nothing: a doubt is a cut.

1. **Publish what he approved, and read the cap:**
   `python3 .agents/skills/build-in-public/discuss.py "$DUCT_GTM_DIR/docs/gtm/social"`.
   When it says the cap is reached, three ideas already went to him this
   week: stop here.
2. **Look back 14 days** for Phase 1 (shipped work, issues, Discussions,
   session leads), and leave out every idea in a batch from the last 30 days,
   posted or listed under "not posted, because".
3. **Take the one best survivor of Phase 2.** When none clears the bar,
   append `<date> · nothing · <why, in a clause>` to `log.md` in the batches
   folder and stop. That is a good run.
4. **Phases 3 to 5 for that idea:** its X post, its LinkedIn post, its
   Discussion where Phase 3 calls for one, one visual, in `<date>/`. Append
   `<date> · <working title> · <goal>` to `log.md`.
5. **End on two lines:** what was drafted or why nothing was, and the path.
   The job shows him the file; you commit and push nothing.

**Done when:** `discuss.py` has run, and either the cap, or a "nothing" line
in `log.md`, or one idea's batch in today's folder passing Phase 5's check,
ends the run.

## Before handing over

- [ ] Every post passes the one rule: worth reading with Duct deleted
- [ ] Every post names its goal, its reader and one ask; no goal three posts running
- [ ] Every fact that began as a session lead is proven from the public repo
- [ ] Every claim about a tool or platform has its outside source quoted in the batch
- [ ] Fresh readers named what they learnt and what they would copy tonight; "nothing" cut the post
- [ ] A fresh reader re-derived every claim and wrote the hostile replies; each fair one is fixed, admitted or cut
- [ ] Each post opens on his moment, in his words; anything unprovable is marked "his to confirm"
- [ ] No em dash anywhere
