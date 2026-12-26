// One account per plugin for every agent that wakes because of it (chat/plugin-account.ts), over all its chats and tasks: 60 an
// hour and 200 a day. Beyond it a line stands and wakes nobody, and a task write that would wake an agent is refused before
// anything is written. What wakes no agent is never counted and never refused.
// Owns: these rules over the real server and services. Never: the limits of one chat (plugin-lines.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personalAssistant } from '../../../src/runtime/day/assistant.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { HOUR, plugin, refused, rig } from './plugin-rig.ts';

const AN_HOUR = 60;
const A_DAY = 200;
const FULL = refused('rate_limited', /What still goes/);

type Rig = ReturnType<typeof rig>;
const make = (client: TestClient, more: Record<string, unknown> = {}): Promise<TaskView> => client.call('tasks.create', { title: 'Look at the drains', ...more });
const finish = (client: TestClient, id: string, status = 'done'): Promise<TaskView> => client.call('tasks.finish', { id, status });
const say = (client: TestClient, conversationId: string, more: Record<string, unknown> = {}): Promise<Message> => client.call('messages.send', { conversationId, body: 'Rain at noon', ...more });

/** Every wake of an agent from now on, in order. */
function wakesOf(f: Rig): string[] {
  const woken: string[] = [];
  f.services.wakes.onChange(({ agentId, dueAt }) => { if (dueAt !== undefined) woken.push(agentId); });
  return woken;
}

/** Whether `call` went through; anything but the limit is a failure of the test. */
const went = (call: Promise<unknown>): Promise<boolean> => call.then(() => true, (error) => { FULL(error); return false; });

/** The plugin's account is full afterwards: one wake in each of many chats, so no limit of one chat is touched. */
async function fill(f: Rig, client = f.weather, times = AN_HOUR): Promise<void> {
  for (let n = 0; n < times; n++) {
    const chat = f.chats.create({ title: `Room ${n}`, agentIds: ['ag_ava'], createdBy: 'human' });
    await say(client, chat.id);
  }
}

test('ending to-dos in an agent\'s quest comes to rest at the limit, and nothing of a refused end is written', async (t) => {
  const f = rig(t);
  const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' });
  const woken = wakesOf(f);
  let refusals = 0;
  let last = '';
  for (let n = 0; n < 150; n++) {
    const todo = await make(f.weather, { parentId: quest.id }); // for the person: always goes
    if (!await went(finish(f.weather, todo.id))) { refusals++; last = todo.id; }
  }
  assert.equal(woken.length, AN_HOUR - 1, 'the quest itself was the first');
  assert.equal(refusals, 150 - AN_HOUR + 1);
  const before = f.tasks.get(last);
  const events: unknown[] = [];
  f.bus.on('task.upserted', (task) => { events.push(task); });
  await assert.rejects(finish(f.weather, last), FULL);
  assert.deepEqual(f.tasks.get(last), before);
  assert.deepEqual(events, []);
  assert.equal(before?.status, 'open');
  f.clock.advance(HOUR + 1);
  await finish(f.weather, last);
  assert.ok(events.length > 0, 'an end that goes through is heard');
});

