// The numbers lists first (devices/sync/lists.ts with the real numbers island, runtime/numbers – stamps as ids on): two
// devices that both started as number 1 each make a chat whose id is the same stamp; at their link-up the lists go first,
// the later device moves to the next free number and its stamps (the chat's id, the lines of the change list) move
// with it – so after the exchange both devices hold both chats under two ids, and nothing was merged.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { CHANGED_METHOD, DeviceSync, PAGE, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Ask } from '../../../src/runtime/devices/sync/serve.ts';
import { LISTS_METHOD, receiveLists, renumber, takeLists } from '../../../src/runtime/devices/sync/lists.ts';
import { SKEW_MS } from '../../../src/runtime/company/heard.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { rowKinds } from '../../../src/runtime/devices/sync/kinds/rows.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { record, settle } from './sync-net.ts';

type Device = ReturnType<typeof device>;
const devices = new Map<string, Device>();

/** A device with the real numbers island, stamps as ids on; `later`: its clock (and so its numbers' addedAt) runs behind; `own`: it says so of itself too. */
function device(id: string, later = 0, own = false, pageSize = PAGE) {
  const h = harness();
  h.clock.advance(later);
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(id, { self: true, ...(own ? { pairedAt: h.clock.now() } : {}) }));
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
  const core = new DeviceSync(h.services, numbers, [...numberKinds(h.services, numbers), ...rowKinds(h.services)], { pokeMs: 0, pageSize });
  handlers.set(LISTS_METHOD, async (params, from) => receiveLists(core, params, from));
  handlers.set(PULL_METHOD, async (params, from) => core.serve(params, from));
  handlers.set(CHANGED_METHOD, async (_params, from) => { void core.pull(from); return { ok: true }; });
  core.attach();
  const pc = { id, h, repo, numbers, core, handlers };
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
  a.core.online('dev_b');
  b.core.online('dev_a');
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
  assert.ok(b.core.feed.get('conversations', movedId), 'its line in B\'s change list moved with it');
  assert.equal(a.core.feed.get('conversations', movedId)?.l, b.core.feed.get('conversations', movedId)?.l, 'A holds the same version');
});

test('only the sender moves after a first chat page: the receiver takes the new lists before the renamed message', async () => {
  const b = device('dev_reader');
  const a = device('dev_writer', 0, false, 2);
  for (const id of ['dev_two', 'dev_three', a.id]) b.repo.upsert(record(id, { pairedAt: b.h.clock.now() }));
  const lists = { users: b.numbers.users(), devices: b.numbers.devices() };
  renumber(a.core, a.numbers.join(lists, { user: 1, device: 4 }), true);
  const chat = a.h.chats.create({ id: '1.1.100', agentIds: [], createdBy: 'human', title: 'From device one' });
  const line = a.h.chats.send({ conversationId: chat.id, authorId: 'human', body: 'once' });
  const stamp = a.numbers.next();
  assert.match(stamp, /^1\.4\./);
  for (const table of ['feed', 'messages']) a.h.db.run(`UPDATE ${table} SET id = ? WHERE id = ?`, [stamp, line.id]);
  const renamed = stamp.replace('1.4.', '1.5.');

  // On the next request B has written the message but has no ordinary position yet. A alone learns of an earlier PC 4.
  let moved = false, listed = false;
  const pull = a.handlers.get(PULL_METHOD)!;
  a.handlers.set(PULL_METHOD, async (params, from) => {
    const ask = params as Ask;
    if (!moved && ask.chats && ask.epoch === '' && b.core.feed.get('messages', stamp)) {
      const earlier = { ...a.numbers.device(4)!, ref: 'dev_earlier', key: 'key_dev_earlier', addedAt: 1000 };
      renumber(a.core, a.numbers.take({ users: lists.users, devices: [...lists.devices.filter((d) => d.n !== 4), earlier] }));
      moved = true;
    }
    return pull(params, from);
  });
  const exchange = a.handlers.get(LISTS_METHOD)!;
  a.handlers.set(LISTS_METHOD, async (params, from) => {
    if (moved && !b.core.feed.get('messages', renamed)) listed = true;
    return exchange(params, from);
  });

  assert.equal(await b.core.pull(a.id), true);
  await settle();
  assert.ok(moved, 'B had the original message from a chats page');
  assert.equal(a.numbers.self()?.device, 5);
  assert.ok(listed, 'B asked A for the new numbers before taking the renamed message');
  assert.equal(b.numbers.device(5)?.ref, a.id);
  assert.deepEqual(b.h.chats.messages(chat.id).map((m) => [m.id, m.body]), [[renamed, 'once']]);
  assert.ok(!a.core.busy && !b.core.busy, 'both pulls settled');
});

