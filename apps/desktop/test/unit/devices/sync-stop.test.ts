// Quitting while the sync still looks through files or the keychain (devices/sync/pull.ts look and touch): the database
// closes right after the sync's off switch, so nothing that waited for a read goes on to it. And a kind that cannot list
// its things keeps neither the other kinds nor the pulls, which wait for that look, from going on.
// Owns: these assertions. Never: a real channel, file scan or keychain.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { DeviceSync } from '../../../src/runtime/devices/sync/pull.ts';
import type { Kind, State } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { FakeNumbers, record } from './sync-net.ts';

/** A promise and what ends it. */
function gate() {
  let open = () => {};
  const passed = new Promise<void>((resolve) => { open = resolve; });
  return { passed, open };
}

/** A kind that is no table row; `over` replaces what a test is about. */
function slow(name: string, over: Partial<Kind>): Kind {
  return {
    name, async: true, keys: () => ['one'], has: () => true, read: async () => ({ v: 1 }) as unknown as State,
    write: async () => true, drop: async () => undefined, emit: () => undefined, ...over,
  };
}

function core(...kinds: Kind[]) {
  const h = harness();
  new DevicesRepo(h.db).upsert(record('dev_a', { self: true }));
  return { h, sync: new DeviceSync(h.services, new FakeNumbers(h.bus, { user: 1, device: 1 }), kinds, { pokeMs: 0 }) };
}

test('a file scan that ends after the quit does not go on to the closed database', async () => {
  const scan = gate();
  let listed = 0;
  const { h, sync } = core(slow('slow-files', { refresh: () => scan.passed, keys: () => { listed++; return ['one']; } }));
  const off = sync.attach();
  off();
  sync.stop();
  h.db.close();
  scan.open();
  await sync.ready; // rejected before: "database is not open", with nothing to catch it
  assert.equal(listed, 0);
});

test('a read that ends after the quit notes nothing', async () => {
  const read = gate();
  const asked = gate();
  const { h, sync } = core(slow('slow-keys', { read: async () => { asked.open(); await read.passed; return { v: 1 } as unknown as State; } }));
  const off = sync.attach();
  await asked.passed;
  const touched = sync.touch('slow-keys', 'two');
  off();
  sync.stop();
  h.db.close();
  read.open();
  await Promise.all([sync.ready, touched]);
});

test('a kind that cannot list its things keeps no other kind from its lines', async () => {
  const { sync } = core(slow('broken', { keys: () => { throw new Error('made-up fault'); } }), slow('fine', {}));
  const off = sync.attach();
  await sync.ready;
  assert.ok(sync.feed.get('fine', 'one'));
  off();
  sync.stop();
});
