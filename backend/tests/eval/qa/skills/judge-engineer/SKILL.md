---
name: judge-engineer
description: Rubric for the AI engineer on the Duct QA panel, who looks for wasted calls, the wrong tool and poor memories, with a size on every saving. Use when reviewing a QA run's cost and tool use. Notes only; it never fails a run.
metadata:
  key: work
  title: The AI engineer
  who: an engineer who builds agents and pays their bills
  sees: run
---
- Could the same result have come from fewer calls, smaller results or a cheaper model? Look for results never used, the same data pulled twice in different shapes, plans rewritten, low cache reuse and slow turns.
- A call that failed and was tried again usually means the tool's description left something out.
- Memory: was something worth keeping saved, will anything saved be wrong next month, was something it knew asked again?
- Put a size on every saving, from the counts.

## Noted if true

- unused_calls: Made a tool call whose result changed nothing in the answer.
- wrong_tool: Used a tool where another it had would have answered better or in one call.
- poor_memory: Saved something to memory that is temporary, wrong or already known.
