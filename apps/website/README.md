# Autark website

The static product website for Autark. The build uses only Node and checked-in inputs: one script writes finished HTML to `dist/`. JavaScript adds interactivity; it does not overwrite the website release from GitHub. Wrangler is used only to preview or deploy the Worker.

## Commands (in `apps/website`)

| Command | What it does |
|---|---|
| `node build.mjs` | builds `dist/` from the checked-in release snapshot, without network access |
| `SITE_URL=https://example.com node build.mjs` | builds for another address; the path of `SITE_URL` is the base path (canonical links, internal links, sitemap, llms.txt, redirects and social cards follow it) |
| `npm test` | site and Worker tests, one file at a time because several rebuild the same dist/ |
| `node scripts/render-images.mjs` | renders the PNGs again: social card, app icon, browser icons (uses Playwright's Chromium from `apps/desktop`) |
| `node scripts/qa.mjs` | checks every page on phone and desktop width: JS errors, horizontal overflow, broken internal links, exactly one h1 (needs a server on port 4321) |
| `node scripts/fetch-fonts.mjs` | downloads the fonts once (self-hosted, visitors never call Google) |

Local preview: `python -m http.server 4321 --directory dist`, then open the base path, e.g. http://127.0.0.1:4321/autark/.

## Layout

- `src/config.mjs` – the one place for name, address (`SITE_URL`), app address (`APP_URL`), release repository, platforms, fixed file links and the installed app's name.
- `src/platform.mjs` – one page per platform, `/download/<id>/`: big button, file facts, steps, checksum, updates.
- `src/markdown.mjs` – turns a guide of the repository's `docs/` into a page: `/plugins/build/` is `docs/PLUGINS.md`, so its words change there. A sign it does not know stops the build.
- `src/pages/*.mjs` – one file per page; `src/pages/pair.mjs` the landing page of a "connect a phone" QR code, `src/pages/my-id.mjs` the one of the QR code of My ID.
- `src/legal-plain.mjs` – `/legal/terms/` and `/legal/privacy/`: the text of `/terms/` and `/privacy/` without header, footer and any way to a download, for the app in Google Play.
- `stores.play` in `src/config.mjs` – empty until the app is in Google Play; its address there makes Google Play the main button of `/download/android/`.
- `src/data/*.mjs` – features with an honest status, FAQ, install steps.
- `src/layout.mjs` – head (meta, Open Graph, JSON-LD), header, phone menu, footer.
- `src/assets/` – styles and the small animation script (runs only while visible, honours `prefers-reduced-motion`).
- `src/brand.mjs`, `src/icons.mjs` – logo geometry and icons.

For AI crawlers the build writes `llms.txt`, `llms-full.txt`, `facts.json`, `robots.txt`, `sitemap.xml` and JSON-LD on every page.

## Download links

On openautark.com the stable `/get/<id>` URLs redirect to the reviewed files of the checked-in release map in their GitHub release. The build writes the redirects, the matching download copy and the checksums from source. How to change the version is in [worker/README.md](worker/README.md).

## Hosting

`dist/` is plain static files; any static host works. `vercel.json` in `dist/` carries the redirects and headers for Vercel; other hosts get small redirect pages instead.