test('one line in each of many chats comes to rest at the limit: the lines stand, each chat says it once, and time lifts it', async (t) => {
  const f = rig(t);
  f.org.add(agent('ag_boss', 'Boss', { role: 'Manager', template: 'manager', mode: 'manager', managerId: 'human' } as never));
  assert.ok(personalAssistant({ org: f.org } as never, 'human'), 'the chats have an agent that hears');
  const woken = wakesOf(f);
  const todos: TaskView[] = [];
  for (let n = 0; n < 80; n++) {
    const todo = await make(f.weather);
    todos.push(todo);
    assert.equal((await say(f.weather, todo.id)).conversationId, todo.id);
  }
  assert.equal(woken.length, AN_HOUR);
  const notes = (id: string) => f.chats.messages(id, { limit: 100 }).filter((line) => line.kind === 'status' && /paused: /.test(line.meta.status!.text)).map((line) => line.meta.status!.text);
  const quiet = todos.at(-1)!.id;
  for (let n = 0; n < 3; n++) await say(f.weather, quiet);
  assert.deepEqual(notes(quiet), ['Agent replies to Weather (plugin) paused: its lines and tasks woke agents 60 times in an hour, the most they can over all chats']);
  assert.deepEqual(notes(todos[0]!.id), []);
  assert.equal(woken.length, AN_HOUR);
  f.clock.advance(HOUR + 1);
  await say(f.weather, quiet);
  assert.equal(woken.length, AN_HOUR + 1);
  await fill(f);
  await say(f.weather, quiet);
  assert.equal(notes(quiet).length, 2, 'a new rest is said anew');
});

test('it goes on once half of the limit is left, not wake by wake', async (t) => {
  const f = rig(t);
  await fill(f, f.weather, 25);
  f.clock.advance(HOUR / 2);
  await fill(f, f.weather, 35);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  f.clock.advance(HOUR / 2 + 1);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL, '35 of them are not an hour old');
  f.clock.advance(HOUR / 2);
  await make(f.weather, { to: 'ag_ava' });
});

test('many lines in a few task chats: the account ends them, not only the limit of each chat', async (t) => {
  const f = rig(t);
  const works: TaskView[] = [];
  for (let n = 0; n < 5; n++) works.push(await make(f.weather, { to: 'ag_ava' }));
  const woken = wakesOf(f);
  for (let n = 0; n < 35; n++) for (const work of works) await say(f.weather, work.id);
  assert.equal(woken.length, AN_HOUR - works.length);
});

test('200 a day in all, however slowly; it lifts by itself', async (t) => {
  const f = rig(t);
  const woken = wakesOf(f);
  const chats = Array.from({ length: 6 }, (_, n) => f.chats.create({ title: `Room ${n}`, agentIds: ['ag_ava'], createdBy: 'human' }).id);
  for (let n = 0; n < 240; n++) { f.clock.advance(3 * 60_000); await say(f.weather, chats[n % chats.length]!); }
  assert.equal(woken.length, A_DAY);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  f.clock.advance(25 * HOUR);
  await make(f.weather, { to: 'ag_ava' });
  assert.equal(woken.length, A_DAY + 1);
});

test('the person\'s line in a chat takes that chat\'s wakes out of the account, and no other\'s', async (t) => {
  const f = rig(t);
  for (let n = 0; n < 20; n++) await say(f.weather, f.chat.id);
  await fill(f, f.weather, AN_HOUR - 20);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  await say(f.window, f.chat.id);
  const woken = wakesOf(f);
  await fill(f, f.weather, 30);
  assert.equal(woken.length, 20);
});

test('a person who talks through a plugin all the time never sees it run dry', async (t) => {
  const f = rig(t);
  const woken = wakesOf(f);
  for (let n = 0; n < 100; n++) { await say(f.window, f.chat.id); await say(f.weather, f.chat.id); }
  assert.equal(woken.filter((id) => id === 'ag_ava').length >= 200, true);
  await make(f.weather, { to: 'ag_ava' });
});

test('the wakes of a task\'s own work leave the account with the person\'s line in its chat', async (t) => {
  const f = rig(t);
  const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' });
  for (let n = 1; n < AN_HOUR; n++) await finish(f.weather, (await make(f.weather, { parentId: quest.id })).id);
  const open = await make(f.weather, { parentId: quest.id });
  await assert.rejects(finish(f.weather, open.id), FULL);
  await f.window.call('chats.thread', { taskId: quest.id });
  await say(f.window, quest.id);
  assert.equal((await finish(f.weather, open.id)).status, 'done');
  for (let n = 2; n < AN_HOUR; n++) await finish(f.weather, (await make(f.weather, { parentId: quest.id })).id); // all of them left, not only the rest
});

