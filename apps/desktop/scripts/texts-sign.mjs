// Signs or verifies resources/texts.json (KI-Texte 03.12.2026) – the OFFLINE step of the signed text feed (src/runtime/texts/trust.ts).
//   node scripts/texts-sign.mjs --verify                          exit 1 unless resources/texts.json.sig is a valid signature, by a pinned key, of the exact bytes of resources/texts.json
//   node scripts/texts-sign.mjs --key <private.pem> --ledger <file>   sign (on the signer's own machine only)
// Signing refuses: a manifest that is not current (npm run texts:manifest), a key file inside this repository, a key whose public half is
// not pinned in FEED_KEYS, a sequence lower than – or equal with another digest than – the last one the ledger recorded (the same replay
// rule the app applies), and a signature that does not verify afterwards. The private key is read from its file once and never printed or copied.
// `--pinned <json>` (a list of {publicKey}) replaces FEED_KEYS and `--out <file>` the output, for rehearsals and the unit test with throw-away keys only.
// Owns: the signature file's production. Never: creates a key, touches the network or git, or runs in CI (CI only verifies).

import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkReplay, digestOf, FEED_KEYS, keyIdOf, loadKeys, verifyManifest } from '../src/runtime/texts/trust.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = path.resolve(here, '..');
const repo = path.resolve(app, '..', '..');
const manifestFile = path.join(app, 'resources', 'texts.json');

function arg(name) {
  const at = process.argv.indexOf(name);
  return at >= 0 ? process.argv[at + 1] : undefined;
}
function fail(message) {
  console.error(`texts-sign: ${message}`);
  process.exit(1);
}

const pinned = arg('--pinned') ? JSON.parse(readFileSync(arg('--pinned'), 'utf8')) : FEED_KEYS;
const outFile = arg('--out') ?? `${manifestFile}.sig`;
const bytes = readFileSync(manifestFile);

if (process.argv.includes('--verify')) {
  if (!existsSync(outFile)) fail('no signature file next to the manifest');
  try {
    const id = verifyManifest(bytes, readFileSync(outFile), pinned);
    console.log(`texts.json is signed by ${id} (sha256 ${digestOf(bytes)})`);
  } catch (error) { fail(error.message); }
} else {
  const keyPath = arg('--key');
  const ledgerPath = arg('--ledger');
  if (!keyPath || !ledgerPath) fail('usage: --key <private.pem outside this repository> --ledger <file outside this repository> (or --verify)');
  for (const file of [keyPath, ledgerPath]) {
    const relative = path.relative(repo, path.resolve(file));
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) fail(`${file} lies inside the repository – keep keys and the ledger outside it`);
  }
  if (!loadKeys(pinned).length) fail('no key is pinned in the app (src/runtime/texts/trust.ts FEED_KEYS) – nothing to sign for');
  if (!manifestOk()) fail('resources/texts.json is not current – run `npm run texts:manifest`, review and commit it first');
  const manifest = JSON.parse(bytes.toString('utf8'));
  const sequence = manifest.sequence;
  const digest = digestOf(bytes);
  try { checkReplay({ sequence, digest }, readLedger(ledgerPath)); } catch (error) { fail(`${error.message} – refusing to sign it`); }
  const privateKey = createPrivateKey(readFileSync(keyPath));
  if (privateKey.asymmetricKeyType !== 'ed25519') fail('the key is not an Ed25519 key');
  const raw = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
  const keyId = keyIdOf(raw);
  if (!loadKeys(pinned).some((key) => key.id === keyId)) fail(`the public key ${keyId} is not pinned in the app – refusing to sign`);
  const signature = sign(null, bytes, privateKey);
  const file = `${JSON.stringify({ format: 1, alg: 'ed25519', keyId, sig: signature.toString('base64') })}\n`;
  try { verifyManifest(bytes, Buffer.from(file), pinned); } catch (error) { fail(`the fresh signature does not verify: ${error.message}`); }
  mkdirSync(path.dirname(path.resolve(ledgerPath)), { recursive: true });
  writeFileSync(ledgerPath, `${JSON.stringify({ sequence, digest })}\n`);
  writeFileSync(outFile, file);
  console.log(`signed resources/texts.json: sequence ${sequence}, sha256 ${digest}, key ${keyId}`);
}

function manifestOk() {
  try { execFileSync(process.execPath, [path.join(here, 'texts-manifest.mjs'), '--check'], { stdio: 'pipe' }); return true; } catch { return false; }
}

function readLedger(file) {
  if (!existsSync(file)) return undefined;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (Number.isSafeInteger(value.sequence) && typeof value.digest === 'string') return value;
  } catch { /* unreadable */ }
  fail(`the ledger ${file} is unreadable – restore it from the signer's backup, do not start a new one`);
}
