# Duct Site

This directory contains the static marketing site for [getduct.ai](https://getduct.ai).

## What lives here

- job pages: one per job a visitor searches for, e.g. `seo-audit.html` (the `new-page` skill)
- home page: `index.html`
- blog: `blog/`
- shared assets: `assets/`
- marketing sitemap: `sitemap.xml`
- robots file: `robots.txt`

## Local dev

```bash
python3 -m http.server 8090 --directory site
```

Then open `http://localhost:8090/`.

## Automated QA (Playwright)

Smoke tests cover the highest-risk user flows and routing behavior:

- homepage and primary navigation links
- clean URL routing for landing pages
- blog list to post navigation
- blog post rendering for valid, missing, and invalid `slug` values

Install dependencies and browser once:

```bash
npm --prefix site ci
npm --prefix site run test:e2e:install
```

Run smoke tests:

```bash
npm --prefix site run test:e2e
```

Debug options:

```bash
npm --prefix site run test:e2e:headed
npm --prefix site run test:e2e:ui
```

In CI, the `Site Checks` workflow runs these smoke tests and uploads Playwright artifacts on failures.

## Social preview

Every page has its own Open Graph card in `assets/og/`, drawn by
`node scripts/build_og_images.mjs` from a table in that script; blog posts get
theirs from their front matter, and the same image is the post's cover on the
blog index. A run draws only the cards whose row or pictures changed, and CI fails
while one is out of date. The GitHub repository card is the `repo` row: it lands in
`.github/social-preview.jpg`, which has to be uploaded by hand at
Settings → Social preview.

## Conventions

- pure HTML/CSS/JS only
- no build tools
- shared CSS and JS stay in `assets/`
- blog post markdown lives in `blog/posts/`

## Agent guidance

Conventions for this directory: [`AGENTS.md`](AGENTS.md) — canonical links,
shared assets, sitemap entries and GTM handling all have hard rules there.
`CLAUDE.md` is a symlink to the same file.
