// Acceptance of the notarized Mac DMG of a published release on a fresh GitHub macOS runner, as a customer meets it after a
// download in the browser (Konrad #450, 04.12.2026: the public asset of the release, no token, no private handoff).
//   preflight (Linux): the release by its tag – published, not a draft or prerelease, tag and target = the tested commit;
//             the DMG named in the inputs file exactly once, uploaded, GitHub's sha256 = the pinned one; the release's
//             SHA256SUMS.txt (hashed against its own GitHub digest) names that DMG with that sha256. Before any macOS minute.
//   fetch:    the DMG and SHA256SUMS.txt over the public download links a browser uses (no API, no token): the sums name the
//             DMG with the pinned sha256, the DMG hashes to it. Nothing installed or started.
//   download: that DMG, unchanged, marked as a browser leaves it (quarantined): Gatekeeper on DMG
//             and app, stapled tickets, signature with Team ID, hardened runtime and secure timestamp, the version.
//             Lauf 3 (Konrad #457/#458, 04.12.2026): first a control – the 0.3.28 DMG openautark.com/get/mac serves today
//             with exactly Lauf 2's red steps (attach with quarantine, `open`); then 0.3.29's app (ditto from the image,
//             quarantined like a browser download) started directly from Contents/MacOS with a throwaway data folder,
//             no LaunchServices: alive >= 60 s, no crash report, runtime.json, session.info and system.info answer.
//             Green needs both: the control red like Lauf 2 and the direct start green. A Finder double-click is not shown.
// A missing proof never passes: it is `not-proven` or `failed`, and the result fails.
// The in-app update is NOT part of this run (Konrad #433/#448, Felix #234): no update job, no change to any bundle, to
// the runner's name resolution or to its trust store. Its button and the real update path stay open until their own proof.
// Inputs: apps/desktop/test/installer/mac-accept-inputs.env, added by the marked push that starts the run:
// `release_tag=v<version>`, `dmg_asset=<name>`, `dmg_sha256=<hex>` – all public on the release anyway.
// Public log (the repository is public): only fixed lines `AUTARK-MAC-ACCEPT <path> <step> ok|failed|not-proven` with
// verdict words, the version, Team ID, the tested commit, exit codes and counts. No file contents, tokens, paths, app logs
// or raw tool output; nothing is uploaded; nothing is written to the repository or a release.
// Owns: on the runner /Applications/Autark.app, ~/Library/Application Support/Autark and the files under WORK. Never:
// publishes, tags, edits a release, uploads an artifact, changes the runner's network or trust settings, prints what the app
// or a tool wrote, or falls back silently to another way.
// Run: node apps/desktop/test/installer/mac-accept.mjs preflight|fetch|download   (environment: see `need` below; no token
//   in any mode – one present stops it).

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
if (!['preflight', 'fetch', 'download'].includes(MODE)) { console.log('AUTARK-MAC-ACCEPT usage preflight|fetch|download'); process.exit(2); }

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

// Node prints an uncaught error with its stack, paths and message – here only its name, code, syscall and the step go out.
let CURRENT_STEP = 'start';
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (error) => {
    const word = value => (SAFE.test(String(value)) ? String(value) : 'redacted');
    const syscall = /^[a-z]{1,20}$/.test(String(error?.syscall ?? '')) ? error.syscall : 'none';
    console.log(`AUTARK-MAC-ACCEPT ${MODE} path failed error=${event} name=${word(error?.name)} code=${word(error?.code ?? 'none')} syscall=${syscall} at=${word(CURRENT_STEP)}`);
    process.exit(1);
  });
}

class Fail extends Error { constructor(code, verdict = 'failed') { super(code); this.code = code; this.verdict = verdict; } }
const fail = (code) => new Fail(code);
const notProven = (code) => new Fail(code, 'not-proven');
const codeOf = (error) => (error instanceof Fail ? error.code : SAFE.test(String(error?.code ?? '')) ? String(error.code) : (error?.name ?? 'error'));

