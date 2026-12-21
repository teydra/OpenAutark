import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The SessionStart hook of a cloud bundle (resources/cloud/session-start.sh), run in a real sh against a fake runtime that
// records how it was started: once per data folder, again only when it died, SIGUSR2 to a running one.
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const linux = process.platform === 'linux';
const CODE = `aj1-check-${Date.now().toString(36)}`;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

// FAKE_EXIT: ends at once (exit 2, as on a bad autark/relay). FAKE_JOIN=fail: its join fails, none: no outcome yet (else it
// joins when given a code), as one line in runtime-cli.log the way remote/headless-join.ts writes it. FAKE_DELAY: ms before it is ready – its
// SIGUSR2 handler and runtime.json come together then, as in cli.ts.
const FAKE = `
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
if (process.env.FAKE_EXIT) process.exit(2);
const data = process.argv[process.argv.indexOf('--data') + 1];
const join = process.env.AUTARK_JOIN ?? '';
appendFileSync(data + '/starts', JSON.stringify({ pid: process.pid, join: join && createHash('sha256').update(join).digest('hex'),
  ca: process.env.NODE_EXTRA_CA_CERTS ?? null, relay: process.env.AUTARK_RELAY ?? null, peer: process.argv[process.argv.indexOf('--peer') + 1],
  stale: existsSync(data + '/runtime.json') }) + '\\n');
writeFileSync(data + '/runtime.key', 'key');
if (join && process.env.FAKE_JOIN !== 'none') console.error(process.env.FAKE_JOIN === 'fail' ? '[join] failed: the join code has expired.' : '[join] joined Test (company 923864144) through Laptop.');
const ready = () => {
  process.on('SIGUSR2', () => appendFileSync(data + '/usr2', process.pid + '\\n'));
  writeFileSync(data + '/runtime.json', JSON.stringify({ port: 1, token: 'launch', pid: process.pid, at: Date.now() }));
};
if (Number(process.env.FAKE_DELAY)) setTimeout(ready, Number(process.env.FAKE_DELAY)); else ready();
setInterval(() => {}, 1000);
`;

interface Start { pid: number; join: string; ca: string | null; relay: string | null; peer: string; stale: boolean }

