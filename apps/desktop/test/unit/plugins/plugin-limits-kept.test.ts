// What a plugin may not get by a new start of Autark, or by asking again (chat/plugin-account.ts, rpc/plugin-wakes.ts,
// tasks/repo.ts): its wakes and gives count on over a restart, and a to-do a person deleted is not made a second time.
// A restart here is a second set of services on the same database file, with the clock where the first one stood.
// Owns: these rules over the real server, services and database. Never: the limits themselves (plugin-account.test.ts).
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Db } from '../../../src/runtime/db/database.ts';
import { createAsPlugin } from '../../../src/runtime/rpc/plugin-writes.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { link, makePc, Net, settle, type Pc } from '../devices/sync-net.ts';
import type { TestClient } from '../rpc/s1-helpers.ts';
import { tempDir } from '../store/helpers.ts';
import { HOUR, refused, rig } from './plugin-rig.ts';

const AN_HOUR = 60;
const FULL = refused('rate_limited', /What still goes/);
const GAVE_ALL = refused('rate_limited', /gave the agents work 100 times/);

type Rig = ReturnType<typeof rig>;
type Answer = TaskView & { deleted?: true };
const temp = tempDir('wf-plugin-kept-');
after(() => temp.cleanup());
let files = 0;

function on(t: TestContext, file: string): Rig & { file: string } {
  const db = new Db(file);
  const f = rig(t, 'Weather', db);
  t.after(() => db.close());
  return { ...f, file };
}
const first = (t: TestContext) => on(t, path.join(temp.dir, `kept-${++files}.db`));
/** Autark started again: nothing of the first one's memory, all of its database. */
function again(t: TestContext, f: Rig & { file: string }): Rig & { file: string } {
  const next = on(t, f.file);
  next.clock.advance(f.clock.now() - next.clock.now());
  return next;
}

const make = (client: TestClient, more: Record<string, unknown> = {}): Promise<Answer> =>
  client.call('tasks.create', { title: 'Look at the drains', ...more }) as Promise<Answer>;
const say = (client: TestClient, conversationId: string) => client.call('messages.send', { conversationId, body: 'Rain at noon' });
const count = (f: Rig): number => f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')!.n;
function wakesOf(f: Rig): string[] {
  const woken: string[] = [];
  f.services.wakes.onChange(({ agentId, dueAt }) => { if (dueAt !== undefined) woken.push(agentId); });
  return woken;
}
/** One wake in each of many chats, so no limit of one chat is touched. */
async function fill(f: Rig, times = AN_HOUR): Promise<void> {
  for (let n = 0; n < times; n++) await say(f.weather, f.chats.create({ title: `Room ${n}`, agentIds: ['ag_ava'], createdBy: 'human' }).id);
}

// ---------- the counts

test('a full hour is still full after a restart: no call wakes an agent, a line stands and wakes nobody, and time lifts it', async (t) => {
  const f = first(t);
  await fill(f);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  const g = again(t, f);
  const woken = wakesOf(g);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL);
  await fill(g, 3);
  assert.deepEqual(woken, []);
  await make(g.weather); // for the person: always goes
  await make(g.garden, { to: 'ag_ava' }); // another plugin's account is its own
  g.clock.advance(HOUR + 1);
  await make(g.weather, { to: 'ag_ava' });
});

test('a half-used hour goes on where it was, over two restarts', async (t) => {
  let f = first(t);
  await fill(f, 25);
  f = again(t, f);
  await fill(f, 25);
  f = again(t, f);
  const woken = wakesOf(f);
  await fill(f, 20);
  assert.equal(woken.length, 10);
});

test('a rest ends at half the count, and a restart in it does not end it sooner', async (t) => {
  const f = first(t);
  await fill(f, 25);
  f.clock.advance(HOUR / 2);
  await fill(f, 35);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  f.clock.advance(HOUR / 2 + 1);
  const g = again(t, f);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL, '35 of them are not an hour old');
  g.clock.advance(HOUR / 2);
  await make(g.weather, { to: 'ag_ava' });
});

