<p align="center">
  <img src="docs/assets/readme/banner.webp" alt="duct. Ask where your ad money goes. Get the answer, and the fix. A free, open-source app that reads your Google Ads, analytics and Stripe together. Nothing changes until you say yes." width="920">
</p>

<p align="center"><b>English</b> · <a href="README.es.md">Español</a> · <a href="README.zh-CN.md">简体中文</a></p>

<h3 align="center"><a href="https://getduct.ai/download">Download the app</a> for Mac, Windows or Linux · or <a href="#download-the-app-or-run-all-of-it-yourself">run it yourself</a></h3>

<p align="center">Free · No account, no credit card · About 10 minutes to connect your tools</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue?style=flat-square" alt="License: AGPL-3.0"></a>
  <a href="https://getduct.ai/download"><img src="https://img.shields.io/github/v/release/5hirish/duct?filter=desktop-v*&label=desktop&color=e05000&style=flat-square" alt="Latest desktop release"></a>
  <a href="https://getduct.ai/changelog/"><img src="https://img.shields.io/badge/shipped-most%20weeks-44cc11?style=flat-square" alt="Shipped most weeks"></a>
</p>

<p align="center">
  <img src="docs/assets/readme/canvas.gif" alt="You ask which ad is wasting money. Duct reads Google Ads and Stripe, writes the answer on the board, and waits for your yes." width="880">
  <br>
  <sub>You ask which ad is wasting money. Duct reads Google Ads and Stripe, writes the answer on the board, and waits for your yes.</sub>
</p>

## Think it through on a whiteboard, not in a wall of chat.

The canvas is a board you and Duct share, like a whiteboard with a coworker who
has every login. Everything it makes lands there as a card you can move, zoom
into and point at, so the answer hiding under your nose ends up where you can
see it.

- **Brainstorm.** Ask for next month's posts and each idea lands as a card, next to the numbers behind it.
- **Investigate.** Ask why sign-ups dropped and watch the report fill in, with the one chart that proves it.
- **Try a what-if.** Duct builds a small app on the board to compare two budgets with your real numbers.
- **Point at it.** Click any part of a report and say what looks wrong. Duct answers about that part.

## Then do more of what works. Even the video.

The demo video that has been on your list since spring: record your screen and
talk. Duct writes down what you said, strikes out the ums, the repeats and the
sentences you started twice, and lets you hear the edit before anything is made.

Then it adds what a plain recording is missing. Ask for a chart where you
mention a number, a close-up on the button you click, or B-roll in your brand's
look, and each lands on the timeline where you said it. Your own computer makes
the finished video, and your recording is never changed. Writing down what you
said and new visuals run on your own AI key; the cuts cost nothing.

<p align="center">
  <img src="docs/assets/readme/editor.gif" alt="The video editor: a transcript with the ums struck out, a visual placed where the money is mentioned, and the Make the video button" width="880">
  <br>
  <sub>Keep a struck phrase with one click, ask for a visual where you mention the money, hear the edit, and let your computer make the video.</sub>
</p>

## Nothing changes in your ads until you say yes.

<img src="docs/assets/readme/approve-card.webp" alt="A suggested change: pause the ad Booking app, saves about $610 a month. Reject or Approve and apply. After approval: applied by you, in your log, with Roll back." width="400" align="right">

Duct suggests a change, says what it saves, and waits. It cannot press Approve
itself: that button is yours alone, and a test keeps it that way.

Google connects read-only unless you choose to allow changes. Stripe is only
ever read. A paused ad resumes from your log with one click.

<br clear="right">

## Free. Use the ChatGPT plan you already pay for.

Sign in with your ChatGPT plan and there is no second AI bill. Or use your own
key from OpenAI, Anthropic or Google and pay them directly; Duct shows what each
answer cost.

| Before you install | Straight answer |
|---|---|
| **Can it change my ads on its own?** | No. Every change waits for your click. |
| **Where does my data go?** | Your AI key stays on your computer. Connections to your tools are stored encrypted. Run it yourself and nothing leaves your machine. |
| **What does it cost?** | Nothing from us. The AI is your ChatGPT plan or your own key. |
| **What if Duct goes away?** | The code is open source and runs on your own machine without us. |

## Connect Google Ads, Analytics and Stripe.

