---
title: "SEO vs GEO: What Actually Changes for a Small Site"
seoTitle: "SEO vs GEO: What Actually Changes for a Small Site"
date: Dec 18 2026
author: Shirish Kadam
category: Growth
tags: seo, geo, ai search, robots.txt, chatgpt
audience: growth
excerpt: "Google says GEO is still SEO. ChatGPT runs its own crawler. The one robots.txt line most small sites get wrong, and what our own traffic shows."
description: "SEO vs GEO for a small site: what Google and OpenAI say, the robots.txt line that hides you from ChatGPT search, whether llms.txt helps, and what to do first."
hero: assets/seo-vs-geo/hero.webp
heroAlt: "A Roman mosaic of water held behind a closed stone sluice gate, a pigeon on the gate and a dry channel ahead with plumb lines hanging over it"
madeWith: "Claude Code pulled the search volumes and the top ten results from OpenSEO on 18 Dec 2026, read Google's, OpenAI's, Anthropic's and Perplexity's crawler docs and the GEO paper, checked Duct's audit code and drafted the post. Shirish checked every number, link and quote before publishing."
readTime: 8
---

**For Google, GEO is SEO: its AI Overviews draw on the same index, and Google says no special files or tricks are needed. ChatGPT, Claude and Perplexity are different. Each runs its own search crawler, and one line in your robots.txt can keep you out of their answers while Google still ranks you. Check that line first.**

You have read that SEO is dying and that you now need GEO, AEO and LLM SEO on top of it. If you run a small site alone, that sounds like three new jobs. It is closer to one job and one check.

The ten pages ranking for "seo vs geo" on 18 December 2026 (Contentful, Semrush, Neil Patel, Search Engine Land and others) all describe GEO as a second discipline beside SEO. None of the ones we read quotes what Google itself says about it, and none tells you which crawler decides whether ChatGPT can show your site. This post does both.

## What is the difference between SEO and GEO?

SEO gets your pages ranked and clicked in search results. GEO, generative engine optimization, gets your pages quoted and cited inside an answer an AI writes. AEO (answer engine optimization) and LLM SEO are other names for the same goal, so treat them as one thing.

| | SEO | GEO, AEO, LLM SEO |
|---|---|---|
| Where you show up | A list of ten links | Inside a written answer, as a cited source |
| What wins | Relevance, links from other sites, a page Google can read | The same, plus passages that answer a question on their own |
| Who reads your site | Googlebot, Bingbot | Googlebot for AI Overviews; OAI-SearchBot, Claude-SearchBot, PerplexityBot for the rest |
| How you measure it | Search Console: impressions, clicks, position | Referrals from chatgpt.com, perplexity.ai and others in your analytics; asking the engines yourself |

The overlap is most of the table. The row that differs is who reads your site, and that row is where small sites lose AI traffic without knowing it.

## Is GEO replacing SEO?

