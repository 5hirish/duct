---
name: new-page
description: Create a new job page, one page for one job a visitor searches for, or a waitlist page for a tool that is not built yet
argument-hint: "<job-slug> \"<title suffix>\" \"<hero headline>\" \"<hero subtext>\""
metadata:
  internal: "true"
---

Creates one page for one job: `site/<job-slug>.html`. Keeps the site's design,
CSS and structure; only the copy and the shots change. The pattern and the
reason for it are #147.

```
/new-page client-reports "Client reports" "Send the client report without building it." "Duct reads Google Ads, GA4 and Stripe and writes the report you check and send."
```

**There are no audience pages.** `for-paid-ads`, `for-organic-growth` and
`for-product-intelligence` answered who Duct is for; nobody searches for who,
and in three months they drew one search click between them. They were retired
in #708 and their URLs redirect (`site/_redirects`). A page named for a role or
a team is that mistake again: name the job.

## Before writing: answer four questions

1. **What job does the visitor hire Duct for?** The outcome, not the feature.
   "Know why signups dropped before standup", not "cross-tool aggregation".
2. **What do they type?** The query cluster, with its numbers
   (`python3 .agents/skills/add-blog-post/research.py "<the job>"`). No page
   without a named cluster, and none whose cluster another page already owns.
3. **What is the specific pain?** Two conflicting signals in one sentence.
   "Search Console says impressions are up. GA4 says trials are flat."
4. **Which tools do they live in?** Name them in the subheadline. It is the
   highest-leverage line on the page.

And the one `AGENTS.md` asks first: **what is the hypothesis?** It goes in the
page's `<!-- EXPERIMENT: -->` comment. For a tool that does not exist yet the
comment also states the sign-up threshold and the date it is judged; a
waitlist page that misses its threshold comes down.

**Done when:** the job, the cluster, the pain, the tools and the hypothesis
each have a one-sentence answer in the visitor's terms, and the hypothesis is
in the page's `<!-- EXPERIMENT: -->` comment.

## The page, in order

Start from `site/seo-audit.html`, the one job page that exists: its `<head>`,
the `nav-home` and footer partials, and the shared CTA. Each section earns the
next.

```
Hero          The job in the visitor's words. Tools named in the sub. One call to action.
Shot          One product shot under the hero (.shot). The page's heaviest element.
What it does  Three .job cards: a shot plus When / Today / With Duct.
FAQ           Three real questions. The JSON-LD is rebuilt from the <details>.
CTA           The shared partial.
```

One call to action, and it depends on whether the tool exists:

| The tool | The call to action |
|---|---|
| Exists | The download (`href="/download" data-duct-download`), or the free SEO check |
| Not built yet | An email waitlist. Sign-ups are counted in PostHog, behind the consent gate |

No testimonials, no stats band, no interactive demo. All three were on the
audience pages once and all three were removed: fake quotes, invented numbers,
and a mock brief that lost to a real screenshot.

## Section notes

**`<head>`.** Title names the job, canonical `https://getduct.ai/<job-slug>`,
`og:description` and `twitter:description` 120–140 characters and different
from each other, `SoftwareApplication` plus `FAQPage` JSON-LD.

**Hero.** Headline ≤60 characters, `<em>` on the aspiration, never on the pain.
No "powerful", "seamless", "all-in-one". The button copy is the same at the top
and the bottom.

**Shot.** The hero shot is a session asked from this job's side. The existing
ones are the `*-session` scenarios in `scripts/shots/scenarios.mjs`; an insight
session ends on its brief in the artifact pane, with the sidebar closed so the
canvas is the picture. A new job gets a new one: its answer in `ANSWERS`, its
brief through `brief()` in the story, its stream in
`scripts/shots/fixtures.mjs`, a scenario in `scenarios.mjs`, then shoot it.
The job cards take focused shots, never a whole window: `answer-<job>` (one
question, the sources read, the answer), `review-card`, `content-plan`,
`memory-timeline`, `connectors`, and `audit-report`. Cap `.shot-frame` at the
image's 1x width so a 2x capture never upscales. Never draw a mock of a screen
that exists, and never shoot a tool that does not: a waitlist page has no shot
of the product it is asking about.

**Jobs.** Three cards, three different shots. *When* is a moment, *Today* is
the cost, *With Duct* is what it reads and what it proposes. Numbers beat
adjectives.

**FAQ.** Write the answers in the page's voice; search engines quote them. The
money answer is the site's one sentence: *free with your own keys, always; a
paid plan later bundles the models; nothing open today moves behind it*, with a
link to `/open-source#pricing`.

**Icons.** Sprite only: `<svg class="ic" aria-hidden="true"><use
href="/assets/icons.svg#name"/></svg>`. A missing name goes into
`scripts/build_site_icons.py`.

**Accent.** One `<style>` block overriding `--orange` and `--orange-h`, nothing
else. Warm for urgency (orange, amber), cool for precision (indigo, slate,
teal), mid for growth (green, violet).

**The retired pages as reference.** Their markup for the hero, the shot and the
job cards is in history: `git show 5e40494b:site/for-product-intelligence.html`.
Read it for the section markup, not for the story.

## Done means

- [ ] Query cluster named, and no other page on getduct.ai owns it
- [ ] Hypothesis in the `EXPERIMENT` comment; a waitlist page also has its
      threshold and its date
- [ ] Headline ≤60 chars, tools named in the sub, one call to action
- [ ] One shot, three job cards, three FAQs, no mock of a screen that exists
- [ ] No emoji, no stats band, no testimonials, no demo
- [ ] Added to `site/sitemap.xml`; `make i18n` run so `site/<lang>/` has the
      page in every language (the generator adds those sitemap entries);
      `make check-site` green
- [ ] Reviewed at 1440 and 390 px: two-line hero, nothing horizontal
- [ ] Four weeks after it ships, the tool's issue gets a comment: build it, or
      drop it and remove the page
