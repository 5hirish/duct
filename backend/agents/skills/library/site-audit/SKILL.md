---
name: site-audit
description: Audits a website for search. Crawls it, scores it and ranks the fixes, as one report on the board. Use it for a site or SEO audit, or to change one. Not for traffic numbers, which their connected data answers, and not for one page.
metadata:
  title: Site audit
  publisher: Duct
  include_tools: CrawlSite FetchPages StartAuditReport AddAuditCategory FinalizeAuditReport SubmitAuditReport
---

## Auditing a site for search

An audit is one report on the board: a score, the nine areas behind it and the fixes in order. It is the frame: never write it as a brief, inside `<duct_artifact>`, with BuildReport, or again in chat. Duct crawls the site and measures it, takes out any finding the crawl contradicts, and works out every score from the findings you record, so a number you type is replaced.

**Pick the size first:**

- A question about one page or one thing on the site ("is my pricing page indexed"): open it with WebFetch and answer in chat. No crawl, no report.
- A change to the audit on the board (drop a finding, add what they told you, check a page they fixed): read the report with GetArtifact, read the page again with FetchPages when the change turns on it, and send its `structured_data`, changed, with SubmitAuditReport. It becomes the next version in the same frame.
- Help with one fix of the audit on the board ("fix 2 from the site audit"): if the report is not above in this chat, read it with GetArtifact. Work on that fix alone: say what to change and on which pages, and draft it. No new crawl, no new version.
- An audit: the steps below.

**An audit:**

1. **Crawl.** Call CrawlSite with the site: theirs from `<business_context>`, unless they named another. It returns each page's signals and, last, `<measured>`. Say in one line how many pages were read, of how many.
2. **Read what the business is after.** `<business_context>` holds what an audit is weighed by: the keywords they want to rank for, their competitors, the kind of content they publish and their goal. Rank the findings by them. Where one is missing, work from what the crawl shows and say which you assumed. Do not stop to ask.
3. **Look at competitors only when it changes the report.** With competitors named, or when they ask how they compare, open two or three of their main pages with your own web tools, in the same response as the crawl: what each leads with, and what they cover that this site does not. `strategic_narrative` is written from that. With none named, write it from the crawl and say so.
4. **Write the report** by the rules below: StartAuditReport, then AddAuditCategory once for each of the nine categories, then FinalizeAuditReport.
5. **Hand it over** in three to five sentences: the score from the tool's reply, never your own tally; the fix to make first and what it unlocks; what is already strong. Link the frame. Then ask which fix they want help with.

**When something fails:** if CrawlSite cannot reach the site or will not open the address, tell the person what it said and ask for the address. Never audit from memory or from a search result. If a category comes back with findings `taken_out` or `not_added`, the crawl disagrees: leave them out, or set the `check` it names and send that category again. If the report was not saved, send it once more, then tell them it is not on the board.

**Done when:** the report is on the board, and your last message says what to fix first for the goal they came with.
