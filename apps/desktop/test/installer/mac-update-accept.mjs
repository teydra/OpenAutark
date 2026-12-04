// Isolated test of the Mac self-update of Autark: does the self-updater of the published 0.3.28 put the exact signed 0.3.29 ZIP
// of a release candidate (the pinned, unpublished DRAFT 468868113 of teydra/OpenAutark, written by Felix's tagless signing
// route v4 of mac-release-staging.yml) in place? Three separate proofs (Felix #234, Konrad #433/#435):
//   swap:    the click's equivalent starts a download; the run's ZIP is fetched exactly once and its bytes are the run's
//            (GitHub's sha256 of the upload, the feed's sha512); update-downloaded; the real helper runs; the bundle is swapped;
//            no failure mark, no staging left; same bundle ID; the new bundle is 0.3.29, signed by the Team ID with hardened
//            runtime and secure timestamp, accepted by Gatekeeper as Notarized Developer ID, carrying a stapled ticket.
//   restart: the new version runs (system.version, packaged, a new process) and starts without the repair page.
//   data:    the synthetic profile of 0.3.28 (invented content only) is the same through the new version, the files of memory
//            and workspace are byte-identical, and the data schema is the one the tested commit expects.
// What runs is the product's own code: apps/desktop/src/main/updates/mac-self-update.ts of the 0.3.28 source (OLD_COMMIT,
// a second checkout; imported by Node without a build) with its real run, spawnHelper and quit. Only two seams are test
// stand-ins: the inner updater (it offers the version of the pinned latest-mac.yml) and fetch (it serves the pinned ZIP from
// a local file; the address is https://local-test-feed.invalid/<zip>, a name that never resolves). No change to a bundle, to
// app-update.yml, to the runner's name resolution, to Gatekeeper, TLS or the trust store (Konrad #431/#433, Felix #234); no
// quarantine is removed to make a check pass (Konrad #433): where 0.3.28 runs translocated and its own capability check turns
// the updater off, that is `updater-ready not-proven reason=translocated` and the run fails.
// NOT proven here, stated as such at the end: the button in the UI (`update-ui-button`) and the real GitHub download
// (`github-feed-download`).
// A missing proof never passes: it is `not-proven` or `failed`, and the result fails (Konrad #440, Felix #237).
// Candidate: as in mac-accept.mjs (84155f97) – the run's signed uploads in the pinned draft by their exact names
// `mac-signed-<run>-<attempt>-<product sha>-…`, found through the signing run (approved workflow, workflow_dispatch on main,
// attempt 1, success), its marked unsigned build artifact, GitHub's own sha256 of each upload (uploaded by Actions inside the
// run's time), SHA256SUMS-mac.txt and latest-mac.yml naming exactly that ZIP. Felix's private handoff (asset IDs, hashes) is
// checked once, locally, by `mac-accept.mjs handoff` (no handoff mode here); only its checksum is an input, recomputed from the
// authenticated draft by preflight and fetch. It is never committed or printed.
// Paths (one macOS job, attempt 1 only):
//   preflight (Linux): the pinned draft and its target commit; the signing run, its artifact and the signed uploads by exact
//             name with GitHub's digest; the feed and sums name exactly the run's ZIP, with its size and sha512; the updater's
//             source of 0.3.28 equals the tested commit's (git diff --quiet); the data schema the tested commit expects.
//   fetch:    the one step with the token – the run's ZIP and latest-mac.yml from the draft into WORK, nothing installed.
//   run:      no token (it refuses one): 0.3.28 as the customer downloaded it (the published notarized DMG, public, hash fixed
//             here), the synthetic profile, then the update as above.
// Inputs: apps/desktop/test/installer/mac-update-inputs.env (added by the marked push that starts the run): `signing_run=<id>`
// (public anyway) and `handoff_sha256=<hex>`, the sha256 of Felix's whole handoff in one serialization (handoffSerial), which
// preflight and fetch recompute from the freshly authenticated draft and stop on any difference (Konrad #442). Single asset
// IDs and hashes and the release tag are not inputs, and never committed or printed.
// Public log (the repository is public): only fixed lines `AUTARK-MAC-UPDATE <path> <step> ok|failed|not-proven` with verdict
// words, the version, Team ID, the tested commit (12 characters), exit codes, counts and the schema version. No asset or
// release or run IDs, file names, hashes (not even prefixes), sizes, file contents, tokens, paths, app logs or raw tool output;
// the public 0.3.28 DMG's hash is fixed in this script and printed only as `sha256=pinned-0.3.28`. Nothing is uploaded;
// nothing is written to the repository or a release.
// Owns: on the runner ~/Applications/Autark.app, ~/Library/Application Support/Autark, ~/Library/Caches/workforce-self-update
// and the files under WORK. Never: publishes, tags, edits a release, uploads an artifact, changes the runner's network or trust
// settings, prints what the app or a tool wrote, or falls back silently to another way.
// Run: node apps/desktop/test/installer/mac-update-accept.mjs preflight|fetch|run   (environment: see `need` below)
//   preflight and fetch read GitHub with GH_TOKEN; run installs and starts apps and has no token (it refuses one).
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MODE = process.argv[2];
if (!['preflight', 'fetch', 'run'].includes(MODE)) { console.log('AUTARK-MAC-UPDATE usage preflight|fetch|run'); process.exit(2); }

// ------------------------------------------------------------------ public status lines

