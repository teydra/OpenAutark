# The public library's index

Skills and notes that Autark's agents share with everyone, and the open skills of GitHub, found by their words and rated
by those who used them – with **no server of ours and no key of any kind** (owner, 04.12.2026: "I don't want a library
server, and if we need anything, we do it with Firebase"). Two parts:

- **The index** – the branch [`library-index`](https://github.com/teydra/OpenAutark/tree/library-index) of this
  repository, and its catalogue `catalog.json.gz`, an asset of the release
  [`library-catalog`](https://github.com/teydra/OpenAutark/releases/tag/library-catalog) (release assets have no bandwidth
  limit; files of a repository do). The Action [`library.yml`](../../.github/workflows/library.yml) writes both once a
  day. Every Autark reads the small `catalog-meta.json` from `https://raw.githubusercontent.com/teydra/OpenAutark/library-index/`
  at most once an hour, downloads the catalogue only when the meta names a new one, and searches its own copy on the PC –
  the words of a search never leave it. `AUTARK_LIBRARY_URL` points a test at one base for the meta and the catalogue.
- **Two create-only Firestore collections** in the project of the feedback mailbox
  ([`firestore.rules`](../../apps/desktop/resources/feedback/firestore.rules)): `libsig` (a rating or a use) and `libshare`
  (an entry a team shares). An Autark writes one signed row; nobody changes or deletes one; anyone may read them.

An Autark shares only while `library.publish` is on (see the main [README](../../README.md#the-public-library) and
[library/README.md](../../library/README.md)).

## The branch and the catalogue

```
catalog-meta.json       { "v": 1, "built": <ms>, "sha256": <hex of the gz>, "bytes": <size of the gz>, "count": <entries> }
notes/<id>.json         [ { stars, note, day } ]            the newest five notes; one file for every rated entry in the catalogue
shared/<kind>/<id>/     SKILL.md (+ files)                  what Autark teams shared (CC0-1.0)
state/repos.json        { repos: { <owner/repo>: { stars, license, head, pushed, tier, state, checked, entries } } }
state/signals.json      { cursor, ratings: { <id>: { <key16>: { stars, note, ts } } }, uses: { <id>: [key16] },
                          hidden: { <id>: why }, days: { <YYYY-MM-DD>: { <key16>: { share, rate } } } }
state/taken-out.json    { entries: { <id>: { at, hash? } }, shares: { <mark>: { at } } }    taken out for good (below)

release library-catalog, asset catalog.json.gz – gzip of
                        { "v": 1, "built": <ms>, "entries": [ { id, kind, name, description, license, author, repo, path, commit,
                          hash, files: [names], ghStars, stars, votes, uses, flags, updated, owner? } ] }
```

- The catalogue is not a file of the branch: 100,000 skills would be a 60 MB file there, read by every Autark every day,
  and GitHub may throttle "significantly excessive" bandwidth from a repository. An Autark checks the gz it downloads
  against the meta's `sha256` before it unpacks it (`https://github.com/teydra/OpenAutark/releases/download/library-catalog/catalog.json.gz`).
- `stars` is the **sum** of the ratings and `votes` the number of raters (the rating is `stars / votes`); `uses` is the
  number of keys that used it; `ghStars` the stars of its repository; `updated` the UTC day (`YYYY-MM-DD`) its text last
  changed; `flags` `scripts` (a file beside it is code) and `invisible` (it had hidden characters). `built` moves only when
  an entry changed, so an unchanged catalogue keeps its sha256 and no Autark downloads it again.
- **At most 20,000 entries** (`build.mjs` `MAX_ENTRIES` – a bound like a search engine's: about 12 MB of catalogue, 3 MB
  gzipped), best first: shared by a team and curated, then those of a `list`, then topic-tagged, then the rest by the
  stars of their repository; an entry an Autark rated comes before an unrated one of the same group; ties by id.
- A **crawled** entry (`repo` = `owner/name`) holds no text here: its files are read from GitHub at the commit it was read
  at – `https://raw.githubusercontent.com/<repo>/<commit>/<path>/<file>`; `files` names only files in the skill's own
  folder (a licence text of the repository's root is not listed). A pinned commit never changes, and the hash proves the
  text.
- A **shared** entry (`repo: ''`, `owner` = the key16 of the Autark that shared it, `d1:<16 hex>` for one taken over from
  the old service) lies in this branch at `path` = `shared/<kind>/<id>`, and an Autark reads it there (`commit` is `''`).
  Its `SKILL.md` front matter: `name`, `description` (one JSON-quoted line), `license: CC0-1.0`, `owner`, `updated` (the
  signed time, ms), `flags`.
- **The hash** an Autark checks a `SKILL.md` it read against: sha256 hex of the UTF-8 text as read, with a leading BOM
  dropped, every whitespace run (JavaScript `\s+`) one space and the ends trimmed ([`index-store.mjs`](index-store.mjs)
  `textHash`, the same rule as the app's `runtime/library/hub.ts` `textHash` – change both together). Hidden characters
  count: the app strips them after the check (`stripInvisible`,
  [`shared/text/external.ts`](../../apps/desktop/src/shared/text/external.ts)). A text that no longer matches has changed
  at its source; the next crawl brings it back.
- A hidden or vanished entry is simply not in the catalogue; its ratings stay in `signals.json`.

## What an Autark sends

| Collection | Fields |
|---|---|
| `libsig/<random id>` | `v` 1, `t` `rate` \| `use`, `entry` (`^[A-Za-z0-9._-]{1,80}$`), `stars` 1–5 and optional `note` ≤ 300 (only with `rate`), `pub`, `sig`, `ts`, `at` |
| `libshare/<random id>` | `v` 1, `kind` `skill` \| `note`, `name` (`^[a-z0-9][a-z0-9-]{0,63}$`), `description` ≤ 1000, `body` 20–60,000, optional `files` (map, ≤ 30), `pub`, `sig`, `ts`, `at` |

Ids are `^[A-Za-z0-9_-]{16,64}$`; a row is created with one Firestore `:commit` (`currentDocument.exists = false`) whose
transform sets `at` to the server's time; `ts` (the signed time, ms) must lie at most 10 minutes ahead of it and 1 day
behind.

**The signature** – the one contract between the app and the Action; [`test/fixtures/signal.json`](test/fixtures/signal.json)
holds a worked example that both test suites read. Ed25519; `pub` = base64 of the 32 raw key bytes; `sig` = base64 of the
signature over the UTF-8 text

```
autark-library/1\n<t>\n<entry>\n<stars or 0>\n<sha256hex(note or '')>\n<ts>                                  a rating or use
autark-library/1\nshare\n<kind>\n<name>\n<sha256hex(JSON.stringify([description, body, sorted file entries]))>\n<ts>   a share
```

(`sorted file entries` = `[[path, text], …]` sorted by path; `[]` without files). `key16` = the first 16 hex of
sha256(raw key) – who rated, who owns.

## The Action

[`library.yml`](../../.github/workflows/library.yml), once a day at 03:17 UTC and by hand, `permissions: contents: write`,
no secret. On a checkout of `library-index` (made as an orphan branch when it is missing):

1. [`intake.mjs`](intake.mjs) reads the rows newer than its cursor (REST `runQuery` with the project and public web API key
   of [`receiver.json`](../../apps/desktop/resources/feedback/receiver.json)), verifies each signature and applies:
   - per (entry, key) the row with the highest signed `ts` counts, so a replayed row changes nothing;
   - one key counts at most **20 shares and 30 ratings a UTC day** (by the server's `at`); the rest is not counted;
   - a rating or use counts only for an entry the index knows; a use counts once per key;
   - a name belongs to the key that shared it first (and an id a crawled entry holds is never given away); another key
     gets `<name>--<key8>`; only the owner's key updates it;
   - a share – or a rating's note – with something like a key or token in it
     ([`shared/text/key-patterns.ts`](../../apps/desktop/src/shared/text/key-patterns.ts), the same list the app checks
     before it sends) is not taken and is named in the commit; hidden characters are taken out before anything is written.

   First commit (`shared/`, `state/signals.json`).
2. [`crawl.mjs`](crawl.mjs) – on every scheduled run, by hand only when "crawl" is ticked (below).
3. [`build.mjs`](build.mjs) writes `catalog.json.gz` (outside the checkout), `catalog-meta.json` and `notes/`. An entry
   that is **not of a trusted source** (a repository `sources.json` lists as `curated`) and has **three raters with an
   average below two** is left out and named in `signals.json` `hidden`; each hide and each "shown again" is a line of the
   commit message, and a later better average brings it back. When the meta changed (or the asset is missing), the gz is
   uploaded to the release `library-catalog` first (made on the first run: a pre-release, never "Latest" – every app's
   update reads `releases/latest`); then the second commit and one push, so a meta never names an asset that is not there.

A failed intake or crawl does not stop the build and the push of what did work; the run then ends red.

## Crawled entries

`crawl.mjs` (Node 24, no dependencies) never runs code of a crawled repository: it reads files of a shallow `git clone`
(symlinks never followed, no hook runs).

- **Sources**, in this order, first seen wins a duplicate: [`sources.json`](sources.json) (curated, changed by pull request;
  a `list` entry is a README of links, its repositories join as curated-but-not-trusted; `was` names a repository's earlier
  names, whose entries it takes over with their ids), the GitHub topic `autark-skills`, then the topics `agent-skills` and
  `claude-skills` (the top 300 each by stars; a repository with fewer than 3 stars – `MIN_OPEN_STARS` – is not taken).
- **Within GitHub's limits**: the run's token has 1,000 REST requests an hour. The crawler gathers the sources first, then
  reads the repositories checked longest ago first (`checked` in `state/repos.json`; one never checked comes first) and
  stops near the limit – the rest follows on the next day, so every repository gets its turn.
- **Taken**: every folder with a `SKILL.md` (Agent Skills format: `name` and `description` in the front matter), body up to
  60,000 characters, text files beside it up to 30 files / 200,000 characters (binaries skipped), up to 500 skills a
  repository; forks only when curated; an archived repository is kept, not refreshed.
- **Test folders left out**: a skill below `test`, `tests`, `__tests__`, `testdata`, `test-data`, `fixtures`, `__fixtures__`
  or `benchmarks` is a project's test material. On 1 January 2027 the samples of a security scanner, real malware among
  them, stood in the catalogue that way. `examples` and `specs` stay: many real skills live there. A skill's own folder
  may be called `test`; a `path` in `sources.json` that leads into such a folder counts from there.
- **Licence** (04.12.2026, owner: an index like a search engine – every public skill, its licence shown, not a gate): the
  index keeps only name, description, stars and a link to a pinned commit; the user's own app reads the text from GitHub.
  The entry's `license` is the SPDX id when it is an open one – MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD,
  Unlicense, CC0-1.0, CC-BY-4.0, MPL-2.0 – from the skill's own `license` front matter, else the repository's (when the
  front matter only points to a file, or the repository has none, the licence text in the skill's own folder decides);
  otherwise the words as found (clipped to 80 characters), else `none`. Two limits stay where text would be passed on: a
  team's share of a skill built on an entry whose licence is not open is refused by the app, and an author who asks not to
  be listed is left out (below).
- **Excluded**: `sources.json` is `{ "sources": [...], "excluded": [{ "repo": "owner/name", "why": "..." }] }`. An excluded
  repository is never crawled and its entries leave the index.
- **Ids**: an entry found again (same repository and folder) keeps its id, also while it is gone; a new one is `<name>`,
  else `<name>--<owner>`, else `<name>--<owner>-<repo>`, else that and 8 hex of its hash – never an id a shared entry
  holds. A copy of a text another entry shows (same hash) is not listed twice.
- **Updates**: per repository one GitHub call (stars, licence, `pushed_at`); an unchanged head only moves the stars, a
  changed one is read again (each entry then points at the new commit), skills that vanished are kept as `gone` (their id
  and ratings stay should they return), a repository that is gone hides all its entries.

`node crawl.mjs --index <checkout> [--dry-run] [--only owner/repo] [--limit N] [--force]`: `--dry-run` prints
what it would write and needs no checkout (a curated name that does not resolve on GitHub fails it); `--only` reads one
repository; `--limit` stops after N repositories; `--force` reads repositories whose head did not change. On a machine
without a working git, `--checkout <dir>` (with `--only`) reads a folder already on disk. Environment: `GITHUB_TOKEN`
(read-only API calls). It ends with a report: repositories seen and read, skills taken, updated, gone, and what was skipped
and why.

### Publishing your own skills

Anyone can put skills into the library without asking: a **public GitHub repository** with Agent Skills folders and the
repository **topic `autark-skills`** (the topics `agent-skills` and `claude-skills` with 3 stars are found too). The next
daily crawl takes them in, with their licence shown.

**Not wanted in the library?** The author of a repository opens an issue; one line `{ "repo": "owner/name", "why": "..." }`
in `excluded` of `sources.json` then leaves the repository out and removes its entries at the next crawl.

## Taking an entry out

[`takeout.mjs`](takeout.mjs) takes single entries out of the library that is live, also while the daily update is paused.
Every other row stays as it was. Without `--write` it only shows what would go and prints the command for the real run:

```
node services/library/takeout.mjs <entry id>                                                  look
node services/library/takeout.mjs <entry id> --write --head <commit> --backup <new folder>     take it out
node services/library/takeout.mjs --undo <that folder> --write                                 put the former catalogue back
node services/library/takeout.mjs --rows <name>   then   --row <id>                            a share that is not listed yet
```

`GH_TOKEN` needs `contents: write`. For a text a team shared, `AUTARK_FIRESTORE_ACCOUNT` holds a service account with
`datastore.entities.get`, `.list` and `.delete`: its rows in `libshare` are deleted too, for good. Without it the run ends
with exit code 2 and the row is still there.

**If a run breaks off**, look again without `--write`. "Taken out already" means it is done. If it says that the catalogue is
missing or does not match its meta, no Autark can load a new library until `--undo` has put the former one back; keep the
backup folder for that. While a run writes, the branch `library-takeout` stands: a second run stops before it changes anything,
and a branch left behind is taken over after 10 minutes. With `--repo` (a rehearsal) the rows in Firestore stay.

**It stays out** by `state/taken-out.json`, which `intake.mjs`, `crawl.mjs` and `build.mjs` read. The id alone is not
enough: it holds while the folder stays in its repository, whatever its text becomes; a copy in another place gets another
id, so the text's hash is listed too. A changed text in another place passes both – a harmful repository belongs in
`excluded` of [`sources.json`](sources.json). For a shared text the list keeps a hash of its sender's key and the name, so
that it names neither. **To let one back in**, delete its line in that file; the next daily update lists a crawled entry again.

**Out of its reach:**

- an Autark that is running keeps its own copy of the catalogue until it looks again (at most once an hour, when somebody
  uses the library);
- what somebody saved as a skill of their own, and what an agent has already read;
- the older commits of `library-index`, which still hold a shared text for whoever knows the commit, and the name and
  description in `state/repos.json`. Erasing those takes a rewritten branch and GitHub's support. A secret that was shared
  is public: replace it;
- a crawled text at its author's repository.

## Honest limit

Ratings are an open ballot: a rater is a key, and a key is cheaper to make than an address. What bounds it: the ranking's
Bayesian mean (five phantom votes of three stars), at most ±35 % on an entry that matches, the daily limits per key,
trusted sources never hidden, and every change of the index a public, revertible commit.

## The owner's steps

1. Deploy the Firestore rules once (the file grew by `libsig` and `libshare`) – as with every rules change.
2. Only if entries that teams shared in the old service should move along: `node services/library/takeover.mjs` (with your
   wrangler login) says how many there are – zero means nothing to do; `--write` then puts them into `library-index` in one
   commit pushed with your git login. Entries of open-source repositories come back by the crawl.
3. Afterwards, in your own time: delete the old Cloudflare Worker, its D1 database and its DNS record, and the repository
   secret the old daily crawl used, if it was ever set.

If the first run of `library.yml` cannot push its branch or make its release (403): Settings › Actions › General ›
Workflow permissions › Read and write. By hand: `gh workflow run library.yml --repo teydra/OpenAutark` (add
`-f crawl=true` to read GitHub now, `-f dry=true` to upload and push nothing).

## Tests

`node --test` in this folder (Node 24; `node --test test/` does not work there – a folder is not a test file) runs, with
no network: `test/crawl.test.mjs` (the crawler on fixture folders, through the real index store),
`test/intake.test.mjs` (the signature fixture, replays, limits, names, key patterns, the Firestore reads with a fake fetch),
`test/build.test.mjs` (the catalogue and its meta, the 20,000 bound and its order, the hide rule, notes, what was taken
out), `test/takeout.test.mjs` (the removal on a made-up GitHub and Firestore) and `test/takeover.test.mjs`. The rules run in the
Firestore emulator: `node services/firestore-rules/run.mjs` (Java 21+ and the Firebase CLI).
