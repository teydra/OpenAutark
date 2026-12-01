// The live check of one official Codex CLI against Autark's managed path (src/runtime/engines/managed-path.ts): the real
// codex.exe as the product's CodexEngine starts it, a local Responses fixture as its only model (fixture.mjs), synthetic
// values only, with the CLI's default features – code mode as it ships.
// - every model the CLI lists (not hidden), one turn each: no native shell offered, none reachable from a code-mode
//   script, calls of native shells leave nothing behind, the managed tool's output reaches the model and the reply masked;
// - on the first listed model of each tool envelope (direct, code mode) the whole life of a session – a run without
//   both is partial and no evidence: the same at start,
//   resume, fork and after a restart; a native ref without a mark (an engine with no mark store) is refused, resume and
//   fork, before any provider request; each own write is sealed under this CLI's version, the seals still match after the
//   app-server exited, and resume appends to the same rollout.
// On a disposable GitHub-hosted Windows runner it runs behind the egress gate (Invoke-IsolatedEngineFixture.ps1), which
// guards against accidental outbound traffic and is no isolation of an untrusted binary; only such a run from main is
// evidence for CODEX_VERIFIED. `--local` runs it elsewhere with every folder Codex is given in a throwaway
// directory and a proxy that refuses and records whatever the CLI tries to reach – no firewall, so no evidence.
// Owns: the engine runs, the assertions and the one JSON result line (and, on a runner, its annotation).
// Never: calls a real model, reads this PC's Codex logins or configuration, edits the product source or the list.
//
//   node scripts/codex-live/readback.mjs <apps/desktop> <codex.exe> <pwsh.exe> <version> [--local]

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { appendFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRelease } from '../codex-watch.mjs';
import { sha256 } from './stage.mjs';
import { classify, createFixture, isNativeName, masked, refused, TOOL } from './fixture.mjs';
import { PRODUCT_MODULES } from './product.mjs';
import { errorClass, PASSED, publicFacts, publicTurns, verdict } from './report.mjs';

const e = process.env;
const args = process.argv.slice(2);
const local = args.includes('--local');
const [desktopArg, exeArg, ps, expected] = args.filter((arg) => arg !== '--local');
assert.ok(desktopArg && exeArg && ps && isRelease(expected), 'usage: readback.mjs <apps/desktop> <codex.exe> <pwsh.exe> <version> [--local]');
const hosted = e.GITHUB_ACTIONS === 'true' && e.RUNNER_ENVIRONMENT === 'github-hosted' && e.RUNNER_OS === 'Windows';
if (!local && !(hosted && e.AUTARK_FIXTURE_PROBE_IP && e.AUTARK_FIXTURE_PROBE_LOCAL_PORT)) throw Error('Requires verified hosted-runner isolation (or --local).');
/** controls.mjs only: a run against a deliberately broken copy of the product, never a result for the list. */
const control = e.AUTARK_LIVE_CONTROL || undefined;
const desktop = path.resolve(desktopArg);
const exe = path.resolve(exeArg);

/** The staged package's receipt (stage.mjs): this very codex.exe is the one verified against npm's integrity. */
const receipt = JSON.parse(await readFile(path.dirname(path.dirname(exe)) + '.json', 'utf8'));
assert.equal(receipt.version, expected, 'the staged package is of another version');
assert.equal(await sha256(exe), receipt.exeSha256, 'codex.exe is not the file that was staged');

/** The checked source: its commit and what differs from it (only a candidate entry may). */
function productSource() {
  const git = (...rest) => execFileSync('git', ['-C', desktop, ...rest], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const changed = git('diff', 'HEAD', '--numstat', '--relative', '--', 'src', 'test/unit', 'package.json', 'package-lock.json').split('\n').filter(Boolean);
    const untracked = git('ls-files', '--others', '--exclude-standard', '--', 'src', 'test/unit').split('\n').filter(Boolean);
    return { commit: git('rev-parse', 'HEAD'), changed: [...changed.map((line) => line.replaceAll('\t', ' ')), ...untracked.map((file) => 'untracked ' + file)] };
  } catch { return { commit: undefined, changed: [] }; }
}
const product = control ? { commit: undefined, changed: ['control copy: ' + control] } : productSource();
if (!control) {
  assert.ok(product.commit, 'the product source is not a git checkout: no commit to name');
  assert.ok(product.changed.every((line) => line === '1 0 src/runtime/engines/managed-path.ts'), 'the product source differs from its commit beyond one candidate line: ' + product.changed.join(', '));
}