test('each plugin has an account of its own, by its id: a new title or a new process is no new account', async (t) => {
  const f = rig(t);
  await fill(f);
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  await make(f.garden, { to: 'ag_ava' });
  const plugins = f.services.plugins as unknown as { list: () => Promise<Array<{ id: string; title: string }>> };
  (await plugins.list())[0]!.title = 'Quite Another';
  const again = new TestClient(f.server, plugin('weather'));
  const todo = await make(again);
  assert.equal(todo.createdBy, 'ext:plugin:weather:Quite Another');
  await assert.rejects(make(again, { to: 'ag_ava' }), FULL);
});

test('ending the person\'s own to-dos is never counted and never refused, also while the account is full', async (t) => {
  const f = rig(t);
  const woken = wakesOf(f);
  for (let n = 0; n < 300; n++) await finish(f.weather, (await make(f.weather)).id, n % 2 ? 'done' : 'dropped');
  assert.deepEqual(woken, []);
  await fill(f);
  assert.equal(woken.length, AN_HOUR, 'nothing was used up');
  const quest = await make(f.weather, { kind: 'quest' });
  const inside = await make(f.weather, { parentId: quest.id });
  await f.weather.call('tasks.update', { id: inside.id, patch: { notes: 'Before two.', at: f.clock.now() + HOUR } });
  await f.weather.call('tasks.give', { id: inside.id, to: 'human' });
  await finish(f.weather, inside.id);
  await finish(f.weather, quest.id);
});

test('a refused task leaves no row and uses nothing up, and neither does a write that fails', async (t) => {
  const f = rig(t);
  const count = () => f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')!.n;
  for (let n = 0; n < 70; n++) {
    await assert.rejects(make(f.weather, { to: 'ag_nobody' }));
    const own = n === 0 ? await make(f.weather, { to: 'ag_ava', clientId: 'mine' }) : f.tasks.list({ includeSteps: true }).find((task) => task.createdBy.startsWith('ext:plugin:weather'))!;
    await assert.rejects(f.weather.call('tasks.update', { id: own.id, patch: { notes: 'x' }, rev: 999 }));
    await assert.rejects(f.weather.call('tasks.give', { id: own.id, to: 'ag_nobody' }));
  }
  const woken = wakesOf(f);
  await fill(f, f.weather, AN_HOUR);
  assert.equal(woken.length, AN_HOUR - 1, 'only the one task that stands was counted');
  const before = count();
  await assert.rejects(make(f.weather, { to: 'ag_ava' }), FULL);
  await assert.rejects(make(f.weather, { to: 'team' }), FULL);
  assert.equal(count(), before);
  f.clock.advance(HOUR + 1);
  await make(f.weather, { to: 'ag_ava' });
});

test('the same client id again is the same task: it wakes nobody, so it is not counted', async (t) => {
  const f = rig(t);
  const first = await make(f.weather, { to: 'ag_ava', clientId: 'drains' });
  for (let n = 0; n < 150; n++) assert.equal((await make(f.weather, { to: 'ag_ava', clientId: 'drains' })).id, first.id);
  await fill(f, f.weather, AN_HOUR - 1);
  assert.equal((await make(f.weather, { to: 'ag_ava', clientId: 'drains' })).id, first.id, 'also while the account is full');
  await assert.rejects(make(f.weather, { to: 'ag_ava', clientId: 'gutters' }), FULL);
});

test('many calls at once count as many calls in a row', async (t) => {
  const f = rig(t);
  const woken = wakesOf(f);
  await fill(f, f.weather, AN_HOUR - 5);
  const done = await Promise.all(Array.from({ length: 12 }, () => went(make(f.weather, { to: 'ag_ava' }))));
  assert.equal(done.filter(Boolean).length, 5);
  assert.equal(woken.length, AN_HOUR);
});

