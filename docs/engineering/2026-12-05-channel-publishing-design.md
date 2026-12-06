# Publishing to social channels ourselves: one port, one small adapter each

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-05

Duct Cloud's promise is posting, scheduling and insights for less than a
scheduler charges. That only pays if Duct talks to each channel itself, and
channels change their rules several times a year. This is the pattern that
lets one channel change, break or be swapped without touching the rest.

![An approved post goes through one port to Duct's own publisher or a scheduler the person brings, and every failure comes back as one Problem](assets/channel-publishing-port.svg)

*Nothing above the port changes when a channel is added, breaks or is swapped.*

## At a glance

- **Duct becomes a third publisher behind the port it already has.** Content
  Studio, the approval card and the agent's tools do not change.
- **A channel is one small adapter plus its rules written as data.** The
  composer, the checks and the agent all read the same rules.
- **Every delivery keeps a ledger of its steps**, so a retry never posts twice.
- **Every failure is one Problem** with a cause and a next step
  ([error design](2026-12-05-channel-error-ux.md)).
- **Approvals, not code, set the pace.** Each channel reviews our app first,
  and two of the nine destinations asked for cannot be built at all
  ([what each channel allows](2026-12-05-channel-fact-sheets.md)).

## Three ways to do this, and the one to pick

| | Build channel adapters behind our port | Run an open-source scheduler beside Duct | Resell a hosted scheduler |
|---|---|---|---|
| Cost per connected account | About $0 | About $0, plus running it | $6, falling to $1 past 100 accounts |
| What we run | What we run today | Six more services | Nothing new |
| Who fixes a broken channel | Us, the same day | Whoever maintains it | The vendor |
| Our commercial licence | Stays possible | Blocked: the code is theirs | Stays possible |
| Margin on a $10 plan with 5 accounts | About $6 | About $6, less hosting | A loss at 100 customers, under $1 at 1,000 |

**Pick the first.** The port already exists, a scheduler stays available as
the fallback for any channel that is not approved yet, and a route per channel
means we never have to move everything at once.

## A sign-in is not a place to post

One sign-in often opens several places. A Facebook sign-in reaches every Page
the person manages and each Page's Instagram account. A Reddit sign-in reaches
any community.

| Thing | What it is | Example |
|---|---|---|
| App | Our registration with the channel, or a self-hoster's own | Duct's Meta app |
| Connection | One person's sign-in: the tokens, what they allowed, its health | Priya's Facebook sign-in |
| Destination | One place a post lands | The Page "Acme Coffee" |

Tokens live on the connection, once. A destination is what the composer
lists, and what the port already calls an account.

Keeping tokens in one place sets two rules:

- **One refresh at a time per connection.** Some channels hand out a new
  token on every refresh. If a post and a numbers sync refresh together, the
  slower one waits and uses what the faster one saved, so a healthy sign-in is
  never marked broken.
- **A destination is recognised by its handle when the app changes.** A
  channel gives each app its own id for the same account. When a channel moves
  from a scheduler to Duct's own app, the person signs in once more and Duct
  matches the destination by handle, so its schedule and history stay.

## A channel's rules are data, dated the day we read them

Each channel has one manifest: the kinds of post it takes, its limits, the
extra choices it needs (a YouTube title, a TikTok privacy level, a subreddit's
flair), what it reports, and the version of the channel's interface we use.

Three readers share it, so they cannot disagree:

1. **The composer** draws that channel's form from it.
2. **The checks** refuse a post that breaks it.
3. **The agent** gets it as the shape of its tool.

Each manifest carries the date its facts were last checked against the
channel's own documentation. A test fails when that date is over 90 days old.

> **Rule:** a new channel is a new manifest and a new adapter. If adding one
> needs a change above the port, the pattern is wrong, not the channel.

## A post is checked three times before it leaves

While writing, at approval, and again just before sending. The same check
runs each time, because the facts move in between: a sign-in expires, a
community changes its rules, a daily limit fills.

Only an approved post is sent, and approval covers the exact words and media.
Editing them afterwards asks again.

Some channels also say what the person must choose themselves. TikTok wants
the audience picked by hand, with nothing chosen in advance. The manifest
marks those fields, the approval card shows them empty, and the agent may not
fill them.

## Every delivery keeps a ledger

A post to four accounts is four deliveries. Each succeeds or fails by itself,
which is why "Published to 3 of 4" is a normal result.

Publishing a video is several steps on most channels: upload it, wait while
the channel processes it, then publish. Each step is written down with the
channel's own id for it before the next begins.

| What goes wrong | What the ledger makes possible |
|---|---|
| Duct restarts in the middle | It picks up at the step it reached |
| A step times out | It asks the channel whether the step happened before trying again |
| The channel is slow for hours | The delivery waits in "processing", it does not fail |
| Duct stops during the one step that cannot be undone | It finds the mark it left before that step, and looks for the post before doing anything else |
| The channel cannot say whether the post arrived | The delivery ends as "can't confirm". Duct asks the person to check, and never sends a second copy |
| The post is live but a later step fails | The delivery keeps its link and reports only the part that failed |

The mark matters most. Before the step that puts a post in front of people,
Duct writes down that it is about to take it. A delivery that stops right
there is then known to be in doubt. LinkedIn, for one, has no way to ask
whether a post arrived.

## Media links are fetched with care

A post's pictures and videos are links, and in the cloud Duct fetches links
that customers give it. Three guards apply to every fetch:

- **Public addresses only.** A link that points inside Duct's own network is
  refused.
- **A stalled transfer is dropped** after two minutes, and reported as a
  problem with that file.
- **A channel's error text is cut to a few thousand characters** before it is
  stored. Some channels answer with a whole web page.

## Duct's clock publishes, so the computer can be off

Duct holds a scheduled post and sends it at its time, using the clock that
already runs scheduled agent work. Big uploads start a few minutes early so
the post lands on time.

In the cloud this runs all day. On the desktop app it runs only while the app
is open, and the calendar says so. Uptime is part of what Duct Cloud sells.

A post over a channel's limit is held until there is room, never refused.
Some limits belong to Duct and are shared by every customer, such as
YouTube's 100 uploads a day. Each customer gets a fair share of those, so one
busy account cannot use up everyone's day.

## A number a channel does not report is blank, never zero

Duct reads numbers in the background into its own store: often for a new
post, daily for an older one, then it stops. Screens read the store, so
opening a report never spends a channel's allowance.

Channels count differently. A TikTok view is not a LinkedIn impression. Each
number keeps its channel's name and a one-line meaning, and Duct never adds
unlike numbers together. YouTube's terms forbid it outright, and ask that its
numbers be refreshed or deleted within 30 days.

Each number also says how it adds up over time:

| How it adds up | Example | A week shows |
|---|---|---|
| Sum | Likes, views | The seven days added together |
| Average | Watch time per view, a rate | The average of the days |
| Latest | Followers | The last day's value |

Without this, a week of followers becomes seven days added together.

## What keeps it standing when a channel changes

| What changes | The guard |
|---|---|
| A channel retires a version | Versions are pinned in the manifest; a weekly check fails 60 days before a retirement |
| A channel changes behaviour silently | A daily test post to our own accounts on each channel, read back |
| A channel shuts third parties out | A switch pauses that channel: its posts are held and the composer says why |
| A new kind of failure appears | It lands in `unknown`, is counted, and becomes a row in the mapping table |
| One channel is down | Deliveries are independent, so the others go out |
| An approval is late | That channel goes through a scheduler until ours is approved |

## Build the pattern and one channel first

1. **The pattern with Threads**, end to end: connect, post, schedule, read
   numbers, every failure a Problem. Threads is the simplest full loop.
2. **Instagram and Facebook Pages**, which share Threads' steps and errors.
3. **LinkedIn, then YouTube, then TikTok**, each a manifest and an adapter.

Every review wants a recording of the working feature, so this is also the
order the reviews are filed in. The reviews, the limits and the reasons are
in the [fact sheets](2026-12-05-channel-fact-sheets.md).

Until a channel is approved it goes through a scheduler behind the same port,
so no channel waits for its turn. When its approval lands, each person signs
in once more, because the account's id is different for every app.

## What this does not do

- No Facebook profiles: no app can post to one.
- No Reddit: outside access ends by March 2027.
- No inbox, comment replies or direct messages.
- No ads. Duct reads ads; it does not run them here.
- No posting without a person's approval.
- No copied code. Other schedulers were read for their ideas, not their code.

One port, one small adapter per channel, one Problem for every failure.
