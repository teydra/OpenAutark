// 2.1.101 (23.12.2026): `runtime-cli --attended --own --key-in --peer self` as the Android app starts it – a real process, its
// lines on stdin and stdout. What it does inside a runtime: own-company.test.ts; the single lines: attended.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from '../../../src/runtime/db/database.ts';
import { b64url, generateEd25519, rawPublic } from '../../../src/runtime/devices/keys.ts';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';

const CLI = fileURLToPath(new URL('../../../src/runtime/cli.ts', import.meta.url));
const OWN = ['--attended', '--own', '--key-in', '--peer', 'self', '--name', 'S23 (Linux)', '--phone', 'dev_s23phoneapp'];
type Line = Record<string, unknown>;

/** 3.1.82 (24.12.2026): process.exit() can hang for ever in Node 24 (host/process-end.ts), so a start that ends early has to end by itself.
 *  Here it says 99 instead of the code, but for the ordered stop at the end of stdin: there the app waits only so long. */
const EARLY = ['--import', `data:text/javascript,${encodeURIComponent('process.exit = () => process.reallyExit(99);')}`];
/** The same fault under the ordered stop: V8 compiles nothing beside the main thread, so the exit has nothing to wait for. */
const ALONE = ['--no-concurrent-sparkplug', '--no-concurrent-recompilation'];

function folder(t: TestContext, seeded = true): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-own-cli-'));
  if (seeded) writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ devices: { peerPort: 0 } })); // never the port of the Autark that may run here
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

