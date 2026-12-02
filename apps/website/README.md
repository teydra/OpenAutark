# Autark website

The static product website for Autark. The build uses only Node and checked-in inputs: one script writes finished HTML to `dist/`. JavaScript adds interactivity; it does not overwrite the website release from GitHub. Wrangler is used only to preview or deploy the Worker.

## Commands (in `apps/website`)

| Command | What it does |
|---|---|
| `node build.mjs` | builds `dist/` from the checked-in release snapshot, without network access |
| `SITE_URL=https://example.com node build.mjs` | builds for another address; the path of `SITE_URL` is the base path (canonical links, internal links, sitemap, llms.txt, redirects and social cards follow it) |
| `APP_URL=https://app.example.com/app node build.mjs` | sets where the hosted iPhone web app lives; the build refuses an app address that shares its origin with the site, because the app keeps the phone's key in that origin's storage |
| `npm test` | site and Worker tests |
| `node scripts/render-images.mjs` | renders the PNGs again: social card, app icon, browser icons (uses Playwright's Chromium from `apps/desktop`) |
| `node scripts/qa.mjs` | checks every page on phone and desktop width: JS errors, horizontal overflow, broken internal links, exactly one h1 (needs a server on port 4321) |
| `node scripts/fetch-fonts.mjs` | downloads the fonts once (self-hosted, visitors never call Google) |

Local preview: `python -m http.server 4321 --directory dist`, then open the base path, e.g. http://127.0.0.1:4321/autark/.

## Layout

- `src/config.mjs` – the one place for name, address (`SITE_URL`), app address (`APP_URL`), release repository, platforms, fixed file links and the installed app's name.
- `src/platform.mjs` – one page per platform, `/download/<id>/`: big button, file facts, steps, checksum, updates.
- `src/pages/*.mjs` – one file per page; `src/pages/app.mjs` is the hosted iPhone web app's document, `src/pages/pair.mjs` the landing page of a "connect a phone" QR code.
- `src/app/shell.js`, `src/app/sw.js` – generated from `apps/desktop/src/ui/hosted/` by `apps/desktop/scripts/hosted-bundle.mjs`; a unit test in `apps/desktop` fails when they are stale.
- `src/data/*.mjs` – features with an honest status, FAQ, install steps.
- `src/layout.mjs` – head (meta, Open Graph, JSON-LD), header, phone menu, footer.
- `src/assets/` – styles and the small animation script (runs only while visible, honours `prefers-reduced-motion`).
- `src/brand.mjs`, `src/icons.mjs` – logo geometry and icons.

For AI crawlers the build writes `llms.txt`, `llms-full.txt`, `facts.json`, `robots.txt`, `sitemap.xml` and JSON-LD on every page.

## Download links

On openautark.com the Cloudflare Worker streams the checked-in release map's R2 objects at stable `/get/<id>` URLs. The build returns the matching download copy and checksums from source. Staging instructions are in [worker/README.md](worker/README.md).

## Hosting

`dist/` is plain static files; any static host works. `vercel.json` in `dist/` carries the redirects and headers for Vercel; other hosts get small redirect pages instead.
