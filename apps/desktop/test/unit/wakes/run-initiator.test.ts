import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { constants } from 'node:sqlite';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { connectionVersion } from '../../../src/runtime/store/run-initiator.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';

const clock = { now: () => 100 };
const verify = (item: { messageId: string }) => item.messageId === 'message-a';
const line = { agentId: 'agent', conversationId: 'chat', reason: 'message' as const };
const claimed = (queue: WakeQueueImpl) => queue.claim(line.agentId).map(wake => wake.id);

function sources(db: Db) {
  const dbVersion = db.tx(() => connectionVersion(db));
  const a = { memberId: 'member-a', messageId: 'message-a', messageSeq: 1, contentHash: 'a'.repeat(64), dbVersion };
  const b = { memberId: 'member-b', messageId: 'message-b', messageSeq: 2, contentHash: 'b'.repeat(64), dbVersion };
  return { a, b };
}

function setup(t: TestContext) {
  const db = new Db(':memory:');
  t.after(() => db.close());
  migrate(db);
  return { db, queue: new WakeQueueImpl({ db, clock }), ...sources(db) };
}

test('only an unmerged singleton succeeds once, even an identical merge stays unknown', t => {
  const { queue, a, b } = setup(t);
  const sameAuthor = { ...a, messageId: 'another-message', messageSeq: 3 };
  for (const [evidence, expected] of [
    [[a], a], [[a, a], undefined], [[a, { ...a, contentHash: b.contentHash }], undefined],
    [[a, b, a], undefined], [[a, sameAuthor, a], undefined], [[a, { ...a, messageSeq: 4 }], undefined], [[null, a], undefined], [[a, null, a], undefined],
  ] as const) {
    for (const item of evidence) queue.wake(line, item ?? undefined);
    const ids = claimed(queue);
    assert.equal(ids.length, 1);
    const actual = queue.takeRunInitiator(ids, verify);
    if (expected) {
      assert.ok(actual);
      const { wakeId, claimedAt, wakeRevision, ...source } = actual;
      assert.equal(wakeId, ids[0]);
      assert.equal(claimedAt, clock.now());
      assert.match(wakeRevision, /^[0-9a-f]{64}$/);
      assert.deepEqual(source, expected);
    } else assert.equal(actual, undefined);
    assert.equal(queue.takeRunInitiator(ids, verify), undefined);
    queue.done(ids);
  }
});

test('only explicit local deferral preserves evidence; transfers, attempts and recovery do not', t => {
  const { queue, a } = setup(t);
  queue.wake(line, a);
  queue.release(claimed(queue), undefined, true, undefined, { localDeferral: true });
  let ids = claimed(queue);
  assert.partialDeepStrictEqual({ ...queue.takeRunInitiator(ids, verify) }, a);
  queue.release(ids, undefined, true); // An unsuccessful rider is released as not-run.
  ids = claimed(queue);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  queue.done(ids);

  queue.wake(line, a);
  queue.release(claimed(queue), undefined, true); // Failed transfer / takeover.
  ids = claimed(queue);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  queue.done(ids);

  queue.wake(line, a);
  queue.release(claimed(queue)); // Aborted or forced release.
  ids = claimed(queue);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  queue.done(ids);

  queue.wake(line, a);
  assert.equal(claimed(queue).length, 1);
  assert.equal(queue.reconcile(), 1);
  assert.equal(queue.takeRunInitiator(claimed(queue), verify), undefined);
});

test('failed verification still consumes the exact source once', t => {
  const { queue, a } = setup(t);
  queue.wake(line, a);
  const ids = claimed(queue);
  assert.equal(queue.takeRunInitiator(ids, source => {
    assert.partialDeepStrictEqual({ ...source }, a);
    return false;
  }), undefined);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
});

test('an unavailable evidence read during local deferral leaves the wake due and unspent', t => {
  const { db, queue, a } = setup(t);
  queue.wake(line, a);
  const ids = claimed(queue);
  db.exec('DROP TABLE temp.wake_initiator');
  queue.release(ids, undefined, true, undefined, { localDeferral: true });
  const [wake] = queue.claim(line.agentId);
  assert.equal(wake.attempts, 1);
  assert.equal(queue.takeRunInitiator([wake.id], verify), undefined);
  queue.done([wake.id]);
  assert.deepEqual(queue.list(line.agentId), []);
});

test('a denied data_version read at claim loses credit even if the next read would succeed', t => {
  const { db, queue, a } = setup(t);
  queue.wake(line, a);
  let denied = false;
  db.raw.setAuthorizer((action, pragma) => {
    if (!denied && action === constants.SQLITE_PRAGMA && pragma === 'data_version') {
      denied = true;
      return constants.SQLITE_DENY;
    }
    return constants.SQLITE_OK;
  });
  const ids = claimed(queue);
  assert.ok(denied);
  assert.equal(ids.length, 1);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  queue.done(ids);
  assert.deepEqual(queue.list(line.agentId), []);
});

test('equal data_version numbers on different connections cannot transfer credit', t => {
  const { db, queue } = setup(t);
  const other = setup(t);
  assert.deepEqual(db.get('PRAGMA main.data_version'), other.db.get('PRAGMA main.data_version'));
  queue.wake(line, other.a);
  const ids = claimed(queue);
  assert.equal(ids.length, 1);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  queue.done(ids);
});

test('a failed revision read cannot block enqueue, coalescing or settlement', t => {
  const { db, queue, a } = setup(t);
  let denied = false;
  db.raw.setAuthorizer((action, table, column) => {
    if (action === constants.SQLITE_READ && table === 'wakes' && column === 'ROWID') {
      denied = true;
      return constants.SQLITE_DENY;
    }
    return constants.SQLITE_OK;
  });
  queue.wake(line, a);
  assert.ok(denied);
  queue.wake({ ...line, note: 'Still due' });
  const [wake] = queue.claim(line.agentId);
  assert.equal(wake.note, 'Still due');
  assert.equal(queue.takeRunInitiator([wake.id], verify), undefined);
  queue.done([wake.id]);
  assert.deepEqual(queue.list(line.agentId), []);
});

