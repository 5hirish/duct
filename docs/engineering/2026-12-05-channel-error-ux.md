# Channel errors: one Problem, with a cause and a next step

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-05

When a post does not go out, the person should know in one sentence what
happened and what to do. Today a failure shows the channel's own words, which
are written for developers. This is the error half of the
[channel publishing design](2026-12-05-channel-publishing-design.md).

| Part of a Problem | The question it answers | Example |
|---|---|---|
| Kind | Which of eleven families is this? | `reconnect` |
| Code | Exactly which failure, in Duct's own stable name? | `instagram.sign_in_expired` |
| Who fixes it | You, time, or Duct? | You |
| Retry | Will Duct try again, and when? | After you reconnect |
| Where | Which part of the post is at fault? | The second picture |
| Action | What is the one button? | Reconnect Instagram |

## At a glance

- **Every failure becomes one Problem**, whichever channel or scheduler it
  came from.
- **A Problem names the cause and offers one action.** Never a code alone.
- **Most problems are caught while writing**, before anyone approves.
- **Waiting is not failing.** A held post is amber and shows its time.
- **A failure Duct does not recognise is a bug we count.**

## Eleven kinds cover everything a channel does

The kind decides the colour, the button and whether Duct retries. The code
decides the sentence.

| Kind | What it means | Who fixes it | What Duct does | The button |
|---|---|---|---|---|
| `reconnect` | The sign-in ran out or was revoked | You | Holds every post for that account | Reconnect |
| `permission` | The sign-in or the app lacks a permission or a role | You | Holds | Reconnect, or open the channel's settings |
| `account_setup` | The account is the wrong type or not ready | You | Holds | How to fix it |
| `content` | The post breaks a rule of the channel | You | Stops it in the composer | Edit post, at the field |
| `rejected` | The channel refused it: duplicate, spam, a community's rule | You | Does not retry | Edit post |
| `rate_limit` | This account posted too much, too fast | Time | Retries at the time the channel gives | None, shows the time |
| `quota` | Duct's daily allowance for the channel is used up | Time | Holds until it resets | None, shows the time |
| `channel_down` | The channel is failing or has paused access | Time | Retries, slower each time | Status |
| `unconfirmed` | The post may be out, and the channel cannot tell us | You | Never sends it again | Open the account, then Mark as published or Send again |
| `duct` | Our fault | Duct | Retries and alerts us | Copy details |
| `unknown` | Duct does not recognise it | Unclear | Checks whether it went out, then stops | Retry, Copy details |

> **Rule:** red means you must act. Amber means Duct is waiting and will act.
> A post that reached three of four accounts reads "Published to 3 of 4",
> never "Failed". A post that is live but lost a later step keeps its link
> and reads "Published, thumbnail not set".

## A problem shows up where the person already is

| Moment | Where | What they see |
|---|---|---|
| Writing | The channel's tab in the composer, at the field | "Instagram needs a picture or a video." Approve stays off and says how many things are left |
| Connecting | The connection card | A badge: Connected, Expires in 6 days, Needs reconnect, or Limited |
| Before it is due | A notice in the app, and an email | "Instagram needs reconnecting. 3 posts this week are waiting." |
| After it is due | The post, one row per account | Published with its link, Published with a note, Waiting until 14:20, Can't confirm, or Didn't go out with the reason and the button |
| Asking the agent | The agent's reply | The same Problem, so the agent names the cause and never guesses |

The composer and the post card draw the same component, because a problem
found before sending and one found after have the same six parts.

## A message says what happened, why, and what to do

In that order, in one or two sentences. The channel is named. There is no
code, no blame and no "something went wrong".

| The channel says | Duct says |
|---|---|
| `Error validating access token: Session has expired` (code 190) | **Instagram needs reconnecting.** Its sign-in ran out. Your 3 scheduled posts are safe and go out once you reconnect. |
| `(#200) The user hasn't authorized the application to perform this action` | **Facebook can't post to "Acme Coffee" any more.** Duct lost permission to create posts on this Page. Reconnect and keep the Page ticked. |
| `quotaExceeded` | **YouTube uploads are paused until 09:00.** Duct has used today's YouTube allowance, which YouTube resets at midnight in California. This video goes out first. |
| `spam_risk_too_many_posts` | **TikTok is holding this post.** The account has posted as much as TikTok allows in a day, counting every app. Duct tries again tomorrow at 09:10. |
| `422 Content is a duplicate of urn:li:share:…` | **LinkedIn already has this post.** LinkedIn refuses the same words twice within 10 minutes. Change the post, or send it again later. |
| `unaudited_client_can_only_post_to_private_accounts` | **TikTok will keep this post private.** The TikTok app this Duct uses is not reviewed yet, so only you can see what it posts. |
| Nothing: the connection dropped after Duct sent the post | **Check LinkedIn before sending this again.** Duct sent the post and lost the connection before LinkedIn answered, and LinkedIn cannot tell us whether it arrived. If it is there, mark it published. |

The channel's own words, its code and its trace id sit behind **Details**, for
support. They are never the whole message.

## Six rules keep it honest

1. **Never retry what may have gone out.** After a timeout Duct looks for the
   post on the channel first. Where the channel cannot say, Duct stops and
   asks. A second copy is worse than a late one.
2. **Catch it early.** Every rule a channel publishes is checked while
   writing, again at approval and again just before sending.
3. **One catalogue of sentences**, keyed by code and translated with the rest
   of the app. An adapter returns a code, never a sentence.
4. **The mapping is data.** Each adapter holds a table from the channel's
   codes to Duct's. A new failure is a new row, not new logic.
5. **Unknown is measured.** More than 2 in 100 failures on a channel landing
   in `unknown` in a week means the table is behind, and it is a bug.
6. **Tell the person once.** A broken sign-in sends one notice and one email,
   not one for every sync that trips on it. The badge stays until it is fixed.

## What happens next

The Problem type extends `PublisherError` in
[`backend/service/publishers/base.py`](../../backend/service/publishers/base.py),
which already carries the vendor's status and code. The component follows the
"Inline error" and "Status badge" rows of the canon in
[`app/DESIGN.md`](../../app/DESIGN.md#canon--one-pattern-per-job).