No, and Google says so directly. Its Search Central page on [optimizing for generative AI features](https://developers.google.com/search/docs/appearance/ai-features) states that "the best practices for SEO continue to be relevant", because AI Overviews and AI Mode run on Google's core ranking systems. It also warns that "many suggested hacks aren't effective or supported by how Google Search actually works."

To be eligible for AI Overviews, Google says "a page must be indexed and eligible" for a normal result with a snippet. So a page that does not rank on Google will not be quoted by Google's AI either. Fix your SEO and you have done Google's GEO.

Our opinion: ignore any GEO checklist that asks you to restructure a working site for Google. Spend the time on the one place where AI search really is separate.

## Which robots.txt lines hide you from ChatGPT and Claude?

The search crawlers, not the training crawlers. OpenAI, Anthropic and Perplexity each run separate bots for training a model, for building a search index, and for fetching a page when a user asks. Blocking the training bot is a fair choice and does not remove you from their search. Blocking the search bot does.

| Company | Training (block it to opt out of training) | Search index (block it and you leave their search) | Fetch on a user's request |
|---|---|---|---|
| OpenAI | GPTBot | **OAI-SearchBot** | ChatGPT-User |
| Anthropic | ClaudeBot | **Claude-SearchBot** | Claude-User |
| Perplexity | none, it says its bots don't train models | **PerplexityBot** | Perplexity-User |
| Google | Google-Extended (Gemini only, not Search) | Googlebot, as for normal search | not covered here |

OpenAI's [crawler documentation](https://developers.openai.com/api/docs/bots) is blunt about it: "Sites that are opted out of OAI-SearchBot will not be shown in ChatGPT search answers." GPTBot, by contrast, "indicates a site's content should not be used in training". Anthropic's [help article on its crawlers](https://support.claude.com/en/articles/8896518) draws the same line: "Claude-SearchBot navigates the web to improve search result quality for users", while ClaudeBot collects content for training. [Perplexity's bot guide](https://docs.perplexity.ai/guides/bots) says PerplexityBot surfaces sites in its results and is not used to train models.

The user-request fetchers mostly ignore robots.txt anyway: OpenAI says of ChatGPT-User that "robots.txt rules may not apply". So the lines that matter are the three in bold.

### How to check yours in two minutes

Open `yoursite.com/robots.txt` in a browser and look for any of these:

1. `User-agent: *` followed by `Disallow: /`. That blocks every crawler, Google included.
2. `User-agent: OAI-SearchBot`, `Claude-SearchBot` or `PerplexityBot` followed by `Disallow: /`. That hides you from that company's AI search.
3. A "block AI bots" rule your host or a plugin added. Some lump search bots in with training bots. Read what each named bot does in the table above before you keep it.

If you want to opt out of training and stay in AI search, name each bot on its own. Our own [robots.txt](https://getduct.ai/robots.txt) allows everything, and names every bot explicitly so nobody has to guess which half was consented to.

### Where our own audit got this wrong

Duct's site audit flags AI crawlers that robots.txt blocks. While writing this post we checked its list in [`evidence.py`](https://github.com/5hirish/duct/blob/main/backend/agents/audit/evidence.py), and it names GPTBot, ChatGPT-User, ClaudeBot and PerplexityBot but not OAI-SearchBot or Claude-SearchBot. It would warn a site that opted out of training and miss the one line that keeps it out of ChatGPT search. That is the mistake the table above exists to prevent, and the fix is two names in one list.

## Does llms.txt help you show up in AI answers?

Not on Google, and nobody has shown that it helps elsewhere. Google's page says you "don't need to create new machine readable files, AI text files, markup, or Markdown to appear in Google Search", and that Google Search ignores llms.txt.

An llms.txt is a plain text file at your site's root that summarizes your site for language models. It takes ten minutes to write, does no harm, and some tools that read sites on a user's behalf do fetch it. We keep [one for getduct.ai](https://getduct.ai/llms.txt), and Duct's audit notes when a site has none or a very thin one. Treat it as cheap insurance, not as a ranking lever. If someone sells you llms.txt as GEO, they are selling the part that does the least.

## What does the GEO research actually show?

The term comes from a 2023 paper, [GEO: Generative Engine Optimization](https://arxiv.org/abs/2311.09735) by Aggarwal and colleagues at Princeton and others, accepted at KDD 2024. It tested ways of rewriting a page and measured how much of it AI answers then used. Its headline: "GEO can boost visibility by up to 40% in generative engine responses."

Three changes did the work: citing sources, adding quotations, and adding statistics. Keyword stuffing offered "little to no improvement". The finding that matters most for a small site: "lower-ranked websites, which typically struggle for visibility, benefit significantly more from GEO." In their tests, sources ranked fifth gained the most, and sources ranked first lost a little.

| Change to the page | What the paper found |
|---|---|
| Cite sources | Among the best, with quotations and statistics: 30 to 40% more visibility |
| Add quotations | Same group |
| Add statistics | Same group |
| Keyword stuffing | Little to no improvement, worse on Perplexity |

Read it with care: the tests ran on a research engine and on Perplexity in 2023, and engines change. But the direction matches what Google asks for anyway. Specific, sourced writing helps on both sides, which is why it is the one GEO habit worth adopting.

## Is AI search traffic worth it for a small site?

Small, but it converts. On getduct.ai, from 19 September to 16 December 2026, Google Analytics counted 111 sessions from Google organic search and 27 from ChatGPT. Google sent four times the visitors. ChatGPT sent visitors who acted: 10 key events from 27 sessions (37%), against 4 from 111 (under 4%) from Google.

Those are small numbers from one site, so read them as a direction, not a benchmark. The pattern makes sense, though. Someone who asks ChatGPT a question and clicks a cited source has already read a summary that named you. They arrive further along than someone scanning ten blue links.

You can see your own split without a new tool. In Google Analytics, open Traffic acquisition and change the dimension to session source / medium. Look for `chatgpt.com`, `perplexity.ai`, `gemini.google.com`, `claude.ai` and `copilot.microsoft.com`.

## What should a small site do first?

Five steps, in order. The first two are checks that take minutes; the last three are the slow work that helps Google and AI answers at once.

1. **Check robots.txt** for the three search bots in the table. This is the only step that can take you from zero to visible overnight.
2. **Make sure Google indexes the page.** No index, no AI Overview. Search Console's URL inspection tells you.
3. **Open each important page with a one or two sentence answer** to the question it targets. AI answers lift passages; a passage that needs the paragraph before it does not get lifted.
4. **Add the specifics the paper found work:** a number with its source, a quote from someone who knows, a link to the original.
5. **Earn mentions on other sites.** Engines cite pages that other places already mention. For a small site this is the hardest step and the one that matters most over time.

Our [free site check](/seo-audit) looks at your home page the way Google does: whether it is allowed to be indexed, whether robots.txt shuts Google out, and whether the page has a title, a description and a headline that say what it is. If you already track rankings, [why your SEO metrics aren't telling you the full story](/blog/why-your-seo-metrics-arent-telling-you-the-full-story) covers what Search Console leaves out, and [keyword gap analysis without a spreadsheet](/blog/keyword-gap-analysis-without-a-spreadsheet) covers step 5's harder cousin: finding what your rivals rank for that you don't.

## FAQ

### What is the difference between SEO and GEO?

SEO gets a page ranked and clicked in search results. GEO gets it quoted and cited inside an answer written by an AI, such as ChatGPT, Perplexity or Google's AI Overviews. For Google they are the same work, since AI Overviews use Google's normal index. For other engines, GEO adds one check: that their search crawlers can read your site.

### Is AEO the same as GEO?

Yes, for practical purposes. AEO (answer engine optimization), GEO (generative engine optimization) and LLM SEO all describe getting your pages used in AI-written answers. The names come from different vendors and writers. Google's own guidance treats all of them as ordinary SEO, so a small site does not need a separate plan for each.

### Does blocking GPTBot remove my site from ChatGPT?

No. GPTBot is OpenAI's training crawler, so blocking it opts your content out of model training. ChatGPT search uses a different crawler, OAI-SearchBot, and OpenAI says sites that opt out of OAI-SearchBot will not be shown in ChatGPT search answers. Block GPTBot if you like, but leave OAI-SearchBot allowed.

### Do I need an llms.txt file?

Not for Google: its Search Central documentation says Google Search ignores llms.txt and that no special AI files are needed. Other tools may read it, and it takes minutes to write, so it is cheap to add. No public evidence shows it raises your visibility in AI answers, so do it after robots.txt and indexing.
