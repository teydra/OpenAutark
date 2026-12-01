// The numbers lists first (devices/sync/lists.ts with the real numbers island, runtime/numbers – stamps as ids on): two
// devices that both started as number 1 each make a chat whose id is the same stamp; at their link-up the lists go first,
// the later device moves to the next free number and its stamps (the chat's id, the sync's own versions and vectors) move
// with it – so after the exchange both devices hold both chats under two ids, and nothing was merged.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { SyncEngine, HAVE_METHOD, SEEN_METHOD, UNITS_METHOD } from '../../../src/runtime/devices/sync/engine.ts';
import { receiveHave, receiveSeen, receiveUnits } from '../../../src/runtime/devices/sync/apply.ts';
import { LISTS_METHOD, receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { rowKinds } from '../../../src/runtime/devices/sync/kinds/rows.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { record, settle } from './sync-net.ts';

type Device = ReturnType<typeof device>;
const devices = new Map<string, Device>();

/** A device with the real numbers island, stamps as ids on; `later`: its clock (and so its numbers' addedAt) runs behind. */
function device(id: string, later = 0) {
  const h = harness();
  h.clock.advance(later);
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(id, { self: true }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  const handlers = new Map<string, (params: unknown, from: string) => Promise<unknown>>();
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: (peer: string) => devices.has(peer),
    call: async (peer: string, method: string, params: unknown) => {
      const handler = devices.get(peer)?.handlers.get(method);
      if (!handler) throw new WorkforceError('unavailable', 'offline');
      return JSON.parse(JSON.stringify(await handler(JSON.parse(JSON.stringify(params ?? null)), id) ?? null));
    },
  } as unknown as DeviceService;
  const engine = new SyncEngine(h.services, numbers, [...numberKinds(h.services, numbers), ...rowKinds(h.services)], { flushMs: 0, tellMs: 0 });
  handlers.set(LISTS_METHOD, async (params, from) => receiveLists(engine, params, from));
  handlers.set(HAVE_METHOD, async (params, from) => receiveHave(engine, params, from));
  handlers.set(UNITS_METHOD, async (params, from) => receiveUnits(engine, params, from));
  handlers.set(SEEN_METHOD, async (params, from) => receiveSeen(engine, params, from));
  engine.attach();
  const pc = { id, h, repo, numbers, engine, handlers };
  devices.set(id, pc);
  return pc;
}

test('two devices that both started as number 1 never merge two different things: the lists go first and the later one moves', async () => {
  const a = device('dev_a');
  const b = device('dev_b', 60_000); // started a minute later
  assert.deepEqual([a.numbers.self(), b.numbers.self()], [{ user: 1, device: 1 }, { user: 1, device: 1 }], 'both are device 1 of user 1');
  const onA = a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Made on A' });
  const onB = b.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Made on B' });
  assert.equal(onA.id, onB.id, `two different chats under one stamp (${onA.id})`);

  a.repo.upsert(record('dev_b')); // B joined A (pairing stores each other's row)
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo', pairedAt: b.h.clock.now() }));
  a.engine.online('dev_b');
  b.engine.online('dev_a');
  for (let i = 0; i < 6; i++) await settle();

  assert.deepEqual(a.numbers.self(), { user: 1, device: 1 }, 'A came first and keeps its number');
  assert.equal(b.numbers.self()?.device, 2, 'B moved to the next free number');
  for (const pc of [a, b]) {
    const titles = pc.h.db.all<{ id: string; title: string }>('SELECT id, title FROM conversations ORDER BY title').map((row) => [row.id, row.title]);
    assert.equal(titles.length, 2, `${pc.id} holds both chats`);
    assert.notEqual(titles[0][0], titles[1][0], `${pc.id}: under two ids`);
    assert.deepEqual(titles.map(([, title]) => title), ['Made on A', 'Made on B']);
  }
  const movedId = b.h.db.get<{ id: string }>("SELECT id FROM conversations WHERE title = 'Made on B'")!.id;
  assert.equal(movedId.split('.')[1], '2', 'B\'s chat took B\'s new number');
  assert.equal(a.h.db.get<{ id: string }>("SELECT id FROM conversations WHERE title = 'Made on B'")!.id, movedId, 'and arrived on A under it');
  assert.ok(!b.h.db.get("SELECT 1 FROM sync_units WHERE src = '1.1' AND key = ?", [movedId]), 'B\'s own versions moved with it');
  assert.ok(a.engine.vectors.holds(a.numbers.self()!.device, a.engine.units.get('conversations', movedId)!.v), 'A holds B\'s change in its vector');
});
