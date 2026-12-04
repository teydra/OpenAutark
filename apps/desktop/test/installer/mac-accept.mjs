// Acceptance of the signed Mac DMG of a release candidate on a fresh GitHub macOS runner, as a customer meets it after a
// download from the website. The candidate comes from the approved tagless signing route (Felix's v4 of
// mac-release-staging.yml): one pinned, unpublished draft (ID 468868113) holding the run's signed outputs under
// `mac-signed-<run>-<attempt>-<product sha>-…`.
//   handoff (local, before the push): Felix's PRIVATE handoff – run, attempt, product commit, the four asset IDs and sha256 –
//             against the authenticated draft. The file stays outside the repository; only verdicts are printed.
//   preflight (Linux): the pinned draft (unpublished, approved title, staging tag, target = tested commit); the signing run
//             (approved workflow, workflow_dispatch on main, attempt 1, success); its one marked unsigned build artifact
//             with exact name; the four signed uploads by exact name, each once, with GitHub's sha256, uploaded by Actions
//             inside the run's time; SHA256SUMS-mac.txt and latest-mac.yml name exactly that ZIP and DMG. Before any macOS
//             minute is spent.
//   fetch:    the one step with the token – that DMG into WORK, nothing installed or started.
//   download: without a token (it refuses one) – that DMG, unchanged, as a browser leaves it (quarantined): Gatekeeper on DMG
//             and app, stapled tickets, signature with Team ID, hardened runtime and secure timestamp, the version, a first
//             start through LaunchServices up to a running runtime, Gatekeeper's log naming the app, a clean quit.
// A missing proof never passes: it is `not-proven` or `failed`, and the result fails.
// The in-app update is NOT part of this run (Konrad #433, Felix #234, 04.12.2026): no update job, no change to any bundle, to
// the runner's name resolution or to its trust store. The update is tested separately; its button and the real GitHub path
// stay open until their own proof.
// Inputs: apps/desktop/test/installer/mac-accept-inputs.env, added by the marked push that starts the run: `signing_run=<id>`
// (public anyway) and `handoff_sha256=<hex>`, the sha256 of the whole handoff in one serialization (handoffSerial), which
// preflight and fetch recompute from the authenticated draft (Konrad #442). Single asset IDs and hashes are never committed
// or printed (Konrad #439/#440).
// Public log (the repository is public): only fixed lines `AUTARK-MAC-ACCEPT <path> <step> ok|failed|not-proven` with
// verdict words, the version, Team ID, the tested commit, exit codes and counts. No asset IDs, file names, hashes, sizes,
// file contents, tokens, paths, app logs or raw tool output; nothing is uploaded; nothing is written to the repository or a
// release.
// Owns: on the runner ~/Applications/Autark.app, ~/Library/Application Support/Autark and the files under WORK. Never:
// publishes, tags, edits a release, uploads an artifact, changes the runner's network or trust settings, prints what the app
// or a tool wrote, or falls back silently to another way.
// Run: node apps/desktop/test/installer/mac-accept.mjs preflight|fetch|download|handoff   (environment: see `need` below)
//   preflight, fetch and handoff read GitHub with GH_TOKEN; handoff also needs HANDOFF_FILE.

import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const MODE = process.argv[2];
if (!['preflight', 'fetch', 'download', 'handoff'].includes(MODE)) { console.log('AUTARK-MAC-ACCEPT usage preflight|fetch|download|handoff'); process.exit(2); }

// ------------------------------------------------------------------ public status lines

