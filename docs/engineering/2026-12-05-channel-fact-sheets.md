# What each channel lets us do, read from its own documentation

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-05

Every channel decides what an outside app may post, how often, and who has to
approve the app first. These are the facts the
[channel publishing design](2026-12-05-channel-publishing-design.md) is built
on, read from each channel's official pages on 5 December 2026.

| Destination | Can an app post? | Before strangers can use our app | Channel schedules for us? | Numbers we can read |
|---|---|---|---|---|
| LinkedIn profile | Yes: text, photos, video, documents, polls, links | A reviewed product, open only to registered businesses | No | Impressions, reach, reactions, comments, reshares, with that same product |
| LinkedIn Page | Yes, the same kinds, by a person who is an admin of the Page | The same review | No | Impressions, clicks, reactions, comments, shares, followers |
| Facebook Page | Yes: text, links, photos, videos, Reels, Stories | App Review per permission, plus Business Verification | Yes, 10 minutes to about 30 days ahead | Views, clicks, reactions, video watch time |
| Facebook profile | **No.** The interface refuses every write | Nothing to apply for | No | None |
| Instagram | Yes, professional accounts only: photos, carousels, Reels, Stories | The same Meta review | No | Views, reach, likes, comments, saves, shares |
| Threads | Yes: text, photos, videos, carousels, reply chains, polls | Its own Meta review | No | Views, likes, replies, reposts, quotes, shares |
| YouTube | Yes: videos and Shorts | Google's consent-screen check, then an audit to lift the daily cap | Yes, on a private video | Views, likes, comments now; watch time and shares 2 to 3 days late |
| TikTok | Yes: videos and photo carousels, or a draft in the person's inbox | App review, then a separate posting audit | No | Views, likes, comments, shares, public posts only |
| Reddit | **Closing.** New access stopped on 31 October 2026; existing access ends by March 2027 | A signed contract for any commercial use | No | Karma only; views are not offered |

## At a glance

- **Every channel that takes posts needs an approval before a stranger can
  connect.** Until then only accounts we add by hand work.
- **Two destinations are not buildable.** No app can post to a Facebook
  profile, and Reddit is closing its doors to outside apps. The composer says
  so instead of offering them.
- **Only two channels schedule for us**, so Duct's own clock does it for all.
- **Three limits are ours, not the customer's**, and every customer shares
  them: YouTube uploads, TikTok's active posters, and LinkedIn's daily calls.
- **The documentation contradicts itself in places.** Where a channel will
  tell us a limit at run time, Duct asks instead of trusting a page.

## Approvals set the order, and they run in parallel

| Channel | What it asks for | Its own stated time | Without it |
|---|---|---|---|
| Meta: Pages, Instagram | Review per permission, a verified business, a yearly data check | Not stated | Only people with a role on our app |
| Threads | Review per permission, and a verified business for notifications | Not stated | Only testers we add |
| YouTube | Consent-screen check with a demo video and a verified domain | Up to 10 days, weeks for some permissions | A warning screen and 100 users, for the project's whole life |
| YouTube, more uploads | A compliance audit | Not stated | 100 uploads a day across every customer |
| TikTok | App review, with a demo recorded in its sandbox | Several days to two weeks | No access at all |
| TikTok, public posts | A posting audit | Not stated | 5 posters a day, private accounts, posts visible only to the poster |
| LinkedIn | A registered business, a business email, a Page admin to vouch for the app, then a screen recording per use | Not stated | A first tier of 500 calls a day across every customer |
| Reddit | A contract with Reddit | Not stated | Nothing is permitted |

> **Gotcha:** TikTok lists "a utility tool to help upload contents to the
> account(s) you or your team manages" as a use it will not approve. The
> review has to show Duct as a product for creators, not an internal tool.

## What a post may hold

| Channel | Words | Media | Posts a day, per account |
|---|---|---|---|
| Facebook Page | Not documented | Photos up to 10 MB; Reels 3 to 90 seconds, upright | 30 Reels; no stated cap on other posts |
| Instagram | 2,200, with 30 hashtags | JPEG up to 8 MB; Reels 3 seconds to 15 minutes, 300 MB; up to 20 in a carousel | 50 or 100: the pages disagree |
| Threads | 500 | JPEG or PNG up to 8 MB; video up to 5 minutes, 1 GB; up to 20 in a carousel | 250, and 1,000 replies |
| YouTube | Title 100, description 5,000, tags 500 in total | One video; upright and under 3 minutes becomes a Short | Set by YouTube per channel, number not published |
| TikTok | 2,200 on a video; title 90 and description 4,000 on photos | Video up to 4 GB and 10 minutes; up to 35 photos, JPEG or WebP | About 15, counting every app the person uses |
| LinkedIn | 3,000 | 2 to 20 photos; video 3 seconds to 30 minutes; documents up to 100 MB and 300 pages | A cap exists, number not published |

## How long a sign-in lasts

