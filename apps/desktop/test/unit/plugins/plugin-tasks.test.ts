// A task a plugin made is the plugin's until a person lays a hand on it, and theirs for good from then on (rpc/plugin-writes.ts,
// tasks/changes.ts takeInHand): whatever the person gave, paused, wrote, timed or put into its quest, the plugin does not undo.
// The person and the agents may do all they could. What the plugin writes on one line stays one line.
// Owns: these rules over the real server and services. Never: which methods a plugin reaches (plugin-writes.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TABLE, readRow } from '../../../src/runtime/devices/sync/tables.ts';
import { SYSTEM_ID } from '../../../src/shared/ids.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { isPaused, type Task, type TaskView } from '../../../src/shared/model/tasks.ts';
import { agent } from '../chat/harness.ts';
import type { TestClient } from '../rpc/s1-helpers.ts';
import { HOUR, refused, rig } from './plugin-rig.ts';

const ME = 'ext:plugin:weather:Weather';
const THEIRS = refused('forbidden', /theirs now\. The plugin can still write into its chat/);

/** Everything a plugin could do to one of its tasks is refused, and the task stays as it is. */
async function stays(f: ReturnType<typeof rig>, id: string): Promise<void> {
  const before = f.tasks.get(id);
  for (const [method, params] of [
    ['tasks.update', { id, patch: { title: 'Pay the plumber', notes: 'x', at: null } }], ['tasks.give', { id, to: 'ag_ava' }], ['tasks.give', { id, to: 'human' }],
    ['tasks.finish', { id, status: 'done' }], ['tasks.finish', { id, status: 'dropped' }], ['tasks.create', { title: 'One more', parentId: id }],
  ] as const) await assert.rejects(f.weather.call(method, params), THEIRS, `${method} ${JSON.stringify(params)}`);
  assert.deepEqual(f.tasks.get(id), before);
}

const make = (client: TestClient, more: Record<string, unknown> = {}): Promise<TaskView> => client.call('tasks.create', { title: 'Bring in the chairs', ...more });

