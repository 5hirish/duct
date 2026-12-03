# A stage: how an artifact becomes a carousel or a video

**Author:** Shirish Kadam · **Updated:** 2026-12-02

A carousel or a video is any artifact with a **stage**: a fixed frame that
runs along pages or along time. One idea covers carousels, short videos and
Editor Studio's visuals, so a template, a check or a player is written once.

| | A report | A carousel | A short video |
|---|---|---|---|
| Frame | Whatever the screen is | Fixed, for example 1080×1920 | Fixed |
| Runs along | Nothing | Pages | Time |
| Saved as | Nothing | One picture per page, a PDF | A video, a still |
| A post is | A run | A run with pictures | A run with clips, sound and captions |

## At a glance

- **A stage is one manifest field**, on any kind of app. It names the frame
  sizes and whether the artifact runs along `pages` or `time`.
- **What it is saved as is a list of media types.** The manifest never names
  a file format as what the artifact is.
- **The host moves it with one request.** Preview, a check and an export all
  seek the same way. An export asks for each frame as a still.
- **A post's pictures and clips are named by the run**, not kept in the
  folder. The folder still reaches nothing outside itself.
- **A brand's version of a template sets values, never files**, and can ask
  for nothing its template was not given.

## A stage is a frame and a direction

```json
"stage": {
  "sizes": ["1080x1920", "1080x1350"],
  "along": "pages",
  "length": { "@path": "/slides" }
},
"exports": ["image/png", "application/pdf"]
```

`sizes` are the frames it can be drawn at, the first the default. `length`
points into the run: a list or a count along pages, seconds along time. A
stage along time also has a frame rate:

```json
"stage": { "sizes": ["1080x1920"], "along": "time", "fps": 30, "length": { "@path": "/duration" } },
"exports": ["video/mp4", "image/png"]
```

> **Rule:** only a stage along time can be saved as video or sound. An image
> type means one file per page, or one still of a video.

## A post is a run, and its media are links

A template is the folder. Each post is one run of it, held to the template's
data schema like any other run.

```json
{
  "duration": 14.2,
  "hook": { "text": "Find your hair color in 10 seconds", "until": 2.4 },
  "shots": [
    { "from": 0, "to": 6.1,
      "media": { "type": "resource_link", "uri": "duct://assets/clip-7f3a", "name": "clip-7f3a", "mimeType": "video/mp4",
                 "digitalSourceType": "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia" } }
  ],
  "captions": [{ "text": "Gold or silver?", "from": 0.1, "to": 1.4 }]
}
```

A re-cut changes `hook` and the first shot, and nothing else. The host hands
the page something it may load for each link, so the page needs no network.
A file a model made says so, and an export carries the label.

## One request moves it

```json
{ "jsonrpc": "2.0", "id": 7, "method": "ai.getduct/stage/seek", "params": { "at": 2, "size": "1080x1350" } }
{ "jsonrpc": "2.0", "id": 7, "result": { "at": 2 } }
```

`at` is seconds along time and a page number, from 0, along pages. The reply
comes once that frame is drawn. An export seeks every position in order,
always forwards.

A host says which ways of moving a stage it knows when the page first
connects. Today's app turns pages and cannot play time, so a video template
tells the person to update Duct, not that it is broken.

## A picture of a frame is a still

![The page hands a frame over as markup, the host checks it and draws the picture](assets/artifact-stage-still.svg)

The template runs in a sandbox with no origin, so the app cannot photograph
it and it cannot photograph itself. An export adds `"frame": "text/html"` to
the seek, and the reply carries that frame as markup with no script. The app
draws the picture from it.

> **Rule:** a still is refused whole if anything in it could run or load.
> It may hold a picture written into it, a part of itself, and the run's own
> media by `uri`. The app swaps each `uri` for the file it holds.

## A film plays under the page

A stage along time can name the clips that play under it (`under`). The app
plays them in its own player and the template's page draws only the words,
on a clear ground, at the clip's own time. A page in a sandbox cannot be
handed a film, and a still of words alone needs none.

Saving one records the clip with those stills over it, in the browser, as
an MP4. It takes as long as the clip.

## A brand's version sets values

```json
{
  "id": "kestrel/artifacts/kestrel-short",
  "version": "1.0.0",
  "title": "Kestrel short",
  "description": "Kestrel's captioned short: its colors, its font and its closing card.",
  "template": { "ref": "duct/artifacts/captioned-short@^1", "values": "values.json" },
  "theme": { "primary": { "light": "#0B5FFF", "dark": "#7FA8FF" } }
}
```

The template says what may be set, as a schema. The version supplies the
values and its own name and theme. The lock pins the exact template, and a
shared folder carries it, so nothing is fetched.

> **Why values and not files:** replacing a template's file by name would
> make its file names a promise. Renaming one would break every brand built
> on it.

## Standards it borrows

| Part | Standard |
|---|---|
| Sizes | The web app manifest's `sizes` |
| Exports | IANA media types |
| Media in a run | MCP resource links |
| Captions | WebVTT's cue: text, start, end |
| Seek | JSON-RPC request and reply, as MCP Apps uses |
| "Made by a model" | IPTC digital source type, which C2PA labels read |
| Template range and lock | Semantic versioning and a hash |

## What is built, and what is not

| Built | Not yet |
|---|---|
| The rules, with tests | Captions timed to speech |
| A player that turns pages, and one that plays time | Frame-exact export, through Editor Studio's render helper |
| Two templates: Carousel, and Captioned short | Slides the agent lays out itself, on a template |
| Pictures of every page, in Chromium and WebKit | Instagram's 4:5 through PostBridge |
| New carousel posts drawn by a template, Instagram at 4:5 | A brand's own typeface or closing slide |
| A brand's version: its two colors and a headline typeface | More than one clip under a video's words |
| A video saved with its words on it, as an MP4 | |

A new carousel post can't carry a word under 44 px or under TikTok's
buttons: the template sets none, so no check before publish is needed.

## Go deeper

- The rules as code and their tests:
  [`app/src/lib/artifactFormat.js`](../../app/src/lib/artifactFormat.js).
- The player, the conversation and the export:
  [`StageView.jsx`](../../app/src/components/artifacts/host/StageView.jsx),
  [`stageHost.js`](../../app/src/lib/stageHost.js),
  [`stageCapture.js`](../../app/src/lib/stageCapture.js).
- The first template and how to change it:
  [`app/src/artifacts/carousel/`](../../app/src/artifacts/carousel/AGENTS.md).
- The format a stage is added to: [artifact-format.md](artifact-format.md).
- Why, and in what order: issue #657.
