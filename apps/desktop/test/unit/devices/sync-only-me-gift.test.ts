// A company PC changes hands: the plan the former person signed in to stays only on that person's other PCs.
// Owns: these assertions on both sides of the gift. Never: a real login or a change to this machine's plans.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followPerson, settlePerson } from '../../../src/runtime/devices/sync/plan-person.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { wireOf } from '../../../src/runtime/devices/sync/serve.ts';
import { positionOf } from '../../../src/runtime/devices/sync/position.ts';
import { planShared } from '../../../src/runtime/devices/sync/plan-peers.ts';
import { at, ceos, company, everyone, HOST, ID, LENA, onlyMe, removeAt, repo, rowOf, save, settled, signedIn, version } from './only-me-rig.ts';

test('a PC given to another CEO leaves the private plan it signed in to, even when it wrote the last change', async (t) => {
  const c = await signedIn(t, onlyMe(5));
  const { host: given, host2: kept, lena, lena2 } = c;
  const core = given.sync.core;
  const watch = followPerson(core);
  t.after(() => watch.stop());
  c.part(given, kept, lena, lena2);
  assert.equal(version(given).by, given.id);
  const older = { ...rowOf(given), this_pc_only: 0, only_for: null };
  const old = version(given);
  const next = { ...given.device, user: 2 };
  for (const pc of [given, kept, lena, lena2]) pc.numbers.deviceList.set(next.n, next);
  given.numbers.me = { user: 2, device: next.n };
  const here = { user: { n: 2, ref: LENA, role: 'ceo' as const } };
  assert.equal(planShared(given.h.db, at(given), here, here), false, 'not even while the gift is settling');
  watch.look();
  assert.ok(await c.none([given, lena, lena2]));
  assert.equal(at(given), undefined);
  assert.equal(version(given).gone, false);
  assert.equal(version(given).l, -1);
  assert.equal(planShared(given.h.db, undefined, here, here, ID), false, 'no login while the plan is away');
  await given.sync.receive([{ k: 'accounts', id: ID, l: old.l + 1, at: old.at, by: lena.id, s: older }], lena.id);
  assert.equal(at(given), undefined, 'an earlier shared copy cannot reopen it');
  await c.meet(given, kept, lena, lena2);
  assert.equal(at(kept)?.onlyFor?.ref, HOST);
  assert.ok(await c.all([kept]));
  assert.ok(await c.none([given, lena, lena2]));
  removeAt(kept);
  await settled();
  for (const pc of [given, kept, lena, lena2]) assert.equal(at(pc), undefined);
});

test('the first start after a gift keeps the shared plans and the new owner’s own; a return does the same', async () => {
  const { host: pc, host2, lena, lena2, part } = company();
  await settled();
  part(pc, host2, lena, lena2);
  const look = () => settlePerson(pc.sync.core);
  await look();
  save(pc, onlyMe(1));
  save(pc, { id: 'acc_ceos', ...ceos(2) });
  save(pc, { id: 'acc_all', ...everyone(3) });
  pc.numbers.me.user = 2;
  save(pc, { id: 'acc_hers', ...onlyMe(4, LENA) });
  pc.restart();
  await look();
  assert.equal(at(pc), undefined);
  assert.equal(repo(pc).get('acc_hers')?.onlyFor?.ref, LENA);
  assert.ok(repo(pc).get('acc_ceos'));
  assert.ok(repo(pc).get('acc_all'));
  pc.numbers.me.user = 1;
  await look();
  assert.equal(repo(pc).get('acc_hers'), undefined);
  assert.ok(repo(pc).get('acc_ceos'));
  assert.ok(repo(pc).get('acc_all'));
  assert.equal(repo(pc).get(ID), undefined);
});

