# The text feed

Every installed Autark takes its AI texts (`apps/desktop/resources/prompts`, `skills`, `tasks`) from GitHub, without an app
update – but only texts its maker signed. The security texts (`resources/security`) are the exception: they come with a
release and never through the feed. The scripts do not sign one, and an app passes over one that is in a signed list. This
page is the setup and the daily way; how the app reads the feed is in the headers of `apps/desktop/src/runtime/texts/*.ts`.

**State: every app since 0.3.73 holds the key** (`apps/desktop/src/runtime/texts/feed-keys.ts`, id `f85014e9360990ff`,
20.12.2026) and takes the feed as soon as there is one. An app built without a key asks nothing and uses its own texts.

## Who can sign

The private key lives in one place: the secrets catalog of the maker's signing PC. No workflow, no repository secret and no
GitHub account holds it, so a push to main – by anyone, with any token – changes what could be signed, never what is
published. Signing runs on that PC, from a checkout of its own (the *signing checkout*):

- `release` takes main's texts from a worktree of the commit GitHub holds, but runs the code of the signing checkout. A
  commit on main that changes the signing code is signed with the old code; its change is shown, and the signing checkout
  takes it only after a person read it line by line.
- It signs only the commit that was shown: `release --commit <sha>` refuses when main moved in between.
- The key comes in as the environment variable `TEXTS_FEED_KEY` of that one command, by the secrets catalog's handle – PEM
  or the one line of base64 PKCS8 it keeps. It is never written to a file, a log or a chat.

## The way of a text

1. A pull request changes a text. `node scripts/texts-manifest.mjs` gives it its new version and counts what it uses; on main
   the workflow **Text manifest** keeps `texts.json` current.
2. On the signing PC, in the signing checkout:

   ```
   cd apps/desktop
   node scripts/texts-feed.mjs release
   ```

   It prints the changed lines of every text, its reach, and whether main's signing code differs from the checkout's.
3. Read it. Then, with the key from the secrets catalog:

   ```
   TEXTS_FEED_KEY=<the catalog's handle> node scripts/texts-feed.mjs release --commit <the sha it printed>
   ```

   It signs the list of all texts with their sums and a serial that only grows, checks the result as an app would and
   against what is published, and pushes one commit to the branch `texts-feed` (never forced).
4. Apps look 30 s after the start, every 6 hours, before a new session and after a compaction. They refuse a feed without a
   signature of a key they hold, with a lower serial than theirs, or with a text whose bytes do not match. Without GitHub
   they keep the last texts they took from it, not their own older ones.

### Which apps a text reaches

- An app that lacks a tool or placeholder a text uses keeps the version it has.
- A changed **prompt** goes only to apps from the version main has at that moment, unless its first comment names a window:
  `minApp: 0.3.30`, `maxApp: 0.3.69`. A **skill** or **task** goes to every app that has what it uses; one that speaks of
  something else a version brought names its `minApp`.
- A text that leans on code no release holds yet names the coming version itself: main's version is still the old one then.
- **A fix for a bad text has to reach every app that took the bad one.** So it uses no new tool or placeholder, carries no
  narrow window, and a prompt names a `minApp` as old as the bad text's. `release` prints the reach of every text.

## Setup, once

1. **The key** (done 20.12.2026), on the signing PC, outside any repository: `node scripts/texts-feed.mjs keygen <file>`,
   the private half into the secrets catalog, the file deleted, the printed public line into `FEED_KEYS`.
2. **The signing checkout:** a clone of its own on the signing PC, used for nothing else. It moves to main only after the
   changes to the signing code (`release` names them) were read.
3. **The first feed:** `release`, then `release --commit`; the branch comes into being with it. From then on each release
   build reads the newest signed serial from `texts-feed` and puts it into the app, so a fresh install refuses a feed older
   than its own release.
4. **The branch:** Settings → Rules → Rulesets → New branch ruleset for `texts-feed`: tick **Restrict deletions** and **Block
   force pushes**. The newest serial is read from that branch's history.

A release build also stops when main has newer texts than the tagged commit: merge the texts, sign the feed, tag last.

## Before signing

- Read what `release` printed: every changed line, and what each text reaches.
- If it says that main signs differently than this checkout, do not bring the checkout up to main before those files were
  read on GitHub itself.
- If it says that the app's code changed too, each text that leans on that code names the coming version as `minApp:`.
- If `texts-feed` holds something no key of this app signed, `release --commit` refuses. Look at that branch; only when it
  holds nothing to keep, sign again with `--first`.
- A change nobody expected is not signed.

## What this does not stop

- Whoever controls the signing PC – a person or an agent working there – can sign. The key is as safe as that PC and its
  secrets catalog.
- A signer who signs without reading.
- Once released, a text can be replaced by a newer one, but an app that took it has read it.

## A new key, a lost key

- **Replace:** make a new key, ship its public line beside the old one, wait until the apps have that release, sign with the
  new key, and take the old line out a release later.
- **Stolen:** delete it from the catalog, and release an app without its line. An app drops everything that key signed as
  soon as its line is gone; apps that do not update keep trusting it.
- **Lost:** as stolen, with a new key in the same release. Until then the apps keep the last texts.
