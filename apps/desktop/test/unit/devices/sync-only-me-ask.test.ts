// Which PCs a plan's login can go to, the keys asked for after an upgrade and what a reply may change.
// Owns: these assertions on test databases and a fake mesh. Never: real devices, accounts or logins.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { planPeers } from '../../../src/runtime/devices/sync/plan-peers.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Ask } from '../../../src/runtime/devices/sync/serve.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { harness } from '../chat/harness.ts';
import { at, ceos, company, HOST, ID, LENA, olderApp, onlyMe, plan, repo, rowOf, save, settled, signedIn, version } from './only-me-rig.ts';
import { link, makePc, Net, OWNER, record, type Pc } from './sync-net.ts';

test('a login shared between CEOs goes to my second PC alone when I keep the plan to myself', () => {
  // The login peer list reads the owners from the database, not the mesh rig's in-memory lists.
  const { db, clock } = harness();
  const devices = new DevicesRepo(db);
  const pc = (n: number, ref: string, user: number): DeviceEntry => ({
    n, user, ref, name: ref, key: `key_${ref}`, kind: 'pc', commOnly: false, addedAt: 100 + n,
  });
  const pcs = [pc(1, 'dev_host', 1), pc(2, 'dev_host2', 1), pc(3, 'dev_lena', 2)];
  for (const entry of pcs) devices.upsert(record(entry.ref!, { self: entry.n === 1 }));
  createNumbers({ db, clock, stampIds: true }).join({
    users: [OWNER, { ...OWNER, n: 2, name: 'Lena', ref: LENA }], devices: pcs,
  }, { user: 1, device: 1 });
  for (const entry of pcs) db.run('UPDATE devices SET user_n = ? WHERE id = ?', [entry.user, entry.ref!]);

  assert.deepEqual(planPeers(db, plan(ceos())).sort(), ['dev_host2', 'dev_lena']);
  assert.deepEqual(planPeers(db, plan(onlyMe(10))), ['dev_host2']);
});

/** The keys the answering PC can take in each request, not the answers (it may not have a row for a key). */
function askedFor(net: Net, from: Pc, to: Pc): string[] {
  return net.calls.filter((call) => call.from === from.id && call.to === to.id && call.method === PULL_METHOD)
    .flatMap((call) => (call.params as Ask).retry?.slice(0, to.sync.core.pageSize) ?? [])
    .filter(([kind]) => kind === 'accounts').map(([, id]) => id);
}

test('after an upgrade only my own PC is asked for the choice the old app missed', async () => {
  const { host, host2, lena, net } = company();
  await settled();
  repo(host2).save(plan(ceos()));
  for (const peer of [lena, host]) olderApp(host2, peer);
  net.calls.length = 0;
  for (const peer of [lena, host]) assert.ok(await host2.sync.core.pull(peer.id));
  assert.deepEqual(askedFor(net, host2, lena), []);
  assert.deepEqual(askedFor(net, host2, host), [ID]);
});

test('the keys that did not fit in the first request are still asked for on the next pull', async () => {
  const net = new Net();
  const host = makePc(net, 'dev_host', { pageSize: 2 });
  const other = makePc(net, 'dev_host2', { pageSize: 2 });
  link(host, other);
  await settled();
  const ids = ['acc_one', 'acc_two', 'acc_three'];
  for (const id of ids) repo(other).save(plan({ ...ceos(), id, email: `${id}@example.com` }));
  olderApp(other, host);
  net.calls.length = 0;
  assert.ok(await other.sync.core.pull(host.id));
  assert.ok(await other.sync.core.pull(host.id));
  assert.deepEqual(askedFor(net, other, host).sort(), ids.sort());
});

test('a plan arriving again without its login does not ask for a login this PC already has', async (t) => {
  const { host, host2 } = await signedIn(t, onlyMe(10));
  const { l, at: when, by } = version(host);
  const { home: _home, ...row } = rowOf(host);
  const retry = await host2.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: row }], host.id);
  assert.deepEqual(retry, []);
});

test('an older row from my own PC brings its later choice but not its old name', async () => {
  const { host, host2, lena, lena2, part } = company();
  await settled();
  save(host, ceos(5));
  await settled();
  part(host2, host, lena, lena2);
  save(host, onlyMe(10));
  save(host2, { ...ceos(5), label: 'One' });
  save(host2, { ...ceos(5), label: 'Work' });
  await settled();
  const { l, at: when, by } = version(host);
  assert.ok(version(host2).l > l);
  const { home: _home, ...row } = rowOf(host);
  // Inspect the receiver before a reply from either PC could repair a lost name.
  await host2.sync.receive([{ k: 'accounts', id: ID, l, at: when, by, s: row }], host.id);
  assert.deepEqual([at(host2)?.onlyFor, at(host2)?.label], [{ ref: HOST, at: 10 }, 'Work']);
});