test('200 a day holds over a restart, and lifts by itself', async (t) => {
  const f = first(t);
  const rooms = Array.from({ length: 6 }, (_, n) => f.chats.create({ title: `Room ${n}`, agentIds: ['ag_ava'], createdBy: 'human' }).id);
  for (let n = 0; n < 200; n++) { f.clock.advance(3 * 60_000); await say(f.weather, rooms[n % rooms.length]!); }
  const g = again(t, f);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL);
  g.clock.advance(25 * HOUR);
  await make(g.weather, { to: 'ag_ava' });
});

test('100 times a day it gives agents work, a restart between them or not', async (t) => {
  let f = first(t);
  for (let n = 0; n < 100; n++) {
    f.clock.advance(3 * 60_000);
    await make(f.weather, { to: 'ag_ava' });
    if (n === 49) f = again(t, f);
  }
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), GAVE_ALL);
  const g = again(t, f);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), GAVE_ALL);
  g.clock.advance(24 * HOUR);
  await make(g.weather, { to: 'ag_ava' });
});

test('after a restart the person\'s line still takes the wakes of its chat out, and that lasts too', async (t) => {
  const f = first(t);
  const work = await make(f.weather, { to: 'ag_ava' }); // its chat is its own, known only once it is made
  await fill(f, AN_HOUR - 1);
  const g = again(t, f);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL);
  for (const { id } of g.db.all<{ id: string }>("SELECT id FROM conversations WHERE title LIKE 'Room %' LIMIT 40")) await say(g.window, id);
  await say(g.window, threadOf(g.services, work.id).id);
  const h = again(t, g);
  const woken = wakesOf(h);
  await fill(h, 60);
  assert.equal(woken.length, 41);
});

test('a write that failed is not counted after a restart either', async (t) => {
  const f = first(t);
  await fill(f, AN_HOUR - 1);
  await assert.rejects(make(f.weather, { to: 'ag_nobody' }));
  const g = again(t, f);
  await make(g.weather, { to: 'ag_ava' });
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL);
});

test('what is older than a day falls out of the database, and a clock that ran ahead locks no plugin for longer than that', async (t) => {
  const f = first(t);
  const size = () => f.db.get<{ n: number }>("SELECT TOTAL(LENGTH(value)) AS n FROM kv WHERE ns = 'plugin.account'")!.n;
  await say(f.weather, f.chat.id);
  const one = size();
  assert.ok(one > 0);
  await fill(f, 40);
  assert.ok(size() > one * 10);
  f.clock.advance(25 * HOUR);
  await say(f.weather, f.chat.id);
  assert.ok(size() <= one + 10, 'only the newest is left');
  f.clock.advance(400 * 24 * HOUR);
  await fill(f);
  f.clock.advance(-400 * 24 * HOUR);
  const g = again(t, f);
  await assert.rejects(make(g.weather, { to: 'ag_ava' }), FULL);
  g.clock.advance(25 * HOUR);
  await make(g.weather, { to: 'ag_ava' });
});

// ---------- a to-do a person deleted

test('a to-do the person deleted is not made again by the same client id: the call answers, and says so', async (t) => {
  const f = first(t);
  const todo = await make(f.weather, { clientId: 'drains', notes: 'By the shed' });
  assert.equal(todo.deleted, undefined);
  await f.window.call('tasks.delete', { id: todo.id });
  const before = count(f);
  const events: unknown[] = [];
  f.bus.on('task.upserted', (task) => { events.push(task); });
  for (let round = 0; round < 3; round++) { // the simplest plugin: a timer with no catch
    const answer = await make(f.weather, { clientId: 'drains' });
    assert.equal(answer.deleted, true);
    assert.equal(answer.id, todo.id);
    assert.equal(answer.status, 'dropped');
    assert.deepEqual(answer.steps, []);
  }
  assert.equal(count(f), before);
  assert.deepEqual(events, []);
  const g = again(t, f);
  const rows = count(g);
  assert.equal((await make(g.weather, { clientId: 'drains' })).deleted, true, 'also after a restart');
  assert.equal(count(g), rows);
  assert.equal((await make(g.weather, { clientId: 'gutters' })).deleted, undefined, 'another word is another to-do');
  assert.equal((await make(g.garden, { clientId: 'drains' })).deleted, undefined, 'another plugin\'s word is its own');
});

