# Changelog

Notable changes to Duct. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The version numbers here are the **desktop shell's** (`desktop/src-tauri/tauri.conf.json`),
which is what the updater and the GitHub releases are cut against. The backend
and app deploy continuously from `main` and are not versioned separately.

So `[Unreleased]` means *not in a desktop release yet*, not *not shipped*: a
backend or app entry can sit here while users have been running it in production
for weeks. `site/changelog/` is the user-facing record and dates each entry by
when it shipped, which is why the two can disagree about timing without either
being wrong.

`.github/scripts/release-notes.mjs` reads the section matching the version being
released and puts it at the top of the GitHub release, so an entry written here
is the entry users see. **Write the section in the pull request that bumps the
version**, not after: `desktop-release.yml` runs
`python3 scripts/check_changelog_sync.py --version X.Y.Z` before any platform
builds and refuses a version with no section, because 0.5.0 and 0.7.0 were both
published without one. The same script, with no arguments, holds
`site/changelog/` to the newest section here and runs in `make check-site`.

## [Unreleased]

### Added

- **Your captions go to YouTube with the video.** Publish from Editor Studio
  and the caption file goes up too, so viewers can switch captions on and read
  the names the way you spell them. Say which language you speak in once; Duct
  remembers it. The Publish tab also names the caption file saved beside the
  video, for the platforms you upload to by hand.
- **Your canvas looks the same on every computer.** Where you put each frame is
  kept with the conversation, so opening it on another device shows the board
  as you arranged it. Zoom stays with each screen.
- **Edit a document where you read it.** Click into a brief and type. There is
  no edit mode and no Save button: it saves itself, and every earlier version
  stays under its title. Pick some words to comment on them, and Duct makes the
  change. From Documents, Ask Duct opens a chat with the document beside it.
- **The canvas opens on something to do.** Say what you are trying to fix, or
  start from a report, a carousel, an app, a page or a video. Your last
  canvases are below, each as a small picture of what is on it.
- **An app asks before it uses a tool, when it needs it, and says why.** Allow
  or not, once per tool. Access on the app lists everything it can use, and
  turns any of it off.
- **From your free website check to your ads.** Under the score, one button
  connects Google Ads and brings you back, ready to ask which ad is wasting
  your money.
- **An invitation worth opening.** Whoever invited you is waiting on a mosaic
  bridge, your pigeon hops in, and the two shake wings when you join. One press with
  Google signs you in and puts you in the project; it used to take four.

### Changed

- **The canvas shows your work, not boxes round it.** Pictures, clips and
  pages stand on the desk as they are, with one line of title above and their
  tools only on the one you pick. Comments are one small card everywhere, and
  when something does not load, Duct says why and what to do.

### Fixed

- **A spelling fixed after a render asks for a new render.** Fixing a word in
  the transcript changed the caption in the player, while the finished video
  and the caption files beside it kept the old spelling and nothing offered a
  new render. Now a word the video shows brings Render back, and the old file
  is not published. A word inside a cut still asks for nothing.
- **Stop, then keep talking.** Stopping an answer used to break the chat: the
  next message said "That turn failed" until you reloaded. Stop now ends that
  answer and the chat carries on.
- **No more doubled answers when the provider hiccups.** When a model's reply
  broke off and Duct tried again, the first words stayed on screen and the
  whole answer followed them. The broken start is taken back now, and a
  dropped connection is tried again rather than failing the turn.
- **A file you attach stays one file.** A file whose text happened to contain
  Duct's own attachment markers could show up as two.
- **A mistyped AI key no longer looks connected.** Duct says the key was
  rejected and where to get another, and doesn't offer an audit that would
  fail on it.
- **The website check agrees with itself.** A healthy site is no longer told
  Google can't quite read it, and the full audit says how many pages it reads.
- **Sign in to keep your work says so.** Someone who started without an
  account is met by the project they would keep, not by "Start with your
  website" again.
- **An invitation's address stays between you and Duct.** Google Analytics no
  longer sees the address of an invitation, a shared audit or the website you
  check.
- **A question asked on Home gets the same Duct as the canvas.** Ask on Home
  and the canvas opens already working on it: a quick question is answered in
  chat, and a job that needs a board gets one. Asking the same thing again
  starts a fresh answer instead of reopening the old one. The ads question
  under your free website check opens there too.

## [0.13.1] — 2027-01-01

### Changed

