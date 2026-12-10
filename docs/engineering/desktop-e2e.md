# Testing the desktop window

**Author:** Shirish Kadam · **Updated:** 2026-12-10

A script opens the real Duct Dev window, clicks through it and checks what
happens. Use it after changing the shell, the composer or how a chat moves
between models: a browser test misses what only the desktop app does.

| Group | Asks | Models | Takes | Costs |
|---|---|---|---|---|
| **window** | Does the app open, keep a key, and send the dial with the message? | None, canned answers | 4 seconds | Nothing |
| **models** | Does a new model know what the last one was told? | Real ones, all three agents | 2 minutes | About $0.06, plus messages on your ChatGPT plan |

## At a glance

- **Run `window` often and `models` before you ship** a change to models or chat.
- **macOS only**, and Duct Dev must be closed first.
- **Your own data is left alone.** The run signs in as a guest, uses a throwaway
  database, and puts the window's stored state back at the end.
- **The test build can be driven by any program on your Mac.** It is never
  installed or shipped, and a release build refuses to compile it.

## Run it

1. Once: `npm --prefix desktop/e2e ci`
2. After a change in the shell: `npm --prefix desktop run build:e2e`
3. Start the web app: `make serve-app`. Leave port 8002 free; the run starts
   its own API from this checkout.
4. `npm --prefix desktop run e2e`, or `e2e:models` for the real models.

For a judgement call, such as whether an answer reasons well, put the
[QA agent](qa-agent.md) in the same window:
`SCENARIO=insights-fewer-visitors npm --prefix desktop run e2e:qa`.

A failed check saves a picture of the window in `desktop/e2e/shots/`.

To use your ChatGPT sign-in, build with your own certificate, or macOS asks for
the keychain password after every build:
`APPLE_SIGNING_IDENTITY="Apple Development" npm --prefix desktop run build:e2e`.
`AGENTS=insights` runs one agent (`content` and `audit` are the others), and
`KEEP=1` keeps the database to look at.

## Switch company as well as model

Both kinds of move are tested, because they break in different ways:

| Move | Example | What can break |
|---|---|---|
| To another company | ChatGPT to Gemini | One company's thinking and tool calls go into the other's request |
| To another model, same company | Gemini Flash to Flash-Lite | The chat is rebuilt and could forget |
| Same model, more thinking | ChatGPT, one step up | The setting could be ignored |

After each move three things must agree: the model the dial promised, the model
that was billed, and an answer only a reader of the first message could give.

**A skip is not a pass.** A company with no working key is skipped, and the skip
names it. Keys come from `backend/.env.local`.

## Why the driver is inside the app

macOS gives no way to drive the web view in somebody else's app, so the test
build carries a small server that does. It is
[WebdriverIO's own](https://webdriver.io/docs/desktop-testing/tauri/platform-support),
open source, and listens only on this Mac.

| Considered | Why not |
|---|---|
| Playwright in a browser | Not the engine the app runs in, and no keychain or ChatGPT sign-in |
| WebdriverIO's Tauri service | Needs a script in the web app and wider permissions than the shell gives a page |
| Playwright adapters for Tauri | Young, one maintainer, and a rewrite of Playwright rather than Playwright |
| CrabNebula's driver | Paid |

The `models` group earned its place on day one: the end of an answer sat unseen
for up to 15 seconds in this window, and no existing test had noticed.