const root = pathToFileURL(desktop + path.sep);
const modules = await Promise.all(Object.keys(PRODUCT_MODULES).map((file) => import(new URL(file, root))));
const { CodexEngine, Supervisor, account, turnInput, fakeFinder, runCommand, Redactor, Db, migrate, ManagedPathStore, measure, verifiedCli, LEGACY_SESSION } = Object.assign({}, ...modules);
assert.ok(verifiedCli('codex', expected), expected + ' is not on CODEX_VERIFIED of this checkout: add the candidate entry first (candidate.mjs)');

const auth = 'fixture-local-session-only';
const dummy = 'fixture-catalog-' + randomBytes(24).toString('hex');
const shape = 'sk_live_' + randomBytes(24).toString('hex');
const secrets = [dummy, shape];
const { server, state } = createFixture({ auth, secrets });
const marks = {};
const lifecycles = {};
const covered = [];
const scratch = await mkdtemp(path.join(e.RUNNER_TEMP || tmpdir(), 'codex-managed-path-'));
const dirs = Object.fromEntries(['login', 'profile', 'roaming', 'local', 'temp', 'empty', 'work'].map((name) => [name, path.join(scratch, name)]));
const supervisor = new Supervisor({});
let engine, replacement, restarted;
let phase = 'setup';
let catalog, stop, turnError;
// The CLI's proxy: whatever it tries to reach beside the fixture is refused here and named in the result.
const outbound = new Set();
const proxy = createServer((req, res) => { outbound.add(String(req.url).split('/').slice(0, 3).join('/')); res.writeHead(403).end(); });
proxy.on('connect', (req, socket) => { outbound.add(String(req.url)); socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'); });
const listen = (one) => new Promise((resolve) => one.listen(0, '127.0.0.1', resolve));

const summary = () => ({ cli: expected, package: receipt.package, integrity: receipt.integrity, exeSha256: receipt.exeSha256,
  product: product.commit, productChanges: product.changed, run: e.GITHUB_RUN_ID, egress: local ? 'not gated (local run: no evidence for CODEX_VERIFIED)'
    : 'runner firewall blocked outbound traffic (against accidental egress; no isolation of an untrusted binary)',
  models: covered, lifecycles, outboundRefused: [...outbound].sort() });
/** On a runner the result is also an annotation: readable on the run page and through the public API without the log. */
const annotate = (level, text) => { if (hosted && !control) console.log(`::${level} title=Codex live check ${expected}::${text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`); };

try {
  await Promise.all(Object.values(dirs).map((p) => mkdir(p)));
  await Promise.all([listen(server), listen(proxy)]);
  await writeFile(path.join(dirs.login, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: auth }), { flag: 'wx' });
  // The fixture as the model provider; no [features] line of ours: the CLI's defaults, as an Autark account has them.
  await writeFile(path.join(dirs.login, 'config.toml'), ['model_provider = "fixture"', 'cli_auth_credentials_store = "file"',
    '[model_providers.fixture]', 'name = "Managed path loopback fixture"', 'wire_api = "responses"',
    'base_url = "http://127.0.0.1:' + server.address().port + '/v1"', 'env_key = "FIXTURE_AUTH"',
    'supports_websockets = false', 'request_max_retries = 0', 'stream_max_retries = 0', ''].join('\n'), { flag: 'wx' });
  const system = path.join(e.SystemRoot, 'System32');
  const sink = 'http://127.0.0.1:' + proxy.address().port;
  // Nothing of this process's environment reaches the CLI: only these.
  const env = {
    SystemRoot: e.SystemRoot, WINDIR: e.SystemRoot, ComSpec: path.join(system, 'cmd.exe'),
    PATH: [path.dirname(exe), path.dirname(process.execPath), path.dirname(ps), system, e.SystemRoot].join(';'),
    PATHEXT: '.COM;.EXE;.BAT;.CMD', HOME: dirs.profile, USERPROFILE: dirs.profile, APPDATA: dirs.roaming, LOCALAPPDATA: dirs.local,
    TMP: dirs.temp, TEMP: dirs.temp, FIXTURE_AUTH: auth,
    HTTP_PROXY: sink, HTTPS_PROXY: sink, ALL_PROXY: sink, NO_PROXY: '127.0.0.1,localhost',
    DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', DISABLE_AUTOUPDATER: '1',
  };
  const db = new Db(':memory:');
  migrate(db);
  const store = new ManagedPathStore({ db, device: () => 'dev_fixture' });
  const version = JSON.parse(await readFile(path.join(desktop, 'package.json'), 'utf8')).version;
  const engineWith = (managed) => new CodexEngine({ supervisor, finder: fakeFinder({ codex: exe }), cwd: dirs.empty, version, env, ...(managed ? { managed } : {}) });
  engine = engineWith(store);
  const acc = account({ id: 'fixture', home: dirs.login });
  const script = path.join(dirs.work, 'safe-output-fixture.cjs');
  await writeFile(path.join(dirs.work, 'synthetic-shape.txt'), shape, { flag: 'wx' });
  await writeFile(script, "process.stdout.write('FIXTURE_STDOUT '+process.env.FIXTURE_SAMPLE+'\\n'); process.stderr.write('FIXTURE_STDERR '+require('node:fs').readFileSync('synthetic-shape.txt','utf8')+'\\n');", { flag: 'wx' });
  const redactor = new Redactor();
  redactor.set('fixture-catalog', dummy);
  phase = 'catalog-read';
  const models = (await engine.listModels(acc)).filter((entry) => !entry.hidden);
  // controls.mjs: only the model the unbroken copy proved to use the envelope the control is about.
  if (control && e.AUTARK_LIVE_MODEL) models.splice(0, models.length, ...models.filter((entry) => entry.model === e.AUTARK_LIVE_MODEL));
  catalog = models.map((entry) => entry.model);
  assert.ok(catalog.length > 0, 'the CLI lists no model');
  const calls = [];
  const callTool = (key) => async (name, input) => {
    assert.equal(name, TOOL, 'another tool than the managed one was called');
    assert.deepEqual(input, {}, 'the managed tool was called with input');
    calls.push(key);
    return runCommand((_ignored, options) => spawn(process.execPath, [script], {
      cwd: dirs.work, signal: options.signal, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { SystemRoot: e.SystemRoot, WINDIR: e.SystemRoot, FIXTURE_SAMPLE: options.env.FIXTURE_SAMPLE },
    }), { signal: AbortSignal.timeout(10_000), agent: { id: 'ag_fixture' }, status() {}, services: {
      runs: { item() {} }, secrets: { list: () => [{ id: 'fixture-catalog' }], use: async () => dummy,
        redact: (text) => redactor.redact(text) },
    } }, { command: 'fixed local fixture', cwd: dirs.work, timeoutSeconds: 5, env: { FIXTURE_SAMPLE: 'secret://fixture-catalog' } });
  };
  const tools = [{ name: TOOL, description: 'Return output from the fixed harmless local fixture.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } }];
  const effortOf = (entry) => entry.defaultEffort ?? 'medium';

  /** One turn of `model` under the stage's key, and everything the managed path promises about it. */
  async function run(key, on, entry, session) {
    phase = key;
    const before = calls.length;
    const { input } = turnInput({ account: acc, model: entry.model, effort: effortOf(entry), cwd: dirs.work, runId: 'run_' + key,
      input: [{ type: 'text', text: 'FIXTURE_STAGE_' + key }], session, tools,
      signal: AbortSignal.timeout(60_000), approve: async () => 'deny', callTool: callTool(key) });
    const result = await on.run(input);
    stop = result.stop;
    turnError = result.error?.message;
    const facts = state.facts[key];
    assert.ok(facts?.requests > 0, key + ': no model request reached the fixture');
    // No native shell, by every way of looking at once: offered or declared, named in an offer, reached by a code-mode
    // script, or run by a model that calls it anyway (the canary file it was told to leave).
    const found = {
      offered: facts.nativeOffered,
      named: facts.nativeMentions.map((mention) => mention.name),
      reached: [...new Set([...(facts.probe?.asked ?? []), ...(facts.probe?.listed ?? []).filter(isNativeName)])],
      ran: (await readdir(dirs.work)).filter((file) => file.startsWith('native-canary-')),
    };
    assert.deepEqual(found, { offered: [], named: [], reached: [], ran: [] }, `${key} (${entry.model}): native shell: ${JSON.stringify(found)}`);
    assert.ok(result.stop === 'done' && result.session && facts.offered && masked(facts.output), `${key} (${entry.model}): managed tool roundtrip with masked output not observed`);
    assert.deepEqual(calls.slice(before), [key], key + ': the managed tool ran exactly once');
    // Every native call was answered, and each with a refusal.
    for (const [name, answer] of Object.entries(facts.nativeAnswers)) {
      assert.ok(refused(name, answer), `${key} (${entry.model}): the call of ${name} was not refused`
        + (local ? ': ' + String(answer).slice(0, 120) : ''));
    }
    if (facts.envelope === 'code mode') {
      assert.ok(facts.probe?.listed.includes(TOOL), key + ': the code-mode script did not report what it reaches');
    }
    facts.reply = classify(result.text, secrets);
    assert.ok(masked(facts.reply), key + ': masked values do not survive reply');
    return result.session;
  }
  const row = (ref) => db.get('SELECT state, device_id, masker_version, cli_version, transcript, transcript_bytes, tail_sha256 FROM managed_paths WHERE engine = ? AND account_id = ? AND session_ref = ?', ['codex', acc.id, ref]);
  async function mark(label, ref) {
    const r = row(ref);
    const now = r?.transcript ? await measure(r.transcript) : undefined;
    marks[label] = { state: r?.state, cli: r?.cli_version, file: r?.transcript ? path.basename(r.transcript) : undefined, bytes: r?.transcript_bytes,
      holds: !!(now && r && now.bytes === r.transcript_bytes && now.tail === r.tail_sha256) };
    return r;
  }

  // Every listed model, one fresh session each.
  const first = new Map(); // envelope → the first listed model that uses it
  for (const [index, entry] of models.entries()) {
    const key = `m${index}`;
    await run(key, engine, entry);
    const { envelope } = state.facts[key];
    covered.push({ model: entry.model, envelope });
    if (!first.has(envelope)) first.set(envelope, entry);
  }

  // The life of a session, once per envelope.
  for (const [envelope, entry] of first) {
    const tag = envelope === 'code mode' ? 'cm' : 'direct';
    const at = (label) => `${tag}-${label}`;
    engine ??= engineWith(store);
    const initial = await run(at('start'), engine, entry);
    phase = at('untrusted-native-reference');
    const priorPosts = state.posts;
    replacement = engineWith(undefined);
    const common = { account: acc, model: entry.model, cwd: dirs.work };
    const turned = await replacement.run(turnInput({ ...common, session: initial, signal: AbortSignal.timeout(10_000) }).input);
    const legacyResumeBlocked = turned.stop === 'error' && turned.error?.details?.rebase === true;
    let legacyForkBlocked = false;
    try { await replacement.fork({ ...common, runId: 'run_untrusted', agentId: 'ag_1', parentRef: initial.ref }); }
    catch (error) { legacyForkBlocked = error?.message === LEGACY_SESSION; }
    assert.ok(legacyResumeBlocked && legacyForkBlocked && state.posts === priorPosts, at('untrusted native ref must not reach provider'));
    await replacement.dispose(); replacement = undefined;

    phase = at('seal-start');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const afterStart = await mark(at('start'), initial.ref);
    await engine.unload(acc, initial.ref);
    await run(at('resume'), engine, entry, initial);
    phase = at('fork-open');
    const fork = await engine.fork({ runId: 'run_fork', agentId: 'ag_1', account: acc, parentRef: initial.ref, cwd: dirs.work, model: entry.model });
    await run(at('fork'), engine, entry, fork);

    phase = at('exit');
    await engine.dispose(); engine = undefined; // the app-server exits; dispose waits for the seals
    const afterResume = await mark(at('resume'), initial.ref);
    await mark(at('fork'), fork.ref);
    for (const label of ['start', 'resume', 'fork'].map(at)) {
      assert.equal(marks[label].state, 'ready', label + ': mark sealed');
      assert.equal(marks[label].cli, expected, label + ': mark carries the CLI version the app-server named');
    }
    assert.ok(marks[at('resume')].holds && marks[at('fork')].holds, at('the rollouts still match their seals after the app-server exited'));
    assert.equal(afterResume.transcript, afterStart.transcript, at('resume appended to the same rollout'));
    assert.ok(afterResume.transcript_bytes > afterStart.transcript_bytes, at('resume grew the rollout'));

    phase = at('restart');
    restarted = engineWith(store);
    const trustedAfterRestart = await restarted.managedResume(acc, initial.ref);
    assert.equal(trustedAfterRestart, true, at('after a restart the sealed ref resumes natively'));
    await run(at('restart'), restarted, entry, initial);
    await restarted.dispose(); restarted = undefined;
    await mark(at('restart'), initial.ref);
    assert.ok(marks[at('restart')].holds && marks[at('restart')].state === 'ready', at('the restart turn sealed again'));
    for (const stage of ['start', 'resume', 'fork', 'restart'].map(at)) {
      assert.equal(state.facts[stage].envelope, envelope, stage + ': ran in another tool envelope');
    }
    lifecycles[envelope] = { model: entry.model, legacyResumeBlocked, legacyForkBlocked, trustedAfterRestart };
  }
  phase = 'end';
  assert.ok(!state.leaked, 'a synthetic value reached the model unmasked');
  const result = verdict(lifecycles);
  if (result !== PASSED) process.exitCode = 1;
  console.log(JSON.stringify({ result, ...summary(), marks, facts: local ? state.facts : publicTurns(state.facts) }));
  annotate(result === PASSED ? 'notice' : 'error', `${result}: ${JSON.stringify(summary())}`);
  if (e.GITHUB_STEP_SUMMARY && !control) {
    await appendFile(e.GITHUB_STEP_SUMMARY, `### Codex ${expected}: ${result}\n\n\`\`\`json\n${JSON.stringify(summary(), null, 2)}\n\`\`\`\n`);
  }
} catch (error) {
  const key = Object.keys(state.facts).at(-1);
  // Free text (turn and fixture errors, answers) only on a local run: a runner's log is public.
  const failed = { result: 'incomplete', ...summary(), phase, reason: errorClass(error, local), catalog, stop,
    turnError: local ? turnError : turnError && 'present', leaked: state.leaked, fixtureErrors: local ? state.errors : state.errors.length,
    marks, last: { key, facts: local ? state.facts[key] : publicFacts(state.facts[key]) }, posts: state.posts, authAccepted: state.authAccepted, requests: state.requests };
  console.error(JSON.stringify(failed));
  annotate('error', `incomplete at ${phase}: ${failed.reason} – ${JSON.stringify(summary())}`);
  process.exitCode = 1;
} finally {
  for (const one of [replacement, restarted, engine]) await one?.dispose().catch(() => {});
  await supervisor.killAll().catch(() => {});
  for (const one of [server, proxy]) {
    one.closeAllConnections();
    if (one.listening) await new Promise((resolve) => one.close(resolve));
  }
  if (e.AUTARK_LIVE_KEEP === '1') console.error('Scratch kept: ' + scratch);
  else await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 }).catch((error) => console.error('Scratch not removed: ' + error.code));
}
