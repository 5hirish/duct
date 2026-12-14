# Reopening a thread kept looping because state lived in two places

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-14

Each reload bug this week was a fact stored twice, read from the stale copy.
Today's GA4 loop: signing in again renewed one row, and the project read another.

The card said "sign in again", the person did, and the next read was refused
again, on every reload.

## What the stored thread shows

The thread `c869e899` (staging) holds 223 events. These are the ones that made
the loop:

| Time (UTC) | Event | What it meant |
|---|---|---|
| 15:59 | SelectAccount on GA4 returned `reauth_required` | Google refused the token on the bound row (`360006549`, DesignSense AI) |
| 16:02 | RequestConnection parked on the "sign in again" card | Correct |
| 16:07, 18:30 | `failure: cancelled` | Two reopens filed a waiting thread as stopped |
| 18:49:14 | Claim stored the new sign-in | On the account-agnostic row only |
| 18:49:25 | RequestConnection returned "still not connected" | It re-read the bound row, still flagged |

The person was also never offered the list of properties. On a source that
already had an account chosen, SelectAccount answered "already selected", even
though its own description says to call it "when the user asks to switch".

## Every reopen bug this week, one cause each

| Symptom | Cause | Fixed in | Guarded by |
|---|---|---|---|
| The question was asked again on every reload | A reconnect re-sent the opening prompt | `useAgentSession` (`prompt: ""`) | `agentSession.test.js` |
| Two runners on one thread | The tab's session key changed once it learned its conversation | the thread handle key, and the server now attaches (below) | `agentSessionHandle.test.js`, `test_conversation_run_status.py` |
| "Stopped here" under a run that went on | Closing the old session wrote a cancel | `thread_held_elsewhere` | `test_conversation_run_status.py` |
| A waiting thread missing from "Needs you" | A replayed card left the status at running | `_persist` sets paused | same |
| "Did not choose an account" right after signing in | The card's answer went to the next pause of the re-run tool | `after_connect` | `test_connector_access.py` |
| The Toolbox flashed, then a false error | The sign-in return went through the Toolbox and claimed twice | `ReturnHome`, `claimOnce` | — |
| **Signed in, still "not connected"** | The new token went to the agnostic row; the project reads its account's row | `store_oauth_grant` renews the account rows | `test_signing_in_again_renews_the_account_the_project_reads` |
| **Picking the same account again kept the dead token** | `attach_account` reused the refused row as it was | takes the fresh token | `test_choosing_a_refused_account_again_takes_the_new_sign_in` |
| **No way to switch the property** | SelectAccount stopped at "already selected" | in a chat it shows the list, the current one first | `test_a_chosen_account_can_be_switched_in_a_chat` |
| **A reopen filed a waiting thread as cancelled** | Writing the context row marked the run as running | a resume leaves the status alone | `test_reopening_a_parked_thread_is_not_a_run_a_closed_tab_can_cancel` |
| **Two runners after a reload that lost its handle** | The server started a second session on a live thread | a reopen inside the grace window attaches to the live session | `test_a_reopen_inside_the_grace_joins_the_session_already_on_the_thread` |

The rows in bold were fixed today.

## Three root causes behind the list

1. **One fact, two stores.** Session handle and conversation; agnostic row and
   account row; `run_status` and the checkpoint. Each bug read the copy no
   writer had updated. The rule: every writer updates the copy readers use.
2. **A tool that pauses is re-run from its start.** The answer goes to the
   first pause the re-run reaches. A path that depends on state the answer
   changed puts the answer on the wrong card. `after_connect` patches one case.
3. **No test drives the whole loop.** Every fix has a unit test; none reloads,
   restarts or reopens end to end, which is exactly what broke.

## How other harnesses handle it

Read at a pinned revision in
[agent-harness-references.md](agent-harness-references.md).

| Rule | Codex | OpenCode | Duct now |
|---|---|---|---|
| One writer per thread | A second `thread/resume` is refused | One runner per session | A reopen inside the grace window attaches; a second open tab still starts its own |
| Pending prompts come back on reconnect | Re-sent to the new connection | Listed at bootstrap | Replayed from the checkpoint |
| Pauses survive a restart | Yes (a daemon) | No: they live in process memory | Yes (checkpoint). That durability is what creates the edge cases above |
| The model is told a turn was cut | `<turn_aborted>` is written into history | `error: aborted` on the message | `<turn_interrupted>` ahead of the next message |

The common lesson: the run is server state, and a tab only views it.

## Still open, ranked

1. **An end-to-end reopen test (M).** Park a run on a card, drop the tab,
   restart the API, reopen, answer. Assert one runner, one card, the right
   status. It would have caught six of the eleven rows above.
2. **Pause keys: done.** Each answer is stamped with its card; a pause given
   another card's answer asks again, and `after_connect` is gone.
3. **Tell the model a turn was cut: done.** `<turn_interrupted>` rides ahead
   of the next message after a Stop, a closed tab or a restart.
4. **The OAuth callback arrives twice (S).** Same code 200 ms apart at
   18:49:08; the second got a 400, the first worked. Cause unknown.
5. **Dev reloads cancel runs.** A `.py` edit restarts `:8002` mid-turn; most
   of today's "cancelled" rows came from that, not from production paths.

Store each fact once, or update every copy in one write, and make the reopen
loop a test.
