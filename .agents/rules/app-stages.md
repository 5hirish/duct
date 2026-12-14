---
trigger: glob
globs: app/src/artifacts/carousel/**, app/src/artifacts/captioned-short/**, app/src/components/artifacts/host/StageView.jsx, app/src/components/artifacts/host/TimeStage.jsx, app/src/lib/stage*.js, app/src/lib/carousel*.js, app/src/lib/shortRun.js, app/src/lib/slideDoc.js, app/src/components/content/**, app/scripts/check-still-rules.mjs
paths:
  - "app/src/artifacts/carousel/**"
  - "app/src/artifacts/captioned-short/**"
  - "app/src/components/artifacts/host/StageView.jsx"
  - "app/src/components/artifacts/host/TimeStage.jsx"
  - "app/src/lib/stage*.js"
  - "app/src/lib/carousel*.js"
  - "app/src/lib/shortRun.js"
  - "app/src/lib/slideDoc.js"
  - "app/src/components/content/**"
  - "app/scripts/check-still-rules.mjs"
---

# App artifacts: carousels and videos (stages)

The artifact format itself is `.agents/rules/app-artifacts.md`. Why stages
are shaped this way:
[`docs/engineering/artifact-stage.md`](../../docs/engineering/artifact-stage.md).

- **A carousel or a video is a `stage` on the manifest, never a new kind.**
  `stageOf`, `stagePositions`, `SEEK` and `fromTemplate` in
  `app/src/lib/artifactFormat.js` are the rules (#657). The template is one
  page (`app.kind: "static"`), framed by `host/StageView.jsx` at its true
  size and moved by `lib/stageHost.js` (`DRIVES`: pages and time). The
  first is `app/src/artifacts/carousel/`.
- **A carousel post made since templates is drawn by one.** The post's
  `carousel_template` names it; `lib/carouselRun.js` maps the agent's stored
  slides onto the template's run, for the preview
  (`components/content/TemplateSlides.jsx`) and for the agent's
  `render_slide` (`ContentWorkspace`'s `renderWithTemplate`, which draws
  every frame the template has and sends the rest as `sizes`). A post with
  no template, or a slide the agent laid out itself (`kind: "design"`),
  stays on the old engine (`SlidesCarousel`, `lib/slideDoc.js`);
  `drawnByTemplate` decides, and the backend's `drawn_by_template` says the
  same. The template's page loads nothing, so its pictures come as data:
  URLs from `GET /content/posts/{id}/pictures`, one slide at a time.
- **A stage along time is words over a clip.** The manifest's `stage.under`
  names the run's clips (`stageUnder`); `host/TimeStage.jsx` plays the first
  in its own `<video>` and lays the template's page over it with a clear
  ground, sending the page the clip's time on every frame (one seek in
  flight at a time). The page keeps no clock. The second template is
  `app/src/artifacts/captioned-short/`. `lib/stageExport.js` saves one as an
  MP4; the clip must be a blob: url or on this origin to be read back, so
  the app fetches it through `GET /content/posts/{id}/clip`. A video post's
  words map onto the template in `lib/shortRun.js`; the saved file goes back
  as a new take (`POST /content/posts/{id}/video/takes`).
- **A brand's version of a template sets values, never code**
  (`lib/carouselBrand.js`, whose header has the rest). Each post keeps a
  copy of the look from the day it was made (`carousel_look`) and is always
  drawn with it, so a later change never redraws half of it. A colour ends
  up in a stylesheet, so it is six hex digits at every step: the schema,
  the backend (`agents/content/carousel_brand.py`) and the template's page.
- **A picture of a stage comes from a still, and a still is refused whole**
  (`lib/stageCapture.js`). `stillElement`, `stillAttribute` and `stillCss`
  are an allowlist: add to them deliberately, never strip and draw anyway.
  `npm run check:stills` (in the `app-layout` job) runs the walk in Chromium
  and WebKit on stills that each try one way out; add a case there with any
  rule you add. To see the pictures: `/preview`, scene
  `stage-carousel-stills`.
