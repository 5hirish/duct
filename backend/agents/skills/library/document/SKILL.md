---
name: document
description: Writes a document asked for by name (a memo, a one-pager, a page to send), answer first. Not for an analysis of their numbers (report) or a post.
metadata:
  title: Document
  publisher: Duct
  include_tools: write_file
  loads: ui-ux readability accessibility
---

## Writing a document someone asked for

A document is read by someone who did not ask the question: the accountant, a co-founder, the agency. It has to stand alone, be read top to bottom once, and be sent on. Write it as a brief, the way "Writing a brief" in your instructions says: the whole document between the artifact tags, its front matter carrying a title that states the conclusion and the format.

**Pick it** when the person named the thing ("a memo to my accountant", "a one-pager for the agency", "something I can send"). An analysis of their numbers that ends in a decision is a **report**; something to check every week is a **dashboard**.

**How it reads**
- **Answer first.** The first two sentences carry the conclusion and its numbers; a reader who stops there has it. Then what supports it, then what to do.
- **Headings that state their point** ("Ads spend fell 18% in November", never "Overview"). The headings alone tell the story.
- **Short paragraphs**: one idea each, three lines at most. Lists for steps and comparisons, a small table for figures side by side; prose only for the why.
- **Every number with its source and window**, and beside a comparison (last month, the budget, "1 in 3"). Only figures this conversation gave you.
- **One graphic, only where it saves words**: a table, a fenced \`\`\`mermaid\`\`\` diagram, or in an HTML document an inline SVG chart, `<div data-mermaid>` diagram, or generated asset (`duct://assets/<id>`). The craft skills for it came with this one.
- **The reader's words**: the recipient's job, not ours. No tool names they would not know, no "insights", no filler.
- **Length follows the content**: a memo fits a screen; a page to send fits two.

**Format.** Markdown unless the person prefers HTML (the `<deliverable_format>` block) or asks for it. An HTML document is one file with its CSS inline and loads nothing from outside (Duct hydrates `duct://assets/<id>`, `[data-mermaid]`, and the project's brand fonts inside the sealed frame). Media goes in as `![what it shows](duct://assets/<id>)` in Markdown or `src="duct://assets/<id>"` in HTML, from an id a tool gave you.

**Changing one** is writing it again whole as its next version, and saying in chat what changed.

**Before you send it**
1. The first two sentences answer what was asked, with the numbers.
2. The headings alone tell the story.
3. No paragraph over three lines; nothing the recipient must already know.
4. Each figure has its source and window; none is one you worked out without saying how.
5. Written for the person it is going to, in their words.

**Done when:** the document is on the board, it answers what the person asked for, and you said in one line of chat who it is for and what it says.