test('deleted work for an agent is neither made nor counted again, and wakes nobody', async (t) => {
  const f = first(t);
  const work = await make(f.weather, { to: 'ag_ava', clientId: 'drains' });
  await f.window.call('tasks.delete', { id: work.id });
  const woken = wakesOf(f);
  for (let n = 0; n < 120; n++) assert.equal((await make(f.weather, { to: 'ag_ava', clientId: 'drains' })).deleted, true);
  assert.deepEqual(woken, []);
  await fill(f);
  assert.equal(woken.length, AN_HOUR - 1, 'only the one that was made has counted');
  assert.equal((await make(f.weather, { to: 'ag_ava', clientId: 'drains' })).deleted, true, 'also while the account is full');
});

test('the to-dos that went with a deleted quest stay deleted, also when the plugin builds the whole quest again', async (t) => {
  const f = first(t);
  const build = async () => {
    const quest = await make(f.weather, { kind: 'quest', clientId: 'spring' });
    return [quest, await make(f.weather, { parentId: quest.id, clientId: 'spring-1' }), await make(f.weather, { parentId: quest.id, clientId: 'spring-2', to: 'ag_ava' })];
  };
  const made = await build();
  await f.window.call('tasks.delete', { id: made[0]!.id });
  const before = count(f);
  const answers = await build();
  assert.deepEqual(answers.map(({ id, deleted }) => ({ id, deleted })), made.map(({ id }) => ({ id, deleted: true })));
  for (const more of [{ clientId: 'spring-3' }, {}]) assert.equal((await make(f.weather, { parentId: made[0]!.id, ...more })).deleted, true, 'nor does a new one go into it');
  assert.equal(count(f), before);
  await assert.rejects(make(f.garden, { parentId: made[0]!.id }), refused('forbidden', /quest it made itself/), 'another plugin hears nothing of it');
});

test('a finished to-do is still given back as it is, and only the key of a deleted one stays, none of its words', async (t) => {
  const f = first(t);
  const done = await make(f.weather, { clientId: 'done' });
  f.tasks.finish(done.id, { status: 'done', summary: 'Done' }, 'human');
  const back = await make(f.weather, { clientId: 'done' });
  assert.deepEqual([back.id, back.status, back.deleted], [done.id, 'done', undefined]);
  const todo = await make(f.weather, { clientId: 'drains', title: 'Zebra crossing', notes: 'Quokka' });
  f.tasks.update(todo.id, { notes: 'Axolotl' }, 'human');
  await f.window.call('tasks.delete', { id: todo.id });
  const kept = JSON.stringify(f.db.all("SELECT * FROM kv WHERE ns LIKE 'plugin.%'"));
  assert.match(kept, /drains/);
  assert.doesNotMatch(kept, /Zebra|Quokka|Axolotl/);
});

test('deleted on another PC of the person, it stays deleted on the PC whose plugin made it', async () => {
  const net = new Net();
  const [a, b] = [makePc(net, 'dev_a'), makePc(net, 'dev_b')];
  link(a, b);
  const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };
  const weather = { id: 'weather', title: 'Weather', author: pluginAuthor('weather', 'Weather') };
  const create = async (pc: Pc): Promise<Answer> =>
    await createAsPlugin({ services: pc.h.services } as never, weather as never, { title: 'Look at the drains', clientId: 'drains' }) as Answer;
  const todo = await create(a);
  await settled();
  assert.equal(b.h.tasks.get(todo.id)?.title, 'Look at the drains', 'it reached the other PC');
  b.h.clock.advance(60_000);
  b.h.tasks.remove(todo.id, 'human');
  await settled();
  assert.equal(a.h.tasks.get(todo.id), undefined);
  const answer = await create(a);
  assert.deepEqual([answer.id, answer.deleted], [todo.id, true]);
});