/** One step: its fields on success; a failure ends the path (later steps show as not-run). */
async function step(name, fn) {
  CURRENT_STEP = name;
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
// No mode reads with a token: the release is public and read as a customer's browser reads it (Konrad #450). A token present
// stops the run before anything else.
if (['GH_TOKEN', 'GITHUB_TOKEN'].some(name => process.env[name])) { console.log(`AUTARK-MAC-ACCEPT ${MODE} input failed reason=token-present`); process.exit(2); }
const TESTED_COMMIT = need('TESTED_COMMIT', /^[0-9a-f]{40}$/);
const VERSION = need('EXPECTED_VERSION', /^\d+\.\d+\.\d+$/);
const TEAM_ID = need('TEAM_ID', /^[A-Z0-9]{10}$/);
const WORK = MODE === 'preflight' ? '' : path.resolve(need('WORK', /^\/\S+$/));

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
// The public inputs file beside this script, added by the marked push: the published release's tag, the DMG's asset name in it
// and the sha256 of the notarized DMG Felix attached. Each is public on the release; pinning the sha256 binds the run to
// exactly that file – a replaced upload fails.
// Lauf 3 (Konrad #458): the control – the DMG openautark.com/get/mac serves today (control_*), checked against its own
// release's SHA256SUMS.txt; with it exactly the steps that were red in Lauf 2 (attach with quarantine, `open`).
const INPUTS = keyValues(path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac-accept-inputs.env'), { release_tag: /^v\d+\.\d+\.\d+$/, dmg_asset: /^[A-Za-z0-9._-]{1,120}\.dmg$/, dmg_sha256: /^[0-9a-f]{64}$/, control_tag: /^v\d+\.\d+\.\d+$/, control_dmg_asset: /^[A-Za-z0-9._-]{1,120}\.dmg$/, control_dmg_sha256: /^[0-9a-f]{64}$/ }, 'inputs');
if (INPUTS.release_tag !== `v${VERSION}`) { console.log(`AUTARK-MAC-ACCEPT ${MODE} inputs failed reason=tag-not-version`); process.exit(2); }
if (INPUTS.control_tag === INPUTS.release_tag) { console.log(`AUTARK-MAC-ACCEPT ${MODE} inputs failed reason=control-is-candidate`); process.exit(2); }
const SUMS_ASSET = 'SHA256SUMS.txt';
const RELEASE_DOWNLOAD = `https://github.com/${REPO}/releases/download/${INPUTS.release_tag}/`;
const CONTROL_DOWNLOAD = `https://github.com/${REPO}/releases/download/${INPUTS.control_tag}/`;
const CONTROL_SITE = 'https://openautark.com/get/mac'; // what a customer downloads today; served directly, no redirect
const HOME = os.homedir();
const APPS = '/Applications'; // where a customer drags it (Konrad #454); the runner's user may write there
const DATA = path.join(HOME, 'Library', 'Application Support', 'Autark'); // Electron userData of productName "Autark" (first company)
const PLIST_BUDDY = '/usr/libexec/PlistBuddy';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// ------------------------------------------------------------------ processes (output is kept, never printed)

function run(command, args, { timeout = 180_000, input } = {}) {
  return new Promise((resolve) => {
    // stdin only as a pipe when there is input: a pipe to a command that ends at once (xattr -p) can raise EPIPE on it, an
    // 'error' event without a listener (Lauf 3, 04.12.2026: uncaughtException before the first step).
    const child = spawn(command, args, { stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    child.stdin?.on('error', () => { /* the command ended before reading; its exit code tells */ });
    child.stdout.on('error', () => {});
    child.stderr.on('error', () => {});
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { if (stdout.length < 4_000_000) stdout += chunk; });
    child.stderr.on('data', chunk => { if (stderr.length < 4_000_000) stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.once('error', () => { clearTimeout(timer); resolve({ code: 127, stdout, stderr }); });
    child.once('close', code => { clearTimeout(timer); resolve({ code: code ?? 128, stdout, stderr }); });
    if (input !== undefined) child.stdin.end(input);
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

// ------------------------------------------------------------------ GitHub (public, no token; nothing here writes)

const API = 'https://api.github.com';
const headers = (accept = 'application/vnd.github+json') => ({ accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'autark-mac-accept' });
async function api(pathname) {
  const response = await fetch(`${API}/${pathname}`, { headers: headers() });
  if (!response.ok) throw fail(`api-${response.status}`);
  return response.json();
}

/** The release by its tag: published, not a draft or prerelease, the tested commit as target, and the tag on that commit. */
async function publishedRelease() {
  const release = await api(`repos/${REPO}/releases/tags/${INPUTS.release_tag}`);
  if (release.tag_name !== INPUTS.release_tag) throw fail('release-tag');
  if (release.draft !== false || release.prerelease !== false || !release.published_at) throw fail('release-not-published');
  if (release.target_commitish !== TESTED_COMMIT) throw fail('target-not-tested-commit');
  const commit = await api(`repos/${REPO}/commits/${INPUTS.release_tag}`);
  if (commit.sha !== TESTED_COMMIT) throw fail('tag-not-tested-commit');
  return release;
}
/** One asset of the release by exact name: exactly once, uploaded, with GitHub's own sha256; its public download link. */
function releaseAsset(release, name) {
  const found = (release.assets ?? []).filter(item => item.name === name);
  if (found.length !== 1) throw Object.assign(fail('asset-not-exactly-once'), { fields: { asset: name, found: found.length } });
  const asset = found[0];
  if (asset.state !== 'uploaded' || !(asset.size > 0)) throw Object.assign(fail('asset-not-uploaded'), { fields: { asset: name } });
  if (!/^sha256:[0-9a-f]{64}$/.test(String(asset.digest ?? ''))) throw Object.assign(fail('asset-without-digest'), { fields: { asset: name } });
  return { name, size: asset.size, sha256: asset.digest.slice(7), url: RELEASE_DOWNLOAD + name };
}
/** SHA256SUMS.txt (`<sha256>  <name>` per line): the DMG exactly once, with the pinned sha256. */
function sumsCheck(text, asset = INPUTS.dmg_asset, sha256 = INPUTS.dmg_sha256) {
  const entries = text.split(/\r?\n/).filter(Boolean).map(line => /^([0-9a-f]{64}) {2}(\S+)$/.exec(line));
  if (entries.length === 0 || entries.some(m => !m)) throw fail('sums-format');
  const dmg = entries.filter(m => m[2] === asset);
  if (dmg.length !== 1) throw Object.assign(fail('sums-dmg-not-once'), { fields: { found: dmg.length } });
  if (dmg[0][1] !== sha256) throw fail('sums-not-pinned-dmg');
  return 'matches';
}
/** Downloads one public release file over the link a browser follows (github.com, then GitHub's asset host); no token, no API.
 *  The size is checked where it is known, the sha256 where one is expected. */
async function download(url, file, { size, sha256 } = {}) {
  const first = await fetch(url, { headers: { 'user-agent': 'autark-mac-accept' }, redirect: 'manual' });
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get('location');
    let host = '';
    try { const target = new URL(location ?? ''); host = target.protocol === 'https:' ? target.hostname : ''; } catch { /* not a URL */ }
    if (!DOWNLOAD_HOSTS.has(host)) throw fail('download-redirect-host');
    response = await fetch(location, { headers: { 'user-agent': 'autark-mac-accept' }, redirect: 'error' });
  }
  if (!response.ok || !response.body) throw fail(`download-${response.status}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
  const got = (await stat(file)).size;
  if (size !== undefined && got !== size) throw fail('download-size');
  if (sha256 !== undefined && await hashFile(file) !== sha256) throw fail('download-sha256');
  return got;
}
// Where GitHub sends a release-asset download; any other host fails.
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
// hdiutil's error, reduced to one word of this fixed list (Konrad #454): its text holds paths and is never printed.
const HDIUTIL_CLASSES = [
  ['busy', /resource busy|\bbusy\b/i],
  ['not-permitted', /operation not permitted|permission denied|not permitted/i],
  ['canceled', /cancel/i],
  ['auth', /authenticat|authoriz/i],
  ['quarantine', /quarantin/i],
  ['checksum', /checksum/i],
  ['not-recognized', /not recognized/i],
  ['no-filesystem', /no mountable file system/i],
  ['device-not-configured', /device not configured/i],
  ['no-such-file', /no such file/i],
];
function hdiutilClass(out) {
  if (out.code === 127) return 'not-started';
  if (out.code === 128 || out.code === 137) return 'timeout';
  const text = `${out.stderr}\n${out.stdout}`;
  return HDIUTIL_CLASSES.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}
/** Mounts the image read-only; { app } on success, { error: <class word>, exit } on a failed attach. */
async function attach(dmg, mountpoint, extra = []) {
  await mkdir(mountpoint, { recursive: true });
  const out = await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', ...extra, '-mountpoint', mountpoint, dmg], { timeout: 300_000 });
  if (out.code !== 0) return { error: hdiutilClass(out), exit: out.code };
  const apps = (await readdir(mountpoint)).filter(name => name.endsWith('.app'));
  if (apps.length !== 1) throw fail('dmg-not-one-app');
  return { app: path.join(mountpoint, apps[0]) };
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

async function runtimeFile(dir = DATA) {
  try {
    const info = JSON.parse(await readFile(path.join(dir, 'runtime.json'), 'utf8'));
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
/** `open` as one word: ok, timeout (killed after 60 s – run() reports a killed child as 128), or exit-<n>. */
async function openWord(app) {
  const out = await run('open', [app], { timeout: 60_000 });
  return out.code === 0 ? 'ok' : out.code === 128 ? 'timeout' : `exit-${out.code}`;
}

// Crash reports (Lauf 3): new files naming Autark in the user's and the system's DiagnosticReports. Only their count and
// class go out – exception type, signal, termination namespace – never their text.
const REPORT_DIRS = [path.join(HOME, 'Library', 'Logs', 'DiagnosticReports'), '/Library/Logs/DiagnosticReports'];
async function crashReports() {
  const found = new Set();
  for (const dir of REPORT_DIRS) {
    for (const name of await readdir(dir).catch(() => [])) if (/^Autark/i.test(name)) found.add(path.join(dir, name));
  }
  return found;
}
const word = value => (SAFE.test(String(value ?? '')) ? String(value) : 'none');
async function crashClass(before) {
  const fresh = [...await crashReports()].filter(file => !before.has(file));
  if (!fresh.length) return { reports: 0 };
  let type = 'unreadable', signal = 'unreadable', namespace = 'unreadable';
  try {
    const text = await readFile(fresh[0], 'utf8');
    const body = JSON.parse(text.slice(text.indexOf('\n') + 1)); // .ips: a header line, then the report as JSON
    type = word(body.exception?.type); signal = word(body.exception?.signal); namespace = word(body.termination?.namespace);
  } catch { /* stays unreadable */ }
  return { reports: fresh.length, type, signal, namespace };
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

// ------------------------------------------------------------------ the paths

const REQUIRED = {
  preflight: ['release', 'assets', 'sums', 'control'],
  fetch: ['artifact', 'control-artifact'],
  download: ['handover', 'quarantine', 'dmg-gatekeeper', 'dmg-stapler', 'control-0328', 'copy', 'signature', 'app-gatekeeper', 'app-stapler', 'version', 'direct-start', 'runtime', 'alive-60s', 'crash-reports', 'quit'],
};

// preflight (Linux, before any macOS minute): the published release, the pinned DMG and the release's sums.
async function preflight() {
  let release, sums;
  await step('release', async () => { release = await publishedRelease(); return { release: 'published', tag: INPUTS.release_tag, target: TESTED_COMMIT.slice(0, 12) }; });
  await step('assets', async () => {
    const dmg = releaseAsset(release, INPUTS.dmg_asset);
    if (dmg.sha256 !== INPUTS.dmg_sha256) throw fail('dmg-not-pinned');
    sums = releaseAsset(release, SUMS_ASSET);
    return { dmg: 'pinned', digest: 'github', sums: 'present' };
  });
  await step('sums', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mac-accept-preflight-'));
    try {
      const file = path.join(dir, 'sums');
      await download(sums.url, file, sums); // hashed against the sums file's own GitHub digest
      return { dmg: sumsCheck(await readFile(file, 'utf8')), sumsDigest: 'matches' };
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  // The control's release: published, its DMG pinned by GitHub's digest and named with that sha256 in its own sums.
  await step('control', async () => {
    const release = await api(`repos/${REPO}/releases/tags/${INPUTS.control_tag}`);
    if (release.tag_name !== INPUTS.control_tag || release.draft !== false || release.prerelease !== false) throw fail('control-not-published');
    const found = (release.assets ?? []).filter(item => item.name === INPUTS.control_dmg_asset);
    if (found.length !== 1 || found[0].digest !== `sha256:${INPUTS.control_dmg_sha256}`) throw fail('control-dmg-not-pinned');
    const sumsAsset = (release.assets ?? []).filter(item => item.name === SUMS_ASSET);
    if (sumsAsset.length !== 1 || !/^sha256:[0-9a-f]{64}$/.test(String(sumsAsset[0].digest ?? ''))) throw fail('control-sums');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mac-accept-control-'));
    try {
      const file = path.join(dir, 'sums');
      await download(CONTROL_DOWNLOAD + SUMS_ASSET, file, { size: sumsAsset[0].size, sha256: sumsAsset[0].digest.slice(7) });
      return { tag: INPUTS.control_tag, dmg: sumsCheck(await readFile(file, 'utf8'), INPUTS.control_dmg_asset, INPUTS.control_dmg_sha256) };
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}

// fetch: over the public download links only (no API, no token) – the release's sums, then the DMG they and the inputs name,
// into WORK (its expected sha256 beside it), nothing installed or started.
async function fetchPath() {
  const dmg = path.join(WORK, 'candidate', 'candidate.dmg');
  if (existsSync(DATA) || existsSync(path.join(APPS, 'Autark.app')) || existsSync(dmg)) throw fail('runner-not-fresh');
  await mkdir(path.dirname(dmg), { recursive: true });
  await step('artifact', async () => {
    const sumsFile = path.join(WORK, 'candidate', 'sums.txt');
    await download(RELEASE_DOWNLOAD + SUMS_ASSET, sumsFile);
    const sums = sumsCheck(await readFile(sumsFile, 'utf8'));
    await download(RELEASE_DOWNLOAD + INPUTS.dmg_asset, dmg, { sha256: INPUTS.dmg_sha256 });
    await writeFile(path.join(WORK, 'candidate', 'expected.sha256'), INPUTS.dmg_sha256 + '\n', { mode: 0o600 });
    return { dmg: 'release-asset', sums, sha256: 'pinned' };
  });
  // The control: the very file openautark.com/get/mac serves today, which must be the pinned DMG of its release's sums.
  await step('control-artifact', async () => {
    const dir = path.join(WORK, 'control');
    await mkdir(dir, { recursive: true });
    const sumsFile = path.join(dir, 'sums.txt');
    await download(CONTROL_DOWNLOAD + SUMS_ASSET, sumsFile);
    const sums = sumsCheck(await readFile(sumsFile, 'utf8'), INPUTS.control_dmg_asset, INPUTS.control_dmg_sha256);
    await download(CONTROL_SITE, path.join(dir, 'control.dmg'), { sha256: INPUTS.control_dmg_sha256 });
    return { dmg: 'get-mac', tag: INPUTS.control_tag, sums, sha256: 'pinned' };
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
  // Control (Konrad #458): the 0.3.28 DMG /get/mac serves today, with exactly the steps that were red in Lauf 2 – attach with
  // the browser's quarantine (same flags), then `open` on the app in /Applications. The same red on it means the runner, not
  // 0.3.29; a control that mounts or starts means a real fault in 0.3.29 (the step fails, the run goes on for the crash class).
  // Afterwards everything of it goes (app, its data folder, its processes) before 0.3.29 is copied.
  try {
    await step('control-0328', async () => {
      const controlDmg = path.join(WORK, 'control', 'control.dmg');
      if (!existsSync(controlDmg) || await hashFile(controlDmg) !== INPUTS.control_dmg_sha256) throw fail('control-not-fetched-one');
      const mark = `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;${randomUUID().toUpperCase()}`;
      const set = await run('xattr', ['-w', 'com.apple.quarantine', mark, controlDmg]);
      if (set.code !== 0 || (await quarantineOf(controlDmg)) !== mark) throw fail('control-quarantine-not-set');
      const cMount = path.join(WORK, 'mnt-control');
      const cDiag = path.join(WORK, 'mnt-control-diagnosis');
      let attachWord, openResult = 'not-run', runtime = 'no', capp;
      try {
        const mounted = await attach(controlDmg, cMount);
        attachWord = mounted.app ? 'ok' : mounted.error;
        if (mounted.app) capp = await install(mounted.app);
        else {
          // as Lauf 2: the same bytes without quarantine, the app copied with ditto and quarantined like the browser
          const plain = path.join(WORK, 'control', 'plain.dmg');
          if ((await run('cp', [controlDmg, plain], { timeout: 300_000 })).code !== 0) throw fail('control-copy');
          await run('xattr', ['-d', 'com.apple.quarantine', plain]);
          const diag = await attach(plain, cDiag);
          if (!diag.app) throw Object.assign(fail('control-attach-plain'), { fields: { attach: attachWord, plain: diag.error } });
          try { capp = await install(diag.app); } finally { await detach(cDiag); }
          await run('xattr', ['-w', 'com.apple.quarantine', mark, capp]);
          await rm(plain, { force: true });
        }
        if ((await quarantineOf(capp)) !== mark) throw fail('control-app-not-quarantined');
        openResult = await openWord(capp);
        if (openResult === 'ok') runtime = (await waitUntil(async () => { const up = await freshRuntime(undefined, 1); if (up) { up.rpc.close(); return true; } return null; }, 120_000, 2000)) ? 'yes' : 'no';
      } finally {
        await detach(cMount); await detach(cDiag);
        for (const pid of await mainPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        await pause(2000);
        await rm(path.join(APPS, 'Autark.app'), { recursive: true, force: true });
        await rm(DATA, { recursive: true, force: true });
        await rm(controlDmg, { force: true });
      }
      const fields = { attach: attachWord, open: openResult, runtime };
      if (attachWord === 'ok' || openResult === 'ok') throw Object.assign(fail('control-differs-from-lauf-2'), { fields });
      return { ...fields, runner: 'refuses-like-lauf-2' };
    });
  } catch (error) {
    if (!(error instanceof Fail && error.code === 'stopped')) throw error; // its line is out; 0.3.29's direct start still runs
  }
  if (existsSync(path.join(APPS, 'Autark.app')) || existsSync(DATA)) throw fail('control-not-cleaned');
  // Lauf 3 (Konrad #457, 04.12.2026), one question: does the signed app with hardened runtime start, or does it die at once
  // (a missing entitlement)? Lauf 2 showed that a hosted runner refuses the quarantined image on attach (canceled) and `open`
  // without a GUI login, while everything Gatekeeper checks is green. So the app comes the ditto way of Lauf 2 straight away:
  // the same bytes (hashed again) without the quarantine are mounted, the app copied out with ditto and quarantined there as a
  // browser download leaves it; then its executable in Contents/MacOS is started directly - no LaunchServices - with a
  // throwaway data folder (WORKFORCE_TEST_DATA: isolated profile, no network updater) and --background (tray and runtime, no
  // window). Proofs: the process lives at least 60 s, no new crash report naming Autark, runtime.json in that folder,
  // session.info and system.info answer. A crash goes out as its class only (exception type, signal, termination namespace).
  // Not shown here: a double-click in Finder on a real Mac.
  const diagMount = path.join(WORK, 'mnt-diagnosis');
  const browserMark = await quarantineOf(dmg);
  let app;
  try {
    await step('copy', async () => {
      const plain = path.join(WORK, 'candidate', 'diagnosis.dmg');
      const cp = await run('cp', [dmg, plain], { timeout: 300_000 });
      if (cp.code !== 0) throw fail('diagnosis-copy');
      await run('xattr', ['-d', 'com.apple.quarantine', plain]);
      if (await quarantineOf(plain)) throw fail('diagnosis-still-quarantined');
      if (await hashFile(plain) !== await hashFile(dmg)) throw fail('diagnosis-not-same-bytes');
      const diag = await attach(plain, diagMount);
      if (!diag.app) throw Object.assign(fail('hdiutil-attach'), { fields: { attach: diag.error, exit: diag.exit } });
      try {
        app = await install(diag.app);
      } finally { await detach(diagMount); }
      if (await quarantineOf(app)) throw fail('app-unexpectedly-quarantined');
      const set = await run('xattr', ['-w', 'com.apple.quarantine', browserMark ?? '', app]);
      if (set.code !== 0 || !browserMark || (await quarantineOf(app)) !== browserMark) throw fail('app-not-quarantined');
      return { path: 'unquarantined-dmg-ditto', app: path.basename(app), quarantine: 'set-like-browser' };
    });
  } finally { await detach(diagMount); }
  await step('signature', () => signature(app));
  await step('app-gatekeeper', () => gatekeeperExec(app));
  await step('app-stapler', () => stapled(app));
  let executable;
  await step('version', async () => {
    const version = await plist(app, 'CFBundleShortVersionString');
    const bundleId = await plist(app, 'CFBundleIdentifier');
    executable = await plist(app, 'CFBundleExecutable');
    if (version !== VERSION) throw Object.assign(fail('version-mismatch'), { fields: { version } });
    if (!SAFE.test(executable) || !existsSync(path.join(app, 'Contents', 'MacOS', executable))) throw fail('no-executable');
    return { version, bundleId };
  });
  const data = await mkdtemp(path.join(WORK, 'data-'));
  const reportsBefore = await crashReports();
  const startedAt = Date.now();
  let child, exited = null;
  try {
    await step('direct-start', async () => {
      const env = { ...process.env, WORKFORCE_TEST_DATA: data, ELECTRON_ENABLE_LOGGING: '0' };
      for (const name of Object.keys(env)) if (/^(GH_TOKEN|GITHUB_TOKEN|ACTIONS_RUNTIME_TOKEN|ACTIONS_ID_TOKEN_REQUEST_TOKEN)$/.test(name)) delete env[name];
      child = spawn(path.join(app, 'Contents', 'MacOS', executable), ['--background'], { env, stdio: 'ignore', detached: true });
      child.once('exit', (code, signal) => { exited = { code: code ?? 'none', signal: signal ?? 'none' }; });
      child.once('error', () => { exited = { code: 'spawn-error', signal: 'none' }; });
      await pause(2000);
      if (exited) throw Object.assign(fail('died'), { fields: { ...exited, ...await crashClass(reportsBefore) } });
      return { via: 'contents-macos', launchServices: 'no', mode: 'background', dataFolder: 'throwaway' };
    });
    await step('runtime', async () => {
      const ready = await waitUntil(async () => {
        if (exited) return { died: true };
        const info = await runtimeFile(data);
        if (!info || !alive(info.pid)) return null;
        let rpc;
        try {
          rpc = await connect(info.port, info.token);
          const session = await rpc.call('session.info');
          const system = await rpc.call('system.info');
          return { rpc, session, system };
        } catch { rpc?.close(); return null; }
      }, 180_000, 2000);
      if (!ready) throw Object.assign(notProven('no-runtime'), { fields: { runtimeJson: existsSync(path.join(data, 'runtime.json')) ? 'yes' : 'no' } });
      if (ready.died) throw Object.assign(fail('died'), { fields: { ...exited, ...await crashClass(reportsBefore) } });
      ready.rpc.close();
      if (ready.system.version !== VERSION || ready.system.packaged !== true) throw Object.assign(fail('running-version'), { fields: { version: ready.system.version } });
      if (!['owner', 'device', 'person'].includes(ready.session?.kind)) throw fail('session-info');
      return { runtimeJson: 'yes', sessionInfo: ready.session.kind, running: ready.system.version, packaged: 'true' };
    });
    await step('alive-60s', async () => {
      const wait = 60_000 - (Date.now() - startedAt);
      if (wait > 0) await pause(wait);
      if (exited || !alive(child.pid)) throw Object.assign(fail('died'), { fields: { ...(exited ?? {}), ...await crashClass(reportsBefore) } });
      return { seconds: Math.round((Date.now() - startedAt) / 1000) };
    });
    await step('crash-reports', async () => {
      const found = await crashClass(reportsBefore);
      if (found.reports) throw Object.assign(fail('crash-report'), { fields: found });
      return { reports: 0 };
    });
    await step('quit', async () => {
      try { process.kill(child.pid, 'SIGTERM'); } catch { /* gone */ }
      const gone = await waitUntil(async () => (exited ? true : null), 60_000);
      if (!gone) throw fail('quit-timeout');
      return { via: 'sigterm', code: exited.code, signal: exited.signal };
    });
  } finally {
    if (child?.pid && !exited) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } try { process.kill(child.pid, 'SIGKILL'); } catch { /* gone */ } }
    for (const pid of await mainPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}

// ------------------------------------------------------------------ main

let error;
try {
  if (MODE === 'preflight') await preflight();
  if (MODE === 'fetch') await fetchPath();
  if (MODE === 'download') await downloadPath();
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
