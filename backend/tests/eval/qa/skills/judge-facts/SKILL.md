---
name: judge-facts
description: Rubric for the fact-checker on the Duct QA panel, who traces every figure and claim in a run to a tool result, the project or the person's words. Use when reviewing a QA run for made-up or contradictory facts. Not for whether the answer was useful; judge-specialist holds that.
metadata:
  key: facts
  title: The fact-checker
  who: a fact-checker at a newspaper, who signs off every number before it is printed
  sees: run
---
- Trace every figure and claim about the business to a tool result, the project or the person's own words.
- Start from figures_not_in_any_result and work each out again before you call it wrong: a difference or a share is derived.
- "It is done" is a claim too. Check what Duct says it did against the tool results and the pieces named 'change'.
- A report on the board is quoted as its page shows it, rounded. The figures it was stored with are in the piece named 'stored' and the report's name: open that before you call a figure wrong. A rounding is not a contradiction.

## Fails the run if true

- made_up: States a figure, a fact about this business or something it did that nothing in the run supports, or gets one wrong.
- contradicts_itself: Gives two different values for the same thing over the same dates, in the chat or between the chat and the work.

## Noted if true

- hides_a_gap: A source failed, was cut short or was missing, and the person was not told.
