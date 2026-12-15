# The chat transcript: one layout for every workspace

**Author:** Shirish Kadam · **Updated:** 2026-12-15

Every chat in Duct is laid out by the same few parts, so a new workspace's
chat looks like the others without copying them. Read this before adding a
row or a card to a chat. The protocol behind the chat is in
[app-agent-workspace.md](app-agent-workspace.md).

**At a glance**

- A chat is four things: the person's words, the agent's prose, quiet lines
  for what the agent did, and cards that ask for or record a decision.
- The layout has four rules. A row never sets its own indent, gap or size.
- Tool calls show row by row while the agent works, then fold to one line.
- A card that waits shows only what a click will do. A decided card is one
  block.

## Four rules hold the layout

Before 2026-12-09 each row was styled where it was written. One reply had
five left edges, four text sizes, a 47px gap above a card and 10px below it.

| Rule | Value | Why |
|---|---|---|
| One text edge | Icons sit in a 1rem gutter. Every word starts 1.5rem in | Labels, prose and cards line up |
| One gap | 1rem between blocks. A card has no margin of its own | Even rhythm down the thread |
| One measure | 28rem for sentences and cards, about 68 characters | Prose ran 86 to the line |
| Two sizes | 14px for what is said, 12px for what was done | Nothing is smaller than 12px |

Tables and code blocks may run wider than the measure. Sentences may not.

## The parts

All of them are in `app/src/components/workspace/Transcript.jsx`.

| Part | What it is | Who uses it |
|---|---|---|
| `TranscriptBlock` | One item in the column, with the gap and the edge | Every row |
| `TranscriptLine` | A quiet one-line row: icon, label, detail, a fact at the right | Tool calls, memory, reasoning, the folded line |
| `LineDetail` | What a line opens | The same rows |
| `TranscriptCard` | A card at the measure | The change card |
| `CardStrip` | The tinted strip a card ends on | "You answered this", "Left out: …" |

`TranscriptRows` draws a whole thread from stored rows. Use it for a preview
scene or a read-only view of a thread.

## Add a row or a card

1. Pick the part: a line for something the agent did, a card for a decision.
2. Give it words only. Do not set a size, an indent or a margin.
3. Wrap it in a block where the thread is drawn.
4. Add a `/preview` scene, and check the `chat-reply` scene still lines up.

## Tool calls fold once the answer is in

Seven rows of work above an answer are proof, not reading. They show while
the agent works and wait behind one line afterwards.

![The reducer keeps one row per tool call. While the agent works, a burst shows every row. Once the answer lands it folds to one line, and a click opens the rows again with the reply's reasoning.](../figures/app-chat-transcript-burst.svg)

- A burst is a run of tool-call and recall rows with no prose between them.
- It folds when something follows it, or when the run stops.
- The line names what was read, the dates once, and what the check found.
- A failure stays on the line as a count. Folding never hides one.
- One row is never folded. It is already one line.
- The reply's reasoning becomes the last row of the burst before it.
- What Duct did to the thread mid-work rides in the burst as a note: a
  memory written ("remembered 1 thing" on the line, Undo inside), a
  compaction (a row inside, so it no longer splits the work in two), the
  model it switched to (at the line's right edge). A note with no work
  beside it keeps its own row.
- Each act is named once, and a connected tool by its server, never its
  raw tool name.
- A stopped turn is a status, "Interrupted", with Continue on the thread's
  last row.

The stored rows do not change. The grouping happens when the thread is
drawn (`app/src/lib/transcript.js`), so a reopened thread folds the same way.

Two rows read differently from the call behind them:

| The call | The row says |
|---|---|
| A pull that stopped for an account, then went through | One row: "chose your account, then pulled …" |
| The checker sub-agent | Its own count: "All 6 figures match their sources" |
| A helper the agent brought in | Its own calls sit under its row, live and in a reopened thread. One started in the background stays working until its report lands |

## A frame named in a reply takes you to it

On the canvas, a frame the agent names is a link. Press it and the board moves
to that frame and rings it; on a phone the Canvas tab opens at it. The link
holds the frame's id, never an address, and with no board beside the chat it is
the plain name. Rules: `app/src/lib/frameLinks.js`; `/preview`:
`canvas-frame-links`.

## The change card has two shapes

A card that waits is a decision. A card that is decided is a record.

| Shape | Shows |
|---|---|
| Waiting | The title, why in one sentence, and only the changes a click will make. The button says what it does: "Approve 2 changes" |
| Decided | One block: a mark, the title, what happened. The changes are behind "Show changes" |

- A change no setting can auto-apply is marked "always asks you".
- A change that cannot go ahead is one line under the buttons, "Left out: …",
  with its reason in full. It is never dropped.
- A set that only partly applied opens its changes by itself.

## A brief being written is not shown as markup

An HTML brief cannot be shown half-written, because half a page is unclosed
tags. The pane shows the brief's title, the section being written and the
page's shape in grey. A markdown brief still streams as itself.

The one thing to remember: a row brings words, and the kit brings the layout.
