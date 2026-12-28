// First sync advances only caught-up members. Keep its advances separate from what an agent reads in a turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MARKS_NS, advanceFirstReads, clearFirstRanges, firstRanges, trimFirstRanges } from '../../../src/runtime/devices/sync/first-reads.ts';

test('only first-sync advances during an outstanding move count, even across a turn and a corrected mark', (t) => {
  const db = new Db(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE kv(ns TEXT, key TEXT, value TEXT, updated_at INTEGER, PRIMARY KEY(ns, key));
    CREATE TABLE members(conversation_id TEXT, member_id TEXT, read_seq INTEGER);
    INSERT INTO members VALUES ('chat','1',4), ('chat','10',4), ('chat','other',4), ('chat','human',4), ('chat','behind',3), ('else','1',4);
  `);
  const kv = new KvRepo(db);
  for (const id of ['1', '10', 'behind']) kv.set(MARKS_NS, id, {}, 1);
  const ranges = () => firstRanges(db, '1', 'chat');
  const advance = (n: number) => db.tx(() => advanceFirstReads(db, 'chat', n, 2, 'human'));
  advance(5);
  advance(6);
  assert.deepEqual(ranges(), [[5, 6]]);
  assert.equal(db.get('SELECT read_seq FROM members WHERE member_id = ?', ['human'])?.read_seq, 4);
  for (const id of ['other', 'behind']) assert.deepEqual(firstRanges(db, id, 'chat'), []);
  assert.deepEqual(firstRanges(db, '1', 'else'), []);
  assert.equal(db.get('SELECT read_seq FROM members WHERE member_id = ?', ['other'])?.read_seq, 6);
  assert.equal(db.get('SELECT read_seq FROM members WHERE member_id = ?', ['behind'])?.read_seq, 3);
  db.run("UPDATE members SET read_seq = 7 WHERE member_id = '1' AND conversation_id = 'chat'");
  advance(8);
  assert.deepEqual(ranges(), [[5, 6], [8, 8]]);
  trimFirstRanges(db, '1', 'chat', 5);
  assert.deepEqual(ranges(), [[5, 5]]);
  trimFirstRanges(db, '1', 'chat', 4);
  assert.deepEqual(ranges(), []);
  advance(9);
  assert.deepEqual(ranges(), [[9, 9]]);
  clearFirstRanges(db, '1');
  assert.deepEqual(ranges(), []);
  assert.equal(kv.has(MARKS_NS, '1'), true);
  assert.deepEqual(firstRanges(db, '10', 'chat'), [[5, 6]]);
});