function fixture(t: { after(fn: () => void): void }) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'cloud-hook-')));
  const repo = path.join(root, 'repo');
  const home = path.join(root, 'home');
  const data = path.join(home, '.autark-cloud', 'data');
  mkdirSync(path.join(repo, 'autark', 'runtime', 'app'), { recursive: true });
  mkdirSync(home);
  copyFileSync(path.join(desktop, 'resources', 'cloud', 'session-start.sh'), path.join(repo, 'autark', 'session-start.sh'));
  writeFileSync(path.join(repo, 'autark', 'runtime', 'app', 'runtime-cli.mjs'), FAKE);
  const ca = path.join(root, 'ca-bundle.crt');
  writeFileSync(ca, '-----BEGIN CERTIFICATE-----\n');
  const starts = (): Start[] => (existsSync(path.join(data, 'starts')) ? readFileSync(path.join(data, 'starts'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Start) : []);
  t.after(() => {
    for (const start of starts()) { try { process.kill(start.pid, 'SIGKILL'); } catch { /* gone */ } }
    rmSync(root, { recursive: true, force: true });
  });
  const environment = (env: Record<string, string>) => {
    const base: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !/^(AUTARK_|NODE_EXTRA_CA_CERTS$|CLAUDE_|FAKE_)/.test(key)) base[key] = value;
    }
    return { ...base, HOME: home, AUTARK_NODE: process.execPath, AUTARK_CA: ca, CLAUDE_PROJECT_DIR: repo, ...env };
  };
  const script = path.join(repo, 'autark', 'session-start.sh');
  const run = (env: Record<string, string> = {}) => {
    const result = spawnSync('sh', [script], { env: environment(env), encoding: 'utf8', timeout: 40_000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  /** The hook without waiting for it, for runs at the same time. */
  const runAsync = (env: Record<string, string> = {}) => new Promise<string>((resolve, reject) => {
    const child = spawn('sh', [script], { env: environment(env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => { out += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
    child.on('error', reject);
    child.on('close', (status) => { if (status === 0) resolve(out); else reject(new Error(`hook exited ${status}: ${err}`)); });
  });
  const cli = path.join(repo, 'autark', 'runtime', 'app', 'runtime-cli.mjs');
  const extra: number[] = [];
  t.after(() => { for (const pid of extra) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } });
  /** A runtime of this bundle started by the test, not the hook (as an earlier hook run leaves one). */
  const launch = (env: Record<string, string>) => {
    mkdirSync(data, { recursive: true });
    const child = spawn(process.execPath, [cli, '--data', data, '--peer', 'off'], { env: { ...environment(env) }, detached: true, stdio: 'ignore' });
    child.unref();
    extra.push(child.pid!);
    writeFileSync(path.join(data, 'runtime-cli.pid'), `${child.pid}\n`);
    return child.pid!;
  };
  const log = () => (existsSync(path.join(data, 'hook.log')) ? readFileSync(path.join(data, 'hook.log'), 'utf8') : '');
  const runtimeLog = () => (existsSync(path.join(data, 'runtime-cli.log')) ? readFileSync(path.join(data, 'runtime-cli.log'), 'utf8') : '');
  return { root, repo, home, data, ca, starts, run, runAsync, launch, log, runtimeLog };
}

async function until(check: () => boolean, ms = 3000): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 50) {
    if (check()) return true;
    await new Promise((resolve) => { setTimeout(resolve, 50); });
  }
  return check();
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('no data and no join code: one line that a fresh code is needed, and nothing starts', { skip: !linux && 'sh hook: Linux only' }, (t) => {
  const f = fixture(t);
  const out = f.run();
  assert.match(out, /fresh join code is needed/);
  assert.match(f.log(), /fresh join code is needed/);
  assert.deepEqual(f.starts(), []);
});

test('the hook starts the runtime once with code, CA and relay; a rerun only nudges it; a dead one is started again', { skip: !linux && 'sh hook: Linux only' }, async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  writeFileSync(path.join(f.repo, 'autark', 'relay'), 'wss://relay.example.com/autark\n');

  const first = f.run();
  assert.match(first, /runtime started \(pid \d+\)/);
  const [one] = f.starts();
  assert.equal(f.starts().length, 1);
  assert.equal(one.join, hash(CODE), 'the code reached the runtime');
  assert.equal(one.ca, f.ca, 'NODE_EXTRA_CA_CERTS is the proxy CA');
  assert.equal(one.relay, 'wss://relay.example.com/autark');
  assert.equal(one.peer, 'off');
  assert.equal(readFileSync(path.join(f.data, 'runtime-cli.pid'), 'utf8').trim(), String(one.pid));
  assert.ok(!first.includes(CODE) && !f.log().includes(CODE), 'the code is neither printed nor logged');
  assert.ok(!readFileSync(path.join(f.data, 'runtime-cli.pid'), 'utf8').includes(CODE));

  const second = f.run();
  assert.match(second, /runtime running \(pid \d+\); told it to reconnect/);
  assert.equal(f.starts().length, 1, 'a second run starts nothing');
  assert.ok(await until(() => existsSync(path.join(f.data, 'usr2'))), 'SIGUSR2 reached the runtime');
  assert.equal(readFileSync(path.join(f.data, 'usr2'), 'utf8').trim(), String(one.pid));
  assert.ok(alive(one.pid), 'the signal did not end it');

  process.kill(one.pid, 'SIGKILL');
  assert.ok(await until(() => !alive(one.pid)));
  const third = f.run();
  assert.match(third, /runtime started/);
  const starts = f.starts();
  assert.equal(starts.length, 2, 'a dead pid starts a new runtime');
  assert.notEqual(starts[1].pid, one.pid);
  assert.ok(alive(starts[1].pid));
});

test('a code in ~/.autark-cloud/join is used once and removed; a set NODE_EXTRA_CA_CERTS and AUTARK_RELAY stay', { skip: !linux && 'sh hook: Linux only' }, (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'relay'), 'wss://relay.example.com/autark\n');
  mkdirSync(path.join(f.home, '.autark-cloud'), { recursive: true });
  writeFileSync(path.join(f.home, '.autark-cloud', 'join'), `${CODE}\n`);
  const own = path.join(f.root, 'own-ca.crt');
  writeFileSync(own, 'x');
  const out = f.run({ NODE_EXTRA_CA_CERTS: own, AUTARK_RELAY: 'off' });
  assert.match(out, /runtime started/);
  const [one] = f.starts();
  assert.equal(one.join, hash(CODE));
  assert.equal(one.ca, own);
  assert.equal(one.relay, 'off');
  assert.equal(existsSync(path.join(f.home, '.autark-cloud', 'join')), false, 'a fresh code is used once');
  assert.ok(!f.log().includes(CODE));
});

test('a runtime in no company makes way for a fresh code; one in a company keeps running and the code is dropped unused', { skip: !linux && 'sh hook: Linux only' }, async (t) => {
  const f = fixture(t);
  const drop = (code: string) => {
    mkdirSync(path.join(f.home, '.autark-cloud'), { recursive: true });
    writeFileSync(path.join(f.home, '.autark-cloud', 'join'), `${code}\n`);
  };
  const dropped = () => existsSync(path.join(f.home, '.autark-cloud', 'join'));
  const [code2, code3, code4] = ['two', 'three', 'four'].map((tail) => `${CODE}-${tail}`);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  assert.match(f.run({ FAKE_JOIN: 'fail' }), /runtime started/);
  assert.ok(await until(() => f.runtimeLog().includes('[join] failed')), 'the first join failed');
  const [one] = f.starts();

  assert.match(f.run(), /told it to reconnect; its last join failed .*fresh join code is needed/, 'a failed join is named, nothing restarts');
  assert.equal(f.starts().length, 1);

  drop(code2);
  const restart = f.run();
  assert.match(restart, /in no company yet: restarting it with the join code/);
  assert.match(restart, /runtime started/);
  const starts = f.starts();
  assert.equal(starts.length, 2);
  assert.equal(starts[1].join, hash(code2), 'the dropped code, not the old one in autark/join');
  assert.ok(!alive(one.pid), 'the runtime without a company was stopped');
  assert.equal(dropped(), false, 'the code is used once');
  assert.ok(await until(() => f.runtimeLog().includes('[join] joined')));

  drop(code3);
  const joined = f.run({ AUTARK_JOIN: code4 });
  assert.match(joined, /told it to reconnect; it is in a company already, so the join code was not used/);
  assert.equal(f.starts().length, 2, 'a runtime in a company is never restarted for a code');
  assert.equal(dropped(), false, 'a needless code does not wait for the next start');
  assert.match(f.run({ AUTARK_JOIN: code4 }), /told it to reconnect$/m);
  assert.equal(f.starts().length, 2);
  for (const code of [CODE, code2, code3, code4]) assert.ok(!f.log().includes(code) && !restart.includes(code), 'no code in a line');
});

test('AUTARK_JOIN restarts a runtime only after its join failed, never one still joining', { skip: !linux && 'sh hook: Linux only' }, async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  f.run({ FAKE_JOIN: 'none' }); // FAKE_JOIN none: no outcome yet, as while the join waits for the company's answer
  writeFileSync(path.join(f.data, 'runtime-cli.log'), '[join] asked Test through Laptop – waiting for its answer.\n');
  assert.match(f.run({ AUTARK_JOIN: `${CODE}-new` }), /told it to reconnect/);
  assert.equal(f.starts().length, 1, 'a join still running is left alone');
  writeFileSync(path.join(f.data, 'runtime-cli.log'), '[join] failed: no answer from the company in time.\n', { flag: 'a' });
  assert.match(f.run({ AUTARK_JOIN: `${CODE}-new` }), /restarting it with the join code/);
  assert.equal(f.starts().length, 2);
  assert.equal(f.starts()[1].join, hash(`${CODE}-new`));
});

