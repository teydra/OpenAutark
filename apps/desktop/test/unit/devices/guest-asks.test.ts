// A guest's request to join, told on every device of the people it concerns (runtime/devices/guest-asks.ts): the first
// answer counts, the notices go everywhere, a restricted meeting tells its members only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GuestAsks } from '../../../src/runtime/devices/guest-asks.ts';
import type { ConversationSettings } from '../../../src/shared/model/chat.ts';
import { memoryDb } from './fakes.ts';

const ANNA = 'per_anna0001';

/** This PC with the link, its owner and Anna, whose own PC is linked. `said`: everything that leaves GuestAsks. */
function setup(members: string[], settings: Partial<ConversationSettings> = {}) {
  const said = { here: [] as string[], bus: [] as Array<[string, Record<string, unknown>]>, toAnnas: [] as unknown[], answers: [] as unknown[], unnotified: [] as string[] };
  const methods: Record<string, (params: unknown, from: string) => Promise<unknown>> = {};
  const db = memoryDb();
  const all = db.all.bind(db);
  db.all = ((sql: string, params: never) => (sql.includes('FROM members') ? members.map((member_id) => ({ member_id })) : all(sql, params))) as typeof db.all;
  const asks = new GuestAsks({
    db, clock: { now: () => 1 }, log: { debug: () => undefined }, chats: { get: () => ({ title: 'Weekly', settings }) },
    host: { unnotify: async (tag: string) => { said.unnotified.push(tag); } },
    bus: { emit: (event: string, data: Record<string, unknown>) => { said.bus.push([event, data]); }, on: () => () => undefined },
    notifications: { notify: (notice: { title: string }) => { said.here.push(notice.title); } },
    numbers: { self: () => ({ user: 1 }), users: () => [], user: () => undefined, userOf: (person: string) => (person === ANNA ? { n: 2 } : undefined) },
  } as unknown as ConstructorParameters<typeof GuestAsks>[0], {
    mesh: {
      register: (name, handler) => { methods[name] = handler as (typeof methods)[string]; },
      call: (async (_device: string, _method: string, params: unknown) => { said.toAnnas.push(params); return {}; }) as never,
      list: () => [{ id: 'dev_anna', kind: 'pc', status: 'online', user: 2 }] as never,
    },
    mine: () => false,
    answer: (...answer) => said.answers.push(answer),
  });
  const sent = (event: string) => said.bus.filter(([name]) => name === event).map(([, data]) => data);
  return { asks, said, methods, sent };
}

test('two answers at once: the first counts, the other hears that it was answered', async () => {
  const { asks, said, methods } = setup(['human', ANNA]);
  asks.set('c1', [{ id: 'g1', name: 'Ann' }], true);
  const { id } = asks.list()[0]!;
  const [mine, annas] = await Promise.allSettled([asks.decide(id, true), methods['guests.decide']!({ id, accept: false }, 'dev_anna')]);
  assert.equal(mine.status, 'fulfilled');
  assert.match(String((annas as PromiseRejectedResult).reason), /already answered/);
  assert.deepEqual(said.answers, [['c1', 'g1', true]], 'the guest\'s window is told once');
});

test('an answered request is taken back on this PC, on the linked PC and on the person\'s phone', async () => {
  const { asks, said, sent } = setup(['human', ANNA]);
  asks.set('c1', [{ id: 'g1', name: 'Ann' }], true);
  const { id } = asks.list()[0]!;
  assert.deepEqual(said.here, ['Ann wants to join']);
  await asks.decide(id, false);
  assert.deepEqual(said.unnotified, [`task:${id}`]);
  assert.ok(sent('notify').some((note) => note.clear && note.tag === `task:${id}`));
  assert.ok(sent('person.notice').some((note) => note.personId === ANNA && note.clear === `task:${id}`));
  assert.deepEqual(said.toAnnas.at(-1), { rows: [] });
  asks.set('c1', [{ id: 'g1', name: 'Ann' }], true); // the window has not let go of the guest yet
  assert.deepEqual([asks.list(), said.here.length], [[], 1], 'it does not ring again');
});

test('a restricted meeting tells only its members, not the owner of the PC with the link', () => {
  const { asks, said, sent } = setup([ANNA], { meeting: 'restricted' });
  asks.set('c1', [{ id: 'g1', name: 'Ann' }], false);
  assert.deepEqual(said.here, []);
  assert.deepEqual(sent('person.notice').map((note) => [note.personId, note.buttons]), [[ANNA, undefined]], 'no buttons while nobody can let in at once');
  assert.equal((said.toAnnas[0] as { rows: unknown[] }).rows.length, 1);
});