test('work the team router places counts at once, and a person\'s line in its chat takes it out', async (t) => {
  const f = rig(t);
  const works: TaskView[] = [];
  for (let n = 0; n < AN_HOUR; n++) works.push(await make(f.weather, { to: 'team' }));
  await assert.rejects(make(f.weather, { to: 'team' }), FULL);
  await f.window.call('chats.thread', { taskId: works[0]!.id });
  await say(f.window, works[0]!.id);
  await make(f.weather, { to: 'team' });
  await assert.rejects(make(f.weather, { to: 'team' }), FULL);
});

test('a line that wakes three agents is three wakes', async (t) => {
  const f = rig(t);
  const ids = ['ag_ava', 'ag_tom', 'ag_eve'];
  for (const id of ids.slice(1)) f.org.add(agent(id, id));
  const chat = f.chats.create({ title: 'All of them', agentIds: ids, createdBy: 'human' });
  const woken = wakesOf(f);
  for (let n = 0; n < 25; n++) await say(f.weather, chat.id, { mentions: ids });
  assert.equal(woken.length, AN_HOUR);
});

test('a line that wakes nobody uses nothing up, in its chat neither', async (t) => {
  const f = rig(t);
  const woken = wakesOf(f);
  for (let n = 0; n < 120; n++) await say(f.weather, f.chat.id, { silent: true });
  for (let n = 0; n < 120; n++) await say(f.weather, f.chat.id, { mentions: ['human'] }); // to the person alone
  assert.deepEqual(woken, []);
  await say(f.weather, f.chat.id);
  assert.deepEqual(woken, ['ag_ava']);
});

// ---------- no way past it: whatever wakes an agent with room in the account is refused without

/** A task write of the plugin in a world of its own. `wakes`: it wakes an agent at once. `held`: it does not, and is refused at the limit all the same. */
interface Shape { name: string; wakes: boolean; held?: boolean; set: (f: Rig) => Promise<() => Promise<unknown>> }