| Channel | It lasts | What ends it early |
|---|---|---|
| Facebook Page | No end date, once set up properly | A password change, losing the role on the Page, 90 days without use |
| Instagram, own login | 60 days, renewable before it runs out | Not renewing in time; switching the account to personal |
| Threads | 60 days, renewable | The same; private profiles must agree again every 90 days |
| YouTube | Until revoked | Six months unused; the 101st sign-in to the same Google account silently ends the oldest |
| TikTok | 180 days, and each renewal replaces the last key | Using an old key once strands the account |
| LinkedIn | 60 days, renewable for one year from the first sign-in, then the person signs in again | Asking for one more permission ends every earlier sign-in; a Page admin losing the role |

Duct renews ahead of time and shows "Expires in 6 days" on the connection
before a post is ever at risk.

## What a channel makes the screen show

Some channels review the screen, not only the code. The approval card has to
carry these, with nothing chosen in advance.

| Channel | The person must choose or see |
|---|---|
| TikTok | Who can see the post, with no default. Comments, duets and stitches, all off until ticked. Their TikTok name. A commercial-content switch. The line "By posting, you agree to TikTok's Music Usage Confirmation". A preview |
| YouTube | A title, a description, and public, unlisted or private. Links to YouTube's terms and Google's privacy policy |
| Instagram, Facebook, Threads | Nothing extra, beyond consent before posting on someone's behalf |
| LinkedIn | Nothing extra. Its terms forbid one person's profile managing several customers |

This is why the agent proposes and a person approves: on TikTok a choice made
for the person is a reason to refuse our app.

## Numbers differ in kind, age and lifespan

| Channel | How fresh | Kept for | Worth knowing |
|---|---|---|---|
| Facebook Page | About a day | 2 years | "Impressions" were retired in 2025 and 2026 in favour of "views" |
| Instagram | Up to 48 hours | Posts 2 years, account 90 days | Story numbers vanish after 24 hours |
| Threads | Not stated | Not stated | No numbers before June 2024 |
| YouTube | Counts are live; watch time 48 to 72 hours | Not stated | The meaning of a "view" changed three times in 20 months |
| TikTok | Not stated | Not stated | Four counts only; no reach or watch time through this route |
| LinkedIn | Followers 2 days late; the rest not stated | Page numbers 12 months | A post with no activity is missing, not zero. Likes can be negative |

> **Rule:** YouTube's terms forbid adding its numbers to another channel's,
> deriving new ones from them, or keeping them past 30 days without a
> refresh. The store refreshes or deletes; it never blends.

## Reddit is closing, and the replacement rules out scheduling

Reddit stopped taking new requests for outside access on 31 October 2026.
Removal starts on 12 January 2027 and finishes in March 2027. Apps are sent
to Reddit's own developer platform, where a post in a person's name needs a
manual press each time: "No automated actions".

Reddit's help pages refused to load, so these dates come from search
excerpts of its own pages. A scheduler we studied carries the same notice
today: "Reddit has blocked third-party apps from its API". Two sources, one
conclusion: do not build Reddit unless Reddit signs a contract.

## Where the documentation contradicts itself

| Question | One page says | Another says | What Duct does |
|---|---|---|---|
| Instagram posts a day | 100 | 50 | Asks Instagram for the account's limit before each post |
| Instagram carousel size | 20 | 10 | Allows 10 until a test post proves 20 |
| Facebook scheduling window | 30 days | 75 days | Uses its own clock, so the window never matters |
| TikTok sign-in length | 2 hours and 180 days | 24 hours and a year | Reads the length TikTok returns each time |
| LinkedIn video size | 500 MB | 5 GB | Allows 500 MB until a test proves more |

## Three things that changed this year

1. **YouTube stopped hiding uploads from unaudited apps** on 2 November 2026.
   A new app can publish public videos within its 100 a day.
2. **A YouTube upload stopped costing most of the daily allowance** on 1 June
   2026. Uploads now have their own count.
3. **TikTok began replacing the renewal key on every renewal.** Two workers
   renewing at once lock the account out, so one process renews, under a lock.

## Build order

| Step | Channel | Why here |
|---|---|---|
| 1 | Threads | The simplest full loop: one profile per sign-in, text first, numbers included, testers allowed before review. It proves the pattern |
| 2 | Instagram and Facebook Pages | The same family as Threads: same steps, same errors, same limits header. One Meta review covers both |
| 3 | LinkedIn profile and Page | One interface for both. The first tier works for a handful of early customers while the full review runs |
| 4 | YouTube | A different upload, and 100 uploads a day for everyone until the audit |
| 5 | TikTok | The strictest screen rules and two reviews. Last, because it shapes the approval card |
| Not built | Facebook profile | No app can post there |
| Not built | Reddit | Outside access ends by March 2027, and its replacement forbids scheduled posts |

Until a channel is approved, it goes through a scheduler the person brings,
behind the same port. Nobody waits for step 5 to post to TikTok.

Every review asks for a recording of the working feature, so the build order
is also the review order. Two things need no recording and start today:
verifying the business with Meta, and LinkedIn's first-tier request.

> **Gotcha:** a rejected LinkedIn request cannot be resubmitted. A rejected
> app has to be replaced by a new one, so that form is worth getting right.

## Sources

The sourced sheets, one row per fact with the page it came from:
[Meta](assets/channel-research/meta.md),
[YouTube and TikTok](assets/channel-research/youtube-tiktok.md),
[LinkedIn and Reddit](assets/channel-research/linkedin-reddit.md).
Each ends with what could not be confirmed.