/** The app's side: `lines` go in as one write, `end` closes the pipe; `node` stands before the program. */
function start(dir: string, flags: string[], lines: unknown[] = [], node: string[] = []) {
  const env = { ...process.env };
  delete env.WORKFORCE_TEST_DATA;
  delete env.AUTARK_JOIN;
  const child = spawn(process.execPath, [...ALONE, ...node, CLI, '--data', dir, '--port', '0', '--relay', 'off', '--fake', '--resources', dir, '--ui', dir, ...flags], { env, windowsHide: true, timeout: 100_000 });
  let [out, err] = ['', ''];
  child.stdout.setEncoding('utf8').on('data', (text: string) => { out += text; });
  child.stderr.setEncoding('utf8').on('data', (text: string) => { err += text; });
  child.stdin.on('error', () => undefined); // it may end before it has read everything
  const closed = once(child, 'close') as Promise<[number | null]>;
  const send = (...more: unknown[]) => { child.stdin.write(more.map((line) => `${typeof line === 'string' ? line : JSON.stringify(line)}\n`).join('')); };
  if (lines.length) send(...lines);
  const said = () => out.split('\n').slice(0, -1).map((line) => JSON.parse(line) as Line);
  return {
    send, said, err: () => err, out: () => out,
    async heard(what: string, count = 1): Promise<Line> {
      for (const end = Date.now() + 60_000; ;) {
        const found = said().filter((line) => what in line);
        if (found.length >= count) return found[count - 1];
        assert.ok(child.exitCode === null && Date.now() < end, `no "${what}" line: exit ${child.exitCode}, stderr ${err.slice(-600)}`);
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
    },
    async end(): Promise<number | null> { child.stdin.end(); return (await closed)[0]; },
    exit: async (): Promise<number | null> => (await closed)[0],
  };
}

test('the first start of a phone alone, everything written at once; the next starts with the same key, and one with another', { timeout: 240_000 }, async (t) => {
  const dir = folder(t);
  const key = randomBytes(32).toString('base64');
  const phone = { id: 'dev_s23phoneapp', name: 'S23', pub: b64url(rawPublic(generateEd25519().publicKey)), mark: 'a1b2' };
  const place = (line: Line) => (line.grant as { phone: { deviceId: string } }).phone.deviceId;

  const first = start(dir, OWN, [{ key }, { phone }, { phone }]);
  const grant = await first.heard('grant');
  assert.ok(grant.grant, JSON.stringify(grant));
  assert.equal(place(await first.heard('grant', 2)), place(grant), 'asked twice, one place');
  for (const until = Date.now() + 10_000; !first.said().some((line) => typeof line.peer === 'number');) {
    assert.ok(Date.now() < until, 'the port did not come');
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  const company = (await first.heard('company')).company;
  assert.equal(company, null, 'offline: no unconfirmed number');
  // `awake` may come before it: "awake all day on mains" holds until the start has switched it off, for a joined phone too. `due` does: the clock runs first.
  assert.deepEqual(first.said().filter((line) => !('awake' in line) && !('due' in line)).slice(0, 2).map((line) => Object.keys(line)), [['ready', 'port'], ['company']], 'today\'s order');
  assert.equal(first.said().filter((line) => 'awake' in line).at(-1)?.awake ?? false, false, 'nothing works, so the phone may sleep');
  await first.heard('due');
  first.send({ due: true }); // the app's alarm: nothing is due, so it changes nothing and ends nothing
  assert.ok(first.said().filter((line) => 'due' in line).every((line) => Object.keys(line).length === 1 && (line.due === null || Number.isInteger(line.due))), first.out());
  assert.ok(first.out().split('\n').filter((line) => line.includes('"grant"')).every((line) => line.startsWith('{"grant":')), 'the app knows the line by its beginning');
  assert.equal(await first.end(), 0);
  assert.equal(first.said().filter((line) => 'due' in line).at(-1)?.due, JSON.parse(readFileSync(path.join(dir, 'next-due.json'), 'utf8')).at, 'the app hears what the file says');
  assert.equal(existsSync(path.join(dir, 'runtime.key')), false);
  const secret = Object.entries((grant.grant as { company: { key: Record<string, string> } }).company.key).filter(([name, value]) => name !== 'pub' && String(value).length >= 40).map(([, value]) => value);
  assert.ok(secret.length);
  const texts = [first.err(), ...readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && !/\.db(-wal|-shm)?$/.test(entry.name))
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'latin1'))].join('\n');
  for (const value of [key, ...secret]) assert.ok(!texts.includes(value), 'no key in a log or a file');

  // A key file with the same key (a start before the app kept it): gone once this start went well.
  writeFileSync(path.join(dir, 'runtime.key'), key);
  const second = start(dir, OWN, [{ key }, { phone }]);
  assert.equal(place(await second.heard('grant')), place(grant));
  assert.equal((await second.heard('company')).company, company);
  assert.equal(existsSync(path.join(dir, 'runtime.key')), false);
  assert.equal(await second.end(), 0);

  const other = randomBytes(32).toString('base64');
  const third = start(dir, OWN, [{ key: other }, { phone }], EARLY);
  assert.equal(await third.exit(), 1);
  assert.equal(third.out(), '', 'no company with a key that does not open it');
  assert.match(third.err(), /runtime failed to start: /);
  assert.ok(!third.err().includes(other));
  t.diagnostic(`another key: ${third.err().trim().split('\n').at(-1)}`);

  const fourth = start(dir, OWN, [{ key }, { phone }]);
  assert.equal(place(await fourth.heard('grant')), place(grant), 'the try with another key took nothing away');
  assert.equal(await fourth.end(), 0);
});

/** A phone that sleeps, as Node sees it: once `file` is there, the clock on the wall is an hour ahead and no timer set before that goes off any more
 *  (they stand an hour behind). Until `file` is gone it sleeps: a timer set by what the start was still busy with waits too, as nothing runs on such a phone. */