const SAFE = /^[A-Za-z0-9._:+=@-]{1,128}$/;
const results = new Map(); // step -> 'ok' | 'failed' | 'not-proven'
async function report(step, verdict, fields = {}) {
  results.set(step, verdict);
  const detail = Object.entries(fields).map(([key, value]) => ` ${key}=${SAFE.test(String(value)) ? String(value) : 'redacted'}`).join('');
  const line = `AUTARK-MAC-ACCEPT ${MODE} ${step} ${verdict}${detail}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, '`' + line + '`  \n').catch(() => {});
}

// Node prints an uncaught error with its stack, paths and message – here only its name goes out.
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (error) => {
    console.log(`AUTARK-MAC-ACCEPT ${MODE} path failed error=${event} name=${SAFE.test(String(error?.name)) ? error.name : 'redacted'}`);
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
  if (!pattern.test(value)) { console.log(`AUTARK-MAC-ACCEPT ${MODE} input failed name=${name}`); process.exit(2); }
  return value;
}
const REPO = need('GITHUB_REPOSITORY', /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/);
// The GitHub token exists only where GitHub is read (preflight, fetch). The download path – installing and starting the app –
// runs without it and refuses to run when one is present (Konrad #435).
if (MODE === 'download' && ['GH_TOKEN', 'GITHUB_TOKEN'].some(name => process.env[name])) { console.log('AUTARK-MAC-ACCEPT download input failed reason=token-present'); process.exit(2); }
const TOKEN = MODE === 'download' ? '' : need('GH_TOKEN', /^\S{20,}$/);
const TESTED_COMMIT = need('TESTED_COMMIT', /^[0-9a-f]{40}$/);
const VERSION = need('EXPECTED_VERSION', /^\d+\.\d+\.\d+$/);
const TEAM_ID = need('TEAM_ID', /^[A-Z0-9]{10}$/);
const WORK = ['preflight', 'handoff'].includes(MODE) ? '' : path.resolve(need('WORK', /^\/\S+$/));

// key=value files: each key once, nothing else.
function keyValues(file, keys, what) {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { console.log(`AUTARK-MAC-ACCEPT ${MODE} ${what} failed reason=no-file`); process.exit(2); }
  const found = {};
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const m = /^([a-z0-9_]+)=(.*)$/.exec(line);
    if (!m || !(m[1] in keys) || m[1] in found || !keys[m[1]].test(m[2])) { console.log(`AUTARK-MAC-ACCEPT ${MODE} ${what} failed reason=bad-line`); process.exit(2); }
    found[m[1]] = m[2];
  }
  const missing = Object.keys(keys).filter(key => !(key in found));
  if (missing.length) { console.log(`AUTARK-MAC-ACCEPT ${MODE} ${what} failed reason=missing-key`); process.exit(2); }
  return found;
}
// The public inputs file beside this script, added by the marked push: only the signing run's ID, which GitHub's Actions list
// shows publicly anyway. Asset IDs and hashes are private (Konrad #439/#440): they stay in Felix's handoff and are checked
// against the authenticated draft by the `handoff` mode before the push, never committed or printed.
// handoff_sha256 is the sha256 of the whole handoff in its one serialization (handoffSerial): the runner recomputes it from
// the freshly authenticated draft and stops on any difference, so the local check and the run bind the same uploads while
// the single IDs and file hashes stay private (Konrad #442).
const INPUTS = keyValues(path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac-accept-inputs.env'), { signing_run: /^[1-9]\d{0,19}$/, handoff_sha256: /^[0-9a-f]{64}$/ }, 'inputs');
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
const headers = (accept = 'application/vnd.github+json') => ({ authorization: `Bearer ${TOKEN}`, accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'autark-mac-accept' });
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
    response = await fetch(location, { headers: { 'user-agent': 'autark-mac-accept' }, redirect: 'error' });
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

/** Unified log of Gatekeeper since `since`: lines naming the app with a refusal. Counts only. */
async function gatekeeperLog(since, bundleId) {
  const out = await run('log', ['show', '--style', 'ndjson', '--start', since, '--predicate', 'process == "syspolicyd" OR subsystem == "com.apple.syspolicy.exec"'], { timeout: 180_000 });
  if (out.code !== 0) throw Object.assign(notProven('log-show'), { fields: { exit: out.code } });
  let lines = 0, refusals = 0, mentions = 0;
  for (const raw of out.stdout.split('\n')) {
    if (!raw.startsWith('{')) continue;
    let message = '';
    try { message = String(JSON.parse(raw).eventMessage ?? ''); } catch { continue; }
    lines += 1;
    if (!/Autark|autark/.test(message) && !message.includes(bundleId)) continue;
    mentions += 1;
    if (/\b(deny|denied|reject|rejected|blocked|not allowed|malware)\b/i.test(message)) refusals += 1;
  }
  if (refusals) throw Object.assign(fail('gatekeeper-refused'), { fields: { refusals, mentions } });
  // An empty log, or one that never names the app, proves nothing about Gatekeeper's assessment (Konrad #440).
  if (lines === 0 || mentions === 0) throw Object.assign(notProven('gatekeeper-log-empty'), { fields: { lines, mentions } });
  return { lines, mentions, refusals };
}
const logTime = date => { const p = n => String(n).padStart(2, '0'); return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`; };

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

