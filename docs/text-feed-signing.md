# Signed text feed

GitHub `main` is not trusted by itself. The app takes a newer prompt or skill text from the feed only when the manifest that
names it carries a valid Ed25519 signature of a key pinned **inside the app**. Anyone who can write to `main` (a stolen token,
a wrongly merged PR, a compromised Action) can change a text and its checksum together – but cannot sign.

## What the app checks (`src/runtime/texts/trust.ts`, `feed.ts`)

1. It fetches `texts.json` and `texts.json.sig` (`{"format":1,"alg":"ed25519","keyId":"ed25519:<16 hex>","sig":"<base64, 64 bytes>"}`).
2. The signature is verified over the **exact bytes** of `texts.json` against `FEED_KEYS` – before the manifest is decoded or parsed.
3. The manifest's `sequence` (grows by one with every content change, written by `npm run texts:manifest`) must not be lower than
   the watermark – the higher of what the app ships and what this company accepted last (persisted in kv `texts-feed/watermark`,
   survives restarts) – and must not equal it with another sha256 of the manifest bytes.
4. The watermark is stored **before** any text is fetched. The same signed manifest (same sequence, same digest) is accepted again,
   so a look that stopped half way (byte or time budget, a failed download, a full cache, a state that could not be stored) is
   finished by the next look; texts already taken are skipped by their per-text `v`.
5. Per text: path known to the shipped manifest **and on the explicit allowlist** `FEED_TEXTS` (`standard.ts`, see Scope), `v` higher
   than in use, written for this app version, sha256 of the bytes matches the signed manifest.

Anything else is logged and skipped. The cache and the built-in texts stay in force; a rejected look changes nothing.
**Fail closed:** `FEED_KEYS` is empty in this change, so no remote text is taken until the owner pins a public key.

## Scope: what the feed may bring (`FEED_TEXTS`, `standard.ts`)

An **explicit allowlist of exact paths**, not folders (Konrad, 03.12.2026: skills with rules on accounts, money, phone or security, and
`security/`, stay built in). Today it names nine paths: eight plain craft skills – `app-look`, `briefing`, `competing-attempts`, `day`,
`design-together`, `ffmpeg-editing`, `remotion-video`, `writing-style` – and **one prompt fragment, `prompts/work-style.md`**.
Everything else – **the standard prompts themselves** (`standard-agent.md`, `standard-manager.md` and every other file of `prompts/`; they carry
the account, money, phone, outbound and security rules too), `security/`, `tasks/` and every other skill – is the app's own, whatever a
signed manifest says.

### The one prompt text the feed may bring: `prompts/work-style.md` (05.12.2026)

It is a flat text fragment, **not a security policy and not a replacement of a standard**. Its limits are checked by `texts/work-style.ts`:
at most 9,000 characters; exactly the three sections `## Judgment`, `## Carrying work`, `## Chats` once each, in that order, each with at least one
line; every body line is a single `- ` bullet (no other headings, nested blocks or continuation lines); no comments, control or format
characters; no placeholder other than `{{user_name}}`. A copy that does not parse is not taken (`feed.ts`), not read from the cache
(`standard.ts`) and not used by the prompt builder (`context/templates.ts`) – the shipped fragment stands.

- **Where it enters:** a single `[[work-style]]` slot inside the standard's "# How I work" (`org/standard.ts`). A worker standard takes all three
  sections; a manager standard takes only the `## Chats` bullets (its Leading and Judgment are its own fixed text).
- **What stays fixed and built in:** everything else in both standards – the opening, the rules on what is theirs to know and on attention, steps
  others see, what cannot be undone, the chat mechanics, trust and memory. A fragment taken from the feed gets one fixed line appended: where the
  work-style text conflicts with the fixed instructions, the fixed text takes precedence. That line is an instruction to the model, **not enforcement**.
- **Who does not get it from the feed:** an agent whose own SYSTEM.md has a "# How I work" section, and – per standard – the agents of a company that
  replaced that standard (`standard-agent.md` or `standard-manager.md`) with its own copy (`<data>/prompts/`). Such a copy gets the **bundled** fragment
  if it keeps the `[[work-style]]` slot (none without the slot); it does not opt into an online rewrite.