test('two PCs whose clocks are far apart give the same numbers, and the one that is behind keeps no device dated ahead', async () => {
  const a = device('dev_a', 600_000, true);
  const b = device('dev_b', 60_000, true); // nine minutes behind A
  a.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Made on A' });
  b.h.chats.create({ agentIds: [], createdBy: 'human', title: 'Made on B' });
  a.repo.upsert(record('dev_b', { pairedAt: a.h.clock.now() }));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo', pairedAt: b.h.clock.now() }));
  a.core.online('dev_b');
  b.core.online('dev_a');
  for (let i = 0; i < 6; i++) await settle();
  const numbersOn = (pc: Device) => ['dev_a', 'dev_b'].map((id) => pc.numbers.devices().find((one) => one.ref === id)?.n);
  assert.deepEqual(numbersOn(a), numbersOn(b));
  for (const pc of [a, b]) assert.deepEqual(pc.h.db.all<{ title: string }>('SELECT title FROM conversations ORDER BY title').map((row) => row.title), ['Made on A', 'Made on B'], pc.id);
  assert.ok(b.numbers.devices().every((one) => one.addedAt <= b.h.clock.now() + SKEW_MS));
});

test('a device dated ahead is stored in time by the lists alone, before any line of the sync', async () => {
  const a = device('dev_a', 600_000, true);
  const b = device('dev_b', 60_000, true); // nine minutes behind A
  a.repo.upsert(record('dev_b', { pairedAt: a.h.clock.now() }));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo', pairedAt: b.h.clock.now() }));
  a.numbers.put({ list: 'devices', entry: { n: 7, user: 1, kind: 'phone', name: 'Phone', key: 'phone-key', commOnly: false, addedAt: a.h.clock.now(), ref: 'dev_phone' } });
  await takeLists(b.core, 'dev_a');
  const phone = b.numbers.devices().find((one) => one.ref === 'dev_phone');
  assert.ok(phone, 'the phone came with the lists');
  assert.ok(phone.addedAt <= b.h.clock.now() + SKEW_MS, `${phone.addedAt - b.h.clock.now()} ms ahead`);
});

test('a PC\'s word on whose a device is counts only when it says what was decided and its own list says that it is a CEO\'s', async () => {
  const a = device('dev_a');
  const b = device('dev_b', 60_000);
  a.repo.upsert(record('dev_b'));
  b.repo.upsert(record('dev_a', { joinedAs: 'ceo', pairedAt: b.h.clock.now() }));
  assert.equal(await takeLists(b.core, 'dev_a'), true);
  const own = a.handlers.get(LISTS_METHOD)!;
  const answers = (change: (lists: Record<string, unknown>) => unknown) => a.handlers.set(LISTS_METHOD, async (params, from) => change(await own(params, from) as Record<string, unknown>));
  answers((lists) => ({ ...lists, users: (lists.users as object[]).map((user) => ({ ...user, role: 'member' })) }));
  assert.equal(await takeLists(b.core, 'dev_a'), false, 'a CEO\'s only in the list here, which may be from before');
  answers(({ assigned: _, ...lists }) => lists);
  assert.equal(await takeLists(b.core, 'dev_a'), false, 'an older Autark does not say it');
});