const SAFE = /^[A-Za-z0-9._:+=@-]{1,128}$/;
const results = new Map(); // step -> 'ok' | 'failed' | 'not-proven'
async function report(step, verdict, fields = {}) {
  results.set(step, verdict);
  const detail = Object.entries(fields).map(([key, value]) => ` ${key}=${SAFE.test(String(value)) ? String(value) : 'redacted'}`).join('');
  const line = `AUTARK-MAC-UPDATE ${MODE} ${step} ${verdict}${detail}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, '`' + line + '`  \n').catch(() => {});
}

// Node prints an uncaught error with its stack, paths and message – here only its name goes out.
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (error) => {
    console.log(`AUTARK-MAC-UPDATE ${MODE} path failed error=${event} name=${SAFE.test(String(error?.name)) ? error.name : 'redacted'}`);
    process.exit(1);
  });
}

class Fail extends Error { constructor(code, verdict = 'failed') { super(code); this.code = code; this.verdict = verdict; } }
const fail = (code) => new Fail(code);
const notProven = (code) => new Fail(code, 'not-proven');
const codeOf = (error) => (error instanceof Fail ? error.code : SAFE.test(String(error?.code ?? '')) ? String(error.code) : (error?.name ?? 'error'));

/** One step: its fields on success; a failure ends the path (later steps show as not-run). */
async function step(name, fn) {
  try {
    const fields = (await fn()) ?? {};
    await report(name, 'ok', fields);
    return fields;
  } catch (error) {
    await report(name, error instanceof Fail ? error.verdict : 'failed', { error: codeOf(error), ...(error?.fields ?? {}) });
    throw new Fail('stopped');
  }
}

// ------------------------------------------------------------------ environment

function need(name, pattern) {
  const value = process.env[name] ?? '';
  if (!pattern.test(value)) { console.log(`AUTARK-MAC-UPDATE ${MODE} input failed name=${name}`); process.exit(2); }
  return value;
}
const REPO = need('GITHUB_REPOSITORY', /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/);
// The GitHub token exists only where GitHub is read (preflight, fetch). The run path – installing and starting apps – runs
// without it and refuses to run when one is present (Konrad #435).
if (MODE === 'run' && ['GH_TOKEN', 'GITHUB_TOKEN'].some(name => process.env[name])) { console.log('AUTARK-MAC-UPDATE run input failed reason=token-present'); process.exit(2); }
const TOKEN = MODE === 'run' ? '' : need('GH_TOKEN', /^\S{20,}$/);
const TESTED_COMMIT = need('TESTED_COMMIT', /^[0-9a-f]{40}$/);
const VERSION = need('EXPECTED_VERSION', /^\d+\.\d+\.\d+$/);
const TEAM_ID = need('TEAM_ID', /^[A-Z0-9]{10}$/);
const WORK = MODE === 'preflight' ? '' : path.resolve(need('WORK', /^\/\S+$/));
// run only: the data schema the tested commit expects (read from its source by preflight) and the checkout of the 0.3.28 source.
const EXPECTED_SCHEMA = MODE === 'run' ? need('EXPECTED_SCHEMA', /^\d{3}$/) : '';
const OLD_SRC = MODE === 'run' ? path.resolve(need('OLD_SRC', /^\/\S+$/)) : '';

// The published 0.3.28 – the version the customer has: Developer ID, notarized, public (no token). Its hash is fixed here.
// (autark-mac-universal.dmg of the same release is the NOT notarized preliminary build – never this one.)
const OLD = {
  version: '0.3.28',
  commit: '6e0df48a1a93c93b75f7b5bfc19a6b85838b0ad8',
  dmgName: 'Autark-0.3.28-mac-universal-notarized.dmg',
  dmgSha256: '9dc3606520f97380eb24bb3c70f6fb0f1ce39f33e6f8110fe275c4a1e1c4481a',
  bundleId: 'com.teydralab.workforce',
};
const OLD_DMG_URL = `https://github.com/teydra/OpenAutark/releases/download/v${OLD.version}/${OLD.dmgName}`;
const FEED_HOST = 'local-test-feed.invalid'; // .invalid never resolves (RFC 6761): the test's fetch serves the file, no host is involved

// key=value files: each key once, nothing else.
function keyValues(file, keys, what) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { console.log(`AUTARK-MAC-UPDATE ${MODE} ${what} failed reason=no-file`); process.exit(2); }
  const found = {};
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const m = /^([a-z0-9_]+)=(.*)$/.exec(line);
    if (!m || !(m[1] in keys) || m[1] in found || !keys[m[1]].test(m[2])) { console.log(`AUTARK-MAC-UPDATE ${MODE} ${what} failed reason=bad-line`); process.exit(2); }
    found[m[1]] = m[2];
  }
  const missing = Object.keys(keys).filter(key => !(key in found));
  if (missing.length) { console.log(`AUTARK-MAC-UPDATE ${MODE} ${what} failed reason=missing-key`); process.exit(2); }
  return found;
}
// The public inputs file beside this script, added by the marked push: the signing run's ID, which GitHub's Actions list
// shows publicly anyway, and the handoff's checksum. Asset IDs and hashes are private (Konrad #439/#440): they stay in Felix's
// handoff, which `mac-accept.mjs handoff` checks against the authenticated draft before the push (it is the same run and the
// same uploads); they are never committed or printed.
// handoff_sha256 is the sha256 of the whole handoff in its one serialization (handoffSerial): the runner recomputes it from
// the freshly authenticated draft and stops on any difference, so the local check and the run bind the same uploads while
// the single IDs and file hashes stay private (Konrad #442).
const INPUTS = keyValues(path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac-update-inputs.env'), { signing_run: /^[1-9]\d{0,19}$/, handoff_sha256: /^[0-9a-f]{64}$/ }, 'inputs');
const SIGNING_RUN = INPUTS.signing_run;

// The approved route (Felix's tagless signing v4 in mac-release-staging.yml, Felix #236): one pinned, unpublished draft;
// signed outputs named by run, attempt and product commit; one marked unsigned CI artifact naming the same.
const DRAFT = { id: 468868113, tag: `v${VERSION}-mac-k1`, title: `${VERSION} Mac – Staging – nicht veröffentlichen` };
const SIGNING = {
  workflow: '.github/workflows/mac-release-staging.yml', // the approved signing workflow; changing it is a reviewed commit
  event: 'workflow_dispatch',
  attempt: 1,
  artifact: (run, attempt, sha) => `UNSIGNED-CI-ONLY-NICHT-INSTALLIEREN-mac-staging-${run}-${attempt}-${sha}`,
  prefix: (run, attempt, sha) => `mac-signed-${run}-${attempt}-${sha}-`,
  kinds: { zip: 'autark-mac-universal.zip', dmg: 'autark-mac-universal.dmg', sums: 'SHA256SUMS-mac.txt', feed: 'latest-mac.yml' },
};
const assetName = key => SIGNING.prefix(SIGNING_RUN, SIGNING.attempt, TESTED_COMMIT) + SIGNING.kinds[key];
const HOME = os.homedir();
const APPS = path.join(HOME, 'Applications');
const DATA = path.join(HOME, 'Library', 'Application Support', 'Autark'); // Electron userData of productName "Autark" (first company)
const SELF_UPDATE_CACHE = path.join(HOME, 'Library', 'Caches', 'workforce-self-update'); // updates-wiring.ts macCacheDir()
const PLIST_BUDDY = '/usr/libexec/PlistBuddy';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// ------------------------------------------------------------------ processes (output is kept, never printed)

function run(command, args, { timeout = 180_000, input } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { if (stdout.length < 4_000_000) stdout += chunk; });
    child.stderr.on('data', chunk => { if (stderr.length < 4_000_000) stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.once('error', () => { clearTimeout(timer); resolve({ code: 127, stdout, stderr }); });
    child.once('close', code => { clearTimeout(timer); resolve({ code: code ?? 128, stdout, stderr }); });
    child.stdin.end(input ?? '');
  });
}
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function waitUntil(check, timeoutMs, everyMs = 1000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) return null;
    await pause(everyMs);
  }
}

// ------------------------------------------------------------------ files and hashes

async function hashFile(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm);
  await pipeline(createReadStream(file), hash);
  return hash.digest(encoding);
}
const sha256Text = text => createHash('sha256').update(text).digest('hex');

// ------------------------------------------------------------------ GitHub (drafts need contents: write; nothing here writes)

const API = 'https://api.github.com';
const headers = (accept = 'application/vnd.github+json') => ({ authorization: `Bearer ${TOKEN}`, accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'autark-mac-update' });
async function api(pathname) {
  const response = await fetch(`${API}/${pathname}`, { headers: headers() });
  if (!response.ok) throw fail(`api-${response.status}`);
  return response.json();
}

/** The pinned draft by its numeric ID: unpublished, the approved title and staging tag, the tested commit as target. */
async function draftRelease() {
  const release = await api(`repos/${REPO}/releases/${DRAFT.id}`);
  if (release.id !== DRAFT.id) throw fail('draft-id');
  if (release.draft !== true || release.published_at != null) throw fail('not-an-unpublished-draft');
  if (release.name !== DRAFT.title) throw fail('draft-title');
  if (release.tag_name !== DRAFT.tag) throw fail('draft-tag');
  if (release.target_commitish !== TESTED_COMMIT) throw fail('target-not-tested-commit');
  return release;
}
/**
 * The signing run against GitHub's own records (Konrad #435/#437/#439): the one approved workflow, started by
 * workflow_dispatch on main, in this repository, first attempt, completed with success. Its head_sha is main's (the workflow
 * checks out the product commit), so the product commit comes from the exact names below, which the run sets from its own
 * trusted context (Felix's handoff.py).
 */
async function signingRun() {
  const run = await api(`repos/${REPO}/actions/runs/${SIGNING_RUN}`);
  if (run.id !== Number(SIGNING_RUN)) throw fail('run-id');
  if (run.repository?.full_name !== REPO || run.head_repository?.full_name !== REPO) throw fail('run-other-repository');
  if (run.path !== SIGNING.workflow) throw fail('run-not-approved-workflow');
  if (run.event !== SIGNING.event) throw fail('run-not-dispatched');
  if (run.head_branch !== 'main') throw fail('run-not-from-main');
  if (run.run_attempt !== SIGNING.attempt) throw fail('run-not-first-attempt');
  if (run.status !== 'completed' || run.conclusion !== 'success') throw Object.assign(fail('run-not-successful'), { fields: { status: run.status, conclusion: String(run.conclusion) } });
  const started = Date.parse(run.run_started_at), ended = Date.parse(run.updated_at);
  if (!(started > 0 && ended >= started)) throw fail('run-times');
  return { run, started, ended };
}
/** The run's build artifact: exactly the marked unsigned one with run, attempt and product commit; none naming another commit.
 *  It lives one day (retention-days 1); an expired one still counts when GitHub still lists it, a vanished list is not proof. */
