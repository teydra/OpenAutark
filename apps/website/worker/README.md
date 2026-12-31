# openautark.com · Cloudflare Workers

Run from the repository root, on a reviewed checkout of `main`:

```sh
cd apps/website
npm ci
npm test
npm run deploy:check
# After review and with the intended Cloudflare account (openautark):
npm run deploy
```

`deploy` rebuilds from source before it publishes. Do not copy or patch a deployed
`dist/`. The config includes both custom domains, the static Assets binding,
the R2 `DOWNLOADS` binding and worker-first routing for the pinned installer
URLs and the model rating feed. Everything else is a static file or a line of
`dist/_redirects` and calls no Worker. The generated `vercel.json` is for other
hosting, not used by Cloudflare.

## Where the download buttons lead

`/get/<id>` is a `302` to the reviewed file in its own GitHub release. The build
writes these lines into `dist/_redirects` from `worker/release-map.mjs`: the
version at the start of a `key` is the release tag, `name` is the file.
`/get/checksums` leads to `/download/SHA256SUMS.txt`, which the build writes from
`src/data/release-sums.json`. The one-line Linux install
(`scripts/install-linux.sh`) takes `/get/linux-deb`, `/get/linux` and
`/get/checksums` too.

`npm run check:downloads` asks GitHub's public API whether every file of the map is
in a public release with the reviewed size and SHA-256. `npm run deploy` runs it
first and stops when something is wrong. After a deploy,
`node scripts/check_downloads.mjs --live` also checks what the site answers. Both
send only `HEAD` to files.

## Changing the public download version

The GitHub repository/tag may be ahead of the website. Do not change the website
version until the reviewed files are in the **public** GitHub release `vX.Y.Z`: a
draft cannot be downloaded.

Never replace, rename or delete a file of a published release that the website
names: the button leads straight to it, so the change is live at once and the
listed SHA-256 no longer matches. A new file needs a new version.

1. Publish the GitHub release with every approved file, the Mac DMG included, under
   the file names of the map. Keep the prior release for rollback. Never use a
   GitHub latest lookup in the build. Upload a file to R2 only for a version that
   gets a pinned URL (below), under a **new immutable prefix**.
2. Update `worker/release-map.mjs`, `src/config.mjs` (platform versions, dates,
   sizes and names), and `src/data/release-sums.json` together. There is one Android app: `android`, and the older links `android-lite` and `android-full`, lead to the same `autark-android.apk`.
   List the Mac ZIP and DMG together, both with their line in the checksums
   (`MAC_DMG` in the release map; `null` when the DMG is missing or does not
   match its published SHA-256).
   `MAC_DOWNLOAD` in `src/config.mjs` says where `/get/mac` leads. Set `dmg`,
   with `mac` in the release map equal to `MAC_DMG`, only after the published
   DMG passed its check on macOS; that needs a deploy but no upload.
   `/get/mac-zip` always stays the ZIP.
3. Add the reviewed release entry to `src/data/release-history.json` (changelog,
   RSS, and optionally `llms-full.txt`). Only the current release should use
   the stable download links; make older release entries plain labels.
4. Update reviewed `Next release` copy in source and the affected sitemap dates
   if needed. Do not claim features that did not ship.
5. Run `npm run check:downloads`, the tests and the dry-run, deploy once, then
   `node scripts/check_downloads.mjs --live` and a look at the pages. Never run a
   live `GET` of an installer as a smoke test.

## Pinned version URLs (Microsoft Store)

`/get/<id>/v<version>` (e.g. `/get/windows/v0.3.69`) serves the one object that
`worker/pinned-map.mjs` names for that version: 200 directly, no redirect,
`Cache-Control: public, max-age=31536000, immutable`. A version not in the file
is a `404` (`no-store`). The Microsoft Store EXE package needs exactly such a
direct URL that never changes, so `/get/windows` (which redirects and follows the
release) is not usable there. To give the Store a new version, upload the reviewed
file to R2 under the `key` of the release map, add its entry (same key, name and
bytes), deploy, check `HEAD`, then point the package at it. Never change or remove an entry a Store package still uses.

The Worker fails closed on a missing or wrong-size object, supports HEAD and
ranged downloads, and does not discover newer R2 objects. Never overwrite an old R2
key.

## From http to https

`worker/https.mjs` is a small Worker of its own (`openautark-https`). Its two routes begin
with `http://`, so it only sees plain http requests to openautark.com and
www.openautark.com and sends them on to the same address on `https://`. The website's
Worker, its downloads and every other name of the zone are not part of it, and
`npm run deploy` does not touch it. After a change to it:

```sh
npx --no-install wrangler deploy --config worker/https.wrangler.jsonc
```

## Rolling back

Restore the reviewed source snapshot (including map, facts and copy) to a new
candidate and deploy it; its files are still in their GitHub release.
