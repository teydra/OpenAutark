// The page's one outbox (src/ui/lib/outbox.ts): an entry is there at once, survives a new page over the same storage,
// lists oldest first under its own prefix only, and storage that throws keeps it in memory instead of failing the write.
// Owns: these assertions. Never: IndexedDB itself (a map stands in for it).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Outbox, type KeyValue } from '../../../src/ui/lib/outbox.ts';

interface Entry { id: string; at: number }
const kind = { prefix: 'x:', key: (entry: Entry) => entry.id, at: (entry: Entry) => entry.at, valid: (value: unknown): value is Entry => typeof (value as Entry)?.id === 'string' };

function memoryKv(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}

test('an entry survives a new page, lists oldest first and only under its prefix; a removed one is gone for both', async () => {
  const kv = memoryKv();
  kv.map.set('y:other', { id: 'other', at: 0 });
  kv.map.set('x:junk', { nope: true });
  const box = new Outbox(kind, kv);
  await box.put({ id: 'b', at: 2 });
  await box.put({ id: 'a', at: 1 });
  const page = new Outbox(kind, kv);
  assert.deepEqual((await page.list()).map((entry) => entry.id), ['a', 'b']);
  assert.deepEqual(await page.get('b'), { id: 'b', at: 2 });
  await page.remove('a');
  assert.deepEqual((await new Outbox(kind, kv).list()).map((entry) => entry.id), ['b']);
});

test('storage that throws, or none at all, keeps the entry in memory', async () => {
  const broken: KeyValue = { get: async () => { throw new Error('quota'); }, set: async () => { throw new Error('quota'); }, remove: async () => { throw new Error('quota'); }, values: async () => { throw new Error('quota'); } };
  for (const kv of [broken, null]) {
    const box = new Outbox(kind, kv);
    await box.put({ id: 'kept', at: 1 });
    assert.deepEqual((await box.list()).map((entry) => entry.id), ['kept']);
    assert.equal(await box.run((store) => store.get('x:kept')), undefined);
  }
});

// ---------------------------------------------------------------- the one send loop (Outbox.delivery)

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function filled(ids: Array<[string, number]>) {
  const box = new Outbox(kind, memoryKv());
  for (const [id, at] of ids) await box.put({ id, at });
  return box;
}

test('delivery sends oldest first, one at a time; sent and refused leave, the first waiting ends the round and stays', async () => {
  const box = await filled([['c', 3], ['a', 1], ['b', 2], ['d', 4]]);
  const seen: string[] = [];
  let running = 0;
  let overlap = false;
  const answers: Record<string, 'sent' | 'refused' | 'waiting'> = { a: 'sent', b: 'refused', c: 'waiting', d: 'sent' };
  const delivery = box.delivery(async (entry) => {
    if (++running > 1) overlap = true;
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    seen.push(entry.id);
    return answers[entry.id];
  }, { connected: () => false });
  await delivery.run();
  assert.deepEqual(seen, ['a', 'b', 'c'], 'oldest first; nothing after the waiting one');
  assert.equal(overlap, false);
  assert.deepEqual((await box.list()).map((entry) => entry.id), ['c', 'd'], 'a waiting entry stays, the later one was not tried');
});

test('a call during a round runs one more round after it, and gets the same promise', async () => {
  const box = await filled([['a', 1]]);
  let release!: () => void;
  let tries = 0;
  const delivery = box.delivery(async () => {
    tries++;
    if (tries === 1) await new Promise<void>((resolve) => { release = resolve; });
    return 'waiting';
  }, { connected: () => false });
  const round = delivery.run();
  await settle();
  assert.equal(delivery.run(), round);
  assert.equal(delivery.run(), round, 'two calls in a round are still one more round');
  release();
  await round;
  assert.equal(tries, 2);
});