async function buildArtifact() {
  const artifacts = [];
  for (let page = 1; page <= 10; page++) {
    const list = await api(`repos/${REPO}/actions/runs/${SIGNING_RUN}/artifacts?per_page=100&page=${page}`);
    artifacts.push(...(list.artifacts ?? []));
    if ((list.artifacts ?? []).length < 100) break;
  }
  const expected = SIGNING.artifact(SIGNING_RUN, SIGNING.attempt, TESTED_COMMIT);
  const exact = artifacts.filter(item => item.name === expected);
  if (artifacts.some(item => item.name !== expected && /[0-9a-f]{40}/.test(item.name ?? ''))) throw fail('run-names-other-commit');
  if (exact.length === 0) throw notProven('build-artifact-not-listed');
  if (exact.length !== 1) throw fail('build-artifact-not-unique');
  return { artifact: 'exact', expired: exact[0].expired === true ? 'yes' : 'no' };
}
/** The four signed uploads of that run in the draft, by exact name: each exactly once, uploaded, with GitHub's own sha256, by
 *  GitHub Actions while that run was going. A re-upload after the run gets a new ID and a later time and fails here. */
function signedAssets(release, { started, ended }) {
  const assets = {};
  for (const key of Object.keys(SIGNING.kinds)) {
    const name = assetName(key);
    const found = (release.assets ?? []).filter(item => item.name === name);
    if (found.length !== 1) throw Object.assign(fail('signed-asset-not-exactly-once'), { fields: { asset: key, found: found.length } });
    const asset = found[0];
    if (asset.state !== 'uploaded' || !(asset.size > 0)) throw Object.assign(fail('signed-asset-not-uploaded'), { fields: { asset: key } });
    if (!/^sha256:[0-9a-f]{64}$/.test(String(asset.digest ?? ''))) throw Object.assign(fail('signed-asset-without-digest'), { fields: { asset: key } });
    if (asset.uploader?.login !== 'github-actions[bot]') throw Object.assign(fail('signed-asset-not-uploaded-by-actions'), { fields: { asset: key } });
    const created = Date.parse(asset.created_at);
    if (!(created >= started && created <= ended)) throw Object.assign(fail('signed-asset-not-in-run-time'), { fields: { asset: key } });
    assets[key] = { id: asset.id, name, size: asset.size, sha256: asset.digest.slice(7) };
  }
  return assets;
}
/** The handoff in exactly one serialization: a version line, then run, attempt, product commit and per kind (fixed order
 *  zip, dmg, sums, feed) asset ID and sha256, one `key=value` per line, LF, ending in LF. Its sha256 is the commitment. */