const slept = (file: string) => ['--import', `data:text/javascript,${encodeURIComponent(`
  import { existsSync } from 'node:fs';
  const { now } = Date;
  let [ahead, asleep] = [0, false];
  const look = setInterval(() => {
    if (existsSync(${JSON.stringify(file)}) === asleep) return;
    asleep = !asleep;
    if (!asleep) return clearInterval(look);
    ahead = 3_600_000;
    console.error('[test] it slept for an hour');
  }, 50).unref();
  Date.now = () => now() + ahead;
  for (const name of ['setTimeout', 'setInterval']) {
    const real = globalThis[name];
    globalThis[name] = Object.setPrototypeOf((run, ms, ...rest) => {
      const set = ahead;
      const timer = real((...given) => { if (set !== ahead) return; if (asleep) timer.refresh(); else run(...given); }, ms, ...rest);
      return timer;
    }, real);
  }`)}`];

test('the alarm begins the work that came due while the phone slept: the agent works, the person hears of theirs, and no timer did it', { timeout: 180_000 }, async (t) => {
  const dir = folder(t);
  const key = randomBytes(32).toString('base64');
  const first = start(dir, OWN, [{ key }]);
  await first.heard('company');
  assert.equal(await first.end(), 0);

  const now = Date.now();
  const at = now + 900_000;
  const db = new Db(path.join(dir, 'workforce.db'));
  const manager = db.get<{ id: string }>('SELECT id FROM agents')!.id;
  const row = { kind: 'todo', notes: '', status: 'open', createdBy: 'human', priority: 0, ledger: {}, sort: 0, rev: 0, createdAt: now, updatedAt: now, at } as const;
  new TaskRepo(db).insert({ ...row, id: 'task_agents', title: 'Read the morning list', assigneeKind: 'agent', assigneeId: manager });
  new TaskRepo(db).insert({ ...row, id: 'task_persons', title: 'Call Paul', assigneeKind: 'human' });
  db.close();

  const asleep = path.join(dir, 'asleep');
  const phone = start(dir, OWN, [{ key }], slept(asleep));
  await phone.heard('company');
  const of = (what: string) => phone.said().filter((line) => what in line).map((line) => line[what]);
  assert.equal(of('due').at(-1), at, 'the app hears the time');
  const before = of('awake').length;
  writeFileSync(asleep, '');
  for (const until = Date.now() + 10_000; !phone.err().includes('it slept for an hour');) {
    assert.ok(Date.now() < until, 'the clock did not move');
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  // Something still under way looks at the clock, as the end of a slow start does (GitHub, 23.12.2026: the work began by it, before the alarm).
  phone.send({ phone: { id: 'dev_s23phoneapp', name: 'S23', pub: b64url(rawPublic(generateEd25519().publicKey)), mark: 'a1b2' } });
  await phone.heard('grant');
  await new Promise((resolve) => { setTimeout(resolve, 1_500); });
  assert.equal(of('awake').length, before, 'without the alarm nothing begins');
  assert.doesNotMatch(phone.err(), /\[notify\] Due/);
  phone.send({ due: true });
  assert.equal((await phone.heard('awake', before + 1)).awake, true, 'the agent works, and every timer still stands');
  for (const until = Date.now() + 10_000; !/\[notify\] Due: Call Paul/.test(phone.err());) {
    assert.ok(Date.now() < until, 'the person hears of theirs, by the alarm too');
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  rmSync(asleep);
  assert.equal(await phone.end(), 0);
});

test("the phone's networks from its app: they may stand right behind the key, a change of network runs the block once, and no address is in a line or the log", { timeout: 120_000 }, async (t) => {
  const dir = folder(t);
  const key = randomBytes(32).toString('base64');
  const net = (address: string, ...more: string[]) => [{ name: 'wlan0', kind: 'wifi', addresses: [`${address}/24`, ...more], gateway: '192.0.2.1' }];
  const phone = start(dir, OWN, [{ key }, { nets: net('192.0.2.23') }]);
  await phone.heard('company');
  const log = () => readFileSync(path.join(dir, 'logs', 'runtime.log'), 'utf8'); // the block says so there, not on stderr
  const blocks = () => log().split('"network addresses changed"').length - 1;
  const quiet = () => new Promise((resolve) => { setTimeout(resolve, 700); });
  const ran = async (count: number, why: string) => {
    for (const until = Date.now() + 10_000; blocks() < count && Date.now() < until;) await new Promise((resolve) => { setTimeout(resolve, 25); });
    await quiet(); // and not once more
    assert.equal(blocks(), count, `${why}; the log ends with ${log().slice(-600)}`);
  };
  await ran(0, 'the list at the start');
  phone.send({ nets: net('192.0.2.23', '2001:db8::20/64') });
  phone.send({ reconnect: true }); // an app from before the list: the mesh redials, the block is the 15 s check's
  await ran(0, 'IPv6 alone, and the old line');
  phone.send({ reconnect: true, nets: net('192.0.2.40') });
  await ran(1, 'another address');
  phone.send({ nets: [] });
  await ran(2, 'the last network is gone');
  assert.equal(await phone.end(), 0);
  assert.doesNotMatch(phone.out() + phone.err() + log(), /192\.0\.2\.|2001:db8/);
});

test('no key, no start: nothing is opened, the exit says 3, and what stood there instead is not repeated', { timeout: 100_000 }, async (t) => {
  const dir = folder(t, false);
  const silent = start(dir, OWN, [], EARLY);
  assert.equal(await silent.end(), 3);
  assert.match(silent.err(), /runtime not started: stdin ended before the key came\./);
  const wrong = start(dir, OWN, [{ key: 'bm90LWEta2V5LW9mLTMy' }, { phone: {} }], EARLY);
  assert.equal(await wrong.exit(), 3);
  assert.match(wrong.err(), /the first line held no key of 32 bytes/);
  assert.ok(!wrong.err().includes('bm90LWEt'));
  assert.deepEqual([readdirSync(dir), silent.out(), wrong.out()], [[], '', '']);

  const key = randomBytes(32).toString('base64');
  writeFileSync(path.join(dir, 'runtime.key'), randomBytes(32).toString('base64'));
  const kept = readFileSync(path.join(dir, 'runtime.key'), 'utf8');
  const other = start(dir, OWN, [{ key }], EARLY);
  assert.equal(await other.exit(), 1);
  assert.match(other.err(), /stored with another key than the one handed in/);
  assert.ok(!other.err().includes(key) && !other.err().includes(kept));
  assert.equal(readFileSync(path.join(dir, 'runtime.key'), 'utf8'), kept);
});

test('--own and --key-in need an app at the other end', { timeout: 60_000 }, async (t) => {
  const dir = folder(t, false);
  for (const flag of ['--own', '--key-in']) {
    const alone = start(dir, [flag], [], EARLY);
    assert.equal(await alone.exit(), 2);
    assert.match(alone.err(), new RegExp(`${flag} needs --attended`));
  }
  assert.deepEqual(readdirSync(dir), []);
});

test("today's way: a phone that joins starts with no company; with a key from the app too, and then without a key file", { timeout: 120_000 }, async (t) => {
  const dir = folder(t);
  const joining = ['--attended', '--peer', 'off', '--name', 'S23 (Linux)', '--phone', 'dev_s23phoneapp'];
  const today = start(dir, joining);
  assert.deepEqual(await today.heard('company'), { company: null });
  today.send({ phone: { id: 'dev_s23phoneapp' } }); // not its line
  assert.equal(await today.end(), 0);
  assert.ok(today.said().every((line) => !('peer' in line) && !('grant' in line)));
  const key = readFileSync(path.join(dir, 'runtime.key'), 'utf8').trim();
  const kept = start(dir, [...joining, '--key-in'], [{ key }]);
  assert.deepEqual(await kept.heard('company'), { company: null });
  assert.equal(existsSync(path.join(dir, 'runtime.key')), false, 'the app has it now');
  assert.equal(await kept.end(), 0);
});
