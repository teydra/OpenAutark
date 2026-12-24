// The files of My ID on a PC when things go wrong: a process that dies, a power cut, a full disk, a file that is gone,
// damaged or too new. A list that was lost must never look like a person who has none.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PersonRecord, RecordError } from '../../../src/runtime/person/record.ts';
import { sealOf } from '../../../src/runtime/person/seal.ts';
import { PersonStore } from '../../../src/runtime/person/store.ts';
import { MAX_REMOVALS, standingOf } from '../../../src/shared/person/index.ts';
import { portabilityFixture } from '../portability/fixture.ts';
import { add, key, open, remove, verify } from './people.ts';
import { BEGIN, joins, meet, pc, removes, seal, sent, type Pc } from './pcs.ts';

/** Runs other-process.ts and waits for its first word; `ended`: when the process is gone. */
async function other(t: TestContext, what: 'hold' | 'die', dir: string): Promise<{ kill(): void; ended: Promise<unknown> }> {
  const child = spawn(process.execPath, ['--no-warnings', fileURLToPath(new URL('other-process.ts', import.meta.url)), what, dir], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  t.after(() => { child.kill('SIGKILL'); });
  const ended = new Promise((resolve) => child.once('exit', resolve));
  const word = await Promise.race([new Promise((resolve) => child.stdout.once('data', (data) => resolve(String(data)))), ended]);
  assert.equal(word, what === 'hold' ? 'speaks' : 'writes');
  return { kill: () => child.kill('SIGKILL'), ended };
}

const sql = (one: Pc, text: string) => { using db = new DatabaseSync(one.db); db.exec(text); };
const refusedAs = (is: string) => (error: unknown) => error instanceof RecordError && error.is === is;

test('"Two companies open": when the process that speaks is killed, the next one speaks', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  a.speaker.release();
  const first = await other(t, 'hold', a.dir);
  assert.equal(await a.store.speak(), 'busy');
  assert.equal(a.is, 'in', 'it may look meanwhile');
  first.kill();
  await first.ended;
  await a.speak();
  assert.equal(typeof a.speaker.leave(), 'object');
});

test('a process that dies while it writes leaves what was there before', async (t) => {
  const a = await pc(t, 'a');
  a.speaker.release();
  await (await other(t, 'die', a.dir)).ended;
  assert.equal(a.is, 'none', 'no half My ID');
  await a.speak();
  await a.speaker.begin();
  assert.equal(a.is, 'in');
});

test('a power cut in the middle of a write leaves what was there before', async (t) => {
  const [a, cut] = [await pc(t, 'a'), await pc(t, 'cut')];
  await a.speaker.begin();
  const before = a.store.look();
  {
    using db = new DatabaseSync(a.db);
    db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE; DELETE FROM keys; DELETE FROM entries');
    const add = db.prepare("INSERT INTO entries (root, id, entry, seen, before) VALUES ('x', ?, ?, 0, 0)");
    for (let n = 0; n < 200; n++) add.run(String(n), 'x'.repeat(900));
    for (const end of ['', '-journal']) copyFileSync(a.db + end, cut.db + end); // the disk at this moment
    db.exec('ROLLBACK');
  }
  assert.ok(readFileSync(cut.db).includes('x'.repeat(900)), 'half of the write is in the file already');
  assert.deepEqual(cut.store.look(), before);
  assert.equal(existsSync(cut.db + '-journal'), false);
});