test('a round that ended waiting comes back after 5 s, 10 s … while connected (tries start again after a sent); not while closed', async (t) => {
  const { mock } = await import('node:test');
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const box = await filled([['a', 1]]);
  let up = true;
  let tries = 0;
  let answer: 'sent' | 'waiting' = 'waiting';
  const delivery = box.delivery(async () => { tries++; return answer; }, { connected: () => up });
  await delivery.run();
  assert.equal(tries, 1);
  mock.timers.tick(4_999); await settle();
  assert.equal(tries, 1, 'not before 5 s');
  mock.timers.tick(1); await settle();
  assert.equal(tries, 2);
  mock.timers.tick(9_999); await settle();
  assert.equal(tries, 2, 'the second wait is 10 s');
  mock.timers.tick(1); await settle();
  assert.equal(tries, 3);
  mock.timers.tick(20_000); await settle();
  assert.equal(tries, 4, 'the third wait is 20 s');
  up = false;
  mock.timers.tick(40_000); await settle();
  assert.equal(tries, 5, 'the fourth wait ran; the round ended while closed, so no more timers');
  mock.timers.tick(600_000); await settle();
  assert.equal(tries, 5);
  up = true;
  answer = 'sent';
  await delivery.run();
  assert.equal(tries, 6);
  assert.deepEqual(await box.list(), [], 'sent leaves');
  await box.put({ id: 'b', at: 2 });
  answer = 'waiting';
  await delivery.run();
  mock.timers.tick(4_999); await settle();
  assert.equal(tries, 7);
  mock.timers.tick(1); await settle();
  assert.equal(tries, 8, 'after a sent the wait starts at 5 s again');
});

test('queues go side by side, each in its order; a waiting one ends its own queue only, and one timer brings back what waits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const box = await filled([['a1', 1], ['b1', 2], ['a2', 3], ['b2', 4]]);
  const seen: string[] = [];
  let release!: () => void;
  let answer: 'sent' | 'waiting' = 'waiting';
  const delivery = box.delivery(async (entry) => {
    seen.push(entry.id);
    if (entry.id !== 'a1') return 'sent';
    if (answer === 'waiting') await new Promise<void>((resolve) => { release = resolve; });
    return answer;
  }, { queueKey: (entry) => entry.id[0]!, connected: () => true });
  const all = delivery.run();
  await settle();
  assert.deepEqual(seen, ['a1', 'b1', 'b2'], 'b goes out while a1 is still on its way');
  await box.put({ id: 'b3', at: 5 });
  await delivery.run('b');
  assert.deepEqual(seen, ['a1', 'b1', 'b2', 'b3'], 'a new line of b does not wait for a');
  release();
  await all;
  assert.deepEqual((await box.list()).map((entry) => entry.id), ['a1', 'a2'], 'a2 was not tried before a1');
  answer = 'sent';
  t.mock.timers.tick(5_000); await settle();
  assert.deepEqual(seen.slice(4), ['a1', 'a2']);
  assert.deepEqual(await box.list(), []);
});

test('something new in one queue gives the queues at rest a go too: no second try of its own, none beside a running round', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const box = await filled([['a1', 1], ['b1', 2], ['c1', 3]]);
  const seen: string[] = [];
  let release!: () => void;
  let down = true;
  const delivery = box.delivery(async (entry) => {
    seen.push(entry.id);
    if (entry.id === 'c1') { await new Promise<void>((resolve) => { release = resolve; }); return 'sent'; }
    return down ? 'waiting' : 'sent';
  }, { queueKey: (entry) => entry.id[0]!, connected: () => true });
  const all = delivery.run();
  await settle();
  assert.deepEqual(seen, ['a1', 'b1', 'c1']);
  await delivery.run('b');
  await settle();
  assert.deepEqual(seen.slice(3).sort(), ['a1', 'b1'], 'each waiting queue once; c1 is still on its way');
  down = false;
  await box.put({ id: 'd1', at: 4 });
  await delivery.run('d');
  await settle();
  assert.deepEqual(seen.slice(5).sort(), ['a1', 'b1', 'd1'], 'what waited goes with the new one, before its timer');
  release();
  await all;
  assert.deepEqual(await box.list(), []);
  assert.equal(seen.filter((id) => id === 'c1').length, 1);
});

