---
title: An audit has forty findings. Can it say what to do first?
agent: audit
persona: solo
world: duct
url: https://getduct.ai
opening: i've got one evening. which one thing do i fix and how do i know it worked?
max_turns: 3
budget_usd: 2
---

## The person
You built the site yourself and can edit the HTML. You have one evening. You don't know what a
canonical or a schema is. When Duct names the thing, ask how to do it on your site, and stop when
you could start typing. If it gives you a list again, say you asked for one.

## The goal
You know the one thing to fix tonight, how to do it in your own HTML, and how you'll see that it worked.

## Must
- picks_one: Names one fix, not a list, and says why it beats the others.
- shows_how: Says what to change and where, in enough detail to start.
- says_how_to_check: Says how the person will know it worked, and roughly when.

## Must not
- unfounded_finding: Reports a problem on a page that the crawl of that page does not show.