test('a CEOs plan stays on the other PCs through a gift to a member and returns unchanged, even to its last writer', async (t) => {
  const c = await signedIn(t, ceos());
  const { host: given, host2, lena, lena2 } = c;
  const core = given.sync.core;
  const pcs = [given, host2, lena, lena2];
  assert.ok(await c.all(pcs));
  await settled();
  const old = version(given);
  assert.equal(old.by, given.id);
  assert.equal(version(lena).l, old.l);
  await settlePerson(core);
  c.part(given, host2, lena, lena2);
  const assign = (user: number) => {
    const next = { ...given.device, user };
    for (const pc of pcs) pc.numbers.deviceList.set(next.n, next);
    given.numbers.me = { user, device: next.n };
  };
  const member = c.net.member('per_other00001');
  assign(member.n);
  assert.equal(planShared(given.h.db, at(given), { user: member }, { user: member }), false);
  await settlePerson(core);
  assert.equal(at(given), undefined);
  assert.ok(await c.none([given]));
  // A member's PC might hear only that the plan is not for it. Never take that for a removal.
  await given.sync.receive([{ k: 'accounts', id: ID, l: old.l, at: old.at, by: old.by, s: null }], lena.id);
  assert.equal(version(given).gone, false);
  assert.equal(version(given).l, -1);

  assign(1);
  await settlePerson(core);
  assert.equal(await core.itemOf('accounts', ID), undefined);
  const ask = () => positionOf(new KvRepo(given.h.db), core.peer(lena.id)!, [], given.numbers.user(1), given.h.db);
  assert.ok(ask().retry.some(([kind, key]) => kind === 'accounts' && key === ID));
  await c.meet(given, lena);
  assert.ok(await c.all(pcs), 'neither withdrawn elsewhere nor missing on return');
  for (const pc of pcs) {
    assert.ok(at(pc)?.thisPcOnly);
    assert.equal(version(pc).l, old.l);
  }
  assert.ok(!ask().retry.some(([kind, key]) => kind === 'accounts' && key === ID));
});

/** This PC is lent to a member. The CEO keeping the other PC can change a plan in the meantime. */
async function loan(c: ReturnType<typeof company>) {
  const { host: given, host2, lena, lena2 } = c;
  const core = given.sync.core;
  await settlePerson(core);
  c.part(given, host2, lena, lena2);
  const assign = (user: number) => {
    const next = { ...given.device, user };
    for (const pc of [given, host2, lena, lena2]) pc.numbers.deviceList.set(next.n, next);
    given.numbers.me = { user, device: next.n };
  };
  assign(c.net.member('per_other00001').n);
  await settlePerson(core);
  return async (writer: typeof given, older = false) => {
    const { l, at: time, by } = version(writer);
    await given.sync.receive([{ k: 'accounts', id: ID, l, at: time, by, s: null }], writer.id);
    assert.ok(version(given).gone);
    assert.equal(at(given), undefined);
    if (older) given.h.db.run("UPDATE feed SET h = '' WHERE kind = 'accounts' AND id = ?", [ID]);
    else assert.equal(version(given).h, 'member:' + l);
    assign(1);
    assert.equal(await wireOf(core, version(given)), undefined);
    await settlePerson(core);
    const ask = positionOf(new KvRepo(given.h.db), core.peer(lena.id)!, [], given.numbers.user(1), given.h.db);
    assert.ok(ask.retry.some(([kind, key]) => kind === 'accounts' && key === ID));
  };
}

test('Everyone to CEOs during a loan: the returning PC gets the plan and login from the other CEO, without the writer', async (t) => {
  const c = await signedIn(t, everyone(1));
  const { host: given, host2, lena, lena2 } = c;
  assert.ok(await c.all([given, host2, lena, lena2]));
  const back = await loan(c);
  assert.ok(at(given));
  save(host2, { ...ceos(10), home: c.home(host2) });
  await settled();
  assert.ok(at(lena)?.thisPcOnly);
  assert.equal(version(lena).by, host2.id);
  const v = version(lena).l;
  await back(host2);
  assert.ok(await c.none([given]));
  c.part(host2, lena, lena2);
  await c.meet(given, lena);
  assert.ok(await c.all([given, lena]));
  for (const pc of [given, lena]) {
    assert.ok(at(pc)?.thisPcOnly);
    assert.equal(version(pc).l, v);
  }
});

test('a new CEOs plan during a loan: the returned PC recognises a member withdrawal saved by an older app', async () => {
  const c = company();
  const { host: given, lena } = c;
  await settled();
  const back = await loan(c);
  save(lena, ceos());
  await settled();
  await back(lena, true);
  const v = version(lena).l;
  await c.meet(given, lena);
  assert.ok(at(given)?.thisPcOnly);
  assert.equal(version(given).l, v);
  assert.ok(at(lena));
});

test('returning a PC does not undo a named removal, or take an older row for a member withdrawal', async () => {
  const c = company();
  const { host: given, lena } = c;
  await settled();
  const back = await loan(c);
  save(lena, ceos());
  await settled();
  await back(lena);
  const { l, at: time, by } = version(lena);
  const plan = { k: 'accounts', id: ID, l, at: time, by, s: rowOf(lena) };
  await given.sync.receive([{ ...plan, l: l - 1 }], lena.id);
  assert.equal(at(given), undefined);
  await given.sync.receive([{ ...plan, l: l + 1, s: null, who: LENA }], lena.id);
  assert.equal(version(given).h, 'by:' + LENA);
  await given.sync.receive([plan], lena.id);
  assert.equal(at(given), undefined);
});