test('what could not be written is not said', async (t) => {
  const [a, b, c] = [await pc(t, 'a'), await pc(t, 'b'), await pc(t, 'c')];
  await a.speaker.begin();
  await joins(b, a);
  await joins(c, a);
  const [before, me] = [a.store.look(), a.me];
  sql(a, "CREATE TRIGGER full BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT, 'disk full'); END; CREATE TRIGGER full2 BEFORE INSERT ON keys BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  const join = 'j'.repeat(22);
  const newer = await pc(t, 'newer');
  await newer.speaker.newKey();
  const { sig: word } = newer.speaker.joinBy({ root: before.root!, by: me, join }) as { sig: string };
  const full = /disk full/;
  assert.throws(() => a.speaker.letIn({ key: newer.store.look().joining!.key, join, sig: word }), full);
  assert.throws(() => removes(a, b.me), full);
  assert.throws(() => a.speaker.leave(), full);
  await assert.rejects(a.speaker.newKey(), full);
  removes(c, b.me);
  assert.throws(() => a.speaker.take(c.me, c.store.look().list), full);
  assert.deepEqual(a.store.look(), before);
  assert.throws(() => a.speaker.sign(Buffer.from('x'), 'next'), /no key to sign with/);
  sql(a, 'DROP TRIGGER full; DROP TRIGGER full2');
  meet(a, c);
  assert.equal(a.speaker.trusts(b.me), false);
});

test('a My ID that could not be written has not begun', async (t) => {
  const a = await pc(t, 'a');
  const next = await a.speaker.newKey();
  sql(a, "CREATE TRIGGER full BEFORE INSERT ON entries BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  await assert.rejects(a.speaker.begin(), /disk full/);
  assert.equal(a.is, 'none');
  assert.equal(a.store.look().joining?.key, next);
  assert.throws(() => a.speaker.leave(), /can speak for/);
});

const harm: Record<string, { is: 'lost' | 'damaged'; how: (one: Pc) => void }> = {
  'the file is gone': { is: 'lost', how: (one) => rmSync(one.db) },
  'the file is empty': { is: 'lost', how: (one) => truncateSync(one.db) },
  'the file is cut short': { is: 'damaged', how: (one) => truncateSync(one.db, 5000) },
  'the file is something else': { is: 'damaged', how: (one) => writeFileSync(one.db, 'no database '.repeat(1000)) },
  'a page is overwritten': { is: 'damaged', how: (one) => { const bytes = readFileSync(one.db); bytes.fill(0xff, 4096, 8192); writeFileSync(one.db, bytes); } },
  'its tables are gone': { is: 'damaged', how: (one) => sql(one, 'DROP TABLE entries') },
  'it has other tables': { is: 'damaged', how: (one) => sql(one, 'PRAGMA user_version = 0') },
  'its keys are gone': { is: 'damaged', how: (one) => sql(one, 'DELETE FROM keys') },
  'its entries are gone': { is: 'damaged', how: (one) => sql(one, 'DELETE FROM entries') },
  'the entry that let it in is gone': { is: 'damaged', how: (one) => sql(one, 'DELETE FROM entries WHERE n = (SELECT max(n) FROM entries)') },
  'the first entry is gone': { is: 'damaged', how: (one) => sql(one, 'DELETE FROM entries WHERE n = 1') },
  'an entry says something else': { is: 'damaged', how: (one) => sql(one, "UPDATE entries SET entry = replace(entry, '\"join\":\"', '\"join\":\"A')") },
  'an entry is filed as another one': { is: 'damaged', how: (one) => sql(one, "UPDATE entries SET id = 'x' WHERE n = 1") },
  'a signature is another one': { is: 'damaged', how: (one) => sql(one, "UPDATE entries SET entry = json_set(entry, '$.sig', json_extract(entry, '$.yes')) WHERE n = 1") },
  'a sealed key is empty': { is: 'damaged', how: (one) => sql(one, "UPDATE keys SET sealed = x''") },
  'half a join stands beside it': { is: 'damaged', how: (one) => sql(one, "INSERT INTO keys SELECT 'next', key, sealed, seal, mark, root, NULL, NULL FROM keys") },
  'the key is another one': { is: 'damaged', how: (one) => sql(one, "UPDATE keys SET key = (SELECT root FROM entries)") },
  'the key belongs to no list': { is: 'damaged', how: (one) => sql(one, 'UPDATE keys SET root = NULL') },
};
for (const [what, { is, how }] of Object.entries(harm)) test(`never a fresh start by itself: ${what}`, async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await joins(b, a);
  how(b);
  const left = b.files();
  assert.equal(b.is, is);
  await b.restart();
  await assert.rejects(b.speaker.begin(), refusedAs(is));
  await assert.rejects(b.speaker.newKey(), refusedAs(is));
  for (const step of [() => b.speaker.leave(), () => b.speaker.give(a.me), () => b.speaker.trusts(a.me), () => b.speaker.proof(), () => b.speaker.take(a.me, [])]) assert.throws(step, refusedAs(is));
  const same = (name: string) => !name.includes('.lock');
  assert.deepEqual([...b.files()].filter(([name]) => same(name)), [...left].filter(([name]) => same(name)), 'and nothing was touched');
  // Only on the person's word does it start over, and the old file stays.
  b.speaker.startOver();
  assert.equal(b.is, 'none');
  if (is === 'damaged') assert.deepEqual(b.files().get(`legacy.my-id.db.${BEGIN}`), left.get('legacy.my-id.db'));
  assert.equal(await joins(b, a), 'in');
  assert.throws(() => b.speaker.startOver(), /is fine/);
});

test('a removal that vanished from its page is damage, not a list without it', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await joins(b, a);
  removes(b, a.me);
  const at = (() => { using db = new DatabaseSync(b.db); return { page: Number(db.prepare("SELECT rootpage FROM sqlite_schema WHERE name = 'entries'").get()!.rootpage), size: Number(db.prepare('PRAGMA page_size').get()!.page_size) }; })();
  const bytes = readFileSync(b.db);
  const start = (at.page - 1) * at.size;
  assert.deepEqual([bytes[start], bytes.readUInt16BE(start + 3)], [13, 3], 'one page with three rows');
  bytes.writeUInt16BE(2, start + 3);
  writeFileSync(b.db, bytes);
  assert.equal(b.is, 'damaged');
  assert.throws(() => b.speaker.trusts(a.me), refusedAs('damaged'));
});