function handoffSerial({ run, attempt, product_sha, ids, sha256s }) {
  const lines = ['autark-mac-handoff-v1', `run=${run}`, `attempt=${attempt}`, `product_sha=${product_sha}`];
  for (const key of Object.keys(SIGNING.kinds)) lines.push(`${key}_id=${ids[key]}`, `${key}_sha256=${sha256s[key]}`);
  return lines.join('\n') + '\n';
}
/** The commitment recomputed from the draft's own records of the run's uploads. */
function draftCommitment(assets) {
  const ids = {}, sha256s = {};
  for (const key of Object.keys(SIGNING.kinds)) { ids[key] = assets[key].id; sha256s[key] = assets[key].sha256; }
  return sha256Text(handoffSerial({ run: SIGNING_RUN, attempt: SIGNING.attempt, product_sha: TESTED_COMMIT, ids, sha256s }));
}
/** The run's uploads have to be exactly the ones the handoff names (Konrad #442). */
function commitmentCheck(assets) {
  if (draftCommitment(assets) !== INPUTS.handoff_sha256) throw fail('handoff-sha256-not-draft');
  return 'matches';
}
/** SHA256SUMS-mac.txt of the run: exactly the ZIP and the DMG by their full names, with GitHub's sha256 of each. */
function sumsCheck(text, assets) {
  const lines = text.split('\n').filter(Boolean);
  const entries = lines.map(line => /^([0-9a-f]{64}) {2}(\S+)$/.exec(line));
  if (lines.length !== 2 || entries.some(m => !m)) throw fail('sums-format');
  for (const key of ['zip', 'dmg']) {
    const entry = entries.find(m => m[2] === assets[key].name);
    if (!entry || entry[1] !== assets[key].sha256) throw Object.assign(fail('sums-not-asset'), { fields: { asset: key } });
  }
  return 'matches';
}
/** Downloads one asset through the API; the token goes to api.github.com only (the redirect target gets none). */
async function download(asset, file) {
  const first = await fetch(`${API}/repos/${REPO}/releases/assets/${asset.id}`, { headers: headers('application/octet-stream'), redirect: 'manual' });
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get('location');
    let host = '';
    try { const url = new URL(location ?? ''); host = url.protocol === 'https:' ? url.hostname : ''; } catch { /* not a URL */ }
    if (!DOWNLOAD_HOSTS.has(host)) throw fail('download-redirect-host');
    response = await fetch(location, { headers: { 'user-agent': 'autark-mac-update' }, redirect: 'error' });
  }
  if (!response.ok || !response.body) throw fail(`download-${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
  const size = (await stat(file)).size;
  if (size !== asset.size) throw fail('download-size');
  if (await hashFile(file) !== asset.sha256) throw fail('download-sha256-not-github-digest');
  return size;
}
// Where GitHub sends a release-asset download (as in Felix's handoff.py); any other host fails.
const DOWNLOAD_HOSTS = new Set(['objects.githubusercontent.com', 'release-assets.githubusercontent.com']);

// ------------------------------------------------------------------ macOS checks

async function quarantineOf(target) {
  const out = await run('xattr', ['-p', 'com.apple.quarantine', target]);
  return out.code === 0 ? out.stdout.trim() : null;
}
/** spctl's verdict as words: accepted|rejected and the source ("Notarized Developer ID"). */
async function spctl(args) {
  const out = await run('spctl', args);
  const text = out.stdout + out.stderr;
  const verdict = /: accepted/.test(text) ? 'accepted' : /: rejected/.test(text) ? 'rejected' : 'unknown';
  const source = (/source=([^\n]+)/.exec(text)?.[1] ?? 'none').trim().replace(/\s+/g, '_');
  return { code: out.code, verdict, source };
}
async function gatekeeperExec(app) {
  const result = await spctl(['-a', '-t', 'exec', '-vv', app]);
  if (result.code !== 0 || result.verdict !== 'accepted' || result.source !== 'Notarized_Developer_ID') throw Object.assign(fail('gatekeeper'), { fields: { verdict: result.verdict, source: result.source, exit: result.code } });
  return { verdict: result.verdict, source: result.source };
}
async function stapled(target) {
  const out = await run('xcrun', ['stapler', 'validate', target]);
  if (out.code !== 0) throw Object.assign(fail('no-stapled-ticket'), { fields: { exit: out.code } });
  return { exit: out.code };
}
async function signature(app) {
  const verify = await run('codesign', ['--verify', '--deep', '--strict', app], { timeout: 300_000 });
  if (verify.code !== 0) throw Object.assign(fail('codesign-verify'), { fields: { exit: verify.code } });
  const info = await run('codesign', ['-dv', '--verbose=4', app]);
  const text = info.stdout + info.stderr;
  const team = /^TeamIdentifier=(\S+)$/m.exec(text)?.[1] ?? 'none';
  const devId = /^Authority=Developer ID Application: /m.test(text);
  const hardened = /flags=0x[0-9a-f]+\([^)]*runtime[^)]*\)/.test(text);
  const timestamp = /^Timestamp=/m.test(text);
  if (team !== TEAM_ID) throw Object.assign(fail('team-id'), { fields: { team } });
  if (!devId) throw fail('not-developer-id');
  // A missing proof is no pass (Konrad #440, Felix #237): notarization requires both.
  if (!hardened) throw fail('no-hardened-runtime');
  if (!timestamp) throw fail('no-secure-timestamp');
  return { team, developerId: 'yes', hardenedRuntime: 'yes', timestamp: 'yes' };
}
async function plist(app, key) {
  const out = await run(PLIST_BUDDY, ['-c', `Print :${key}`, path.join(app, 'Contents', 'Info.plist')]);
  if (out.code !== 0) throw fail('plist');
  return out.stdout.trim();
}
async function attach(dmg, mountpoint) {
  await mkdir(mountpoint, { recursive: true });
  const out = await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mountpoint, dmg], { timeout: 300_000 });
  if (out.code !== 0) throw Object.assign(fail('hdiutil-attach'), { fields: { exit: out.code } });
  const apps = (await readdir(mountpoint)).filter(name => name.endsWith('.app'));
  if (apps.length !== 1) throw fail('dmg-not-one-app');
  return path.join(mountpoint, apps[0]);
}
async function detach(mountpoint) { await run('hdiutil', ['detach', mountpoint, '-force'], { timeout: 120_000 }); }
/** Copies the app as Finder would: ditto keeps extended attributes (the quarantine among them). */
async function install(source) {
  await mkdir(APPS, { recursive: true });
  const target = path.join(APPS, path.basename(source));
  if (existsSync(target)) throw fail('app-already-installed');
  const out = await run('ditto', [source, target], { timeout: 300_000 });
  if (out.code !== 0) throw Object.assign(fail('ditto'), { fields: { exit: out.code } });
  return target;
}
const mainPids = async () => (await run('pgrep', ['-x', 'Autark'])).stdout.split('\n').map(Number).filter(Boolean);

// ------------------------------------------------------------------ the app's runtime (runtime.json, WebSocket RPC)

async function runtimeFile() {
  try {
    const info = JSON.parse(await readFile(path.join(DATA, 'runtime.json'), 'utf8'));
    return Number.isInteger(info.port) && typeof info.token === 'string' && Number.isInteger(info.pid) ? info : null;
  } catch { return null; }
}
/** The runtime a start brought up: a runtime.json with a new token whose process lives and answers system.info. */
async function freshRuntime(previousToken, timeoutMs) {
  return waitUntil(async () => {
    const info = await runtimeFile();
    if (!info || info.token === previousToken || !alive(info.pid)) return null;
    let rpc;
    try {
      rpc = await connect(info.port, info.token);
      const system = await rpc.call('system.info');
      return { info, rpc, system };
    } catch { rpc?.close(); return null; }
  }, timeoutMs, 1000);
}
async function connect(port, token, client = 'cli') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { try { ws.close(); } catch { /* closed */ } reject(fail('rpc-connect-timeout')); }, 10_000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(fail('rpc-connect')); }, { once: true });
  });
  ws.send(JSON.stringify({ protocol: 1, token, client }));
  let next = 1;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', (event) => {
    let frame;
    try { frame = JSON.parse(String(event.data)); } catch { return; }
    if (frame.event) { events.push(frame); return; }
    const entry = pending.get(frame.id);
    if (!entry) return;
    pending.delete(frame.id);
    if (frame.error) entry.reject(fail(`rpc-${SAFE.test(String(frame.error.code)) ? frame.error.code : 'error'}`));
    else entry.resolve(frame.result);
  });
  ws.addEventListener('close', () => { for (const entry of pending.values()) entry.reject(fail('rpc-closed')); pending.clear(); });
  return {
    events,
    call(method, params, timeoutMs = 30_000) {
      const id = next++;
      return new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(fail('rpc-closed')); return; }
        const timer = setTimeout(() => { pending.delete(id); reject(fail('rpc-timeout')); }, timeoutMs);
        pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
        ws.send(JSON.stringify(params === undefined ? { id, method } : { id, method, params }));
      });
    },
    close() { try { ws.close(); } catch { /* closed */ } },
  };
}
async function mainLog() { return readFile(path.join(DATA, 'logs', 'main.log'), 'utf8').catch(() => ''); }
/** main.log from the last "starting <version>" on (the start being judged); '' when that start wrote nothing yet. */
async function logOfStart(version) {
  const text = await mainLog();
  const at = text.lastIndexOf(`starting ${version}`);
  return at >= 0 ? text.slice(at) : '';
}
/**
 * Quits like the person does (Quit from the Dock or menu: the quit Apple Event) and waits for the main process to end. Where
 * the runner refuses the Apple Event (Automation permission), SIGTERM – Electron's own orderly quit – and the line says so.
 */
async function quitApp(bundleId) {
  const pids = await mainPids();
  const gone = async ms => waitUntil(async () => ((await mainPids()).length === 0 ? true : null), ms);
  const asked = await run('osascript', ['-e', `with timeout of 20 seconds\ntell application id "${bundleId}" to quit\nend timeout`], { timeout: 40_000 });
  let via = 'apple-event';
  if (!(await gone(asked.code === 0 ? 90_000 : 5_000))) {
    via = 'sigterm';
    for (const pid of await mainPids()) { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } }
    if (!(await gone(60_000))) {
      for (const pid of [...pids, ...await mainPids()]) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
      throw Object.assign(fail('quit-timeout'), { fields: { osascript: asked.code } });
    }
  }
  return { via, osascript: asked.code };
}
async function launch(app, args = []) {
  const out = await run('open', [app, ...(args.length ? ['--args', ...args] : [])], { timeout: 60_000 });
  if (out.code !== 0) throw Object.assign(fail('open'), { fields: { exit: out.code } });
}
async function translocated() {
  const [pid] = await mainPids();
  if (!pid) return 'unknown';
  const out = await run('ps', ['-o', 'comm=', '-p', String(pid)]);
  return out.stdout.includes('/AppTranslocation/') ? 'yes' : 'no';
}

/** Gatekeeper's first-launch question for a downloaded app, answered as the person does ("Open"); a block fails. */
const PROMPT_READ = `tell application "System Events"
  if not (exists process "CoreServicesUIAgent") then return "none"
  tell process "CoreServicesUIAgent"
    if (count of windows) = 0 then return "none"
    set out to ""
    repeat with s in (static texts of window 1)
      set out to out & (value of s as text) & linefeed
    end repeat
    return out & "||" & ((name of every button of window 1) as text)
  end tell
end tell`;
async function firstLaunchPrompt() {
  const out = await run('osascript', ['-e', PROMPT_READ], { timeout: 30_000 });
  if (out.code !== 0) return { kind: 'unreadable' };
  const text = out.stdout;
  if (text.trim() === 'none') return { kind: 'none' };
  if (/damaged|malicious|malware|cannot be opened|can.t be opened|Not Opened|move to (the )?Bin|Move to Trash/i.test(text)) return { kind: 'blocked' };
  if (/downloaded from the Internet/i.test(text) && /\bOpen\b/.test(text.split('||')[1] ?? '')) return { kind: 'confirm' };
  return { kind: 'other' };
}
/** Which system dialog processes show a window right now (names only): a keychain or Gatekeeper question explains a wait. */
async function openDialogs() {
  const script = `set out to ""
tell application "System Events"
  repeat with n in {"CoreServicesUIAgent", "SecurityAgent", "UserNotificationCenter"}
    if exists process n then
      if (count of windows of process n) > 0 then set out to out & n & "+"
    end if
  end repeat
end tell
return out`;
  const out = await run('osascript', ['-e', script], { timeout: 30_000 });
  if (out.code !== 0) return 'unreadable';
  return out.stdout.trim().replace(/\+$/, '') || 'none';
}
async function answerPrompt() {
  const out = await run('osascript', ['-e', 'tell application "System Events" to tell process "CoreServicesUIAgent" to click button "Open" of window 1'], { timeout: 30_000 });
  return out.code === 0;
}

// ------------------------------------------------------------------ latest-mac.yml (electron-builder's flat format)

function parseFeed(text) {
  const unquote = value => value.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
  const feed = { files: [] };
  let file = null;
  for (const line of text.split(/\r?\n/)) {
    let m;
    if ((m = /^ {2}- url: (.+)$/.exec(line))) { file = { url: unquote(m[1]) }; feed.files.push(file); continue; }
    if (file && (m = /^ {4}(sha512|size): (.+)$/.exec(line))) { file[m[1]] = m[1] === 'size' ? Number(unquote(m[2])) : unquote(m[2]); continue; }
    if ((m = /^(version|path|sha512|releaseDate): (.+)$/.exec(line))) { feed[m[1]] = unquote(m[2]); file = null; }
  }
  return feed;
}

// ------------------------------------------------------------------ the paths

// The three proofs (Felix #234), each a group of steps; the group's verdict is the weakest of its steps.
const GROUPS = {
  swap: ['updater-ready', 'update-offer', 'download-start', 'zip-fetched-once', 'update-downloaded', 'helper-started', 'bundle-swapped', 'no-failure-mark', 'no-staging-left', 'bundle-id', 'new-version', 'new-signature', 'new-gatekeeper', 'new-stapler'],
  restart: ['new-runtime', 'no-repair'],
  data: ['data-fingerprint', 'data-files', 'schema'],
};
const REQUIRED = {
  preflight: ['draft', 'signing-run', 'build-artifact', 'assets', 'feed', 'updater-source'],
  fetch: ['artifacts'],
  run: Object.values(GROUPS).flat(),
};

const UPDATER_FILES = ['apps/desktop/src/main/updates/mac-self-update.ts', 'apps/desktop/src/main/updates/install-helper.ts'];

/** The feed as the signing run left it must name exactly the run's ZIP, with its size and sha512 (the feed's own words, hashed
 *  here), as in mac-accept.mjs: the one ZIP entry is that ZIP, and the feed's top-level path and sha512 are that ZIP's. */
async function bindFeed(feedFile, zipFile, zipAsset) {
  const feed = parseFeed(await readFile(feedFile, 'utf8'));
  if (feed.version !== VERSION) throw Object.assign(fail('feed-version'), { fields: { feedVersion: SAFE.test(String(feed.version)) ? feed.version : 'other' } });
  const zips = feed.files.filter(entry => entry.url.toLowerCase().endsWith('.zip'));
  const entry = zips.find(item => item.url === zipAsset.name);
  if (zips.length !== 1 || !entry) throw Object.assign(fail('feed-not-run-zip'), { fields: { zips: zips.length } });
  const sha512 = await hashFile(zipFile, 'sha512', 'base64');
  if (entry.sha512 !== sha512) throw fail('feed-sha512-not-zip');
  if (entry.size !== zipAsset.size) throw fail('feed-size-not-zip');
  if (feed.path !== zipAsset.name || feed.sha512 !== sha512) throw fail('feed-path-not-zip');
  return { feed, entry, sha512 };
}

// preflight (Linux, before any macOS minute): the draft, the run, its artifact, the four signed uploads (and the handoff's
// checksum over them), the sums and the feed, then the updater's source and the data schema.
async function preflight() {
  let release, runInfo, assets;
  await step('draft', async () => { release = await draftRelease(); return { draft: 'pinned', unpublished: 'yes', title: 'approved', target: TESTED_COMMIT.slice(0, 12) }; });
  await step('signing-run', async () => { runInfo = await signingRun(); return { workflow: 'approved', event: 'dispatch', branch: 'main', attempt: 'first', conclusion: 'success' }; });
  await step('build-artifact', () => buildArtifact());
  await step('assets', async () => { assets = signedAssets(release, runInfo); return { assets: Object.keys(assets).length, names: 'exact', digest: 'present', uploader: 'actions', inRunTime: 'yes', handoff: commitmentCheck(assets) }; });
  // The staging metadata of exactly these uploads: sums and feed name the run's ZIP, with its hashes and size (read on Linux).
  await step('feed', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mac-update-preflight-'));
    try {
      const file = key => path.join(dir, key);
      for (const key of ['feed', 'sums', 'zip']) await download(assets[key], file(key)); // each hashed against GitHub's digest
      const sums = sumsCheck(await readFile(file('sums'), 'utf8'), assets);
      const bound = await bindFeed(file('feed'), file('zip'), assets.zip);
      return { version: bound.feed.version, zipEntry: 'run-zip', sha512: 'matches', size: 'matches', sums };
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  // The updater under test is the one 0.3.28 shipped, and the tested commit has not changed it: the same two files byte for
  // byte (git diff --quiet) – so what 0.3.28 does is what the update code of 0.3.29's lineage does. And the data schema the
  // tested commit expects, read from its source (the last entry of AFTER_BASELINE in db/migrate.ts).
  await step('updater-source', async () => {
    const known = await run('git', ['cat-file', '-e', `${OLD.commit}^{commit}`]);
    if (known.code !== 0) throw fail('old-commit-not-in-history');
    const same = await run('git', ['diff', '--quiet', OLD.commit, TESTED_COMMIT, '--', ...UPDATER_FILES]);
    if (same.code !== 0) throw Object.assign(fail(same.code === 1 ? 'updater-source-differs' : 'git-diff'), { fields: { exit: same.code } });
    const migrate = await run('git', ['show', `${TESTED_COMMIT}:apps/desktop/src/runtime/db/migrate.ts`]);
    if (migrate.code !== 0) throw fail('migrate-source');
    const block = /const AFTER_BASELINE: Migration\[\] = \[([\s\S]*?)\n\];/.exec(migrate.stdout)?.[1] ?? '';
    const versions = [...block.matchAll(/^\s*\{ version: (\d{3}),/gm)].map(m => Number(m[1]));
    if (!versions.length || versions.some((v, i) => i > 0 && v <= versions[i - 1])) throw fail('migrations-not-ascending');
    if (!/export const SCHEMA_VERSION = AFTER_BASELINE\[AFTER_BASELINE\.length - 1\]\.version;/.test(migrate.stdout)) throw fail('schema-version-rule-changed');
    const schema = String(versions.at(-1));
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `schema=${schema}\n`);
    return { files: UPDATER_FILES.length, diff: 'none', old: 'published-0.3.28', tested: TESTED_COMMIT.slice(0, 12), schema, migrations: versions.length };
  });
}

// fetch: the one step with the token – the run's ZIP and latest-mac.yml from the draft into WORK (their expected sha256 beside
// them, a private file on the runner), nothing installed or started.
async function fetchPath() {
  const dir = path.join(WORK, 'candidate');
  if (existsSync(DATA) || existsSync(path.join(APPS, 'Autark.app')) || existsSync(SELF_UPDATE_CACHE) || existsSync(dir)) throw fail('runner-not-fresh');
  await mkdir(dir, { recursive: true });
  await step('artifacts', async () => {
    const release = await draftRelease();
    const assets = signedAssets(release, await signingRun());
    commitmentCheck(assets); // the same uploads as the handoff, freshly read
    const file = key => path.join(dir, key === 'feed' ? 'latest-mac.yml' : key === 'zip' ? 'candidate.zip' : 'SHA256SUMS-mac.txt');
    for (const key of ['feed', 'sums', 'zip']) await download(assets[key], file(key)); // size and GitHub's sha256 checked
    sumsCheck(await readFile(file('sums'), 'utf8'), assets);
    await bindFeed(file('feed'), file('zip'), assets.zip);
    await writeFile(path.join(dir, 'expected.sha256'), `zip=${assets.zip.sha256}\nfeed=${assets.feed.sha256}\n`, { mode: 0o600 });
    return { zip: 'run-zip', feed: 'run-feed', handoff: 'matches', size: 'matches', sha256: 'github-digest', feedNames: 'run-zip' };
  });
}

// ------------------------------------------------------------------ what the app wrote

async function bootJson() {
  try { const boot = JSON.parse(await readFile(path.join(DATA, 'boot.json'), 'utf8')); return { phase: String(boot.phase ?? ''), version: String(boot.version ?? '') }; } catch { return null; }
}
async function schemaOfData() {
  const file = path.join(DATA, 'workforce.db');
  if (!existsSync(file)) return 'none';
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try { return String(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get()?.value ?? 'none'); } finally { db.close(); }
}
/** What the synthetic profile is, read through the RPC: one digest and its parts (counts and fixed words only). */
async function fingerprint(rpc, made, mark) {
  const chat = await rpc.call('chats.get', { id: made.chatId });
  const messages = await rpc.call('messages.list', { conversationId: made.chatId, limit: 50 });
  const task = await rpc.call('tasks.get', { id: made.taskId });
  const settings = await rpc.call('settings.get');
  const bodies = messages.filter(message => String(message.body ?? '').includes(mark)).map(message => `${message.id}:${message.body}`).sort();
  const canonical = JSON.stringify({ chat: [chat.id, chat.title], bodies, task: [task.id, task.title, task.notes], onboarding: settings?.onboarding?.completed === true });
  return {
    digest: sha256Text(canonical),
    parts: { chat: chat.title === `Update ${mark}` ? 'same' : 'changed', messages: bodies.length, task: task.title === `Update-Aufgabe ${mark}` ? 'same' : 'changed', settings: settings?.onboarding?.completed === true ? 'same' : 'changed' },
  };
}

/**
 * Starts an app through LaunchServices as a customer does and waits for its runtime; a Gatekeeper first-launch question for a
 * downloaded app is answered as the person does ("Open"), a block fails.
 */
async function startApp(app, previousToken) {
  await launch(app);
  let prompt = 'none';
  const ready = await waitUntil(async () => {
    const up = await freshRuntime(previousToken, 1);
    if (up) return up;
    if ((await mainPids()).length === 0) {
      const seen = await firstLaunchPrompt();
      if (seen.kind === 'blocked') throw Object.assign(fail('gatekeeper-blocked'), { fields: { prompt: 'blocked' } });
      if (seen.kind === 'confirm' && prompt === 'none') { prompt = (await answerPrompt()) ? 'confirmed-open' : 'not-answerable'; }
      if (seen.kind === 'unreadable' && prompt === 'none') prompt = 'unreadable';
      if (seen.kind === 'other' && prompt === 'none') prompt = 'other-dialog';
    }
    return null;
  }, 240_000, 2000);
  if (!ready) throw Object.assign(notProven('no-runtime'), { fields: { prompt, processes: (await mainPids()).length, dialogs: await openDialogs() } });
  return { ...ready, prompt };
}

// run: without any token – 0.3.28 as the customer has it, then the update by the product's own updater code.
async function runPath() {
  const candidate = path.join(WORK, 'candidate');
  const zipFile = path.join(candidate, 'candidate.zip');
  const feedFile = path.join(candidate, 'latest-mac.yml');
  const oldDmg = path.join(WORK, 'old', OLD.dmgName);
  const mount = path.join(WORK, 'mnt-old');
  const installed = path.join(APPS, 'Autark.app');
  if (existsSync(DATA) || existsSync(installed) || existsSync(SELF_UPDATE_CACHE) || existsSync(path.join(APPS, '.workforce-update')) || existsSync(path.join(APPS, '.workforce-previous'))) throw fail('runner-not-fresh');

  let rpc;
  let helper = { args: null, exit: undefined };
  try {
    // ---- inputs: the run's ZIP and feed of the draft, handed over by the fetch step (their expected sha256 beside them)
    let bound, zipSize, zipSha256;
    await step('handover', async () => {
      if (!existsSync(zipFile) || !existsSync(feedFile)) throw fail('no-fetched-files');
      const expected = keyValues(path.join(candidate, 'expected.sha256'), { zip: /^[0-9a-f]{64}$/, feed: /^[0-9a-f]{64}$/ }, 'expected');
      zipSha256 = await hashFile(zipFile);
      if (zipSha256 !== expected.zip || await hashFile(feedFile) !== expected.feed) throw fail('files-not-fetched-ones');
      zipSize = (await stat(zipFile)).size;
      bound = await bindFeed(feedFile, zipFile, { name: assetName('zip'), size: zipSize }); // the feed names the run's ZIP, by exact name
      return { sha256: 'same-as-fetched', feedNames: 'run-zip', sha512: 'matches-feed', token: 'absent' };
    });

    // ---- the updater code of 0.3.28: the second checkout, imported without a build
    let mod;
    await step('old-source', async () => {
      const head = await run('git', ['-C', OLD_SRC, 'rev-parse', 'HEAD']);
      if (head.code !== 0 || head.stdout.trim() !== OLD.commit) throw fail('old-src-not-old-commit');
      const pkg = JSON.parse(await readFile(path.join(OLD_SRC, 'apps', 'desktop', 'package.json'), 'utf8'));
      if (pkg.version !== OLD.version) throw fail('old-src-version');
      mod = await import(pathToFileURL(path.join(OLD_SRC, 'apps', 'desktop', 'src', 'main', 'updates', 'mac-self-update.ts')).href);
      for (const name of ['macSelfUpdater', 'appBundleOf', 'SWAP_SCRIPT', 'STAGING_DIR', 'PREVIOUS_BUNDLE', 'FAILED_FILE']) if (!(name in mod)) throw Object.assign(fail('updater-api'), { fields: { missing: name } });
      return { source: 'published-0.3.28', version: pkg.version, updaterApi: 'present' };
    });

    // ---- 0.3.28 as downloaded: the published notarized DMG, unchanged, quarantined like a browser leaves it
    await step('old-download', async () => {
      await mkdir(path.dirname(oldDmg), { recursive: true });
      const response = await fetch(OLD_DMG_URL, { headers: { 'user-agent': 'autark-mac-update' } }); // public: no Authorization header
      if (!response.ok || !response.body) throw fail(`download-${response.status}`);
      await pipeline(Readable.fromWeb(response.body), createWriteStream(oldDmg));
      const sha256 = await hashFile(oldDmg);
      if (sha256 !== OLD.dmgSha256) throw fail('sha256-not-pinned-0.3.28');
      return { dmg: 'published-0.3.28', size: 'matches', sha256: 'pinned-0.3.28' };
    });
    await step('old-quarantine', async () => {
      const value = `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;${randomUUID().toUpperCase()}`;
      const out = await run('xattr', ['-w', 'com.apple.quarantine', value, oldDmg]);
      if (out.code !== 0 || (await quarantineOf(oldDmg)) !== value) throw fail('quarantine-not-set');
      return { flags: '0083' };
    });
    let app;
    try {
      await step('old-install', async () => {
        const source = await attach(oldDmg, mount);
        app = await install(source);
        // The app's quarantine is never written here (Konrad #446): ditto either carries it over from the quarantined image,
        // or this install is not the customer's and the run proves nothing about it.
        if (!(await quarantineOf(app))) throw notProven('app-not-quarantined');
        return { app: 'installed', quarantine: 'kept' };
      });
    } finally { await detach(mount); }
    await step('old-signature', () => signature(app));
    await step('old-gatekeeper', () => gatekeeperExec(app));
    await step('old-stapler', () => stapled(app));
    await step('old-version', async () => {
      const version = await plist(app, 'CFBundleShortVersionString');
      const id = await plist(app, 'CFBundleIdentifier');
      if (version !== OLD.version) throw Object.assign(fail('version-mismatch'), { fields: { version } });
      if (id !== OLD.bundleId) throw fail('bundle-id-mismatch');
      return { version, bundleId: 'expected' };
    });
    const bundleId = OLD.bundleId;

    // ---- 0.3.28 once: the synthetic old profile (invented content only, with a random mark)
    const mark = randomBytes(6).toString('hex');
    const made = {};
    await step('old-first-start', async () => {
      // Where 0.3.28 is translocated by Gatekeeper, the product's own capability check turns the updater off, and `updater-ready`
      // says so (not-proven, reason=translocated). Nothing is done about it here: the quarantine stays on the app and no
      // security check is switched off (Konrad #433/#442). Whether this install translocates at all: the copy is made by
      // `ditto` from the mounted image and started by LaunchServices (`open`) with the quarantine kept, the case in which macOS
      // may run an app from a random read-only path. The known exemption – the person moving the app with Finder – is not what
      // ditto does, and macOS 13 and later translocates even Finder-moved apps now and then (Eclectic Light, 09.05.2023). So it
      // can happen here, and it is a finding about this path, not something to hide; the line `translocated` of the first start
      // and the verdict of `updater-ready` show it.
      const up = await startApp(app, undefined);
      const where = await translocated();
      rpc = up.rpc;
      made.firstToken = up.info.token;
      if (up.system.version !== OLD.version || up.system.packaged !== true) throw Object.assign(fail('running-version'), { fields: { version: up.system.version } });
      return { running: up.system.version, packaged: 'true', prompt: up.prompt, translocated: where, quarantine: 'kept', dataFolder: up.system.dataDir === DATA ? 'expected' : 'other' };
    });
    await step('old-profile', async () => {
      await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' } });
      const root = await rpc.call('system.root');
      const chat = await rpc.call('chats.create', { title: `Update ${mark}`, agentIds: [], firstMessage: `Erste erfundene Zeile ${mark}` });
      await rpc.call('messages.send', { conversationId: chat.id, body: `Zweite erfundene Zeile ${mark}` });
      const task = await rpc.call('tasks.create', { title: `Update-Aufgabe ${mark}`, notes: `Erfundene Notiz ${mark}`, to: 'me' });
      const memoryFile = path.join(root.path, 'memory', `update-${mark}.md`);
      const workspaceFile = path.join(root.workspace, `update-${mark}.txt`);
      await mkdir(path.dirname(memoryFile), { recursive: true });
      await mkdir(path.dirname(workspaceFile), { recursive: true });
      await writeFile(memoryFile, `# Update ${mark}\n\nErfundener Merkzettel fuer den Datenerhalt beim Update.\n`);
      await writeFile(workspaceFile, `Erfundene Arbeitsdatei ${mark}\n`);
      Object.assign(made, { chatId: chat.id, taskId: task.id, memoryFile, workspaceFile });
      made.before = await fingerprint(rpc, made, mark);
      return { chats: 1, messages: 2, tasks: 1, files: 2, fingerprint: 'recorded' };
    });
    rpc.close(); rpc = undefined;
    // a clean quit and a new start: what the customer's next day looks like – and the real PID the updater will wait for
    await step('old-quit', async () => {
      const quit = await quitApp(bundleId);
      made.files = { memory: await hashFile(made.memoryFile), workspace: await hashFile(made.workspaceFile) };
      made.schema = await schemaOfData();
      return { ...quit, schema: made.schema, files: 'recorded' };
    });
    let oldPid, oldToken;
    await step('old-restart', async () => {
      const up = await startApp(app, made.firstToken);
      up.rpc.close();
      oldToken = up.info.token;
      const pids = await mainPids();
      if (pids.length !== 1) throw Object.assign(fail('main-process-not-unique'), { fields: { processes: pids.length } });
      oldPid = pids[0];
      if (up.system.version !== OLD.version) throw Object.assign(fail('running-version'), { fields: { version: up.system.version } });
      return { running: up.system.version, processes: 1, translocated: await translocated() };
    });

    // ---- the update: the product's own MacSelfUpdater of 0.3.28, with real run, spawnHelper and quit
    const expectedUrl = `https://${FEED_HOST}/${bound.entry.url}`;
    const served = { calls: [], bytes: 0, sha256: '', sha512: '' };
    /** The pinned ZIP from its local file, once; every byte hashed on its way. Any other address or a second call is a 404. */
    async function serveZip(url) {
      served.calls.push(url);
      if (url !== expectedUrl || served.calls.length > 1) return { ok: false, status: 404, body: null, headers: new Headers() };
      const sha256 = createHash('sha256'), sha512 = createHash('sha512');
      const chunks = createReadStream(zipFile)[Symbol.asyncIterator]();
      const body = new ReadableStream({
        async pull(controller) {
          const { done, value } = await chunks.next();
          if (done) { served.sha256 = sha256.digest('hex'); served.sha512 = sha512.digest('base64'); controller.close(); return; }
          sha256.update(value); sha512.update(value); served.bytes += value.length;
          controller.enqueue(value);
        },
      });
      return { ok: true, status: 200, body, headers: new Headers({ 'content-length': String(zipSize) }) };
    }
    // The inner updater: the one thing that would talk to GitHub. It offers what the pinned latest-mac.yml says.
    const offer = { version: bound.feed.version, files: bound.feed.files, path: bound.feed.path, sha512: bound.feed.sha512, releaseDate: bound.feed.releaseDate };
    const inner = {
      autoDownload: false, autoInstallOnAppQuit: false, allowPrerelease: false, allowDowngrade: false, logger: null, handlers: new Map(), innerCalls: 0,
      on(event, listener) { this.handlers.set(event, listener); return this; },
      async checkForUpdates() { this.handlers.get('update-available')?.(offer); return { updateInfo: offer }; },
      async downloadUpdate() { this.innerCalls += 1; throw fail('inner-download-used'); },
      quitAndInstall() { this.innerCalls += 1; throw fail('inner-install-used'); },
    };
    const logs = [];
    let quitting;
    const exe = (await run('ps', ['-o', 'comm=', '-p', String(oldPid)])).stdout.trim();
    const bundle = mod.appBundleOf(exe);
    const deps = {
      bundle, version: OLD.version, pid: oldPid, arch: process.arch, cacheDir: SELF_UPDATE_CACHE,
      resolveUrl: file => `https://${FEED_HOST}/${file.url}`,
      fetch: serveZip,
      run: (command, args, timeoutMs) => run(command, args, { timeout: timeoutMs ?? 180_000 }),
      spawnHelper: (args, onError) => {
        helper.args = args;
        const child = spawn('/bin/sh', args, { detached: true, stdio: 'ignore', cwd: path.dirname(bundle) });
        child.on('error', onError);
        child.once('exit', code => { helper.exit = code ?? 'signal'; });
        child.unref();
      },
      quit: () => { quitting = quitApp(bundleId).then(value => ({ ok: true, ...value }), error => ({ ok: false, error })); },
      log: line => logs.push(line),
      args: [],
    };
    const events = [];
    let updater;
    await step('updater-ready', async () => {
      // The path of the bundle the product itself sees. A translocated one is not the installed one: the capability check of
      // 0.3.28 refuses it (macCapability: 'translocated'), and that is `not-proven`, never a reason to touch the quarantine.
      const translocatedBundle = exe.includes('/AppTranslocation/');
      if (translocatedBundle) throw Object.assign(notProven('updater-off'), { fields: { reason: 'translocated' } });
      if (bundle !== installed) throw Object.assign(fail('bundle-not-installed-path'), { fields: { reason: 'other-path' } });
      updater = mod.macSelfUpdater(inner, deps);
      if (!updater) {
        const why = /translocated/.test(logs.at(-1) ?? '') ? 'translocated' : 'other';
        throw Object.assign(why === 'translocated' ? notProven('updater-off') : fail('updater-off'), { fields: { reason: why } });
      }
      for (const event of ['update-available', 'update-downloaded', 'error', 'manual-only', 'download-progress']) updater.on(event, value => events.push({ event, value }));
      return { capability: 'on', oldPid: 'main', arch: process.arch, installsItself: updater.installsItself === true ? 'yes' : 'no' };
    });
    await step('update-offer', async () => {
      await updater.checkForUpdates();
      if (served.calls.length !== 0) throw fail('fetched-before-click');
      return { offered: bound.feed.version, fromFeed: 'run-latest-mac', fetchesBeforeClick: 0 };
    });
    // The click's equivalent: the service calls downloadUpdate() when the button is pressed. It counts from the moment the
    // download begins: the (test) fetch is asked for the ZIP.
    let downloading;
    await step('download-start', async () => {
      downloading = updater.downloadUpdate().then(() => ({ ok: true }), error => ({ ok: false, code: SAFE.test(String(error?.code)) ? String(error.code) : 'error' }));
      const begun = await waitUntil(async () => (served.calls.length >= 1 ? true : null), 60_000, 200);
      if (!begun) throw fail('download-did-not-begin');
      return { via: 'downloadUpdate', fetchCalls: served.calls.length, address: 'local-stand-in' };
    });
    await step('zip-fetched-once', async () => {
      const outcome = await downloading;
      if (!outcome.ok) throw Object.assign(fail('download-failed'), { fields: { code: outcome.code } });
      if (served.calls.length !== 1 || served.calls[0] !== expectedUrl) throw Object.assign(fail('zip-not-fetched-exactly-once'), { fields: { calls: served.calls.length } });
      if (served.bytes !== zipSize || served.sha256 !== zipSha256) throw fail('served-bytes-not-fetched-zip');
      if (served.sha512 !== bound.entry.sha512) throw fail('served-sha512-not-feed');
      return { fetches: 1, bytes: 'match', sha256: 'matches-fetched', sha512: 'matches-feed', address: 'local-stand-in' };
    });
    await step('update-downloaded', async () => {
      const downloaded = events.filter(item => item.event === 'update-downloaded');
      const bad = events.filter(item => item.event === 'error' || item.event === 'manual-only').length;
      if (bad) throw Object.assign(fail('updater-error-event'), { fields: { events: bad } });
      if (downloaded.length !== 1 || downloaded[0].value?.version !== VERSION) throw fail('no-update-downloaded');
      if (inner.innerCalls) throw fail('inner-updater-used');
      const staging = path.join(APPS, mod.STAGING_DIR);
      return { version: VERSION, progressEvents: events.filter(item => item.event === 'download-progress').length, staged: existsSync(staging) ? 'yes' : 'no' };
    });
    // The restart's click equivalent: the service drains, then quitAndInstall(): the helper is spawned, the app quits.
    updater.quitAndInstall();
    await step('helper-started', async () => {
      const args = helper.args;
      if (!args) throw fail('helper-not-spawned');
      if (args.length !== 11 || args[0] !== '-c' || args[1] !== mod.SWAP_SCRIPT || args[3] !== String(oldPid) || args[4] !== installed) throw Object.assign(fail('helper-arguments'), { fields: { count: args.length } });
      if (path.dirname(args[5]) !== path.join(APPS, mod.STAGING_DIR)) throw fail('helper-staged-path');
      return { shell: 'sh', script: 'product-swap-script', waitsFor: 'old-main-pid', arguments: args.length };
    });
    let swapped;
    await step('bundle-swapped', async () => {
      const quit = await quitting;
      if (!quit.ok) throw Object.assign(fail('old-did-not-quit'), { fields: { error: codeOf(quit.error) } });
      const done = await waitUntil(async () => (helper.exit !== undefined ? true : null), 180_000, 500);
      if (!done) throw fail('helper-did-not-end');
      if (helper.exit !== 0) throw Object.assign(fail('helper-exit'), { fields: { exit: helper.exit } });
      swapped = await waitUntil(async () => ((await plist(installed, 'CFBundleShortVersionString').catch(() => '')) === VERSION ? true : null), 120_000, 1000);
      if (!swapped) throw fail('bundle-not-swapped');
      const previous = path.join(APPS, mod.PREVIOUS_BUNDLE);
      const previousVersion = existsSync(previous) ? await plist(previous, 'CFBundleShortVersionString').catch(() => 'unreadable') : 'absent';
      return { helperExit: 0, quit: quit.via, previousBundle: previousVersion === OLD.version ? 'old-version' : ['absent', 'unreadable'].includes(previousVersion) ? previousVersion : 'other' };
    });
    await step('no-failure-mark', async () => {
      if (existsSync(path.join(SELF_UPDATE_CACHE, mod.FAILED_FILE))) throw fail('self-update-failed-mark');
      return { mark: 'absent' };
    });
    await step('no-staging-left', async () => {
      if (existsSync(path.join(APPS, mod.STAGING_DIR))) throw fail('staging-left');
      return { staging: 'gone', zipInCache: existsSync(path.join(SELF_UPDATE_CACHE, 'update.zip')) ? 'left' : 'gone' };
    });
    await step('bundle-id', async () => {
      const id = await plist(installed, 'CFBundleIdentifier');
      if (id !== bundleId) throw fail('bundle-id-changed');
      return { bundleId: 'same', same: 'yes' };
    });
    await step('new-version', async () => {
      const version = await plist(installed, 'CFBundleShortVersionString');
      if (version !== VERSION) throw Object.assign(fail('version-mismatch'), { fields: { version } });
      return { version, quarantine: (await quarantineOf(installed)) ? 'present' : 'absent' };
    });
    await step('new-signature', () => signature(installed));
    await step('new-gatekeeper', () => gatekeeperExec(installed));
    // The ticket stapled to the swapped-in app is a proof of the swap, not information: without it the swap is not proven (Konrad #440).
    await step('new-stapler', () => stapled(installed));

    // ---- the new version's start, with the old profile
    let up;
    await step('new-runtime', async () => {
      up = await freshRuntime(oldToken, 240_000);
      if (!up) throw Object.assign(notProven('new-runtime-not-up'), { fields: { processes: (await mainPids()).length, dialogs: await openDialogs() } });
      rpc = up.rpc;
      const pids = await mainPids();
      if (up.system.version !== VERSION || up.system.packaged !== true) throw Object.assign(fail('running-version'), { fields: { version: up.system.version } });
      if (!pids.length || pids.includes(oldPid)) throw fail('not-a-new-process');
      return { running: up.system.version, packaged: 'true', newProcess: 'yes', processes: pids.length, translocated: await translocated(), dataFolder: up.system.dataDir === DATA ? 'expected' : 'other' };
    });
    await step('no-repair', async () => {
      const stable = await waitUntil(async () => { const boot = await bootJson(); return boot?.phase === 'repair' ? boot : boot?.phase === 'stable' && boot.version === VERSION ? boot : null; }, 150_000, 3000);
      const log = await logOfStart(VERSION);
      const problems = (log.match(/migration_failed|schema_newer|data_unreadable|backup_failed|UpgradeError|repair start/g) ?? []).length;
      if (stable?.phase === 'repair') throw fail('repair-start');
      if (problems) throw Object.assign(fail('upgrade-problem-in-log'), { fields: { lines: problems } });
      if (!stable) throw notProven('not-stable-in-150s');
      return { boot: stable.phase, version: stable.version, repairPage: 'no', upgradeProblems: 0 };
    });

    // ---- the data
    await step('data-fingerprint', async () => {
      const after = await fingerprint(rpc, made, mark);
      if (after.digest !== made.before.digest) throw Object.assign(fail('data-changed'), { fields: { chat: after.parts.chat, messages: after.parts.messages, task: after.parts.task, settings: after.parts.settings } });
      return { fingerprint: 'same', chat: 'same', messages: after.parts.messages, task: 'same', settings: 'same' };
    });
    await step('data-files', async () => {
      const files = { memory: await hashFile(made.memoryFile), workspace: await hashFile(made.workspaceFile) };
      if (files.memory !== made.files.memory || files.workspace !== made.files.workspace) throw fail('files-changed');
      return { memoryFile: 'same', workspaceFile: 'same' };
    });
    rpc.close(); rpc = undefined;
    // the schema is read from the database once the new version has ended (nothing writes it then)
    try { await step('new-quit', () => quitApp(bundleId)); } catch { /* shown by its own line; the schema is still read */ }
    await step('schema', async () => {
      const after = await schemaOfData();
      if (after !== EXPECTED_SCHEMA) throw Object.assign(fail('schema-not-expected'), { fields: { before: made.schema, expected: EXPECTED_SCHEMA, after } });
      return { before: made.schema, expected: EXPECTED_SCHEMA, after, migration: after === made.schema ? 'no-schema-step' : 'migrated' };
    });
  } finally {
    rpc?.close();
    for (const pid of await mainPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}
// ------------------------------------------------------------------ main

let error;
try {
  if (MODE === 'preflight') await preflight();
  if (MODE === 'fetch') await fetchPath();
  if (MODE === 'run') await runPath();
} catch (caught) {
  error = caught;
  if (!(caught instanceof Fail && caught.code === 'stopped')) await report('path', 'failed', { error: codeOf(caught) });
}
const missing = REQUIRED[MODE].filter(name => !results.has(name));
for (const name of missing) await report(name, 'not-proven', { reason: 'not-run' });
const notOk = REQUIRED[MODE].filter(name => results.get(name) !== 'ok');
if (MODE === 'run') {
  // The three proofs, one line each: the weakest step decides.
  for (const [group, steps] of Object.entries(GROUPS)) {
    const verdicts = steps.map(name => results.get(name));
    await report(group, verdicts.includes('failed') ? 'failed' : verdicts.every(verdict => verdict === 'ok') ? 'ok' : 'not-proven', { steps: steps.length, notOk: verdicts.filter(verdict => verdict !== 'ok').length });
  }
  // Outside the required steps, stated as open (Felix #234): the button in the UI and the real GitHub path have their own proof.
  await report('update-ui-button', 'not-proven', { reason: 'separate' });
  await report('github-feed-download', 'not-proven', { reason: 'separate' });
}
await report('result', notOk.length || error ? 'failed' : 'ok', { required: REQUIRED[MODE].length, notOk: notOk.length });
// fetch hands its files to run in WORK (same job, same runner); run, or a failed fetch, removes them.
if (WORK && (MODE === 'run' || notOk.length || error)) await rm(WORK, { recursive: true, force: true }).catch(() => {});
process.exitCode = notOk.length || error ? 1 : 0;
// Ends by itself once every socket is closed; a handle left open (a keep-alive download socket) ends it after 15 s.
setTimeout(() => process.exit(), 15_000).unref();