- **Why only this:** it holds the style of working (how to read a request, carry work to its end, report in chats), which is what a text round
  changes most often. The rules that cost something when they are wrong are not in it. It is still prompt text that every agent reads, so it is
  reviewed like a standard (G2).
- **Tests:** `test/unit/texts/work-style.test.ts` covers the grammar, the slot and the fallbacks. Tests that look for a sentence of "How I work" read the
  composed offline standard (`test/unit/context/composed-standard.ts`: shipped standard plus shipped fragment, no feed), not the raw `standard-*.md`,
  because a sentence may live in the fragment.

- The match is exact and case-sensitive; the path must also pass the portable-path rules. A path outside the list is never asked for.
- A copy the state names for a path that is *not* on the list (a cache an earlier build wrote under the folder rule) is **not applied any
  more**: the shipped text stands, and `start()` drops the name from the state (`prune()`). The object file is left where it is.
- A company's or an agent's own copy (`<data>/<rel>`, `<data>/agents/<id>/<rel>`) is read by `context/templates.ts` / `security/topics.ts`
  above the standard and is unchanged by this.
- Text contents are untouched; adding a path to the list is a reviewed code change like any other, and **Noah reviews every change of a
  standard prompt or skill before it is signed** (open gate G2).

## Known limits (documented, not solved here)

- **S1 Rollback / inflated `v`:** a validly signed manifest can still carry a text with an inflated `v`; the per-text `v` only
  ever grows, so a bad text with a high `v` is replaced only by a still higher `v` (or an app update that ships a higher one).
  The replay watermark stops old *manifests*, not a wrongly signed new one.
- **S2 Version compatibility:** `minApp`/`maxApp` stay manifest data, signed but not otherwise validated against what a text
  needs; an app older than the signing format never takes anything (it has no verifier).
- **S3 Revocation:** a leaked or wrong key is removed by an app release without it (until then the old app trusts it);
  there is no remote revocation list or key-expiry. A mis-signed manifest is superseded by signing a higher sequence.
- **S4 Privilege-relevant standard prompts/skills:** the signature says *who* published a text, not that its content is safe.
  The feed brings only the paths on the explicit allowlist: eight plain craft skills and the work-style fragment (never a standard prompt, `security/` or tasks).
  Even that fragment is text every agent reads and weighs: its grammar and the fixed rules around it limit what it can say, but a signed fragment can still
  change how agents work, and the model, not code, decides how it reads a conflict with the fixed text. The content review before signing is the control.
- The shipped manifest/app installer is trusted as before (code signing of the release); local write access to the data folder
  or database is out of scope (a local attacker could also edit the state).
- **Damaged watermark record:** a stored watermark that exists but is not well-formed (wrong shape, sequence below 1, a value that is not JSON)
  is **refused**: the look fails closed (reason `the stored replay watermark is damaged` in Settings › Models) and takes nothing, so no
  older signed manifest can slip in by damaging the record. Only a missing record means the shipped floor applies. The record is left as
  it is; repairing it (deleting kv `texts-feed/watermark` to return to the shipped floor, or restoring a backup) is a deliberate act of the
  owner – there is no automatic repair. A store that cannot be read also fails the look.
- No transparency log: the signer's own ledger is the only record of what was signed.

## Signing runbook and open gates (03.12.2026)

