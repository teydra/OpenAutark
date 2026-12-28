// Db.afterCommit (6.1.16): what leaves the database because of a row waits until that row is kept, and is dropped with it.
// Owns: these assertions only. Never: who uses it (test/unit/splits/stop-not-kept.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';

function fresh() {
  const db = new Db(':memory:');
  db.exec('CREATE TABLE t (x INTEGER)');
  const seen: string[] = [];
  const add = (x: number) => db.run('INSERT INTO t VALUES (?)', [x]);
  const rows = () => db.all<{ x: number }>('SELECT x FROM t ORDER BY x').map((row) => row.x);
  return { db, seen, add, rows };
}

test('without an open transaction it runs at once', () => {
  const { db, seen } = fresh();
  db.afterCommit(() => seen.push('now'));
  assert.deepEqual(seen, ['now']);
  db.close();
});

test('inside a transaction it waits for the outer COMMIT, in the order asked; what it does itself is a transaction of its own', () => {
  const { db, seen, add, rows } = fresh();
  const exec = db.raw.exec.bind(db.raw);
  db.raw.exec = (sql: string) => { if (/^(BEGIN|COMMIT|SAVEPOINT|RELEASE)/.test(sql)) seen.push(sql.split(' ')[0]!); return exec(sql); };
  const result = db.tx(() => {
    add(1);
    db.afterCommit(() => { seen.push('first'); db.tx(() => { add(3); db.afterCommit(() => seen.push('from the first')); }); });
    db.tx(() => { add(2); db.afterCommit(() => seen.push('second')); });
    return 'kept';
  });
  assert.equal(result, 'kept');
  assert.deepEqual(seen, ['BEGIN', 'SAVEPOINT', 'RELEASE', 'COMMIT', 'first', 'BEGIN', 'COMMIT', 'from the first', 'second']);
  assert.deepEqual(rows(), [1, 2, 3]);
  db.raw.exec = exec;
  db.close();
});

test('a rollback drops it: of the whole transaction, of a nested one alone, and when the COMMIT fails', () => {
  const { db, seen, add, rows } = fresh();
  assert.throws(() => db.tx(() => { add(1); db.tx(() => db.afterCommit(() => seen.push('undone'))); throw new Error('outer'); }), /outer/);
  assert.deepEqual([seen, rows()], [[], []]);

  db.tx(() => {
    db.afterCommit(() => seen.push('before'));
    assert.throws(() => db.tx(() => { add(2); db.afterCommit(() => seen.push('undone')); throw new Error('inner'); }), /inner/);
    db.afterCommit(() => seen.push('after'));
  });
  assert.deepEqual([seen.splice(0), rows()], [['before', 'after'], []]);

  const exec = db.raw.exec.bind(db.raw);
  db.raw.exec = (sql: string) => { if (sql === 'COMMIT') throw new Error('database or disk is full'); return exec(sql); };
  assert.throws(() => db.tx(() => { add(4); db.afterCommit(() => seen.push('undone')); }), /disk is full/);
  db.raw.exec = exec;
  db.tx(() => add(5));
  assert.deepEqual([seen, rows()], [[], [5]], 'nor does the next transaction run it');
  db.close();
});

test('one that throws undoes nothing, fails nobody and keeps none of the others from running', (t) => {
  const { db, seen, add, rows } = fresh();
  const told = t.mock.method(console, 'error', () => {});
  assert.equal(db.tx(() => { add(1); db.afterCommit(() => { throw new Error('no lane'); }); db.afterCommit(() => seen.push('next')); return 7; }), 7);
  assert.deepEqual([seen, rows(), told.mock.callCount()], [['next'], [1], 1]);
  db.close();
});

test('what was asked is told when it is taken back: once, when no transaction is open or in the outer one, and not when it is kept', () => {
  const { db, seen, add, rows } = fresh();
  const ask = (name: string) => db.afterCommit(() => seen.push(`${name} kept`), () => { seen.push(`${name} undone`); add(9); });
  db.tx(() => { ask('a'); });
  assert.deepEqual(seen.splice(0), ['a kept']);
  assert.throws(() => db.tx(() => { add(1); db.tx(() => ask('b')); throw new Error('outer'); }), /outer/);
  assert.deepEqual([seen.splice(0), rows()], [['b undone'], [9]], 'what it writes then stays');
  db.tx(() => {
    assert.throws(() => db.tx(() => { ask('c'); throw new Error('inner'); }), /inner/);
    ask('d');
  });
  assert.deepEqual([seen, rows()], [['c undone', 'd kept'], [9, 9]]);
  db.close();
});