test('a record of a newer version is left alone, whatever is pressed', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  sql(a, 'PRAGMA user_version = 2');
  const before = a.files().get('legacy.my-id.db');
  await a.restart();
  assert.equal(a.is, 'newer');
  await assert.rejects(a.speaker.begin(), refusedAs('newer'));
  await assert.rejects(a.speaker.newKey(), refusedAs('newer'));
  assert.throws(() => a.speaker.startOver());
  assert.deepEqual(a.files().get('legacy.my-id.db'), before);
});

test('a stop while a damaged record is put aside asks again', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  rmSync(a.db); // the database is aside already, the marker still there
  await a.restart();
  assert.equal(a.is, 'lost');
  a.speaker.startOver();
  await a.speaker.begin();
  rmSync(path.join(a.profiles, 'legacy.my-id.made'));
  await a.speaker.newKey();
  assert.equal(existsSync(path.join(a.profiles, 'legacy.my-id.made')), true, 'a marker that went missing comes back');
  truncateSync(a.db, 5000);
  mkdirSync(`${a.db}.${BEGIN}`); // the damaged file cannot be put aside
  assert.throws(() => a.speaker.startOver());
  assert.equal(existsSync(path.join(a.profiles, 'legacy.my-id.made')), true, 'the marker goes last');
});

test('a key that is replaced leaves nothing of itself in the file', async (t) => {
  const [a, b] = [await pc(t, 'a'), await pc(t, 'b')];
  await a.speaker.begin();
  await joins(b, a);
  const sealed = (one: Pc, role: string) => { using db = new DatabaseSync(one.db); return Buffer.from(db.prepare('SELECT sealed FROM keys WHERE role = ?').get(role)!.sealed as Uint8Array); };
  const old = sealed(b, 'now');
  assert.equal(b.files().get('legacy.my-id.db')!.includes(old), true);
  removes(a, b.me);
  meet(a, b);
  assert.equal(await joins(b, a), 'in');
  assert.equal(b.files().get('legacy.my-id.db')!.includes(old), false);
  const c = await pc(t, 'c');
  await c.speaker.newKey();
  const unused = sealed(c, 'next');
  await c.speaker.begin();
  assert.equal(c.files().get('legacy.my-id.db')!.includes(unused), false, 'nor does one that was never used');
});

test('the key is in no backup of a company, and its files are no profiles', async (t) => {
  const f = portabilityFixture({ fileDb: true });
  const store = new PersonStore({ dir: path.dirname(f.paths.data), person: 'legacy', seal, clock: { now: () => BEGIN } });
  const speaker = await store.speak();
  assert.ok(typeof speaker === 'object');
  t.after(() => { speaker.release(); f.cleanup(); });
  await speaker.begin();
  const backup = await f.portability.backup();
  const names = readdirSync(backup.path, { recursive: true }).map(String);
  assert.ok(names.includes('workforce.db'));
  assert.deepEqual(names.filter((name) => name.includes('my-id') || name.includes('.profiles')), []);
  assert.deepEqual(readdirSync(path.join(path.dirname(f.paths.data), '.profiles')).filter((name) => name.endsWith('.json')), [], 'root/person.ts takes every .json there for a person');
});

test('two local profiles on one PC have a key of their own', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  const second = new PersonStore({ dir: a.dir, person: '0a1b2c3d-0000-4000-8000-000000000001', seal, clock: { now: () => BEGIN } });
  assert.equal(second.look().is, 'none');
  const speaker = await second.speak();
  assert.ok(typeof speaker === 'object', 'and each a lock of its own');
  await speaker.begin();
  assert.notEqual(second.look().me, a.me);
  assert.notEqual(second.look().root, a.store.look().root);
  speaker.release();
});