Decided (Konrad #1801): signing happens **only on teydra-notebook (device 2)**, with the key held as a **vault handle (Tresor-Handle)** –
never on teydra-server, never in GitHub Actions, never in a chat. This change **provisions nothing**: no key, no pin, no signature, no network run.
`FEED_KEYS` stays `[]`, so no remote text is taken by any build until the gates below are closed and a key is pinned in a reviewed PR.

| Gate | What is open | Closed when |
|---|---|---|
| **G1 Vault handle** | The key entry (dedicated Ed25519 key, text feed only) does not exist yet; its handle is not named | the owner/Konrad creates it on teydra-notebook and the handle's name is recorded here; its public half (raw 32 bytes, base64) is pinned in `FEED_KEYS` by a reviewed PR |
| **G2 Noah's review** | Every change of a standard prompt, of the work-style fragment or of a skill (and of `FEED_TEXTS`) must be reviewed by Noah **before** it is signed | Noah's review of the exact `texts.json` and the text diff of the PR head is recorded on the PR before each signature |
| **G3 Signing entry** | `scripts/texts-sign.mjs` today **requires `--key <private.pem>`, a key file on disk** (outside the repository) and `--ledger <file>`. A vault handle (`secret://…`) resolves to a value only as an environment variable of a command; the script reads none, so the runbook below cannot be run as written | a signer entry exists that takes the key from the vault without leaving a key file behind (e.g. `--key-env NAME`, read once, with the variable removed from the environment of the child process the script starts for `texts-manifest.mjs --check`) – or the owner decides to use an encrypted PEM on the notebook; to be built and reviewed separately, with throw-away keys only |

Runbook once G1–G3 are closed (on teydra-notebook only):

1. `npm run texts:manifest` → review `resources/texts.json` and the text diff; Noah's review recorded (G2).
2. `node scripts/texts-sign.mjs --key <key entry per G3> --ledger <ledger outside the repository, on the notebook, backed up>`; the script
   refuses a manifest that is not current, a key inside the repository, an unpinned key, a lower sequence or another digest under a signed
   sequence, and checks the fresh signature before it writes `resources/texts.json.sig`.
3. `node scripts/texts-sign.mjs --verify` (read-only; this is also what CI does), then commit `texts.json.sig` as the last commit of the PR.
4. Note date, sequence, digest, key id out of band.

## Provisioning the key (separate, offline, by the owner)

Requirements for the signing key and the offline signing device (the device is teydra-notebook, see above; where this list says "secrets
catalog" read it with the decision above: the key lives only as the dedicated vault entry on that notebook, and the script, not an agent's
chat or tool output, is the only reader):

1. **Generate on the signing device only**, offline (air-gapped or at least no browser/agent/CI on it), with a vetted tool
   (`openssl genpkey -algorithm ed25519`, or a hardware token that supports Ed25519: YubiKey 5 / Nitrokey 3). Prefer a token with
   touch-to-sign; otherwise an encrypted PKCS#8 PEM with a strong passphrase. The private key is **dedicated to the text feed** – no
   other use (the signature is over bare manifest bytes, there is no domain separation).
2. **Never** in the repository, GitHub Actions/secrets, a chat, on teydra-server, in any other secrets store than the one dedicated vault
   entry on teydra-notebook (G1), or in any cloud-synced folder.
   `texts-sign.mjs` refuses a key or ledger path inside the repository.
3. **Backup:** two encrypted copies in two physical places, restore tested once; the passphrase separate from the key.
   Losing the key means shipping an app update with a new pinned key.
4. **Pin the public key** (raw 32 bytes, base64) in `FEED_KEYS` via a reviewed PR; keep a rotation window: add the new key,
   release, sign with it, remove the old key in a later release. The key id printed by the script must match the one the
   reviewer sees. Verify the pin against the key on the device (not copied through a chat) before release.
5. **Sign only after review** of the exact `texts.json` and the text diff of the PR head: `npm run texts:manifest`, review,
   then `node scripts/texts-sign.mjs --key <pem> --ledger <ledger.json>` on the signing device; commit `resources/texts.json.sig`
   as the last commit of the same PR (text + manifest + signature in one PR; the signature does not change `texts.json`). Any later
   change of the texts or manifest needs a new signature – CI (`trust.test.ts`) fails once a key is pinned and the signature does not match.
6. **Ledger:** `--ledger` keeps the highest sequence and digest signed so far on the device (outside the repository, backed up with
   the key); the script refuses to sign a lower sequence or another digest under a signed sequence.
7. **Signer access control:** one named person holds the key/token; signing is a deliberate local act, not triggered by CI, a bot
   or a token that merges PRs; keep an out-of-band record (date, sequence, digest) of what was signed.
8. **CI stays read-only:** CI only verifies (`texts:manifest --check`, unit tests); it holds no key and no write permission.
   `main` protection (PR required, no force push/deletion, required checks) is a separate repository setting.
9. **Emergency:** to retract a bad signed text, sign a new manifest with a higher sequence and a higher `v`; to retire a key, ship an
   app release without it.