test('a runtime.json from before is gone before a start, and one still starting gets no SIGUSR2', { skip: !linux && 'sh hook: Linux only' }, async (t) => {
  const f = fixture(t);
  mkdirSync(f.data, { recursive: true });
  writeFileSync(path.join(f.data, 'runtime.key'), 'key');
  writeFileSync(path.join(f.data, 'runtime.json'), JSON.stringify({ port: 1, token: 'old', pid: 1, at: 0 }));
  assert.match(f.run(), /runtime started/);
  assert.equal(f.starts()[0].stale, false, 'the new runtime saw no runtime.json of an earlier boot');
  process.kill(f.starts()[0].pid, 'SIGKILL');
  assert.ok(await until(() => !alive(f.starts()[0].pid)));
  rmSync(path.join(f.data, 'runtime.json'));

  const starting = f.launch({ FAKE_DELAY: '2500' });
  assert.ok(await until(() => f.starts().length === 2), 'the test runtime is up');
  assert.match(f.run(), new RegExp(`runtime starting \\(pid ${starting}\\)`));
  assert.ok(alive(starting), 'no signal before its handler');
  assert.equal(existsSync(path.join(f.data, 'usr2')), false);
  assert.ok(await until(() => existsSync(path.join(f.data, 'runtime.json')), 5000));
  assert.match(f.run(), /told it to reconnect/);
  assert.ok(await until(() => existsSync(path.join(f.data, 'usr2'))));
  assert.ok(alive(starting));
  assert.equal(f.starts().length, 2, 'nothing else started');
});

test('two hooks at once start one runtime', { skip: !linux && 'sh hook: Linux only' }, async (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  const outs = await Promise.all([f.runAsync({ FAKE_DELAY: '800' }), f.runAsync({ FAKE_DELAY: '800' })]);
  assert.equal(f.starts().length, 1, outs.join(' | '));
  assert.equal(outs.filter((out) => /runtime started/.test(out)).length, 1, outs.join(' | '));
  assert.equal(outs.filter((out) => /runtime running/.test(out)).length, 1, outs.join(' | '));
});

test('a runtime that ends at once is reported in seconds, not after the 30 s wait', { skip: !linux && 'sh hook: Linux only' }, (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  const since = Date.now();
  assert.match(f.run({ FAKE_EXIT: '1' }), /stopped while starting/);
  assert.ok(Date.now() - since < 10_000, `${Date.now() - since} ms`);
});

test('a reclaimed VM with its data gone and no code left starts nothing again', { skip: !linux && 'sh hook: Linux only' }, (t) => {
  const f = fixture(t);
  writeFileSync(path.join(f.repo, 'autark', 'join'), `${CODE}\n`);
  f.run();
  const [one] = f.starts();
  process.kill(one.pid, 'SIGKILL');
  rmSync(path.join(f.home, '.autark-cloud'), { recursive: true, force: true });
  rmSync(path.join(f.repo, 'autark', 'join'));
  assert.match(f.run(), /fresh join code is needed/);
  assert.deepEqual(f.starts(), []);
});
