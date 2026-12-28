// What a Start in a home leaves behind when its rows are taken back (runtime/onboarding/start-attempt.ts). What is made of
// it, with a whole runtime: home-begins.test.ts.
// Owns: the file and its receipt. Never: a runtime or a real profile.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { forgetStart, keepStart, noteStart, startTakenBack, START_FILE } from '../../../src/runtime/onboarding/start-attempt.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { homePc } from '../host/home-fixture.ts';

function folder(t: TestContext) {
  const pc = homePc(t);
  pc.add(1);
  const { db } = pc.boot(1);
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-start-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const file = path.join(dir, START_FILE);
  return { db, dir, file, receipt: () => new KvRepo(db).has('company.state', 'startKept') };
}

/** Until the returned call one kind of file call ends as `instead` does. */
function change(t: TestContext, name: 'readFileSync' | 'fsyncSync', instead: (real: (...args: unknown[]) => unknown, ...args: unknown[]) => unknown): () => void {
  const real = fs[name] as (...args: unknown[]) => unknown;
  const changed = t.mock.method(fs, name, ((...args: unknown[]) => instead(real, ...args)) as never);
  syncBuiltinESMExports();
  const free = () => { changed.mock.restore(); syncBuiltinESMExports(); };
  t.after(free);
  return free;
}
const refused = (code: string) => Object.assign(new Error(code), { code });

test('a Start that is kept has its receipt: nothing to make up for, and nothing of it stays', (t) => {
  const { db, dir, file, receipt } = folder(t);
  db.tx(() => noteStart(db, dir, 1));
  assert.deepEqual(readdirSync(dir), [START_FILE]);
  assert.equal(startTakenBack(db, dir), undefined);
  forgetStart(db, dir);
  assert.deepEqual([existsSync(file), receipt()], [false, false]);
});

test('a transaction around the Start takes the receipt back and not the file, until the company is made', (t) => {
  const { db, dir } = folder(t);
  assert.throws(() => db.tx(() => { db.tx(() => noteStart(db, dir, 1)); throw new Error('taken back'); }), /taken back/);
  const id = startTakenBack(db, dir);
  assert.ok(id);
  assert.equal(startTakenBack(db, dir), id, 'also when asked again');
  db.tx(() => keepStart(db, id, 2));
  assert.equal(startTakenBack(db, dir), undefined);
});

test('the receipt of an earlier Start is none for a later one', (t) => {
  const { db, dir } = folder(t);
  db.tx(() => noteStart(db, dir, 1));
  assert.throws(() => db.tx(() => { noteStart(db, dir, 2); throw new Error('taken back'); }), /taken back/);
  assert.ok(startTakenBack(db, dir));
});

test('the file cannot be taken away: its receipt stays too, so it still says nothing', (t) => {
  const { db, dir, file, receipt } = folder(t);
  db.tx(() => noteStart(db, dir, 1));
  rmSync(file);
  mkdirSync(file); // a delete of a file fails here as it does while another program holds it
  forgetStart(db, dir);
  assert.equal(receipt(), true);
});

test('the file is there and cannot be read: it is not taken for a missing one, and a moment is waited out', (t) => {
  const { db, dir, file } = folder(t);
  assert.throws(() => db.tx(() => { noteStart(db, dir, 1); throw new Error('taken back'); }), /taken back/);
  const id = startTakenBack(db, dir);
  let held = 2;
  const read = (always: boolean) => change(t, 'readFileSync', (real, ...args) => {
    if (args[0] === file && (always || held-- > 0)) throw refused('EBUSY');
    return real(...args);
  });
  let free = read(false);
  assert.equal(startTakenBack(db, dir), id, 'open elsewhere for a moment');
  free();
  free = read(true);
  assert.ok(startTakenBack(db, dir), 'open elsewhere for long');
  free();
  assert.equal(startTakenBack(db, dir), id);
});

test('the receipt cannot be deleted: the start of the app goes on', (t) => {
  const { db, dir, file, receipt } = folder(t);
  db.tx(() => noteStart(db, dir, 1));
  const remove = t.mock.method(KvRepo.prototype, 'delete', () => { throw new Error('the disk is full'); });
  forgetStart(db, dir);
  remove.mock.restore();
  assert.deepEqual([existsSync(file), receipt()], [false, true]);
  assert.equal(startTakenBack(db, dir), undefined, 'alone it says nothing');
});

test('the disk does not take the file: the Start ends there, before "done"; a folder that cannot be synced holds nothing up', (t) => {
  const { db, dir, receipt } = folder(t);
  let free = change(t, 'fsyncSync', () => { throw refused('EIO'); });
  assert.throws(() => db.tx(() => noteStart(db, dir, 1)), { code: 'EIO' });
  free();
  assert.deepEqual([readdirSync(dir), receipt()], [[], false]);
  free = change(t, 'fsyncSync', (real, fd) => {
    if (fs.fstatSync(fd as number).isDirectory()) throw refused('EINVAL');
    return real(fd);
  });
  db.tx(() => noteStart(db, dir, 1));
  free();
  assert.deepEqual([readdirSync(dir), receipt()], [[START_FILE], true]);
});

test('no file, a cut one, another version, one that is too large: no Start was taken back', (t) => {
  const { db, dir, file } = folder(t);
  assert.equal(startTakenBack(db, dir), undefined);
  for (const text of ['', '{"version":1,"id"', '{"version":2,"id":"a"}', '{"version":1,"id":""}', 'null', `{"version":1,"id":"${'a'.repeat(2000)}"}`]) {
    writeFileSync(file, text);
    assert.equal(startTakenBack(db, dir), undefined, text.slice(0, 30));
  }
});

test('the rows are not on the disk yet: the file stays until they are, and its receipt with it', (t) => {
  const { db, dir, file, receipt } = folder(t);
  const reader = new DatabaseSync(db.get<{ file: string }>('PRAGMA database_list')!.file);
  t.after(() => { if (reader.isOpen) reader.close(); });
  reader.exec('BEGIN');
  reader.prepare('SELECT count(*) FROM kv').get(); // it still reads the state before the Start
  db.tx(() => noteStart(db, dir, 1));
  forgetStart(db, dir);
  assert.deepEqual([existsSync(file), receipt()], [true, true]);
  assert.equal(startTakenBack(db, dir), undefined);
  reader.close();
  forgetStart(db, dir);
  assert.deepEqual([existsSync(file), receipt()], [false, false]);
});
