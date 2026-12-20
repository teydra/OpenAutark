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
the R2 `DOWNLOADS` binding and worker-first routing for `/get/*`. Other requests,
including `/download/checksums/`, fall through to Assets; the legacy checksums
page forwards to the Worker. The generated `vercel.json` is for other hosting,
not used by Cloudflare.

## Changing the public download version

The GitHub repository/tag may be ahead of the website. Do not switch on a tag or
change the website version until the reviewed files are in the live R2 bucket.

1. Upload each approved file under a **new immutable prefix**, and verify the
   objects, their filenames, byte lengths and their SHA-256 values. Keep the
   prior prefix for rollback. Never use a GitHub latest lookup in the build.
2. Update `worker/release-map.mjs`, `src/config.mjs` (platform versions, dates,
   sizes and names), and `src/data/release-sums.json` together. Keep the Lite
   Android alias unless intentionally changing that route.
   Store the Mac ZIP and DMG together, both with their line in the checksums
   (`MAC_DMG` in the release map; `null` when the DMG is missing or does not
   match its published SHA-256). Stored keys are never overwritten, so a DMG
   left out here waits for the next version.
   `MAC_DOWNLOAD` in `src/config.mjs` says what `/get/mac` serves. Set `dmg`,
   with `mac` in the release map equal to `MAC_DMG`, only after the published
   DMG passed its check on macOS; that needs a deploy but no upload.
   `/get/mac-zip` always stays the ZIP.
3. Add the reviewed release entry to `src/data/release-history.json` (changelog,
   RSS, and optionally `llms-full.txt`). Only the current release should use
   the stable download links; make older release entries plain labels.
4. Update reviewed `Next release` copy in source and the affected sitemap dates
   if needed. Do not claim features that did not ship.
5. Run checks, dry-run, deploy once, and verify pages and `HEAD /get/<id>/`
   against the reviewed R2 map. Never run a live `GET /get/*` as a smoke test.

## Pinned version URLs (Microsoft Store)

`/get/<id>/v<version>` (e.g. `/get/windows/v0.3.69`) serves the one object that
`worker/pinned-map.mjs` names for that version: 200 directly, no redirect,
`Cache-Control: public, max-age=31536000, immutable`. A version not in the file
is a `404` (`no-store`). The Microsoft Store EXE package needs exactly such a
direct URL that never changes, so `/get/windows` (which follows the release) is
not usable there. To give the Store a new version, add its entry (same key,
name and bytes as in the release map), deploy, check `HEAD`, then point the
package at it. Never change or remove an entry a Store package still uses.

The Worker fails closed on a missing or wrong-size object, supports HEAD and
ranged downloads, and does not discover newer R2 objects. To roll downloads
back, restore the reviewed source snapshot (including map, facts and copy) to a
new candidate; do not overwrite old R2 keys.
