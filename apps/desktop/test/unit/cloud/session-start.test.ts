import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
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

const FAKE = `
import { appendFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const data = process.argv[process.argv.indexOf('--data') + 1];
const join = process.env.AUTARK_JOIN ?? '';
process.on('SIGUSR2', () => appendFileSync(data + '/usr2', process.pid + '\\n'));
writeFileSync(data + '/runtime.key', 'key');
appendFileSync(data + '/starts', JSON.stringify({ pid: process.pid, join: join && createHash('sha256').update(join).digest('hex'),
  ca: process.env.NODE_EXTRA_CA_CERTS ?? null, relay: process.env.AUTARK_RELAY ?? null, peer: process.argv[process.argv.indexOf('--peer') + 1] }) + '\\n');
writeFileSync(data + '/runtime.json', JSON.stringify({ port: 1, token: 'launch', pid: process.pid, at: Date.now() }));
setInterval(() => {}, 1000);
`;

interface Start { pid: number; join: string; ca: string | null; relay: string | null; peer: string }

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
  const run = (env: Record<string, string> = {}) => {
    const base: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined && !/^(AUTARK_|NODE_EXTRA_CA_CERTS$|CLAUDE_)/.test(key)) base[key] = value;
    }
    const result = spawnSync('sh', [path.join(repo, 'autark', 'session-start.sh')], {
      env: { ...base, HOME: home, AUTARK_NODE: process.execPath, AUTARK_CA: ca, CLAUDE_PROJECT_DIR: repo, ...env }, encoding: 'utf8', timeout: 40_000,
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const log = () => (existsSync(path.join(data, 'hook.log')) ? readFileSync(path.join(data, 'hook.log'), 'utf8') : '');
  return { root, repo, home, data, ca, starts, run, log };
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