const REQUIRED = {
  preflight: ['draft', 'signing-run', 'build-artifact', 'assets', 'feed'],
  fetch: ['artifact'],
  download: ['handover', 'quarantine', 'dmg-gatekeeper', 'dmg-stapler', 'copy', 'signature', 'app-gatekeeper', 'app-stapler', 'version', 'first-start', 'gatekeeper-log', 'quit'],
  handoff: ['handoff-file', 'draft', 'signing-run', 'build-artifact', 'assets', 'commitment'],
};

// preflight (Linux, before any macOS minute): the draft, the run, its artifact, the four signed uploads, the sums and the feed.
async function preflight() {
  let release, runInfo, assets;
  await step('draft', async () => { release = await draftRelease(); return { draft: 'pinned', unpublished: 'yes', title: 'approved', target: TESTED_COMMIT.slice(0, 12) }; });
  await step('signing-run', async () => { runInfo = await signingRun(); return { workflow: 'approved', event: 'dispatch', branch: 'main', attempt: 'first', conclusion: 'success' }; });
  await step('build-artifact', () => buildArtifact());
  await step('assets', async () => { assets = signedAssets(release, runInfo); return { assets: Object.keys(assets).length, names: 'exact', digest: 'present', uploader: 'actions', inRunTime: 'yes', handoff: commitmentCheck(assets) }; });
  // The staging metadata of exactly these uploads: sums and feed name the run's ZIP and DMG, with their hashes and size.
  await step('feed', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mac-accept-preflight-'));
    try {
      const file = key => path.join(dir, key);
      for (const key of ['feed', 'sums', 'zip']) await download(assets[key], file(key)); // each hashed against GitHub's digest
      const sums = sumsCheck(await readFile(file('sums'), 'utf8'), assets);
      const feed = parseFeed(await readFile(file('feed'), 'utf8'));
      if (feed.version !== VERSION) throw Object.assign(fail('feed-version'), { fields: { feedVersion: SAFE.test(String(feed.version)) ? feed.version : 'other' } });
      const zips = feed.files.filter(entry => entry.url.toLowerCase().endsWith('.zip'));
      const entry = zips.find(item => item.url === assets.zip.name);
      if (zips.length !== 1 || !entry) throw Object.assign(fail('feed-not-run-zip'), { fields: { zips: zips.length } });
      const sha512 = await hashFile(file('zip'), 'sha512', 'base64');
      if (entry.sha512 !== sha512) throw fail('feed-sha512-not-zip');
      if (entry.size !== assets.zip.size) throw fail('feed-size-not-zip');
      if (feed.path !== assets.zip.name || feed.sha512 !== sha512) throw fail('feed-path-not-zip');
      return { version: feed.version, zipEntry: 'run-zip', sha512: 'matches', size: 'matches', sums };
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}

// fetch: the one step with the token – the run's DMG from the draft into WORK (its expected sha256 beside it, a private file on
// the runner), nothing installed or started.
async function fetchPath() {
  const dmg = path.join(WORK, 'candidate', 'candidate.dmg');
  if (existsSync(DATA) || existsSync(path.join(APPS, 'Autark.app')) || existsSync(dmg)) throw fail('runner-not-fresh');
  await mkdir(path.dirname(dmg), { recursive: true });
  await step('artifact', async () => {
    const release = await draftRelease();
    const assets = signedAssets(release, await signingRun());
    commitmentCheck(assets); // the same uploads as the handoff, freshly read
    await download(assets.dmg, dmg); // size and GitHub's sha256 checked
    await writeFile(path.join(WORK, 'candidate', 'expected.sha256'), assets.dmg.sha256 + '\n', { mode: 0o600 });
    return { dmg: 'run-dmg', handoff: 'matches', size: 'matches', sha256: 'github-digest' };
  });
}

// download: without any token – the DMG fetch left in WORK, hashed again, then installed and started as a customer does.
async function downloadPath() {
  const dmg = path.join(WORK, 'candidate', 'candidate.dmg');
  if (existsSync(DATA) || existsSync(path.join(APPS, 'Autark.app'))) throw fail('runner-not-fresh');
  await step('handover', async () => {
    if (!existsSync(dmg)) throw fail('no-fetched-dmg');
    const expected = (await readFile(path.join(WORK, 'candidate', 'expected.sha256'), 'utf8').catch(() => '')).trim();
    if (!/^[0-9a-f]{64}$/.test(expected) || await hashFile(dmg) !== expected) throw fail('dmg-not-fetched-one');
    if (await quarantineOf(dmg)) throw fail('dmg-already-marked');
    return { sha256: 'same-as-fetched', token: 'absent' };
  });
  // A browser marks its download: flags 0083 (downloaded, from the web), the time, the agent and an event id.
  await step('quarantine', async () => {
    const value = `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;${randomUUID().toUpperCase()}`;
    const out = await run('xattr', ['-w', 'com.apple.quarantine', value, dmg]);
    if (out.code !== 0 || (await quarantineOf(dmg)) !== value) throw fail('quarantine-not-set');
    return { flags: '0083' };
  });
  await step('dmg-gatekeeper', async () => {
    const result = await spctl(['-a', '-t', 'open', '--context', 'context:primary-signature', '-vv', dmg]);
    if (result.code !== 0 || result.verdict !== 'accepted' || result.source !== 'Notarized_Developer_ID') throw Object.assign(fail('gatekeeper'), { fields: { verdict: result.verdict, source: result.source, exit: result.code } });
    return { verdict: result.verdict, source: result.source };
  });
  await step('dmg-stapler', () => stapled(dmg));
  const mount = path.join(WORK, 'mnt-candidate');
  let app;
  try {
    await step('copy', async () => {
      const source = await attach(dmg, mount);
      app = await install(source);
      let quarantine = (await quarantineOf(app)) ? 'kept' : 'absent';
      if (quarantine === 'absent') { // Finder keeps it on a copy from a quarantined image; set it the same way where ditto did not
        await run('xattr', ['-w', 'com.apple.quarantine', (await quarantineOf(dmg)) ?? '', app]);
        quarantine = (await quarantineOf(app)) ? 'set-like-finder' : 'absent';
      }
      if (quarantine === 'absent') throw fail('app-not-quarantined');
      return { app: path.basename(app), quarantine };
    });
  } finally { await detach(mount); }
  await step('signature', () => signature(app));
  await step('app-gatekeeper', () => gatekeeperExec(app));
  await step('app-stapler', () => stapled(app));
  let bundleId;
  await step('version', async () => {
    const version = await plist(app, 'CFBundleShortVersionString');
    bundleId = await plist(app, 'CFBundleIdentifier');
    if (version !== VERSION) throw Object.assign(fail('version-mismatch'), { fields: { version } });
    return { version, bundleId };
  });
  const since = logTime(new Date(Date.now() - 5000));
  try {
    await step('first-start', async () => {
      await launch(app);
      let prompt = 'none';
      const ready = await waitUntil(async () => {
        const up = await freshRuntime(undefined, 1);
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
      ready.rpc.close();
      if (ready.system.version !== VERSION || ready.system.packaged !== true) throw Object.assign(fail('running-version'), { fields: { version: ready.system.version } });
      const log = await logOfStart(VERSION);
      return { running: ready.system.version, packaged: 'true', prompt, translocated: await translocated(), startLine: log ? 'yes' : 'no', dataFolder: ready.system.dataDir === DATA ? 'expected' : 'other' };
    });
    await step('gatekeeper-log', () => gatekeeperLog(since, bundleId));
    await step('quit', () => quitApp(bundleId));
  } finally {
    for (const pid of await mainPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}

// handoff (local, before the push; Konrad #439): Felix's private handoff against the authenticated draft. It joins run,
// attempt, product commit, the four asset IDs and their sha256; the file lives outside the repository and nothing of it is
// printed – only verdicts. The runner later finds the same uploads by their exact names; a replaced upload would carry a new
// ID and a time after the run and fail there.
async function handoffPath() {
  const file = path.resolve(need('HANDOFF_FILE', /^.{1,1024}$/));
  let handoff;
  await step('handoff-file', async () => {
    const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
    const inside = path.relative(repoRoot, file);
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw fail('handoff-inside-repository');
    const keys = { run: /^[1-9]\d{0,19}$/, attempt: /^[1-9]\d{0,2}$/, product_sha: /^[0-9a-f]{40}$/ };
    for (const key of Object.keys(SIGNING.kinds)) Object.assign(keys, { [`${key}_id`]: /^[1-9]\d{0,15}$/, [`${key}_sha256`]: /^[0-9a-f]{64}$/ });
    handoff = keyValues(file, keys, 'handoff');
    if (handoff.run !== SIGNING_RUN) throw fail('handoff-other-run');
    if (Number(handoff.attempt) !== SIGNING.attempt) throw fail('handoff-other-attempt');
    if (handoff.product_sha !== TESTED_COMMIT) throw fail('handoff-other-commit');
    return { run: 'same', attempt: 'first', product: TESTED_COMMIT.slice(0, 12) };
  });
  let release, runInfo;
  await step('draft', async () => { release = await draftRelease(); return { draft: 'pinned', unpublished: 'yes', title: 'approved' }; });
  await step('signing-run', async () => { runInfo = await signingRun(); return { workflow: 'approved', attempt: 'first', conclusion: 'success' }; });
  await step('build-artifact', () => buildArtifact());
  await step('assets', async () => {
    const assets = signedAssets(release, runInfo);
    for (const key of Object.keys(SIGNING.kinds)) {
      if (assets[key].id !== Number(handoff[`${key}_id`])) throw Object.assign(fail('handoff-id-not-draft'), { fields: { asset: key } });
      if (assets[key].sha256 !== handoff[`${key}_sha256`]) throw Object.assign(fail('handoff-sha256-not-draft'), { fields: { asset: key } });
    }
    return { assets: Object.keys(assets).length, ids: 'match', sha256: 'match', names: 'exact' };
  });
  // The commitment for the public inputs file: computed from the handoff file, equal to the draft's (checked above); the
  // inputs file has to carry exactly it. Printed here, locally – it goes public with the inputs file and reveals no single
  // ID or hash.
  await step('commitment', async () => {
    const ids = {}, sha256s = {};
    for (const key of Object.keys(SIGNING.kinds)) { ids[key] = handoff[`${key}_id`]; sha256s[key] = handoff[`${key}_sha256`]; }
    const commitment = sha256Text(handoffSerial({ run: handoff.run, attempt: handoff.attempt, product_sha: handoff.product_sha, ids, sha256s }));
    if (commitment !== INPUTS.handoff_sha256) throw Object.assign(fail('inputs-handoff-sha256-differs'), { fields: { commitment } });
    return { commitment, inputs: 'matches' };
  });
}

// ------------------------------------------------------------------ main

let error;
try {
  if (MODE === 'preflight') await preflight();
  if (MODE === 'fetch') await fetchPath();
  if (MODE === 'download') await downloadPath();
  if (MODE === 'handoff') await handoffPath();
} catch (caught) {
  error = caught;
  if (!(caught instanceof Fail && caught.code === 'stopped')) await report('path', 'failed', { error: codeOf(caught) });
}
const missing = REQUIRED[MODE].filter(name => !results.has(name));
for (const name of missing) await report(name, 'not-proven', { reason: 'not-run' });
const notOk = REQUIRED[MODE].filter(name => results.get(name) !== 'ok');
await report('result', notOk.length || error ? 'failed' : 'ok', { required: REQUIRED[MODE].length, notOk: notOk.length });
// fetch hands its DMG to download in WORK (same job, same runner); download, or a failed fetch, removes it.
if (WORK && (MODE === 'download' || notOk.length || error)) await rm(WORK, { recursive: true, force: true }).catch(() => {});
process.exitCode = notOk.length || error ? 1 : 0;
// Ends by itself once every socket is closed; a handle left open (a keep-alive download socket) ends it after 15 s.
setTimeout(() => process.exit(), 15_000).unref();