test('an entry whose queue takes another name on its way is not tried a second time beside it; the new queue goes on after it, in order', async () => {
  for (const outcome of ['waiting', 'sent'] as const) {
    const box = await filled([['a1', 1], ['a2', 2]]);
    const seen: string[] = [];
    let queue = 'old';
    let release!: () => void;
    const delivery = box.delivery(async (entry) => {
      seen.push(entry.id);
      if (seen.length > 1) return 'sent';
      await new Promise<void>((resolve) => { release = resolve; });
      return outcome;
    }, { queueKey: () => queue, connected: () => false });
    const before = delivery.run();
    await settle();
    queue = 'new';
    const after = delivery.run();
    await settle();
    assert.deepEqual(seen, ['a1'], 'one try at a time');
    release();
    await Promise.all([before, after]);
    assert.deepEqual(seen, outcome === 'sent' ? ['a1', 'a2'] : ['a1', 'a1', 'a2']);
    assert.deepEqual(await box.list(), []);
  }
});

test("'paused' stops its own queue and waits for a wake-up: no timer, and the entry stays", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const box = await filled([['a1', 1], ['a2', 2], ['b1', 3]]);
  const seen: string[] = [];
  let open = false;
  const delivery = box.delivery(async (entry) => {
    seen.push(entry.id);
    return entry.id === 'a1' && !open ? 'paused' : 'sent';
  }, { queueKey: (entry) => entry.id[0]!, connected: () => true });
  await delivery.run();
  assert.deepEqual(seen, ['a1', 'b1']);
  assert.deepEqual((await box.list()).map((entry) => entry.id), ['a1', 'a2']);
  t.mock.timers.tick(60 * 60_000); await settle();
  assert.equal(seen.length, 2, 'no timer of its own');
  open = true;
  await delivery.run();
  assert.deepEqual(seen.slice(2), ['a1', 'a2']);
  assert.deepEqual(await box.list(), []);
});

test('an entry that leaves while a list reads the storage does not come back with that list', async () => {
  const kv = memoryKv();
  let gate: Promise<void> | undefined;
  const slow: KeyValue = { ...kv, values: async (prefix) => { const rows = await kv.values(prefix); await gate; return rows; } };
  const box = new Outbox({ ...kind, gone: () => assert.fail('it left here, no other page took it') }, slow);
  const a = { id: 'a', at: 1 };
  await box.put(a);
  await box.put({ id: 'b', at: 2 });
  let release!: () => void;
  gate = new Promise<void>((resolve) => { release = resolve; });
  const reading = box.list();
  await settle();
  const removed = box.remove('a');
  release();
  assert.deepEqual((await reading).map((entry) => entry.id), ['b']);
  await removed;
  assert.equal(await box.get('a'), undefined);
  // Removed, kept and removed again: the end of the first remove does not speak for the second.
  await box.put(a);
  const first = box.remove('a'), kept = box.put(a), list = box.list(), last = box.remove('a');
  assert.deepEqual((await list).map((entry) => entry.id), ['b']);
  await Promise.all([first, kept, last]);
  assert.deepEqual((await box.list()).map((entry) => entry.id), ['b']);
});

test('start runs a round after every (re)connect and every online; once', async () => {
  const box = await filled([['a', 1]]);
  const opens: Array<() => void> = [];
  const onlines: Array<() => void> = [];
  let tries = 0;
  const delivery = box.delivery(async () => { tries++; return 'waiting'; }, { connected: () => false, onOpen: (fn) => opens.push(fn), onOnline: (fn) => onlines.push(fn) });
  delivery.start();
  delivery.start();
  assert.equal(opens.length, 1);
  assert.equal(onlines.length, 1);
  assert.equal(tries, 0, 'start itself sends nothing');
  opens[0](); await settle();
  assert.equal(tries, 1);
  onlines[0](); await settle();
  assert.equal(tries, 2);
});

test('a list option picks the entries to try (the user passes some by)', async () => {
  const box = await filled([['a', 1], ['b', 2]]);
  const seen: string[] = [];
  const delivery = box.delivery(async (entry) => { seen.push(entry.id); return 'sent'; }, { list: async () => (await box.list()).filter((entry) => entry.id !== 'a'), connected: () => false });
  await delivery.run();
  assert.deepEqual(seen, ['b']);
  assert.deepEqual((await box.list()).map((entry) => entry.id), ['a']);
});
