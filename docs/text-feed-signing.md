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
5. Per text (unchanged): path known to the shipped manifest and in `prompts/` or `skills/`, `v` higher than in use, written for
   this app version, sha256 of the bytes matches the signed manifest.

Anything else is logged and skipped. The cache and the built-in texts stay in force; a rejected look changes nothing.
**Fail closed:** `FEED_KEYS` is empty in this change, so no remote text is taken until the owner pins a public key.

## Known limits (documented, not solved here)

- **S1 Rollback / inflated `v`:** a validly signed manifest can still carry a text with an inflated `v`; the per-text `v` only
  ever grows, so a bad text with a high `v` is replaced only by a still higher `v` (or an app update that ships a higher one).
  The replay watermark stops old *manifests*, not a wrongly signed new one.
- **S2 Version compatibility:** `minApp`/`maxApp` stay manifest data, signed but not otherwise validated against what a text
  needs; an app older than the signing format never takes anything (it has no verifier).
- **S3 Revocation:** a leaked or wrong key is removed by an app release without it (until then the old app trusts it);
  there is no remote revocation list or key-expiry. A mis-signed manifest is superseded by signing a higher sequence.
- **S4 Privilege-relevant standard prompts/skills:** the signature says *who* published a text, not that its content is safe.
  The feed only brings `prompts/` and `skills/` (never `security/` or tasks), and the content review before signing is the control.
- The shipped manifest/app installer is trusted as before (code signing of the release); local write access to the data folder
  or database is out of scope (a local attacker could also edit the state).
- A damaged watermark record falls back to the shipped manifest's sequence (a store that cannot be read fails the look).
- No transparency log: the signer's own ledger is the only record of what was signed.

## Provisioning the key (separate, offline, by the owner)

Requirements for the signing key and the offline signing device:

1. **Generate on the signing device only**, offline (air-gapped or at least no browser/agent/CI on it), with a vetted tool
   (`openssl genpkey -algorithm ed25519`, or a hardware token that supports Ed25519: YubiKey 5 / Nitrokey 3). Prefer a token with
   touch-to-sign; otherwise an encrypted PKCS#8 PEM with a strong passphrase. The private key is **dedicated to the text feed** – no
   other use (the signature is over bare manifest bytes, there is no domain separation).
2. **Never** in the repository, GitHub Actions/secrets, a chat, the agents' secrets catalog or any cloud-synced folder.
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
