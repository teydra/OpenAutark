// What a Start in a home leaves behind when its rows are taken back (runtime/onboarding/start-attempt.ts). What is made of
// it, with a whole runtime: home-begins.test.ts.
// Owns: the file and its receipt. Never: a runtime or a real profile.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

test('no file, a cut one, another version, one that is too large: no Start was taken back', (t) => {
  const { db, dir, file } = folder(t);
  assert.equal(startTakenBack(db, dir), undefined);
  for (const text of ['', '{"version":1,"id"', '{"version":2,"id":"a"}', '{"version":1,"id":""}', 'null', `{"version":1,"id":"${'a'.repeat(2000)}"}`]) {
    writeFileSync(file, text);
    assert.equal(startTakenBack(db, dir), undefined, text.slice(0, 30));
  }
});
