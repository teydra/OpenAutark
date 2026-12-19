# The text feed

Every installed Autark takes its AI texts (`apps/desktop/resources/prompts`, `skills`, `tasks`) from GitHub, without an app
update – but only texts a person released. The security texts (`resources/security`) are the exception: they come with a
release and never through the feed. The scripts do not sign one, and an app passes over one that is in a signed list. This
page is the setup and the daily way; how the app reads the feed is in the headers of `apps/desktop/src/runtime/texts/*.ts`.

**State: off.** `apps/desktop/src/runtime/texts/feed-keys.ts` holds no key. Until it does, no app asks GitHub and every app
uses the texts it was built with.

## The way of a text

1. A pull request changes a text. `node scripts/texts-manifest.mjs` gives it its new version and counts what it uses.
2. On main, the workflow **Text feed** shows the changed lines and waits.
3. The reviewer reads them and approves. Only then does a job get the key, and it signs the list of all texts with their
   sums and a serial that only grows.
4. The next job checks the result as an app would and publishes it to the branch `texts-feed`.
5. Apps look every few hours, before a new session and after a compaction. They refuse a feed without a signature of a key
   they hold, with a lower serial than theirs, or with a text whose bytes do not match. Without GitHub they keep the last
   texts they took from it.

### Which apps a text reaches

- An app that lacks a tool or placeholder a text uses keeps the version it has.
- A changed **prompt** goes only to apps from the version main has at that moment, unless its first comment names a window:
  `minApp: 0.3.30`, `maxApp: 0.3.69`. A **skill** or **task** goes to every app that has what it uses; one that speaks of
  something else a version brought names its `minApp`.
- A text that leans on code no release holds yet names the coming version itself: main's version is still the old one then.
- **A fix for a bad text has to reach every app that took the bad one.** So it uses no new tool or placeholder, carries no
  narrow window, and a prompt names a `minApp` as old as the bad text's. The summary prints the reach of every text.

## Setup, once, by the owner

The order matters: GitHub creates a missing environment without any rule when a job names it. The workflow refuses to go on
then, and it stays off until the last step.

1. **A second GitHub account as reviewer**, with write access to the repository, two-factor on, and not signed in on a PC
   where agents work. Its recovery mail and its second factor are out of the agents' reach too: a mailbox and a device no
   agent can open. Approve only from there. A reviewer whose login an agent can use, or reset, is no second person.
2. **The environment.** Settings → Environments → New environment → `texts-signing`:
   - Required reviewers: that account. Tick **Prevent self-review**.
   - Untick **Allow administrators to bypass configured protection rules**.
   - Deployment branches and tags → Selected branches and tags → one rule, the branch `main`.
3. **The key**, on a PC where no agent works, in a checkout of main:

   ```
   cd apps/desktop
   node scripts/texts-feed.mjs keygen <a file outside the repository>
   ```

   It writes the private key to the file and prints the public line.
4. **The secret.** In the environment `texts-signing` (not in the repository's secrets) → Add environment secret →
   `TEXTS_FEED_KEY` = the whole content of the file. Put a copy into a password manager no agent can open, then delete the
   file.
5. **The switch.** A pull request that puts the public line into `FEED_KEYS` in `feed-keys.ts` (and takes back the line in
   `test/unit/texts/feed-script.test.ts` that expects the list to be empty). From the next release on, apps read the feed;
   older apps do not.
6. **The first run, before that release goes out.** Run **Text feed** by hand (Actions → Text feed → Run workflow, on main),
   approve it and watch it through "Publish to texts-feed" to the end. The release with the key follows after that.
7. **The branch.** The first run creates `texts-feed`. Settings → Rules → Rulesets → New branch ruleset for `texts-feed`:
   tick **Restrict deletions** and **Block force pushes**. The newest serial is read from that branch's history.

A release build reads the newest signed serial from `texts-feed` and puts it into the app, so a fresh install refuses a feed
older than its own release. It also stops when main has newer texts than the tagged commit: tag last, after the last text
merge.

## Before approving

- Open the compare link in the summary **on GitHub itself**. The summary is written by code of that same commit.
- If it says that what signs the texts changed too, read those files first: approving runs them with the key.
- A run nobody expected is not approved.

## What this does not stop

- Someone with an administrator's login can change the environment's rules. Agents on the owner's PC use the owner's GitHub
  login; what keeps the key from them is that they do not do this, and that the audit log shows it.
- A reviewer who approves without reading.
- Once released, a text can be replaced by a newer one, but an app that took it has read it.

## A new key, a lost key

- **Replace:** make a new key, ship its public line beside the old one, wait until the apps have that release, change the
  secret, and take the old line out a release later.
- **Stolen:** delete the secret, and release an app without its line. An app drops everything that key signed as soon as its
  line is gone; apps that do not update keep trusting it.
- **Lost:** as stolen, with a new key in the same release. Until then the apps keep the last texts.
