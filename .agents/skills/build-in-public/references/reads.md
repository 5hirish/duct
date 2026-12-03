# The two reads before he sees a post

**A post reaches him only after one fresh reader has said what they took from
it and another has failed to break it.** The run that wrote a post cannot
judge it: on 3 December 2026 it passed a thread whose lesson every reader
already knew, and a claim the linked commit disproved.

Both readers are subagents with none of the run that wrote the post. Neither
gets the batch's notes, the gate lines or the proof: a reader handed the
reasoning returns it confirmed. With no subagent, do each as a separate pass
with the notes closed, and say so in the batch.

## 1. The cold read: what does a reader take away?

It is the `cold-read` skill's read (its `references/reader-prompt.md`),
pointed at a post. Fill its three slots:

| Slot | What goes in |
|---|---|
| Who you are | For `stars` and `standing`: [`reader-builder.md`](reader-builder.md). For `adoption`: the role-play brief at the foot of the persona's page in `docs/personas/` |
| How you got here | "You are scrolling the For You feed on your phone. This post is from an account you do not follow." For LinkedIn, the same with the feed named |
| What you are looking at | The post as screens: screen 1 is the first post and the words on its image; each reply, or each paragraph past "see more", is the next. Say that later screens appear only if they tap in |

Add these to the prompt's closing questions, and grade on them:

| The reader writes | The post is cut when |
|---|---|
| **LEARNT:** the one thing they know now that they did not | "nothing new" |
| **STEAL:** what they would copy into their own setup tonight | "nothing", or only something the post names and never shows |
| **LEFT AT:** the screen where they really stopped | screen 1, twice running (one rewrite of the first post is allowed) |
| **NUMBERS:** which they remember without looking back | not a cut: every number or date they call noise leaves the post |

Read the rest for what to fix in a post that passed: a question the first
screen raises and no screen answers ("I asked Claude…" with no answer), a
thing named and not shown ("10 lines"), a second number that reads as a
contradiction of the first ("65 days", then "79 days").

A cut is a cut. Do not patch the post until a reader passes it, and do not
answer "I knew this" by adding a line that admits it: "None of this is new"
was where the reader left. Label the block **simulated readers**: they show
what is understood and usable, never what real people will want. His own
read, and the numbers at 48 hours, decide that.

### The check on the check

The first run, 3 December 2026, on two threads with the same reader card:

| Thread | LEARNT | STEAL | Result |
|---|---|---|---|
| "My Claude had been acting up… 4,814 lines" (his own opening) | "The 200-lines-per-file number from Anthropic, and that a longer file is followed less" | "Count the lines in my rules file tonight, then pull out anything a linter could enforce" | passes |
| "CI was green. 3,598 tests passed…" (the one he threw out) | "Nothing new as a rule" | "Nothing I can paste" | cut |

When this read is changed, run it on both again. A version that passes the
second thread is broken.

## 2. The hostile read: is it true?

Only for a post that passed the cold read. This reader gets the text to be
published and the public repo, and does two jobs:

1. **Re-derive every checkable claim** from the repo, CI history and the
   primary source: each number, date, count, duration, quote and "since".
   - For a count, ask what a sceptic counting another way would get, and
     prefer the number a tool printed (CI's "3,598 passed") to one we counted.
   - Redo the arithmetic.
   - Test a "would have" against the code as it stood before the fix. The
     first run caught a post saying a test "would have caught" a bug, when
     the commit it linked added that check.
   - Open every link as a stranger would, the PR's title and body included.
2. **Write the replies that would make a fool of him:** the factual gotcha,
   "everyone already does this", "your own post proves the opposite", the
   overclaim, the misused quote, and the hypocrisy (does the repo today
   break the lesson?). Each needs evidence; an invented objection is noise.

Check each finding yourself before acting on it. Then every fair objection
gets one of three answers: fix it, admit it in the post (the line that names
its own limit is the one people trust), or cut the claim.

- "Everyone already does this" has one answer: cut the post.
- A fix that adds a date, a count or a qualifier makes the post truer and
  worse. Send it back through the cold read.
- An objection that cannot be answered cuts the post.