const agents = (f: Rig, more: Record<string, unknown>) => f.tasks.create({ title: 'Count them', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava', ...more } as never);
const SHAPES: Shape[] = [
  { name: 'a task for an agent', wakes: true, set: async (f) => () => make(f.weather, { to: 'ag_ava' }) },
  { name: 'a task for the person', wakes: false, set: async (f) => () => make(f.weather) },
  { name: 'a to-do for the person in an agent\'s quest', wakes: false, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); return () => make(f.weather, { parentId: quest.id }); } },
  { name: 'a to-do for the person under an agent\'s to-do', wakes: false, set: async (f) => { const top = await make(f.weather, { to: 'ag_ava' }); return () => make(f.weather, { parentId: top.id }); } },
  { name: 'a give to an agent', wakes: true, set: async (f) => { const own = await make(f.weather); return () => f.weather.call('tasks.give', { id: own.id, to: 'ag_ava' }); } },
  { name: 'a give to the person', wakes: false, set: async (f) => { const own = await make(f.weather, { to: 'ag_ava' }); return () => f.weather.call('tasks.give', { id: own.id, to: 'human' }); } },
  { name: 'an agent\'s task that waits no more', wakes: true, set: async (f) => { const own = await make(f.weather, { to: 'ag_ava', dependsOn: [f.todo.id] }); return () => f.weather.call('tasks.update', { id: own.id, patch: { dependsOn: null } }); } },
  { name: 'the person\'s to-do that waits no more', wakes: false, set: async (f) => { const own = await make(f.weather, { dependsOn: [f.work.id] }); return () => f.weather.call('tasks.update', { id: own.id, patch: { dependsOn: null } }); } },
  { name: 'the person\'s to-do moved into an agent\'s quest', wakes: false, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather); return () => f.weather.call('tasks.update', { id: own.id, patch: { parentId: quest.id } }); } },
  { name: 'the person\'s to-do moved out of an agent\'s quest', wakes: false, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather, { parentId: quest.id }); return () => f.weather.call('tasks.update', { id: own.id, patch: { parentId: null } }); } },
  { name: 'the end of a to-do in the person\'s quest', wakes: false, set: async (f) => { const quest = await make(f.weather, { kind: 'quest' }); const own = await make(f.weather, { parentId: quest.id }); return () => finish(f.weather, own.id); } },
  { name: 'the end of a to-do in an agent\'s quest', wakes: true, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather, { parentId: quest.id }); return () => finish(f.weather, own.id); } },
  { name: 'a dropped to-do in an agent\'s quest', wakes: true, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather, { parentId: quest.id }); return () => finish(f.weather, own.id, 'dropped'); } },
  { name: 'the end of a to-do an agent\'s task waits on', wakes: true, set: async (f) => { const own = await make(f.weather); agents(f, { dependsOn: [own.id] }); return () => finish(f.weather, own.id); } },
  { name: 'the end of a to-do the person\'s to-do waits on', wakes: false, set: async (f) => { const own = await make(f.weather); await make(f.weather, { dependsOn: [own.id] }); return () => finish(f.weather, own.id); } },
  { name: 'the end of a quest with a to-do an agent\'s task waits on', wakes: true, set: async (f) => { const quest = await make(f.weather, { kind: 'quest' }); const own = await make(f.weather, { parentId: quest.id }); agents(f, { dependsOn: [own.id] }); return () => finish(f.weather, quest.id); } },
  { name: 'the end of a task an agent handed on', wakes: true, set: async (f) => { f.org.add(agent('ag_tom', 'Tom')); const own = await make(f.weather, { to: 'ag_ava' }); await f.tasks.give(own.id, 'ag_tom', 'ag_ava'); return () => finish(f.weather, own.id); } },
  { name: 'the end of a task an agent handed to the person', wakes: true, set: async (f) => { const own = await make(f.weather, { to: 'ag_ava' }); await f.tasks.give(own.id, 'human', 'ag_ava'); return () => finish(f.weather, own.id); } },
  { name: 'the end of an agent\'s own task', wakes: false, set: async (f) => { const own = await make(f.weather, { to: 'ag_ava' }); return () => finish(f.weather, own.id); } },
  { name: 'a round of the person\'s repeating to-do', wakes: false, set: async (f) => { const own = await make(f.weather, { at: f.clock.now() + HOUR }); f.tasks.update(own.id, { repeat: 'daily' }, 'ag_ava'); return () => finish(f.weather, own.id); } },
  { name: 'a round of a repeating to-do in an agent\'s quest', wakes: false, held: true, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather, { parentId: quest.id, at: f.clock.now() + HOUR }); f.tasks.update(own.id, { repeat: 'daily' }, 'ag_ava'); return () => finish(f.weather, own.id); } },
  { name: 'the end of a to-do in a quest Autark paused', wakes: false, set: async (f) => { const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' }); const own = await make(f.weather, { parentId: quest.id }); f.tasks.pause(quest.id, SYSTEM_ID, 'it is past the limit per task'); return () => finish(f.weather, own.id); } },
];

for (const shape of SHAPES) {
  test(`${shape.name}: ${shape.wakes ? 'wakes an agent, and is refused when the account is full' : 'wakes no agent'}`, async (t) => {
    const roomy = rig(t);
    const act = await shape.set(roomy);
    const woken = wakesOf(roomy);
    await act();
    assert.equal(woken.length > 0, shape.wakes, `woke ${woken.join(', ') || 'nobody'}`);

    const full = rig(t);
    const late = await shape.set(full);
    for (const start = wakesOf(full); start.length < AN_HOUR;) { // up to the brim, whatever the setting up used
      const seen = start.length;
      await fill(full, full.weather, 1);
      if (start.length === seen) break;
    }
    const wakes = wakesOf(full);
    const through = await went(late());
    assert.equal(through, !shape.wakes && !shape.held);
    assert.deepEqual(wakes, [], 'nobody wakes beyond the limit');
  });
}