test('a failed evidence delete cannot strand a claim or restore its evidence on release', t => {
  const { db, queue, a } = setup(t);
  queue.wake(line, a);
  const ids = claimed(queue);
  assert.equal(ids.length, 1);
  db.exec(`CREATE TEMP TRIGGER unavailable BEFORE DELETE ON temp.wake_initiator
    BEGIN SELECT RAISE(ABORT, 'evidence unavailable'); END;`);
  assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  assert.equal(queue.list(line.agentId)[0]?.claimedAt, clock.now());
  queue.release(ids, 200);
  const [back] = queue.list(line.agentId);
  assert.equal(back?.claimedAt, undefined);
  assert.equal(back?.attempts, 1);
  assert.equal(back?.dueAt, 200);
  db.exec('DROP TRIGGER unavailable');
  const retry = queue.claim(line.agentId, 200).map(wake => wake.id);
  assert.equal(retry.length, 1);
  assert.equal(queue.takeRunInitiator(retry, verify), undefined);
  db.exec(`CREATE TEMP TRIGGER delivery_failure BEFORE DELETE ON wakes
    BEGIN SELECT RAISE(ABORT, 'durable failure'); END;`);
  assert.throws(() => queue.done(retry), /durable failure/);
  db.exec('DROP TRIGGER delivery_failure');
  queue.done(retry);
  assert.deepEqual(queue.list(line.agentId), []);
});

test('queue mutation and evidence roll back together; cancel does not transfer evidence', t => {
  const { db, queue, a, b } = setup(t);
  queue.wake(line, a);
  assert.throws(() => db.tx(() => {
    queue.wake(line, b);
    throw new Error('test rollback');
  }), /test rollback/);
  const ids = claimed(queue);
  assert.partialDeepStrictEqual({ ...queue.takeRunInitiator(ids, verify) }, a);
  queue.done(ids);

  queue.wake(line, a);
  queue.cancel(line.agentId);
  queue.wake(line);
  assert.equal(queue.takeRunInitiator(claimed(queue), verify), undefined);
});

test('a second connection cannot pass stale evidence through reuse, a merge or local deferral', t => {
  const dir = mkdtempSync(join(tmpdir(), 'autark-initiator-'));
  const file = join(dir, 'wakes.sqlite');
  const db = new Db(file);
  migrate(db);
  const other = new Db(file);
  t.after(() => { other.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const queue = new WakeQueueImpl({ db, clock });
  const peer = new WakeQueueImpl({ db: other, clock });
  const beforePublish = sources(db).a;
  peer.wake({ ...line, agentId: 'other' });
  queue.wake(line, beforePublish);
  assert.equal(db.get('SELECT 1 FROM temp.wake_initiator'), undefined, 'an external commit between send and enqueue');
  const first = claimed(queue);
  assert.equal(first.length, 1);
  assert.equal(queue.takeRunInitiator(first, verify), undefined);
  queue.done(first);
  for (const change of ['merge', 'reuse', 'requeue', 'defer', 'unrelated', 'legacy', 'during deferral']) {
    queue.wake(line, sources(db).a);
    assert.ok(db.get('SELECT 1 FROM temp.wake_initiator'), change);
    const pending = queue.list(line.agentId);
    if (change === 'reuse') {
      peer.cancel(line.agentId);
      peer.wake(line, sources(other).b);
    } else if (change === 'legacy') {
      // The older writer's indexed update alone, without a separate message commit.
      assert.equal(other.run('UPDATE wakes SET due_at = due_at WHERE id = ?', [pending[0].id]).changes, 1);
    } else if (change === 'during deferral') {
      const ids = claimed(queue);
      peer.wake({ ...line, agentId: 'other' });
      queue.release(ids, undefined, true, undefined, { localDeferral: true });
    } else if (change === 'requeue') peer.release(claimed(peer), undefined, true);
    else if (change === 'unrelated') peer.wake({ ...line, agentId: 'other' });
    else peer.wake(line);
    assert.deepEqual(queue.list(line.agentId), pending);
    if (change === 'defer') queue.release(claimed(queue), undefined, true, undefined, { localDeferral: true });
    const ids = claimed(queue);
    assert.equal(ids.length, 1);
    assert.equal(db.get('SELECT 1 FROM temp.wake_initiator'), undefined, `discarded at claim: ${change}`);
    assert.equal(queue.takeRunInitiator(ids, verify), undefined, change);
    queue.done(ids);
    assert.deepEqual(peer.list(line.agentId), []);
  }
});

test('opening the same database loses evidence but keeps the original durable wake', t => {
  const dir = mkdtempSync(join(tmpdir(), 'autark-initiator-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'wakes.sqlite');
  const first = new Db(file);
  try {
    migrate(first);
    const queue = new WakeQueueImpl({ db: first, clock });
    const { a } = sources(first);
    queue.wake(line, a);
    assert.equal(first.get("SELECT name FROM main.sqlite_schema WHERE name = 'wake_initiator'"), undefined);
    assert.equal(JSON.stringify(queue.list(line.agentId)).includes(a.memberId), false);
  } finally { first.close(); }
  const db = new Db(file);
  try {
    const queue = new WakeQueueImpl({ db, clock });
    const ids = claimed(queue);
    assert.equal(ids.length, 1);
    assert.equal(queue.takeRunInitiator(ids, verify), undefined);
  } finally { db.close(); }
});