- **A placed word knows where its sound ends** (#966). A word Duct placed on
  this Mac ends up to a quarter of a second into the pause after it. Its last
  sound is now saved with it, and a cut at the Heavy level, where pauses are
  tightened, can place its join by that. On the two test recordings tried the
  cut came out the same with it and without: it can only matter where a word
  is timed late or two words run together. Recordings transcribed from this
  version on have it; nothing changes for the others.
- **The offer of cleaner cuts is seen.** On a Mac set up before 0.13.0, a
  recording you chose was transcribed at once, before its card could offer
  the second download. The first one you open now waits at its card, once;
  after that recordings start by themselves as they did.

## [0.13.0] — 2026-12-31

Editor Studio finds where each word really starts and stops, on your own Mac,
so a cut lands between two words and not on one.

### Added

- **Cleaner cuts** (#966). After a recording's words are written down, Duct
  listens to it once more with those words in hand and puts each one on its
  real start and end. A cut that used to clip a syllable, or keep the tail of
  a word you removed, now falls in the quiet between words. Only the times
  change: no word is added, removed, reordered or respelled. It works on any
  transcript, made on your Mac or by an online model, and nothing of the
  recording leaves the computer.
- **It comes with "Set up this Mac".** One press now brings both downloads,
  about 1 GB in all, with one progress bar. If you set your Mac up before, the
  card beside a recording and the card on Your AI offer the rest as one more
  download of 378 MB. Your cuts work either way.
- The wait before a cut list gains one step, "Finding each word’s start and
  end": about a minute for a 25-minute recording on a recent Mac.

### Changed

- **English only for now.** The model that places words was taught English.
  In another language Duct can tell it only half recognised the voice, and
  leaves every word where its transcript had it, so cuts work as they did.
- Removing the transcript model from a Mac removes the second download with
  it: they arrive as one set-up and leave as one.
- Apple silicon Macs on macOS 13.4 or later, like transcripts on the Mac.
  Everywhere else Editor Studio works as before.

## [0.12.3] — 2026-12-29

Editor Studio draws your words on the finished video, so it can be watched
with the sound off.

### Added

- **Captions on the video** (#965). Editor Studio draws the words you kept on
  the finished video, white on a dark band, two lines at most, spelled the way
  you corrected them. The player shows them before anything is rendered, and
  one switch under the cuts turns them off. Nothing is uploaded to make them
  and there is no watermark.
- **A caption file with every video you render** (#965). Editor Studio writes
  what you said beside the finished video, as `.srt` and `.vtt`: only the
  words you kept, timed to the cut, in lines made to be read. Upload it with
  the video and the captions carry your spelling of every name. This was in
  0.12.2 already, without a line here.
- **A flag you pressed while recording now does something** (#968). In Editor
  Studio, press a flag in the words to start a chapter there, or to cut
  everything back to the flag before it. Chapters can be renamed and removed,
  and Duct is told where you flagged when it proposes cuts. This was in 0.12.2
  already, without a line here.

### Changed

- **Captions are drawn in Latin, Greek and Cyrillic letters for now** (#991).
  A recording with a word in another script (Japanese, Hindi, Arabic) gets its
  caption file and no words on the video, because the font would draw empty
  boxes. An emoji is left out and the rest is drawn.
- The ffmpeg inside Duct now carries four libraries that draw text (libass,
  FreeType, FriBidi, HarfBuzz). On a Mac each program is about 2.4 MB larger.

### Security

- The four libraries are pinned to sources that were checked against their
  own projects' signatures, and FriBidi is built from its signed tag: its
  release archive carried tables from an older Unicode. A caption's file and
  font are kept out of the folder you attach, in a folder only you can write
  to, for the length of one render.

## [0.12.2] — 2026-12-28

Setting a Mac up to make transcripts no longer takes you away from your
recording, and "the recording stays on this computer" now holds everywhere
Duct can read one.

### Changed

- **Set up this Mac from your recording** (#935). The card beside a recording,
  and the New video dialog, start the download themselves and show it running:
  how much has arrived, how long is left, and Stop. When it ends the card says
  so and its button starts the cut. The button is called Set up this Mac
  everywhere; it was Turn on.
- **A download says why it stopped.** A lost connection says so. Files the
  host will not serve say your connection is fine. A brief drop is tried again
  without you.
- **The card says what a cut still needs.** With transcripts made on this Mac
  and no plan or key, it says before you press that marking the cuts needs an
  AI that reads the words.

### Fixed

- **A recording stays on your computer in chat too.** With transcripts made on
  this Mac, asking Duct's chat about a recording that has no transcript no
  longer sends its sound to an online key. Transcribe it in Editor Studio
  first, then ask.
- **"Busy" is not a reason to go online.** With "let a key finish it" switched
  on, a second recording waits its turn for the model. When a key does finish
  a transcript, the card tells you, and nothing says the audio stays while
  that switch is on.
- **Pauses show in transcripts made on this Mac.** A word used to end where
  the next one began, so a habit word was never cut and a word could appear
  twice at a seam.
- **A Mac you set up is never skipped without a word.** Setting it up is
  choosing it: until its model is ready a recording waits, and is not sent to
  a key you happen to have. The same holds after an update that needs the
  model again.
- Your AI's rows, its cards and the editor now read one rule for where a
  transcript is made, so they cannot disagree.
- Removing the model says what happens next correctly when Duct could not
  check your keys.

### Security

- A model file already on the disk is checked against its hash before it is
  used, and a folder you attach can no longer reach Duct's own data folder.

## [0.12.1] — 2026-12-28

On a Mac, the recording bar's More menu can now switch the camera and the
computer's sound off and on while you record, and the bar tells you when you
talk into a muted mic.

### Added

- **Switch the camera off and on while recording** (#948). Off lets the camera
  go, so its light goes out and nothing of it is kept. The finished video and
  the editor's previews show no camera for that stretch. Switched back on, a
  camera takes a second or two to wake.
- **Switch the computer's sound off and on while recording** (#947), for a
  take that records it. The stretch it is off for has no sound in any file.
  This was in 0.12.0 already, without a line here.
- **The bar says so when you talk into a muted mic** (#946). It listens to how
  loud the mic is and keeps nothing; macOS goes on showing the mic in use
  while a take is muted. This was in 0.12.0 already, without a line here.

## [0.12.0] — 2026-12-25

Your Mac can now make transcripts itself: free, and the recording stays on it.
Settings has a new screen, Your AI, that shows what you have, what Duct can do
with it, and every model you could use, with what each one costs.

### Added

- **Transcripts made on this computer** (#935). On a Mac with Apple silicon
  and macOS 13.4 or later, Duct can download a speech model once (0.66 GB) and
  turn a recording's voice into words right there. It costs nothing, and the
  recording never leaves your computer. A download that stops goes on from
  where it was. Editor Studio uses it as soon as it is ready, so cutting a
  video no longer needs a key.
- **Your AI** (#936) replaces Models & providers. One card for each thing you
  have (a plan, this computer, a key), then the five things Duct does, each
  saying where it runs or the one step that sets it up.
- **Every model, with its facts.** Open Transcripts, Pictures or Video to see
  each model you could use: picture sizes, reference pictures, and the maker's
  own price where there is one. Search them, or put the cheapest first.
- **Open models are marked.** A model whose files are public carries a bird
  and is listed first.
- **A first visit explains itself.** With nothing set up yet, Your AI says what
  it is for and offers the ways in.

### Changed

- A model its maker has retired stays in the list, marked Retired, until it
  stops working.

## [0.11.0] — 2026-12-13

Press Play and hear the finished video before Duct has made it: keep a phrase
or cut a word and the player plays the change straight away. The canvas is now
a board you arrange, where the agent's reports, apps and files land, and it can
cut and reshape your own videos.

### Added

- **Hear the edit before it is made** (#604). The player in Editor Studio
  plays your cuts as the finished video will have them, with your camera in
  its corner. Switch a cut off and you hear it come back, with nothing applied
  and nothing rendered. Original plays your recording from the same moment, so
  you can compare. Zooms and captions are not part of it yet.
- **The new length as you edit.** The page says how long the video will be
  after every click, pauses included, and when each chapter starts.
- **Add one recording, from anywhere** (#599). Choose a file, or on a Mac drop
  it on the page. Duct works on a copy in your project's own folder: your file
  stays as it is, and Duct never sees the rest of the folder it came from.
- **What it will cost, before you start.** Duct shows about what transcribing
  and proposing cuts will come to on your own key, from the recording's length.
- **Recordings made in Duct say so** in the list.
- **The canvas is a board you pan, zoom and arrange** (#794). Every report,
  app, picture and file the agent makes lands on it as a frame, packed so
  nothing overlaps, and a report fills in on the board while it is written.
- **Reports answer the question in a few lines** (#791). The agent shapes a
  page to what you asked: a verdict of 12 words, the one picture that proves
  it and what to do. A page that runs long, repeats a figure or puts words
  where you cannot read them goes back to the agent to fix before you see it.
- **The agent builds small apps on your canvas** (#795). Explore your data,
  compare options or try what-ifs in an app that keeps its own state and
  data, reads your connected sources, and proposes changes you approve on
  Home. It runs in a sandbox and reaches only what it declared.
- **Files show as themselves on the canvas.** A CSV as a table, a PDF you can
  page through, images, video and audio.
- **The agent edits your own videos** (#799). On the canvas it trims, joins,
  turns vertical, speeds up, or lays music or a picture over a recording you
  already have, on your computer and at no cost, and says when a job needs a
  generated shot instead. It never writes over a file.

### Changed

- **Duct's orange is a shade darker**, so orange words stay readable on
  tinted backgrounds.
- **A quick question from your own agent gets a quick answer** (#777). Ask
  Claude or Codex, connected to Duct, for one number and it reads that source
  and answers, instead of running the weekly brief. A brief says what it found
  before it is saved.

### Fixed

- **No more gap at each cut while you listen.** The player paused for over half
  a second at every cut and lost the first words after it.
- **Phone clips filmed upright, videos with no sound and a picture laid over
  a video** all render right, in Editor Studio too.

## [0.10.1] — 2026-12-11

Fixes finished videos that went silent part way.

### Fixed

- **A finished video keeps its sound to the end** (#599). In 0.10.0, some cuts
  came out with the sound of their first piece only and then silence, with no
  warning. If you made a video with 0.10.0, play it through. If it goes quiet,
  update, open it in Editor Studio and press Render again on the Publish tab.
  Your recording and your cuts are not affected.
- **Duct never hands over a video that has lost its sound.** It checks the
  sound is as long as the picture, and says the render failed if it is not.

## [0.10.0] — 2026-12-10

Duct records your screen and turns the recording into a finished video. Press
Record, talk, press Stop. Duct reads what you said and marks what to cut and
why, and your own computer makes the video once you approve. Chats answer a
quick question quickly, Home says what needs you, and you can point at any
part of a report to have it fixed.

There is no 0.9.0: what it would have held is here.

### Added

- **Duct asks before it touches a file it did not make** (#603). In a folder
  attached to a chat, editing a file Duct did not make, or moving any file to
  the system Trash, waits for your yes on the approval card MCP writes
  already use. Nothing is ever deleted for good. The desktop app checks that
  an edit's text matches before it asks, so nobody approves an edit that
  could not apply.
- **PDFs, Word documents, decks and spreadsheets in a folder read as text**
  (#603). The desktop app hands over the file's bytes, up to 10 MB, and the
  readers onboarding already uses turn them into text in memory; nothing is
  stored.
- **Record your screen in the desktop app** (#701). On a Mac with macOS 15 or
  later, pick a screen, a window or an app. Duct counts down from three and
  records it with your computer's sound. Stop from the small bar on top, or
  with ⌘⇧2. Recordings go into a folder for the project, in your Movies. On
  Windows, Linux or an older Mac, keep using any recorder and add its folder.
- **Your voice and your camera are files of their own.** Turn on the
  microphone or the camera and each is saved beside the video. When you edit
  the recording, all of it is cut together: Duct reads your voice, and your
  camera sits in a corner.
- **Editor Studio: cut a recording by reading it** (#599). Choose how hard to
  cut: light, medium or heavy. Duct writes down what you said and strikes
  through the fillers, retakes, false starts, habit words, stumbles and early
  sign-offs it would remove, each with its kind. Click a phrase to keep it,
  any word to cut it, or switch a whole kind off. Nothing is cut until you
  press Apply, and your recording is never changed. It works best on
  recordings in English.
- **Any key that can listen will do.** The transcript runs on your Google
  Gemini, OpenRouter or xAI key, whether it is on this computer or saved to
  your account, and the cuts on any model you have. Claude and ChatGPT cannot
  time each word, so they do not transcribe.
- **Correct a word Duct misheard.** Click it and choose Fix spelling, in one
  place or everywhere you said it. The title, description and chapters follow,
  and nothing has to be rendered again.
- **Your computer makes the video.** The finished file is saved beside the
  recording, with its sound evened out. The video never goes to Duct. To
  transcribe, its audio goes through Duct to the speech model on your own key
  and is not kept, and the words go to the model you picked.
- **The editor comes with Duct.** Everything it needs is inside the app, so
  there is nothing else to install. That makes the download several times
  bigger than 0.8.1's. On a Mac, the editor needs macOS 13.
- **Watch a recording in Editor Studio** (#701). On a Mac, the video's page
  plays it: seek, mute, change the speed, fill the screen. Once cuts are
  proposed each kind has its own colour on the bar, and "Skip the cuts" plays
  the recording without them. Click a time in the transcript to play from
  there.
- **The title, description, chapters and tags come with it.** Duct writes
  three titles, a description and tags from what is still said after the cuts,
  each with a copy button. Chapters are checked against what YouTube accepts.
- **Publish to YouTube from Editor Studio.** With Zernio connected, the
  finished video goes from your computer to the scheduler and on to your
  channel. It starts as Private until you choose otherwise, and Duct asks
  before it sends the first file from a folder.
- **A new recording is offered when it lands.** Record with any app into a
  folder Duct watches, and Editor Studio shows the new take the next time you
  open it, with "Edit it" one click away.
- **Duct can note where you click, and never what you type.** It is off until
  you allow it in System Settings. For now the clicks are only saved beside
  the recording.
- **Comment on any part of a report.** Press Comment, click the part you mean
  and say what is wrong. Duct answers there, about the data in that part.
- **A report for the question you asked.** When none of the built-in reports
  answers it, Duct builds one in the chat. "Refresh weekly" runs the same
  report again with new numbers.
- **Attach a folder in Content Studio.** In the desktop app Duct reads the
  notes in a folder you attach, and brings a picture or an MP4 from it into the
  post. Where a photo was taken is removed before it is saved.
- **The SEO audit uses the tools you connected.** An SEO or analytics tool
  connected to Duct now reaches an in-depth audit, as it already did insights.
- **Three new free calculators on the site.** A break-even ROAS calculator
  says the ROAS where your ads stop losing money; a Google Ads budget
  calculator works back from the customers you want to a daily budget; a
  Facebook ads cost calculator carries your CPM and click rate to what one
  customer costs. Each answers in a sentence first, then the numbers.

### Fixed

- **The model and the effort you pick answer your next message**, in every
  chat. They used to wait for a new session, and with one key that was not
  Google's, Heavy, Standard and Light all ran the same model. The picker now
  names the model it runs on.
- **A small change to a post is a small job.** "Shorter hook on slide 3" is one
  edit, without a plan, research or a new review first.
- **Duct hears the buttons on a changes card.** Apply a change and it carries
  on from there by itself; reject one and it knows when you next write. Before,
  it found out only from your next message, so you had to type "applied".
- **Connecting Tag Manager asks for the permission a publish needs.** Tag
  Manager publishes a saved version, and saving a draft as a version takes its
  own permission, which Duct never asked for. Connecting now asks for it too.
  If you connected Tag Manager before, reconnect it once before publishing
  from Duct; staging a tag and rolling a publish back need nothing new.
- **An answer shows its last words at once.** In the desktop app and Safari
  the end of an answer could stay hidden for up to 15 seconds.
- **Clients under a Google Ads manager account can be picked.** Duct used to
  list only the manager, which Google refuses to report on.
- **A change that cannot be applied is never put in front of you.** Duct fixes
  the proposal first, and fills in the account this project already uses.
- **Disconnecting your last Google tool also removes Duct from your Google
  account.** Before, Google went on listing Duct with every permission.

### Changed

- **Duct for Mac now needs macOS 13 or later** (#701). It was macOS 12. The
  recorder is built on a part of macOS that starts at 13, and the app carries
  it on every Mac. If your Mac is on macOS 12, stay on the version you have.
- **A quick question gets a quick answer.** Ask for one figure and Duct pulls
  it and says which dates and source it came from, without writing a brief
  first. A new chat thinks at Balanced unless you chose another setting.
- **Home is three lists**: what needs you, what is up next, and what is done.
- **A change to approve shows before and after.** The review screen leads with
  what will change, says why Duct suggests it, and lets you untick any part.
- **The work behind an answer folds to one line** once the answer is there,
  and opens again when you click it.
- **The chat has no header any more.** The bar above it named the page, the
  mode and a state that nearly always read "Ready". Now the chat says what is
  happening only while something is: working, reconnecting, or waiting for you.
- **Duct is now licensed under the GNU AGPL-3.0** (#693). It stays open
  source: use it, change it and run it, commercially too. What is new is that
  anyone who runs a changed Duct as a service for others publishes their
  changes under the same licence. Every release so far, up to desktop 0.8.1
  and the `getduct` CLI 0.1.1, stays MIT for good.
  Contributions now come with a grant that lets the maintainer relicense
  them, described in `CONTRIBUTING.md`.
- **The privacy policy and the connect dialog say exactly what each Google
  permission is used for.** The policy now names the short list of reversible
  changes a project owner can let apply without a click, and no longer
  describes a Tag Manager audit Duct does not run. The Analytics permission
  note lists audiences and Google Ads links beside key events.
- **Your answer comes before anything is asked of you.** After "Check my
  site", Duct shows your link the way Google shows it, the three things to
  fix first and how the other checks went. No account and no AI key. The AI
  is asked for only if you want the full audit.
- **The AI step says what it gets you.** It is now "Find the searches you
  could win", with two ways to run it side by side: your ChatGPT plan in the
  desktop app, or an API key right there in the browser. "Not now, keep my
  answer" takes you to your free score.
- **The first screen starts with your website.** Type your address and
  press "Check my site"; sign-in is a card under it, on the same screen, for
  anyone who already has an account. The page keeps the same two columns as
  the steps after it, so nothing but the right side changes when you press the
  button.
- **The free SEO check on the site asks for nothing.** Paste your address on
  getduct.ai/seo-audit and it goes straight to the free check, with no email
  and no account. The page now answers the question people search for, "why
  isn't my website showing up on Google?", with the four places Google gets
  stuck, each drawn as the search result you would see.
- **The emailed audit link is retired.** The free check on getduct.ai now
  runs in the app with no email, so the page a mailed link opened, the report
  it sent and its "have Duct do the fixes" offer are gone. A link from an old
  email no longer opens; paste the address on getduct.ai/seo-audit instead.

## [0.8.1] — 2026-12-06

Content Studio makes carousels and short video for where they are watched: one
set of slides goes to Instagram at 4:5 and to TikTok at 9:16, a clip can carry
its words on screen, and a TikTok video is judged on its first three seconds.
The SEO audit's report is one screen that says what to do next, every growth
report is drawn the same way on each run, and video on a Gemini key works
again.

### Added

- **The review checks whether readers got the point, not only whether they
  liked it.** Each persona says back what the post told them, in their own
  words, and the review grades it against what the post set out to say. A new
  draft most readers cannot say back goes back for one rewrite, with what
  they heard instead. The Review panel shows each reader's take-away and how
  many got the point.
- **A video that lost people in its first three seconds is re-cut, not
  dropped.** The plan lists each one with the openings its review wrote and
  never used, and gives it a day: the same video, opening another way. A
  topic whose opening never got viewers to second 3 has not been tested yet.
- **A TikTok search says whether strangers win on a topic**: how many small
  accounts (under 10,000 followers) passed 50,000 plays. The plan prefers
  topics where they do, and calls the rest a niche.
- **A TikTok video is judged on its first three seconds.** The share of
  viewers still watching at 3 seconds comes in from Zernio, or is typed in
  from TikTok's own analytics, and the plan reads it before any other number:
  which openings held people, 75% or more to repeat and under 60% to re-cut.
- **Carousels go to Instagram at 4:5 and to TikTok at 9:16, from one set of
  slides** (#657). A carousel post made from now on is drawn by Duct's
  carousel template: the same caption styles and kinds of slide as before,
  with no word smaller than 44 px and every word clear of what TikTok draws
  over a post. When the agent looks at a slide, it is drawn at both sizes;
  the preview switches between them; and publishing through Zernio sends
  Instagram the 4:5 slides and every other platform the 9:16, in one post.
  Posts made before keep the old engine, so nothing already sent looks
  different. Through PostBridge, every platform gets the 9:16 slides.
- **Short videos with their text on screen** (#657). A video post that has
  a hook now offers "Text on screen" above its clip: the hook stands over
  the first three seconds and the save line over the last, clear of where
  TikTok, Reels and Shorts draw their own buttons, so the video reads with
  the sound off. "Save with the words on it" records the clip with its
  text as one MP4, in the desktop app or Chrome, and makes it the take that
  publishes; the clip without text stays as a take to go back to. Saving
  takes as long as the clip.
- **Carousels in your brand's colors** (#657). In the Brand tab, under your
  two colors, "Use these colors on carousels" gives new carousel posts your
  primary color as the ground of text slides and your secondary behind pill
  captions, with headlines in a sans or a serif. The text color on each is
  worked out so it always reads, and the tab shows the slides as they will
  look. It is your version of Duct's carousel template: it keeps working
  when the template improves, and switching it off goes back to the
  template's own look.
- **The review sees a video's first two seconds.** It used to judge a clip's
  opening from its prompt and one cover frame. The app now takes six stills
  from the chosen take, at 0 to 2 seconds where most viewers decide, and the
  review judges the hook on them: something filling the frame at once and
  changing by the time a thumb moves. After making a clip, the writer looks
  too, and offers another take when the opening holds still.
- **The artifact format** (#630): the audit's report is the first thing built
  as an artifact, one self-contained folder (manifest, layout, data schema,
  its own blocks, tests and editing notes) that the app draws from a run of
  data. A run that does not match the artifact's schema is not shown. What
  the format is: `docs/engineering/artifact-format.md`.
- **Report runs are counted on the Usage page** (#645). Writing a growth
  report was the one model run that recorded nothing.

### Changed

- **A TikTok draft says what is left to do in the app.** TikTok drops every
  post setting from a draft, so a post saved as one used to arrive with no
  caption. Saving a draft now says to paste the caption, with a button that
  copies it, and to turn on the AI-generated label when a model made the clip.
  A generated video posted straight through Zernio now carries the label.
- **Banned words are caught in their other forms**: banning "unlock" also
  stops "unlocking", and "game-changer" stops "game-changers".
- **TikTok's channel guide says what a small account should expect**: a few
  hundred views is the usual result, one post proves nothing, and the claims
  repeated everywhere that nothing backs are named, so the plan never passes
  them on.
- **Video on a Gemini key works again, on Gemini Omni** (#492). Google shut
  every Veo model down on 22 October, so a Gemini key's clips had failed since.
  Clips now run on Gemini Omni 1.2 Flash: 3 to 15 seconds, with sound, priced
  from what Google reports for each clip. A saved Veo pick moves to Omni on its
  own.
- **Images on a Gemini key use Nano Banana 2.1** (#493), Google's current
  default, at $0.034 a 1K image. A saved pick of the deprecated model moves to
  it on its own.
- **Gemini 2.5 Flash leaves the model list.** Google already answers it with a
  newer model. A saved pick moves to Gemini 3.5 Flash-Lite, the same tier at
  the same price.
- **The SEO audit's report is one screen that says what to do next** (#630).
  It opens on the score with the nine areas named around it, one sentence on
  what is holding the site back, and five fixes in order; the first card says
  "Start here". "Fix it" on any card hands that one fix to the audit agent,
  and any change still waits for approval. Every finding, the longer plan and
  what already works are one press away at the bottom. It replaces a report
  about thirteen screens long that showed each problem three times, and it
  follows the theme. Audits already stored open the new way with no new run.
- **The Search growth report is drawn from a fixed layout** (#645). The agent
  now returns the numbers and the sentences, and the report's shape is the
  same on every run. A run that does not fit is sent back once with the exact
  errors; if it still does not fit it is not stored, and the report you had
  stays. The Change column is worked out by the app from the two periods'
  clicks, not written by the model. Reports written before this still open.
- **Every growth report is drawn the same way** (#646). Growth overview,
  Social posts and Product now work like Search growth: a fixed layout the
  agent fills with numbers and sentences, sent back once if it does not fit
  and never stored half-wrong. Where a report shows a change or a share (a
  platform's share of views, each funnel step against the first) the app
  works it out from the figures, not the model. Reports written before this
  still open, in the same layout; an old one whose numbers cannot be read
  shows its verdict and asks to be refreshed.

### Fixed

- **A self-hosted desktop build reads its connector notes.** The local
  backend was built without Duct's notes on how each source reports plausible
  but wrong numbers (attribution windows, sampling, double counting), so its
  agents read Google Ads, GA4, Search Console and the rest without them, and
  nothing said so. The hosted app always had them.
- A completion rate under 1%, the usual reading on TikTok, was read as a
  fraction (0.85% as 85%) when the plan ranked post types, so a video almost
  nobody finished could look like the best format.
- **Continue with ChatGPT finishes when the browser's request arrives in
  pieces.** The desktop app read the sign-in callback once and parsed whatever
  had landed. A request that came in more than one piece was dropped
  unanswered: the tab showed "connection reset" and the app kept waiting. It
  now waits for the whole request line, and answers every request it gets.

## [0.8.0] — 2026-12-01

Attach a folder to any chat in the desktop app and Duct works in it: it reads
your exports, decks and recordings where they are and saves what it makes
beside them, without uploading them. The Toolbox now opens on what is yours,
Home on three reports of your site, and the SEO Audit on a free score.

### Added

- **Attach a folder to a chat.** The paperclip in the desktop app is a menu:
  Files, Folder (your system's own folder picker) and your recent folders, one
  click each. Duct reads and searches the files there with its own tools and
  saves what it makes into the folder. It cannot reach anything outside the
  folders you attach, it never deletes a file, and it only changes files it
  made itself. Nothing is uploaded: a file Duct reads goes to your own model
  with the question, as a chat message does.
- **Your folders in the Toolbox.** Every folder this computer has given Duct is
  a tile among your connected tools, with Revoke, which takes it from every
  chat at once. Add a folder from the Toolbox and it is one click away in every
  chat. A reopened chat keeps its folders; in a browser it shows which folders
  it worked in and asks you to open the desktop app.
- **A free SEO score first.** The SEO Audit page opens on one field: Check my
  site scores twelve checks on your homepage in about ten seconds, with no
  model connected. The full audit is offered under the score, by what the
  score could not see.
- **Home opens on three reports of your site.** Right after the site audit,
  Home shows the audit first, then two reports chosen by what you are
  growing, each naming the one tool it needs and building on your own model
  when you press Build it. A report not yet written is drawn in grey and
  marked Example. "Reconnect a source" now appears only to someone who had a
  source before (#619, #624).

### Changed

- **The Toolbox opens on what is yours.** Your connected tools come first, with
  a problem said in words on the card ("Sign-in expired"), then everything you
  can still add. The All / Connected / Not connected tabs and the Built by menu
  are gone: browsing, the pills are Folders, MCP and Needs attention, and the
  categories appear once you search.
- **Activity opens on what waits for your yes**, then the trail by day, each
  change on one line from proposed to applied.
- **Titles keep their width on a phone.** Rows and cards with a status or
  buttons beside the title put them above or below it at phone width instead
  of cutting the title short.

### Security

- **A page a model wrote sends nothing out.** Briefs, HTML artifacts, their
  thumbnails and the freehand audit report run under a content policy that
  blocks every request the page could make, and the app's header stops such a
  page navigating itself to another site. Checked in Chromium and WebKit on
  every pull request (#622, #627).

## [0.7.6] — 2026-11-29

Content Studio writes posts that open stronger and checks them before you
read them: a Review tab, an audience panel that ranks openings, slide undo and
a publish dialog that shows what goes out. Your own coding agent or chat app
can now run Duct through its MCP server, and a ChatGPT plan sign-in stays
signed in. 0.7.5 was bumped in-tree and never released; its changes are here.

### Added

- **Use Duct from your own agent.** Duct's MCP server grows from four project
  tools into a way to work in Duct from Claude Code, Codex, Cursor, Gemini
  CLI, Claude or ChatGPT on the plan you already pay for: read connected
  sources and Duct's totals, search and add to memory, write a brief, propose
  a change, draft a post. Access comes in two tiers with per-project grants,
  and an outside agent can never approve or apply a change, publish, connect
  a tool or touch credentials. Served at `mcp.getduct.ai` as well (#598).
- **Audience personas, and a panel that ranks openings.** Personas live on the
  Brand tab with real lines their audience said. The post review writes two
  other openings beside the post's own and each persona picks one, the reason
  to scroll past first, beside an "Anyone scrolling" baseline. The panel is
  scored against the brand's own measured posts, and its verdicts show only
  when that beat a coin (#588, #593).
- **A Review tab on every post.** A score ring, the fixes to make first, the
  opening votes and the persona grid. A review that never arrives stops
  waiting and offers Try again (#605).
- **Slide undo.** Every slide change keeps the state it replaced, so "undo
  that" in chat or the slide's history steps back (#605).

### Changed

- **Stronger first drafts.** The agent that writes a draft now gets the same
  opening and momentum rules the review judges it against, writes three
  openings on three mechanisms and revises once when its own check says so.
  Each channel's guide says where its opening lands (#605).
- **The publish dialog shows what goes out.** The cover, the caption,
  hashtags and slide count, with loading, sending and done states. A card's
  cover on the board is what the post publishes first (#605).
- **ChatGPT plan calls count as usage, never as spend.** Spent on the Usage
  tab is what your own keys were charged; calls served on a ChatGPT plan are
  counted beside it. A Free or Go plan is served GPT-6 Luna from the first
  call instead of failing over (#605).
- **The SEO audit reads your pages whole**, with the signals it judges intact,
  and keeps the thinking level you picked (#605).
- **The project's name reads the same everywhere**, and side-by-side Brand
  fields stay in line (#605).

### Fixed

- **Dropping a file on the desktop window reaches the page.** The composer and
  the document picker took drops in a browser but not in the app (#605).
- **ChatGPT plan sign-in survives refreshes, long sessions, busy ports and
  sign-out.** Two refreshes at once no longer sign you out; a session answered
  after an hour renews its token; a Codex CLI or OpenCode login holding the
  sign-in port no longer blocks it (#600).

## [0.7.4] — 2026-11-24

Content Studio plans the way a strategist would: it reviews what went out
before proposing anything, plans each channel on its own results, writes
stories from what you shipped, and publishes only after your yes. Around it:
a launch check any coding agent can install, Duct in Simplified Chinese, and
the desktop app on ARM64 Linux.

### Added

- **A launch check for your coding agent.** `npx skills add 5hirish/duct`
  installs the `launch-check` skill into Claude Code, Codex, Cursor or any
  agent that reads skills. It reads up to ten live pages and the repository
  behind them, checks whether the analytics tag ships and the one conversion
  event is sent, scores the launch out of 100 and writes three ranked fixes to
  `duct-launch-check.md`, applying a diff only on a yes. No account, no call to
  Duct. The twelve contributor skills are marked internal, so the install
  offers only this one (#536).
- **The launch check as a Claude Code and Codex plugin.** `/plugin marketplace
  add 5hirish/duct` in Claude Code, or `codex plugin marketplace add
  5hirish/duct` in Codex, installs the same skill from Duct's own catalogue,
  ready for the Claude directory. The skill now runs a pinned `getduct@0.1.1`
  instead of `@latest`, so what a directory reviewed is what runs.
- **`npx getduct`, the launch check's engine and its score card.**
  `npx getduct check yoursite.com` runs the 22 live checks of the launch
  checklist with fixed thresholds in about ten seconds, with no account and no
  dependencies, so the same site scores the same every time. `npx getduct
  card` draws a 1200x630 card to post: the score, the three fixes, the date.
  The skill now calls both, and does the live checks by hand where Node is
  missing (#536).
- **Duct speaks Simplified Chinese.** The interface, the site under `/zh-cn/`
  and a Chinese README, machine-translated against the glossary, which now
  pins every product term for `zh-CN` and renders "agent" as 智能体 rather than
  代理, the word for a proxy. A native speaker's pass is #537.
- **Duct asks for a GitHub star, rarely and only after it helped.** After a
  third run that made something, once a run has ended and never on the first
  day, a corner card offers "Star on GitHub" beside "Something missing? Tell
  us". At most twice ever, 60 days apart, never again after a star; any other
  notice takes the corner first. The account menu always has "Star Duct on
  GitHub" (#539).
- **Duct Desktop runs on ARM64 Linux.** Each release now ships an `aarch64`
  AppImage and an `arm64` .deb next to the x86_64 ones, built natively on an
  ARM runner, and they update themselves like every other install. That covers
  ARM laptops, Raspberry Pi and Linux VMs on Apple silicon, none of which could
  start the x86_64 build.
- **Plan from what you shipped, every week.** Content Studio reads your
  GitHub releases, merged pull requests, changelog edits and Duct's own
  briefs, keeps what is worth telling and places those stories on the plan's
  empty days. A schedule runs it weekly or on each release, in the cloud or
  in the desktop app, without anyone clicking.
- **A growth report on the Analytics tab.** The insights agent writes it over
  the sources you tick (Search Console, Google Analytics, Google Ads,
  Mixpanel, Clarity, GrowthBook, your schedulers, OpenSEO and PostHog) from
  one of four templates, says what it could not check, and keeps it for a
  day so a look costs nothing; Refresh is the only thing that runs it again.
- **Content agents research, search TikTok and read your data.** A post
  session can research trends like the planner, both agents can search
  TikTok by hashtag or the trending feed on your Apify key after a yes on
  the card, and both read the project's connected sources.
- **Change a few days of a plan.** Ask for a change to some days and Accept
  writes only those days onto the plan as it stands; the rest stay put.
- **Your coding agent can edit a project when you ask.** Duct's MCP server
  has an `update_project` tool for changes you ask for, and every edit it
  makes can be undone from Activity in Duct. A project draft from your
  repository now fills the Brand tab too: tagline, tone, value proposition,
  words to use and avoid, and colours.
- **HubSpot MCP preset.** It connects the HubSpot MCP server with one shared
  OAuth client, held in settings, so rotating it does not orphan existing
  connections. The tile is hidden until both `HUBSPOT_MCP_CLIENT_ID` and
  `HUBSPOT_MCP_CLIENT_SECRET` are set.

### Changed

- **A plan from what you shipped reads the story, not just the title.** It
  opens a pull request whole before choosing (its description, its Launch
  line and, in a public repository, the files it changed), ranks the month by
  what each change is likely to teach rather than by date, keeps everything
  past the first forty items citable by title, leaves out a change whose own
  Launch line says to wait, tells a merged pull request once instead of once
  per commit, keeps releases a workflow published, reads a public changelog's
  new entries, and can offer one open "help wanted" issue as a call for
  contributors. Its stories now lead with what the reader gets, not the
  feature's name, and each planned day carries its story to the post's
  writer: who it is for, the idea, the facts read from the work and the one
  ask, so a draft no longer guesses the story back from its title. The plan
  shows that idea under each story day, the writer can open the day's pull
  requests itself, and what a plan chose to leave out is remembered with its
  reason, so the next plan does not offer it again as new.
- **Choose the language your content is written in.** The Brand tab has a
  content language: plans, briefs and every post are written in it, while
  Duct keeps talking to you in yours. Agents setting up a project through
  Duct's MCP server can fill it too.
- **A draft sees your recent posts.** Its brief listed "no recent posts"
  every time; it now gets the last five, so it does not repeat a topic or a
  hook you just used.
- **A plan session reviews before it plans.** When a project has a plan or
  published posts, the session opens with what went out, what was missed and
  what earned what, then asks which way to go. A plan is a proposal until you
  accept it; nothing is saved unasked.
- **Each channel is planned on its own history.** Posts are judged on the
  brand's content goal (reach, engagement or saves and shares), each channel
  on its own posts, and the days slowly move toward the channels that earn
  that goal while every channel keeps room for experiments.
- **Channels and formats per project.** A project says which channels it
  posts on and through which scheduler, blog and WordPress join as long-form
  channels, each channel brings a guide to what works there, and formats are
  editable skill files instead of a slider.
- **The Plans tab is a board again.** List, Kanban and calendar under a plan
  picker that shows each plan's state, dates, progress and channels, and an
  accepted plan stays on screen with "Draft the next post" beside it.
- **One Memory page.** Shared and private memory are one page with a Project
  and Only you switch, plain groups instead of database kinds, and Keep or
  Dismiss on what an agent proposed.
- **Schedulers and Apify connect in the Toolbox.** Zernio, PostBridge and
  Apify sit on Toolbox shelves like every other tool, and a key the vendor
  refuses reads "Key rejected" instead of "Connected". GitHub's connector
  uses the same dialog as the rest, with one searchable repository picker.
- **The cookie bar and the privacy policy name Google Analytics.** Cloudflare's
  Google tag gateway kept adding Google Tag Manager and GA4 at the edge after
  they left this repository, on the site, in the web app and in the desktop
  window, whatever a visitor chose. They stay, and both now say so. The bar's
  "no ad targeting" line is gone, because these tags also reach Google's
  advertising services.

### Fixed

- **GA4 recognises a returning visitor.** The site deleted `_ga` and `_gcl_au`
  on every page load, so GA4 read nearly every visitor as new.
- **The privacy page fits a phone in German.** Its one-word heading pushed the
  page wider than the screen.
- **The content agent publishes only after your yes.** Every post it sends
  to a scheduler waits on the approval card, which shows every word that goes
  out, the accounts and the time. A post changed after the card appeared is
  not sent.
- **A Google connection Google refuses says Reconnect.** A revoked or expired
  Google sign-in used to stay green "Connected" while every read failed, and
  the property picker showed a network error.
- **Agent runs survive a dropped database connection.** One lost connection
  used to fail every agent run until the server restarted.
- **Insights read the weeks you asked about.** The agent now knows today's
  date, so "the last four weeks" means the last four weeks; OpenRouter calls
  stop reserving credit for a reply a hundred times longer than they write.
- **Every plan Kanban lane is one width.** A full lane no longer stretches
  across two-thirds of a wide window.

## [0.7.3] — 2026-11-05

The desktop app signs in again on macOS and Linux. Around it: one searchable Toolbox
for every connector and MCP server, your coding agent signing in to Duct
from the browser, and models from your own Ollama or any OpenAI-compatible
server.

### Fixed

- **Desktop: sign-in on macOS and Linux.** 0.7.2 opened the sign-in security
  check in the browser and reported "Security check failed to load", so the
  downloaded app could not sign in. The shell's navigation guard was treating
  the check's frame as a page to open outside; it now loads where it belongs.

### Added

- **Toolbox: one searchable catalogue.** Connections is now Toolbox: native
  connectors and MCP servers in one list, a search that also asks the MCP
  Registry, and a way in for any server by its address when nothing matches.
  A connected server that needs attention says why on its tile, and a tenant
  of a platform is never labelled as the vendor's own server.
- **Connect your AI agent.** Claude Code, Codex, Cursor, VS Code or OpenCode
  can use Duct's MCP server by signing in through the browser: one line to
  paste, no secret in it, and a consent page that names the agent asking.
- **Content Studio: a drafts queue and a plan for any period.** Waiting
  drafts gather in one queue and approve onto the channel's best slot, the
  Plan tab plans the month, one or two weeks, or thirty days ahead, and a
  project's own writing samples and voice rules shape its text posts.
- **Post through Zernio or PostBridge, whichever you connect.** Social
  schedulers are connectors now, and none is on by default. Zernio adds whole
  threads on X and Threads, a first comment on LinkedIn, Instagram and
  Facebook, and numbers from LinkedIn and X. Accounts, Analytics and Discover
  open on a page saying what they do and what unlocks them, not on an error.
- **Local models on your own Ollama.** A self-hosted Duct pointed at an Ollama
  server runs on any model pulled there that can call tools, with no key and
  no bill: pick one for a tier like any other model. Duct asks Ollama for a
  context long enough for its prompts, where Ollama's own default would cut
  them short.
- **Mail through any SMTP server.** A self-hosted Duct sends invitations and
  audit reports through its own mail server or any provider's SMTP relay, and
  Mailpit catches local mail so a flow can be read as it would arrive. Resend's
  dedicated integration is gone; Resend accepts SMTP too.
- **Bring your own provider.** Connect any host or server that speaks
  OpenAI's API from Settings, from Together, Fireworks, Groq or DeepInfra to
  vLLM, llama.cpp or LM Studio. Duct lists the server's models, you pick which
  ones it may use, and it checks the first one really calls tools before
  saving. Off your own network the address has to be public and https.

### Changed

- **Every screen on one page frame.** Home arranges what the agent wrote into
  fixed slots, the top bar takes the page title over once it scrolls away,
  and the account menu is five groups with a profile that fills itself in.
- **New Google Ads keywords always wait for you.** A project set to assisted
  or auto could add keywords without a click; a new keyword goes live enabled,
  so it spends before anyone looks, and undo removes it but not the money.
  Keywords now wait for approval like budgets, bids and pauses do. On assisted
  and auto, negative keywords still apply on their own.

### Removed

- **Google Tag Manager and GA4, from this repository's site and web app code.**
  Correction: this did not take them out of production, because Cloudflare's
  Google tag gateway kept adding them at the edge, and they stay.

## [0.7.2] — 2026-10-29

Pages that arrive drawn, conversations that stay fast however long they get,
and a desktop shell that fits a small laptop, zooms on a 4K screen and updates
on Windows without asking for admin.


### Added

- **Desktop: zoom.** View has Zoom In, Zoom Out and Actual Size on the
  browser's ladder, so 14 px text on a 4K screen at 100% scaling can grow.
- **GitHub connector, through a GitHub App.** Commits, merged pull requests,
  closed issues, releases and changed docs for the window asked, so Insights
  can test "did the drop start with a change we shipped?". Each pull mints a
  one-hour token narrowed to one repository and four read permissions; an
  installation id is never read from a request. A self-hosted install falls
  back to a fine-grained token on the same card.
- **Content Studio makes video** with Veo 3.1 (Gemini API) and Seedance
  (OpenRouter) on the user's key, Lite and Mini by default because a clip
  costs dollars. Every render is kept as a take, billed as media usage,
  capped at three a turn, and shown with its cost.
- **X and LinkedIn text posts** in Content Studio, drafted on their own
  prompt and edited in a feed-shaped editor (per-part limits, LinkedIn's
  fold, threaded replies). One rules table per channel serves the writer,
  both publish paths, the review and the app.
- **Onboarding reads your documents beside your website.** Add up to five
  files (PDF, Word, PowerPoint, Markdown or text) when Duct confirms your
  site, and the project is drafted from both: personas, competitors and
  pitch marked "From your files". One call on your own model; the file is
  never kept, and a field you set yourself is never replaced.
- **Set up a project from your own AI agent.** Create a token under Connect
  your AI agent, paste one line into Claude Code, Codex or Cursor, and ask it
  to set up the product. It reads your README and docs on your own
  subscription and drafts the project, marked "From your files". It can read
  and draft; it cannot approve changes, connect tools, or replace a field you
  set. Every draft shows in Activity.

### Changed

- **Pages render on the server.** The gate that waits for the desktop shell
  to name its backend holds hydration, not the HTML, so the front door and
  onboarding arrive drawn instead of "Starting Duct…" while 300–600 KB of
  script loads. A pre-paint session hint keeps a signed-in member from seeing
  the front door on the way into the app.
- **Long sessions stop slowing down with their length.** A settled reply no
  longer re-renders on every streamed token, a brief beside the chat stops
  re-parsing with it, a brief being written re-parses ten times a second, and
  the artifact library fills its cards as they near the screen.
- **Charts, code themes and slide capture load on first use**, behind a
  placeholder of the same size: about a quarter less script on an Insights
  thread and a sixth less on Content Studio.
- **Windows installs per user.** Updates no longer raise an admin prompt.
  The first update from a per-machine install retires it with one last
  prompt and keeps the Start menu and desktop shortcuts.
- The desktop window checks its connection only while it is visible.
- **Claude Haiku 5.5 is Anthropic's Light rung**, replacing Haiku 4.5: a
  tenth of the price up to a 100k-token prompt, a 1M window, and the same
  effort dial as Opus 5.5. A saved pick of Haiku 4.5 moves with it.
- **Default models move a generation:** Claude Opus 5.5 and Sonnet 5.5,
  GPT-6.1 Sol, Grok 4.7, DeepSeek V4.1 Flash and V4 Pro 0813 on OpenRouter.
  A retired id moves a saved pick to its successor, never up a price class.
- **GA4 data quality reaches the agent.** Thresholding, sampling, the
  "(other)" row and truncated dates become `data_quality` sentences ahead
  of the rows, so a brief no longer quotes a partial report as the window.
- **A change set names its connector** from the connections table, and the
  destructive footer says the step always waits for a person and can be
  rolled back.
- Brand and product names stay in English in every language, enforced by
  `fill.py`; a native review fixed about 230 Spanish and German strings.
- **The working panel tells the time, not a story.** The "~3 min" and the
  bar that filled over three minutes on a timer are gone from the audit and
  content viewports and the audit's step ladder. The panel counts the run's
  seconds on the same clock as the chat header, and the audit's synthesis
  row says how many categories are done once it knows.

### Fixed

- **The cookie bar no longer crashes the page that asks.** It rendered outside
  the translation provider, so every first-time visitor asked about cookies
  (the EEA, the UK, Switzerland) got "This page couldn't load", and the root
  error page crashed the same way.
- The desktop window opens centred and on screen at 1366×768 and 1280×800;
  Linux no longer shows a blank window on NVIDIA and paints its splash before
  registering deep links; About sits under Help on Windows and Linux, and the
  splash has no menu bar; the `.deb` no longer depends on an unused tray
  library.
- Phones to 4K: safe areas apply once, so full-screen views fit a notched
  iPhone; the split view waits until both panes fit; Enter no longer sends in
  the middle of Japanese, Chinese or Korean composition; replies keep a
  reading width, long URLs wrap and tabs scroll on phones; grids grow at 2560
  and 3840 px. The page learns its platform before first paint, so Linux drops
  backdrop blur and the desktop window stops rubber-banding.
- **Project selection stays in its tab.** Switching projects in another tab no longer retargets the work in the current tab.

- The desktop app keeps painting while it reads the keychain, a reload no
  longer pulls the window back in front of whatever you switched to, a
  sign-in link that launched the app on Windows or Linux is followed, and
  a self-host build's local backend ends with the app however the app ends.
- **Where a drafted field came from follows the project to every device.**
  "From your site" and "From your files" used to live in the browser that
  drafted them; the server keeps them now and merges every draft itself, so
  a second device sees the same chips and an older copy saving cannot undo
  a newer draft or overwrite what you typed.
- A scheduled PostBridge post follows edits and deletes made in Duct, links
  on X move to the reply PostBridge keeps them in, and its validation
  errors read as one sentence.
- A ChatGPT plan's mid-stream failures are classified by payload code, so a
  spent usage window says so and transient ones retry.
- **The composer keeps a half-written message through a reload**, Esc in it
  stops a running turn, and the context ring's tooltip says what the last
  call and the session cost — a dash where the model has no price.
- Failure messages, system notifications and the posture badge follow the
  interface language; they were English in every language, and the badge
  showed the raw `ask` / `assisted` / `auto` value instead of the dial's word.

### Security

- Signing in to a connected MCP server is held to the server you typed: if
  its metadata names another address as the resource, or another issuer than
  the one it was found at, the sign-in stops instead of minting a token in
  that name.
- The desktop window only ever shows Duct: a page that sends it elsewhere
  opens in your browser instead, a sign-in or connector code returning
  through a deep link always lands on Duct's own origin, and the page can
  call nothing in the shell beyond its own commands.
- The insight chat and audit web search spend the caller's model keys, and
  PostBridge and Apify run on each user's saved key, not the operator's.
- Routes that run before sign-in or for a guest are rate limited on the real
  client address, with live runs capped per user.
- Security headers on every site page, app response and API response.
- The desktop app loads no tag container. Its keychain bridge trusts every
  script on the page, and a container exists to run scripts configured
  elsewhere; the Preferences switch now governs crash reports alone.
- Every app page names where its scripts may come from: this origin, the
  sign-in bot check and, in a browser, the tag container. A script from
  anywhere else is refused, and so is `eval`.

## [0.7.1] — 2026-09-28

The app in five languages, briefs that quote numbers Duct computed rather than
numbers the model added up, and an approval that applies once and only to what
was approved.

### Added

- **The interface speaks Spanish, Brazilian Portuguese, German and Japanese.**
  Every string goes through Lingui, with the message id derived from the
  English, so a changed string invalidates its own translations. The language
  is a cookie, then the browser's, then English; the profile keeps the choice so
  another device follows it, and the switch sits in the account menu.
- **Duct computes a pull's totals, rates and subtotals.** A replayed brief
  reasoned correctly and added wrong: 2,504 sessions where its rows summed to
  2,681. Every row report now arrives with totals, rates as a ratio of totals
  or a weighted mean (never a mean of rates) and per-channel subtotals, and the
  prompt says to quote them rather than add rows.
- **Memory says how old a remembered state is.** A status, budget or rolling
  metric reads "seen <date>", and past a shelf life (7 days for campaigns, 14
  for pages, 30 for competitors) the agent re-reads it before stating it as
  current, or says "as of". Stale assertions in the memory eval went from 5 of
  5 to 0 of 5.
- **The transcript shows what the agent did, read and was given.** Connector
  pulls, web searches, page reads, sub-agents, memory and actions on your
  behalf are rows where they happened, rebuilt on a reopened thread; reasoning
  folds under "Thought for 6s", and a compaction or model switch is a rule
  across the thread.
- **Content Studio clones a post from a TikTok link**, plans from the
  account's own history (content types ranked by completion, then saves, then
  shares; posting times from its own posts), and reviews a carousel before it
  goes out, with weights and penalties the agent can score against but not
  move. Saved references keep their media after TikTok's links expire.
- **An agent can draw a figure as SVG**, rendered as an image so it runs no
  script, and the artifact library shows each document by its first screen.
- **Desktop: a splash paints at once** instead of an empty window for as long
  as the network takes, greets a first launch once, and reveals the app when it
  has loaded, or after 30 seconds regardless.

### Changed

- **A brief defaults to HTML**, a styled page with its own charts and sortable
  tables. A request in chat for the other format wins over the composer's
  preference, and a resumed thread hears the current one. HTML briefs run
  their scripts in an opaque origin with no reach into the app.
- **Search Console is read whole and GA4 by channel.** The fetcher pages
  through every row and keeps the zero-click impression tail, the last days of
  a window are no longer zeroed, organic goals stop reading a report filtered
  to paid traffic, and the in-depth SEO audit ranks findings by traffic at
  stake.
- **Briefs take fewer model turns.** Planning is off for insights, and the
  verifier reuses the analyst's pulls instead of fetching them again.
- **The composer footer says less.** The posture stays inline; the model tier
  and its thinking level sit together on the right, and the context ring's
  detail is its tooltip.
- **Every wait is one shimmer** in the shape of what is coming, instead of
  spinners, pulsing boxes and "Loading…".
- **The site is product-led.** The home page opens on a 30-second film of a real
  session, `/seo-audit` sells the report with a sample of the real thing, and
  the tools, blog and for-\* pages speak the product's current voice. Every page
  carries its own Open Graph card; `assets/og-image.png`, the one shared card,
  is gone.
- **Pages weigh what they should.** Every product shot is published at 768 and
  1536 px beside the 2x capture and listed in `srcset`, a phone plays a 720 px
  cut of the film, and media, art and icons carry a week of cache: the home page
  on a phone went from 3.0 MB to about 1.1 MB.

### Fixed

- **An approval applies once, and only against what was approved.** Two
  requests (a double click, a second tab, a click racing auto-apply) could both
  run a change set; a conditional update now lets exactly one through. A change
  whose target moved since preview, such as a budget someone raised in Google
  Ads, is held back and says why.
- **Review cards survive a reload**, read "You approved this" with when, and
  the agent hears the decision on its next turn.
- **Desktop conversations are remembered.** Background learning needs a key
  the server holds and a desktop install holds none, so it never ran for
  desktop users. Closing a chat now lends the app's keys to it, in memory only;
  keys are still never stored on Duct's servers.
- **Memory is learned without waiting for a close**, which a deploy, crash or
  quit never sends: conversations quiet for 30 minutes are consolidated.
- **The in-depth SEO audit keeps the data it reads.** Its pruning threshold was
  counted in tokens and passed on the first call, so the Search Console and
  GA4 results its summary quotes had been cleared. It also runs with prompt
  caching, model fallback and its call limits now.
- **A run a deploy interrupted is closed at boot** instead of showing
  "Working…" forever.
- **Desktop: a key the keychain will not hand over says so**, with how to allow
  it, and is asked for once per launch rather than on every message.
- **A message that never reached the agent goes back to the composer**, and
  the browser's "Failed to fetch" and bare status codes no longer reach the
  screen.
- Markdown briefs are typeset (the typography plugin was never installed), a
  reopened thread shows the briefs it wrote and the data it pulled, a resumed
  thread's context gauge is restored, and the language menu opens on screen.
- A ChatGPT plan no longer offers image generation it cannot pay for.
- Content Studio's Discover search reaches its scraper again and survives
  hashtags sent as objects.
- A phone no longer scrolls sideways past the privacy cookie table or the
  download page's file locations, footer links are a thumb's height apart, no
  label sits under 11 px, and revealed sections show without JavaScript.

### Security

- **The desktop shell moves to Tauri 2.11.6**, which fixes a high-severity
  IPC access-control flaw in Tauri's fetch command
  ([GHSA-w28w-mhc8-qvjv](https://github.com/tauri-apps/tauri/security/advisories/GHSA-w28w-mhc8-qvjv))
  present in every earlier Duct shell.
- Discover's scrape endpoint rebuilds its input from the two scrapers it uses
  instead of passing the browser's actor and input to Apify on Duct's key.

## [0.7.0] — 2026-09-15

A profile every agent reads, a front door that opens with the audit, and the
design system the app had been approximating in hand-rolled CSS.

### Added

- **A profile on a page, in a row every agent can read.** Role, business, voice
  and depth lived in one browser's `localStorage` and rode on each request, so
  two devices disagreed and the scheduled brief — the run whose owner is
  definitely not watching — could read none of it. It is a row per user now,
  rendered once and read by the audit, insights and content agents; the audit
  runner had been accepting preferences it never passed to the prompt.
- **The time zone a week starts in**, so "last week" means the same thing to the
  agent as to the person reading the brief.
- **A signed-out page that is a front door**, continuous with `/start`: the
  audit is what a stranger meets, not a login form.
- **"Keep me signed in"** — a 30-day option on Google sign-in.
- **Image generation is a choice, not a default.** OpenAI's GPT Image 2.5 pair,
  Flare as the default, and drawing on an OpenRouter key instead of declining
  every picture. xAI and OpenRouter are one click in the tier map.
- **Tokens and state primitives** for the jobs the palette had been standing in
  for, documented in `/preview`; the app moved onto them and a generated report
  declares itself a light-scheme document.

### Changed

- **Copy across the app says one thing per surface.** Panel and option blurbs
  cut to a single idea, second sentences deleted on ten surfaces, and the UI
  stopped narrating what the reader is already looking at.
- **Empty states activate** rather than reporting that nothing is there.
- **Insights opens a run knowing what it can reach**, on the tier the job
  deserves; the dials follow the conversation instead of staying on the desk,
  and a connection asked for mid-conversation comes back to that conversation.
- **Google Ads no longer needs a developer token.** Google sunset them on
  2026-09-09; the bring-your-own path is gone and Ads is OAuth-only.

### Fixed

- A reload restores the thread instead of re-asking the question, and the
  insights desk no longer blanks itself when the window comes back.
- Memory is not primed again on a resumed thread.
- GA4 pulls ask for key events rather than the alias Google deprecated, and
  landing-page reports use the nested string filter — they returned nothing at
  all before.
- A dead request is reported as a failure instead of rendered as an empty list;
  a 402 on a provider key routes through the shared error UI; a provider card
  that is still loading no longer reports a verdict; a disabled button reads as
  disabled.
- Desktop: a ChatGPT sign-in can be cancelled and replaced, the browser gets its
  callback response before the socket closes, local secrets are held where the
  OS can protect them, and a notification row acts instead of only reporting.
- Session ids come from the CSPRNG, and a session is bound to the backend that
  minted it.

## [0.5.0] — 2026-09-09

The audit becomes the way in, and a run finally spends the key and the tier the
user chose.

### Added

- **The audit is the onboarding.** `/start` asks for a URL and begins crawling
  the moment it validates, instead of eleven questions before any evidence the
  work is worth it. The project it drafts carries provenance per field ("From
  your site" / "Duct's guess"), and an account is asked for when there is a
  report worth keeping — sharing it is membership, so the link is a 404 for a
  stranger.
- **A guest account before the sign-in.** A real `users` row keyed on the
  install id owns what the audit writes, so no auth boundary loosens and no
  owner column becomes nullable; signing in links that row or merges it by
  walking the schema for owner columns rather than a hand-kept list.
- **The saved tier map reaches the run.** The model tiers page had been writing
  to `localStorage` that no run ever read: a user could set Heavy to Opus, watch
  a run choose Gemini, and have no way to tell which setting was lying. It is a
  row per user now, resolved by `resolve_job_run` — including the scheduled
  brief, which no browser storage could ever reach.
- **Quota routes around itself.** A 429 the retry loop gave up on is remembered
  for a few minutes, keyed by credential identity and provider, so the next run
  resolves to a model that will answer instead of spending four more attempts
  dying the same way.
- **Runs spend the key the caller actually holds**, including a ChatGPT plan,
  and `POST /providers/{id}/verify` makes one real call on the Light model to
  tell an invalid key from an unbilled account from a model the account cannot
  see.
- **What a run cost, on the key that paid for it.** Token and dollar figures per
  agent, per model and per provider — three breakdowns, because which agent is
  expensive, which model is, and which provider is are three different
  decisions. Duct computed these already and threw them away.
- **Pictures draw on whichever image-capable key you brought**, rather than one
  vendor's.
- **Analytics ask first.** Consent Mode defaults are declared denied on the
  page, region comes from Cloudflare's trace with every failure path failing
  closed to "ask", and a decline stops the container loading at all. The desktop
  shell never asks: it runs with storage permanently denied, so nothing is
  stored to consent to.
- `site/changelog/` — a public changelog with an RSS feed, written for someone
  deciding whether to install rather than someone reading a diff. `CHANGELOG.md`
  stays the engineering record; the two must not disagree about what shipped.
- Platform cards on the download page — macOS, Windows, Linux, Debian/Ubuntu —
  each on a version-independent URL. The visitor's platform is marked with a
  badge, a heavier border and a shadow, never colour alone.

### Changed

- **A connector's numbers reach the agent whole.** Anything over the response
  budget used to be cut mid-structure — on a 900-row search-terms pull that is
  two thirds of the numbers gone, with the agent unable to tell which, writing
  the brief confidently off a third of the data. Rows fold to typed CSV first:
  every row survives, byte-identical, at 45-55% of the tokens.
- The site says plainly that the app you download runs against Duct's servers,
  rather than leaving a reader to infer it from the desktop bundle.
- The desktop Help menu has something in it, and an About panel says what this
  is; the account drawer answers "it broke" and "it should do X".

### Fixed

- **A failed key check no longer echoes the key** back in its error detail, and
  quota is keyed to the credential's identity rather than its value, so a leaked
  key confirms nothing about who is using it.
- An audit no longer rewrites a project it was never about.
- A tab running last week's build is offered a reload instead of failing against
  an API it no longer matches.
- **Server-side request forgery in the shared crawler.** `validate_public_url`
  judged the URL a caller passed in and nothing after it, so a public URL
  answering `302 -> http://169.254.169.254/` was fetched and its body handed to
  a model — on the lead-magnet audit path, which runs behind Turnstile with no
  account. Every redirect hop and every resolved address is checked now.
- **Path traversal at the storage sink.** Five call sites joined a key onto the
  uploads directory and opened the result. No live caller could traverse, but
  that was a property of the callers and one refactor from being false, so
  `_local_path` resolves and checks containment and all five go through it.
- **The chat error frame streamed the provider's exception text to the
  browser** — request URLs, model configuration, and the API key itself from a
  provider that echoes the failing request back. The browser gets a short
  reference that also appears in the log line, which is what a support
  conversation needs.
- **Quadratic backtracking in memory's relative-date pattern.** "last " plus
  20k spaces took 18.2s of one worker, from one request; the same input now
  takes 3ms.
- A desktop shell that cannot complete sign-in says so, instead of silently
  signing the user into the hosted web app and leaving nothing on screen to
  explain it. A desktop PR now fails when a command is not actually registered,
  which is what let that ship.
- An expired or unrecognised session signs you out instead of rendering the
  backend's 401 detail where a page's empty state belongs. Executions, Memory,
  Artifacts and Activity each showed a bare "User not found"; every user-scoped
  route was failing, and it only looked local because the rest swallowed it.
- `404.html` rendered unstyled on every path below the site root. Cloudflare
  Pages serves it at the URL that missed, so its relative `assets/duct.css`
  resolved to `/blog/assets/duct.css`; every path in the file is root-absolute
  now.

## [0.4.1] — 2026-09-07

Three release-pipeline defects that 0.4.0 made visible. A published release is
immutable, so a corrected build needs a version.

### Fixed

- **Windows was never offered a self-update.** `latest.json` for 0.4.0 carried
  darwin and linux targets and no `windows-x86_64`, so every Windows install
  polled forever. Tauri signs the installer directly now, so the upload's
  `*-setup.nsis.zip.sig` glob matched nothing — and `if-no-files-found: error`
  stayed quiet, because it asks whether *any* pattern matched and the `.exe`
  did. The signature uploads under either name and the job fails loudly when
  neither exists.
- **The site had no download URL it could hold on to.** Tauri puts the version
  in every filename, so `releases/latest/download/<name>` had nothing stable to
  redirect to and the page resolved the release through the GitHub API at
  runtime — an API call subject to CORS, rate limits and JavaScript, to answer
  a question that does not change between releases. Each installer is published
  a second time under a version-independent name.
- **The site served a build from before September while every workflow stayed
  green.** Cloudflare Pages' git integration decided whether to build from
  "Build watch paths", a dashboard-only setting that is not in this repository
  and had stopped matching `site/**`; a build it skips reports as *skipped*,
  which reads like "nothing to do". The site deploys from Actions now, gated on
  the checks in the same file.

## [0.4.0] — 2026-09-07

First version cut after the desktop shell became self-contained.

### Added

- **Local sidecar.** The desktop bundle ships the FastAPI backend frozen by
  PyInstaller and runs it on loopback, so the app works with no server and no
  account. SQLite lives in the per-user data directory.
- **Credential encryption on desktop.** The shell mints a Fernet key into the OS
  keychain and passes it to the sidecar, so linking a data source can persist.
  Before this, connecting Google Ads completed OAuth and then failed to save.
- **Sign-in that survives a frozen bundle.** `JWT_SECRET` is generated once into
  a `0600` file in the data directory and reused across restarts.
- **Browser-based OAuth for desktop**, for both sign-in and connectors, over
  `ai.getduct.desktop://` deep links carrying single-use codes rather than
  credentials.
- **Model tiers.** Heavy / Standard / Light, assigned per job in
  `/settings/models`.
- **Connectors:** Mixpanel, Microsoft Clarity, GrowthBook, Apple Search Ads,
  Meta Ads, OpenAI Ads, Stripe, RevenueCat, Google Tag Manager.
- **Staged execution.** Agents propose change sets against Google Ads and GA4;
  a human previews, approves and can roll back. No approve or apply tool exists
  in either harness.
- **Agent memory.** Bi-temporal, provenance-linked project memory with a
  timeline view.
- `scripts/build_blog.py` — pre-renders blog posts to static HTML. Measured
  against production, GPTBot received 49 characters of body text for a
  6,000-word post, the title "Duct Insights", an empty description and the
  canonical `/blog/post` shared by every post. Now 5,105 characters, a unique
  canonical, and `Article` JSON-LD in the served bytes.
- `site/blog/feed.xml` — the blog's first RSS feed.

- `site/doctrine.html` — the seven positions this project is built on, each
  linked to the file that enforces it. Written because the reasoning already
  existed in `STYLE.md`, `agents/core/ports/__init__.py` and
  `service/execution/policy.py`, where nobody evaluating the project reads it.
- `.github/FUNDING.yml` — GitHub Sponsors. Not a revenue plan at this stage; a
  public signal that the project is maintained.
- A Community section in `README.md` pointing at Discussions rather than a chat
  server. An empty Discord is a worse signal than no Discord, and a Discussions
  answer is findable later.

- Open-source project files: `LICENSE` (MIT), `CONTRIBUTING.md`, `SECURITY.md`,
  `CODE_OF_CONDUCT.md`, issue forms, a pull-request template, `CODEOWNERS` and
  grouped Dependabot configuration.
- `make check` — one entry point running exactly what CI runs, per area.
- `test_route_auth_boundaries.py` — every project-scoped route must resolve a
  signed-in user, and every ungated `/api` route must be declared with a reason.
- Social preview cards, generated from `scripts/social/template.html`. The site's
  `og:image` had been referenced by 23 pages without the file ever existing.
- `STYLE.md` — what good code looks like here, separate from the `AGENTS.md`
  rules about what must not break. Every convention in it was measured against
  the tree rather than asserted.
- PR triage (`.github/workflows/pr-triage.yml`) — an agent summary of inbound
  pull requests, posted as one sticky comment saying what a PR does and where to
  look first. It never approves or blocks, and stays inert until the repository
  has an `ANTHROPIC_API_KEY` secret.

### Changed

- One agent instruction file per directory: `AGENTS.md` is canonical and
  `CLAUDE.md` is a symlink to it, replacing two files per area that had drifted.
- READMEs rewritten. The root one named four connectors that do not exist and
  described the app as a no-auth shell.

### Fixed

- A project with no `project_members` row disappeared from the owner's project
  list; migration `a4d18e5c26bf` backfills owner membership.
- A token that fails to resolve is rejected rather than treated as an anonymous
  caller.
- One source of truth for `site/` conventions. `.claude/rules/landing-pages.md`
  and `.claude/skills/add-blog-post.md` both told agents to write a blog
  canonical and sitemap entry as `/blog/post.html?slug=…`, while the site uses
  the extensionless `/blog/post?slug=…` everywhere and CI rejects a canonical
  containing `.html`. The skill is corrected, the rules file is now a pointer to
  `site/AGENTS.md`, and the canonical form is stated outright there instead of
  being implied by a table.
- The app's typecheck actually runs. `npm run typecheck --if-present` had been
  pointed at a script that did not exist, and `--if-present` exits 0, so both
  `make check-app` and App CI reported a green typecheck without ever invoking
  `tsc`. The script now exists and is invoked by name.
- Two npm advisories (`browserslist` high, `postcss-selector-parser` low).
- Three false-positive CRITICAL findings that had the security audit failing on
  every pull request.

[Unreleased]: https://github.com/5hirish/duct/compare/desktop-v0.7.1...HEAD
[0.7.1]: https://github.com/5hirish/duct/releases/tag/desktop-v0.7.1
[0.7.0]: https://github.com/5hirish/duct/releases/tag/desktop-v0.7.0
[0.5.0]: https://github.com/5hirish/duct/releases/tag/desktop-v0.5.0
[0.4.1]: https://github.com/5hirish/duct/releases/tag/desktop-v0.4.1
[0.4.0]: https://github.com/5hirish/duct/releases/tag/desktop-v0.4.0