<img src="site/assets/icons/google-ads.svg" alt="" width="20" height="20"> Google Ads &nbsp;·&nbsp;
<img src="site/assets/icons/googleanalytics.svg" alt="" width="20" height="20"> Google Analytics &nbsp;·&nbsp;
<img src="site/assets/icons/googlesearchconsole.svg" alt="" width="20" height="20"> Search Console &nbsp;·&nbsp;
<img src="site/assets/icons/stripe.svg" alt="" width="20" height="20"> Stripe &nbsp;·&nbsp; + 10 more

No ads? Analytics, Search Console and Stripe are enough to start. What each one
reads and can change: [getduct.ai/integrations](https://getduct.ai/integrations/).

## Remembers your targets and what you already tried.

<img src="docs/assets/readme/memory-card.webp" alt="Duct's memory for Priya's booking app: a fact Duct learned waiting for Keep or Dismiss, and two targets she set, one of them changed from under $50 to under $40 on Nov 3" width="400" align="right">

Next month's answer starts from there, not from zero.

What Duct learns on its own waits for your Keep. When a target changes, the old
one stays in the history, so you can see what changed and when. You can fix or
wipe any of it.

<br clear="right">

## Download the app, or run all of it yourself.

Most people [download the app](https://getduct.ai/download) and connect their
tools in it. No account needed. Prefer everything on your own machine?

```bash
git clone https://github.com/5hirish/duct.git && cd duct
make setup
cp backend/.env.example backend/.env.local   # add one AI key
make serve-backend                            # then, in a second terminal:
make serve-app
```

Then open the app and connect Google Ads and Stripe there.
[CONTRIBUTING.md](CONTRIBUTING.md) has the full setup, and
[desktop/README.md](desktop/README.md) the self-host desktop build.

## Use Duct from ChatGPT, Claude or your coding agent.

Add one address to ChatGPT, Claude, Claude Code, Codex, Cursor or Gemini CLI,
and the AI you already use reads your tools through Duct: the totals Duct worked
out, what you decided last month, and a brief saved in Duct. It runs on your own
AI plan, and it can't approve or apply a change, publish or connect a tool.
Those stay yours.

| In | Add Duct |
|---|---|
| ChatGPT | Settings, turn on developer mode, then add a connector with `https://mcp.getduct.ai/mcp` and OAuth sign-in |
| Claude Code | `claude mcp add --transport http --scope user duct https://mcp.getduct.ai/mcp` |
| Codex | `codex mcp add duct --url https://mcp.getduct.ai/mcp` |

<p align="center">
  <img src="docs/assets/readme/mcp-card.webp" alt="A coding agent writing a weekly brief through Duct: fetch_data returns $350 spent and 9 sign-ups, search_memory finds the $40 target, submit_brief saves it in Duct" width="740">
</p>

Sign in once in your browser and choose what it may do and on which projects.
Every agent, step by step: [getduct.ai/connect-agent](https://getduct.ai/connect-agent).
Want a launch check instead? Your coding agent can score your site out of 100
with the [Duct skills](https://getduct.ai/skills), no account needed.

## Built in the open, shipped most weeks.

Duct is built by [Shirish Kadam](https://github.com/5hirish). What changed this
week is in the [changelog](https://getduct.ai/changelog/). Python and FastAPI on
the server, Next.js in the browser, a Tauri shell on the desktop, one
repository: [docs/architecture.html](docs/architecture.html) is the map.

[Contributing](CONTRIBUTING.md) ·
[Not a coder?](CONTRIBUTOR-PLAYBOOK.md) ·
[Contributors](CONTRIBUTORS.md) ·
[Discussions](https://github.com/5hirish/duct/discussions) ·
[Issues](https://github.com/5hirish/duct/issues) ·
[Security](SECURITY.md)

**Licence:** GNU AGPL-3.0 ([LICENSE](LICENSE)), so use it, change it and run
it, commercially too; if you run a changed version as a service for others,
publish your changes. Desktop releases up to v0.8.1 and the `getduct` CLI up to
0.1.1 stay MIT. [NOTICE](NOTICE) lists what the licence does not cover.

## Why “Duct”?

The name is Latin. *Ductus*: a leading, the word inside *aquaeductus*. Rome's
aqueducts never made a drop of water. They carried it, on gravity alone, from
where it was to where people lived. Your data already exists. Duct is the
channel.

<p align="center">
  <img src="app/public/art/mosaic/otium.webp" alt="A Roman mosaic: water running full through a channel, a pigeon asleep on the rim, the inscription OTIVM" width="300">
  <br>
  <sub><em>OTIVM.</em> Leisure. The pigeon is asleep. You have reached the end of the README, so you may be too.</sub>
</p>
