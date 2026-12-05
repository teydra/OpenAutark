// bridge 0.3.31 and linked PCs (Felix 05.12.2026): the sync merges a task as a whole row by its stamp, so the one-time pass
// over old free-text waits runs only on a database without a linked PC and stamps nothing. Pinned here in the sync rig: a
// PC linked to another – offline at the time, with an edit made there that has not arrived yet – runs neither the pass nor
// the rollback across a restart, and the edit arrives whole; a PC that ran the pass alone and is linked later hands the
// rows over as they stand.
// Owns: these assertions. Never: a real company database (the rig's in-memory PCs, synthetic rows).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, makePc, Net, settle } from './sync-net.ts';
import { NS, RELEASE_0321_AT, rollbackWaitBridge, structureOldWaits } from '../../../src/runtime/bridge/wait-text-1205.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';

const settled = async () => { for (let i = 0; i < 3; i++) await settle(); };
type Pc = ReturnType<typeof makePc>;

/** An old outside wait on `id` as 0.3.20 left it (free text only, no until), written raw and handed to the sync like any change. */
function oldWait(pc: Pc, id: string, why: string): void {
  pc.h.db.run('UPDATE tasks SET status = ?, waiting_on = ? WHERE id = ?', ['waiting', JSON.stringify({ on: 'outside', why, since: RELEASE_0321_AT - 86_400_000 }), id]);
  pc.sync.engine.changed('tasks', id);
}
const row = (pc: Pc, id: string) => pc.h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [id])!;
const waitOn = (pc: Pc, id: string) => JSON.parse(String(row(pc, id).waiting_on)) as Record<string, unknown>;
const stampOf = (pc: Pc, id: string) => JSON.stringify(pc.sync.engine.units.get('tasks', id));

test('a linked PC offline with an edit not received yet: across a restart neither the pass nor the rollback runs, and the edit arrives whole', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  const blocker = a.h.tasks.create({ title: 'Blocker', createdBy: 'human' });
  const waiter = a.h.tasks.create({ title: 'Waiter', createdBy: 'human' });
  oldWait(a, waiter.id, `Wartet auf ${blocker.id}`);
  await settled();
  assert.equal(waitOn(b, waiter.id).on, 'outside', 'B holds the old wait');

  net.part(a, b); // B goes offline and is edited there
  b.h.clock.advance(60_000);
  b.h.tasks.update(waiter.id, { notes: 'Edited on B while offline' }, 'human');

  // A starts the new release (a restart: the pass runs at every start) while B is away – twice, to cover the next start too.
  a.h.clock.advance(120_000);
  const rowBefore = JSON.stringify(row(a, waiter.id));
  const stampBefore = stampOf(a, waiter.id);
  for (let start = 0; start < 2; start++) {
    const report = structureOldWaits(a.h.services);
    assert.equal(report.peerHistory, 1, 'B counts although it is offline');
    assert.deepEqual(report.changed, []);
    a.restart(); // rebuild the sync engine using the persisted links and stamps
    await settled();
  }
  assert.equal(JSON.stringify(row(a, waiter.id)), rowBefore, 'A\'s row is as it was');
  assert.equal(stampOf(a, waiter.id), stampBefore, 'and carries no new stamp');
  assert.deepEqual(rollbackWaitBridge(a.h.db, a.h.clock.now()), { restored: [], left: [], peerHistory: 1 }, 'the rollback waits too');
  assert.equal(new KvRepo(a.h.db).list(NS, '').length, 0, 'nothing kept, nothing queued');

  net.together(a, b);
  a.sync.engine.online(b.id);
  b.sync.engine.online(a.id);
  await settled();
  for (const pc of [a, b]) {
    assert.equal(row(pc, waiter.id).notes, 'Edited on B while offline', `${pc.id}: the person's edit is there`);
    assert.equal(waitOn(pc, waiter.id).on, 'outside', `${pc.id}: the wait as written`);
  }
  assert.equal(row(a, waiter.id).waiting_on, row(b, waiter.id).waiting_on, 'the same row on both PCs');
  assert.deepEqual(structureOldWaits(b.h.services).changed, [], 'B\'s own pass leaves it too');
});

test('a PC that ran the pass alone and is linked later hands the rows over as they stand', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const blocker = a.h.tasks.create({ title: 'Blocker', createdBy: 'human' });
  const waiter = a.h.tasks.create({ title: 'Waiter', createdBy: 'human' });
  const vague = a.h.tasks.create({ title: 'Vague', createdBy: 'human' });
  oldWait(a, waiter.id, `Wartet auf ${blocker.id}`);
  oldWait(a, vague.id, 'Wartet auf draußen');
  await settled();
  const report = structureOldWaits(a.h.services);
  assert.deepEqual(report.structured, [{ id: waiter.id, on: 'task' }]);
  assert.deepEqual(report.review, [vague.id]);

  const b = makePc(net, 'dev_b');
  link(a, b);
  await settled();
  for (const id of [waiter.id, vague.id]) assert.equal(row(b, id).waiting_on, row(a, id).waiting_on, `${id}: B has the row as it stands on A`);
  assert.deepEqual(waitOn(b, waiter.id).ids, [blocker.id]);
  // Linked now: rollback is now blocked, even if the link is removed.
  assert.equal(rollbackWaitBridge(a.h.db, a.h.clock.now()).peerHistory, 1);
  assert.equal(waitOn(a, waiter.id).on, 'task');
});

test('revoking and re-pairing the same PC does not migrate or roll back over its offline edits', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const blocker = a.h.tasks.create({ title: 'Blocker', createdBy: 'human' });
  const migrated = a.h.tasks.create({ title: 'Migrated before pairing', createdBy: 'human' });
  oldWait(a, migrated.id, `Wartet auf ${blocker.id}`);
  assert.deepEqual(structureOldWaits(a.h.services).changed, [migrated.id]);

  const b = makePc(net, 'dev_b');
  link(a, b);
  const outside = a.h.tasks.create({ title: 'Existing free text', createdBy: 'human' });
  oldWait(a, outside.id, `Wartet auf ${blocker.id}`);
  await settled();
  assert.equal(waitOn(b, migrated.id).on, 'task');
  assert.equal(waitOn(b, outside.id).on, 'outside');

  net.part(a, b);
  b.h.clock.advance(60_000);
  for (const id of [migrated.id, outside.id]) b.h.tasks.update(id, { notes: 'Edited on the old offline copy' }, 'human');
  a.h.clock.advance(120_000);
  a.repo.patch(b.id, { status: 'revoked', revokedAt: a.h.clock.now() }); // same persistent tombstone as mesh.revoke()
  assert.equal(a.repo.list({ kinds: ['pc'] }).some((pc) => pc.id === b.id), false);
  const ids = [migrated.id, outside.id];
  const before = ids.map((id) => [row(a, id), stampOf(a, id)]);
  assert.equal(structureOldWaits(a.h.services).peerHistory, 1);
  assert.deepEqual(rollbackWaitBridge(a.h.db, a.h.clock.now()), { restored: [], left: [], peerHistory: 1 });
  a.restart();
  await settled();
  assert.deepEqual(ids.map((id) => [row(a, id), stampOf(a, id)]), before, 'neither operation changed a row or stamp');

  net.together(a, b);
  link(a, b); // same B, same database, not a fresh peer with an empty copy
  await settled();
  for (const pc of [a, b]) {
    for (const id of ids) assert.equal(row(pc, id).notes, 'Edited on the old offline copy');
    assert.equal(waitOn(pc, migrated.id).on, 'task');
    assert.equal(waitOn(pc, outside.id).on, 'outside');
  }
});