test('a list with 199 devices more and 49 removals, one below each limit, is kept and read again', async (t) => {
  const a = await pc(t, 'a');
  const names = Array.from({ length: 200 }, (_, n) => `d${n}`);
  const [root, ...devices] = ['R', ...names].map(key);
  const list = [open(root, devices[0]), ...devices.slice(1).map((device, n) => add(root, devices[n >> 1], device)), ...devices.slice(151).map((device) => remove(root, devices[0], [device]))];
  const record = new PersonRecord(a.db.slice(0, -3), verify);
  record.change((_, write) => {
    write.key('now', { key: key('d0').pub, sealed: new Uint8Array(1), seal: 'test', root: key('R').pub });
    write.keep(list, () => ({ seen: BEGIN, before: false }));
  });
  const { is, list: read } = a.store.look();
  assert.equal(is, 'in');
  assert.equal(read!.length, 249);
  assert.equal(standingOf(read!).in.size, 151);
  const begun = performance.now();
  for (let n = 0; n < 20; n++) record.look();
  t.diagnostic(`one more look takes ${((performance.now() - begun) / 20).toFixed(1)} ms`);
});

test('a My ID that reached its limit trusts nobody any more, and a new one can begin', async (t) => {
  const a = await pc(t, 'a');
  const [root, first, ...rest] = ['R', ...Array.from({ length: 52 }, (_, n) => `d${n}`)].map(key);
  const sealed = await seal.seal(Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), first.seed]).toString('base64'));
  const [last, stays] = rest.slice(-2);
  new PersonRecord(a.db.slice(0, -3), verify).change((_, write) => {
    write.key('now', { key: first.pub, sealed, seal: seal.id, root: root.pub });
    write.keep([open(root, first), ...rest.map((one) => add(root, first, one)), ...rest.slice(0, -2).map((one) => remove(root, first, [one]))], () => ({ seen: BEGIN, before: false }));
  });
  await a.restart();
  assert.equal(a.is, 'in');
  assert.equal(a.speaker.trusts(stays.pub) && a.speaker.proof()?.root === root.pub, true);
  assert.equal(removes(a, last.pub), 'full', 'its own 50th is not signed');
  assert.equal(a.is, 'in');
  a.speaker.take(stays.pub, sent(rest.slice(0, MAX_REMOVALS).map((one) => remove(root, stays, [one]))));
  assert.equal(a.is, 'finished');
  assert.equal(a.speaker.trusts(stays.pub) || a.speaker.proof() !== undefined || a.speaker.give(stays.pub) !== undefined, false);
  assert.throws(() => a.speaker.leave(), /in no My ID/);
  await a.speaker.begin();
  assert.equal(a.is, 'in');
  assert.notEqual(a.store.look().root, root.pub);
});

test('a file in the way of the record or the lock is not written through', async (t) => {
  const a = await pc(t, 'a');
  await a.speaker.begin();
  linkSync(a.db, path.join(a.dir, 'a second name'));
  assert.throws(() => a.store.look(), /private regular/);
  assert.throws(() => a.speaker.leave(), /private regular/);
  a.speaker.release();
  rmSync(path.join(a.profiles, 'legacy.my-id.lock'), { force: true });
  mkdirSync(path.join(a.profiles, 'legacy.my-id.lock'));
  await assert.rejects(a.store.speak(), /private regular/);
});

test('Windows itself seals the key for the signed-in user', { skip: process.platform !== 'win32' }, async () => {
  const mute = { kind: 'node' as const, encrypt: async () => { throw new Error('not asked'); }, decrypt: async () => { throw new Error('not asked'); } };
  const own = sealOf(mute);
  const plain = 'a test key, ä €';
  const sealed = await own.seal(plain);
  assert.equal(Buffer.from(sealed).includes('test key'), false);
  assert.equal(await own.open(sealed), plain);
  const spoiled = Uint8Array.from(sealed);
  spoiled[spoiled.length - 20] ^= 1;
  await assert.rejects(own.open(spoiled), (error: Error) => /did not open the key/.test(error.message) && !error.message.includes('test'));
});

test('a Mac or Linux seals it as it seals a device key', async () => {
  const host = { kind: 'electron' as const, encrypt: async (text: string) => Buffer.from(`${text}!`), decrypt: async (data: Uint8Array) => Buffer.from(data).toString().slice(0, -1) };
  const own = sealOf(host, 'darwin');
  assert.equal(own.id, 'electron');
  assert.equal(await own.open(await own.seal('x')), 'x');
});