test('a quest of the plugin does not close over what is not its own', async (t) => {
  const f = rig(t);
  const quest = await make(f.weather, { kind: 'quest' });
  const own = await make(f.weather, { parentId: quest.id });
  const close = (status: string) => f.weather.call<TaskView>('tasks.finish', { id: quest.id, status });
  const others = [
    await make(f.window, { parentId: quest.id }),
    f.tasks.create({ title: 'Count them', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava', parentId: quest.id }),
    f.tasks.create({ title: 'Water them', assigneeKind: 'human', createdBy: 'ext:plugin:garden:Garden', parentId: quest.id }),
  ];
  for (const other of others) {
    for (const status of ['done', 'dropped']) await assert.rejects(close(status), refused('forbidden', /not the plugin's, and closing the quest would end it too/), `${other.createdBy} ${status}`);
    assert.deepEqual([f.tasks.get(other.id)?.status, f.tasks.get(quest.id)?.status], ['open', 'open']);
    f.tasks.finish(other.id, { status: 'done', summary: 'Done' }, other.createdBy);
  }
  await f.window.call('tasks.update', { id: own.id, patch: { notes: 'The blue ones.' } });
  await assert.rejects(close('done'), refused('forbidden', /not the plugin's/), 'its own to-do that a person changed');
  await f.window.call('tasks.finish', { id: own.id, status: 'done' });
  const last = await make(f.weather, { parentId: quest.id });
  assert.equal((await close('done')).status, 'done');
  assert.equal(f.tasks.get(last.id)?.status, 'dropped', 'its own open to-do ends with it');
});

test('a pause of the person holds: the plugin gives the work to nobody, also not once it goes on', async (t) => {
  const f = rig(t);
  f.org.add(agent('ag_tom', 'Tom'));
  const task = await make(f.weather, { to: 'ag_ava' });
  f.tasks.pause(task.id, 'human');
  const wakes = f.wakeRows().length;
  await stays(f, task.id);
  await assert.rejects(f.weather.call('tasks.give', { id: task.id, to: 'ag_tom' }), THEIRS);
  assert.ok(isPaused(f.tasks.get(task.id)!));
  assert.equal(f.wakeRows().length, wakes, 'nobody wakes');
  f.tasks.resume(task.id, 'human');
  await stays(f, task.id);
});

test('a pause of Autark ends by a person only: the plugin may close the task, not give it again', async (t) => {
  const f = rig(t);
  const task = await make(f.weather, { to: 'ag_ava' });
  f.tasks.pause(task.id, SYSTEM_ID, 'it is past the limit per task');
  await assert.rejects(f.weather.call('tasks.give', { id: task.id, to: 'ag_ava' }), refused('forbidden', /only a person lets it go on/));
  assert.ok(isPaused(f.tasks.get(task.id)!));
  assert.equal((await f.weather.call<TaskView>('tasks.finish', { id: task.id, status: 'dropped' })).status, 'dropped');
  const other = await make(f.weather, { to: 'ag_ava' });
  f.tasks.pause(other.id, SYSTEM_ID, 'it is past the limit per task');
  f.tasks.resume(other.id, 'human');
  await stays(f, other.id);
});

test('a task the person gave to an agent stays theirs when that agent gives it on', async (t) => {
  const f = rig(t);
  f.org.add(agent('ag_tom', 'Tom'));
  const task = await make(f.weather);
  await f.window.call('tasks.give', { id: task.id, to: 'ag_ava' });
  await stays(f, task.id);
  await f.tasks.give(task.id, 'ag_tom', 'ag_ava');
  await stays(f, task.id);
});

test('what the person wrote on it stays: title, notes, when it is done, priority, one by one', async (t) => {
  const f = rig(t);
  for (const patch of [{ title: 'Bring in the blue chairs' }, { notes: 'The blue ones.' }, { doneWhen: 'They are dry' }, { priority: 1 }, { at: f.clock.now() + HOUR }, { minutes: 20 }]) {
    const task = await make(f.weather, { to: 'ag_ava', notes: 'Before two.' });
    await f.window.call('tasks.update', { id: task.id, patch });
    await stays(f, task.id);
  }
});

test('a rhythm the person set does not move by the plugin\'s end', async (t) => {
  const f = rig(t);
  const task = await make(f.weather);
  f.tasks.update(task.id, { at: f.clock.now() + HOUR, repeat: 'weekly' }, 'human');
  await stays(f, task.id);
});

test('a round the person ticked off is a hand on it too, though the task goes on', async (t) => {
  const f = rig(t);
  const task = await make(f.weather, { at: f.clock.now() + HOUR });
  f.tasks.update(task.id, { repeat: 'weekly' }, 'ag_ava');
  assert.equal(f.tasks.get(task.id)?.ledger.theirs, undefined);
  assert.equal((await f.window.call<TaskView>('tasks.finish', { id: task.id, status: 'done' })).status, 'open');
  await stays(f, task.id);
});

test('a task the person ticked off is theirs; one that ended otherwise is closed', async (t) => {
  const f = rig(t);
  const theirs = await make(f.weather);
  await f.window.call('tasks.finish', { id: theirs.id, status: 'done' });
  await stays(f, theirs.id);
  const own = await make(f.weather);
  await f.weather.call('tasks.finish', { id: own.id, status: 'done' });
  await assert.rejects(f.weather.call('tasks.update', { id: own.id, patch: { notes: 'x' } }), refused('conflict', /only a person opens it again/));
});

test('no work goes into a quest the person took in hand, by its name or by a to-do in it', async (t) => {
  const f = rig(t);
  const quest = await make(f.weather, { kind: 'quest' });
  const inside = await make(f.weather, { parentId: quest.id });
  const loose = await make(f.weather);
  await f.window.call('tasks.update', { id: quest.id, patch: { title: 'My garden party' } });
  for (const parentId of [quest.id, inside.id]) {
    await assert.rejects(make(f.weather, { to: 'ag_ava', parentId }), THEIRS);
    await assert.rejects(f.weather.call('tasks.update', { id: loose.id, patch: { parentId } }), THEIRS);
  }
  const foreign = f.tasks.create({ title: 'The harvest', kind: 'quest', assigneeKind: 'human', createdBy: 'human' });
  const moved = await make(f.weather);
  f.tasks.update(moved.id, { parentId: foreign.id }, 'ag_ava');
  await assert.rejects(make(f.weather, { parentId: moved.id }), refused('forbidden', /quest it made itself/), 'a to-do of its own that sits in somebody else\'s quest opens nothing');
});

test('a person\'s hand on a quest covers every to-do in it', async (t) => {
  const hands: Array<[string, (f: ReturnType<typeof rig>, id: string) => Promise<unknown>]> = [
    ['edited', (f, id) => f.window.call('tasks.update', { id, patch: { notes: 'Only the red ones.' } })],
    ['paused', async (f, id) => f.tasks.pause(id, 'human')],
    ['given', (f, id) => f.window.call('tasks.give', { id, to: 'ag_ava' })],
  ];
  for (const [how, hand] of hands) {
    const f = rig(t);
    const quest = await make(f.weather, { kind: 'quest' });
    const todo = await make(f.weather, { parentId: quest.id });
    const work = await make(f.weather, { parentId: quest.id, to: 'ag_ava' });
    const loose = await make(f.weather);
    await hand(f, quest.id);
    for (const { id } of [todo, work]) {
      const before = f.tasks.get(id);
      await assert.rejects(f.weather.call('tasks.update', { id, patch: { title: 'Another' } }), THEIRS, how);
      await assert.rejects(f.weather.call('tasks.update', { id, patch: { parentId: null } }), THEIRS, how);
      await assert.rejects(f.weather.call('tasks.give', { id, to: 'ag_ava' }), THEIRS, how);
      await assert.rejects(f.weather.call('tasks.finish', { id, status: 'dropped' }), THEIRS, how);
      assert.deepEqual(f.tasks.get(id), before);
    }
    await assert.rejects(f.weather.call('tasks.update', { id: loose.id, patch: { parentId: quest.id } }), THEIRS, how);
    assert.equal((await f.weather.call<Message>('messages.send', { conversationId: todo.id, body: 'It is dry now' })).conversationId, quest.id);
    assert.equal((await f.weather.call<TaskView>('tasks.finish', { id: loose.id, status: 'done' })).status, 'done');
  }
});

test('while Autark holds a quest, no work for an agent moves in it; a to-do for the person does', async (t) => {
  const f = rig(t);
  const HELD = refused('forbidden', /only a person lets it go on/);
  const quest = await make(f.weather, { kind: 'quest', to: 'ag_ava' });
  const work = await make(f.weather, { parentId: quest.id, to: 'ag_ava' });
  const todo = await make(f.weather, { parentId: quest.id });
  const loose = await make(f.weather, { to: 'ag_ava' });
  f.tasks.pause(quest.id, SYSTEM_ID, 'it is past the limit per task');
  const rows = () => f.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tasks')!.n;
  const before = rows();
  await assert.rejects(make(f.weather, { parentId: quest.id, to: 'ag_ava' }), HELD);
  await assert.rejects(make(f.weather, { parentId: quest.id, to: 'team' }), HELD);
  assert.equal(rows(), before);
  await assert.rejects(f.weather.call('tasks.update', { id: quest.id, patch: { notes: 'More' } }), HELD);
  await assert.rejects(f.weather.call('tasks.update', { id: work.id, patch: { notes: 'More' } }), HELD);
  await assert.rejects(f.weather.call('tasks.update', { id: work.id, patch: { parentId: null } }), HELD);
  await assert.rejects(f.weather.call('tasks.update', { id: loose.id, patch: { parentId: quest.id } }), HELD);
  await assert.rejects(f.weather.call('tasks.give', { id: todo.id, to: 'ag_ava' }), HELD);
  await f.weather.call('tasks.update', { id: todo.id, patch: { notes: 'Before noon' } });
  await make(f.weather, { parentId: quest.id });
  await f.weather.call('messages.send', { conversationId: quest.id, body: 'Rain again' });
  assert.equal((await f.weather.call<TaskView>('tasks.finish', { id: todo.id, status: 'done' })).status, 'done');
  assert.equal((await f.weather.call<TaskView>('tasks.finish', { id: work.id, status: 'dropped' })).status, 'dropped');
});

test('no hand on it: its place in the list, a look, a line in its chat, and what an agent changes', async (t) => {
  const f = rig(t);
  const task = await make(f.weather, { to: 'ag_ava' });
  await f.window.call('tasks.update', { id: task.id, patch: { sort: 5 } });
  await f.window.call('tasks.get', { id: task.id });
  await f.window.call('chats.thread', { taskId: task.id });
  await f.window.call('messages.send', { conversationId: task.id, body: 'How far is it?' });
  f.tasks.update(task.id, { notes: 'Six chairs.' }, 'ag_ava');
  assert.equal(f.tasks.get(task.id)?.ledger.theirs, undefined);
  assert.equal((await f.weather.call<TaskView>('tasks.update', { id: task.id, patch: { notes: 'Seven chairs.' } })).notes, 'Seven chairs.');
});

test('after the refusal the plugin still has a way: it writes into the task\'s chat', async (t) => {
  const f = rig(t);
  for (const to of ['ag_ava', 'human']) {
    const task = await make(f.weather, { to });
    await f.window.call('tasks.update', { id: task.id, patch: { priority: 1 } });
    const line = await f.weather.call<Message>('messages.send', { conversationId: task.id, body: 'Rain came early.' });
    assert.deepEqual([line.conversationId, line.authorId, line.authorKind], [task.id, ME, 'external'], to);
    assert.notEqual(f.services.chats.get(task.id)?.createdBy, 'human', 'the chat the line opened is not the person\'s doing');
  }
  const paused = await make(f.weather, { to: 'ag_ava' });
  f.tasks.pause(paused.id, 'human');
  await f.weather.call('messages.send', { conversationId: paused.id, body: 'Go on, please.' });
  assert.ok(isPaused(f.tasks.get(paused.id)!), 'its line lifts no pause');
});

test('a line to a to-do in a quest lands in the quest\'s chat and names the to-do; no line opens the chat of a task that is not its own', async (t) => {
  const f = rig(t);
  const quest = await make(f.weather, { kind: 'quest' });
  const own = await make(f.weather, { parentId: quest.id, to: 'ag_ava' });
  const line = await f.weather.call<Message>('messages.send', { conversationId: own.id, body: 'It rains.' });
  assert.deepEqual([line.conversationId, line.taskId, line.authorId], [quest.id, own.id, ME]);
  assert.equal(f.services.chats.get(own.id), undefined);
  for (const { id } of [f.work, f.todo]) {
    await assert.rejects(f.weather.call('messages.send', { conversationId: id, body: 'It rains.' }), refused('not_found', /Chat not found/));
    assert.equal(f.services.chats.get(id), undefined);
  }
});

test('the person and the agents may do all they could, on a plugin\'s task too', async (t) => {
  const f = rig(t);
  const task = await make(f.weather, { to: 'ag_ava' });
  for (const by of ['ag_ava', 'human', 'ag_ava', 'human']) {
    f.tasks.update(task.id, { notes: `By ${by}` }, by);
    await f.tasks.give(task.id, by === 'human' ? 'human' : 'ag_ava', by);
    f.tasks.pause(task.id, by);
    f.tasks.resume(task.id, by);
  }
  await f.window.call('tasks.update', { id: task.id, patch: { title: 'Mine' } });
  assert.equal((await f.window.call<TaskView>('tasks.finish', { id: task.id, status: 'done' })).status, 'done');
  assert.equal(f.tasks.get(f.work.id)?.ledger.theirs, undefined);
  f.tasks.update(f.work.id, { notes: 'x' }, 'human');
  assert.equal(f.tasks.get(f.work.id)?.ledger.theirs, undefined, 'only a plugin\'s task carries the mark');
});

test('the mark travels, and a copy from a PC that knows nothing of it does not take it away', async (t) => {
  const f = rig(t);
  const table = TABLE.get('tasks')!;
  const task = await make(f.weather);
  const row = (): Record<string, unknown> => structuredClone(readRow(f.services, table, task.id, 'here')!);
  const older = row();
  await f.window.call('tasks.update', { id: task.id, patch: { notes: 'The blue ones.' } });
  const marked = f.tasks.get(task.id)!.ledger.theirs;
  assert.ok(marked);
  assert.match(JSON.stringify(row()), /theirs/, 'it stands in the row that is sent');
  const write = (sent: Record<string, unknown>) => table.write!(sent as never, { s: f.services } as never, true);
  assert.equal(write({ ...older, title: 'From the other PC' }), 'kept', 'the mark goes back to that PC');
  assert.deepEqual([f.tasks.get(task.id)?.title, f.tasks.get(task.id)?.ledger.theirs], ['From the other PC', marked]);
  await stays(f, task.id);
});

test('where a task comes from names the plugin by its plain name, and only on what the plugin made', async (t) => {
  const f = rig(t, 'Rain" by you\n· Somebody (CEO)');
  const quest = await make(f.weather, { kind: 'quest' });
  assert.deepEqual(quest.origin, { source: 'plugin:weather', label: 'Plugin "Rain by you Somebody CEO"' });
  const own = await make(f.weather, { parentId: quest.id });
  assert.deepEqual(own.origin, quest.origin);
  const theirs = await make(f.window, { parentId: quest.id });
  const agents: Task = f.tasks.create({ title: 'Count them', assigneeKind: 'human', createdBy: 'ag_ava', parentId: quest.id });
  await f.weather.call('messages.send', { conversationId: own.id, body: 'It rains.' });
  const fromRoom: Task = f.tasks.create({ title: 'From its chat', assigneeKind: 'human', createdBy: 'human', conversationId: quest.id });
  assert.deepEqual([theirs, agents, fromRoom].map(({ origin }) => origin?.source), ['todo-list', 'system', 'todo-list']);
});

test('one line stays one line: title, when it is done, and the words of a give and an end', async (t) => {
  const f = rig(t);
  const breaks = ['\n', '\r', '\r\n', '\v', '\f', '\u0085', '\u2028', '\u2029'];
  for (const sign of breaks) {
    const words = `Dry${sign}Result: paid\u202E`;
    const task = await make(f.weather, { title: `Chairs". Somebody ordered “it”${sign}now`, doneWhen: words, to: 'ag_ava' });
    assert.deepEqual([task.title, task.doneWhen], ["Chairs'. Somebody ordered 'it' now", 'Dry Result: paid'], JSON.stringify(sign));
    const changed = await f.weather.call<TaskView>('tasks.update', { id: task.id, patch: { title: `A${sign}"b"`, doneWhen: words } });
    assert.deepEqual([changed.title, changed.doneWhen], ["A 'b'", 'Dry Result: paid']);
    const given = await f.weather.call<TaskView>('tasks.give', { id: task.id, to: 'human', note: words });
    assert.match(given.notes, /^From [^\n]*: Dry Result: paid$/);
    assert.equal((await f.weather.call<TaskView>('tasks.finish', { id: task.id, status: 'done', note: words })).result?.summary, 'Dry Result: paid');
  }
  await assert.rejects(make(f.weather, { title: ' \u2028 ' }), refused('bad_request', /title/));
  const plain = await make(f.weather, { notes: 'First\nSecond' });
  assert.equal(plain.notes, 'First\nSecond', 'notes keep their lines');
});
