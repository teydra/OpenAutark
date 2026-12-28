// 07.11.2026 – regression of Befund Workforce/qa-2026-11-07-nachrichten-kapazitaet (repro.test.ts R1/R2 there, against
// the old code: 2/2 showed the bugs). With no memory pressure, no fixed global slot count and
// (B-080) no global limit for any lane – every agent's own turn starts at once, its parts up to
// PARTS_AT_ONCE (a whole group, no setting since 20.12.2026); a person's or colleague's line runs before the agent's own follow-ups; a normal line from
// another chat is folded into the running turn (framed, with one status line in the waiting chat) or runs right after; a
// message wake handed over from another PC is delivered by the line's level (chat/delivery-route.ts).
// Owns: these assertions only. Never: real engines, processes or PCs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import type { Engine } from '../../../src/runtime/engines/types.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Supervisor } from '../../../src/runtime/system/supervisor.ts';
import { compareGroups, groupWakes, nextGroup, taskFacts, WAITED_MS } from '../../../src/runtime/agents/dispatch-groups.ts';
import { deliverHandedOver } from '../../../src/runtime/chat/delivery-route.ts';
import { PARTS_AT_ONCE } from '../../../src/shared/model/splits.ts';
import { flush, openWakes, setup } from './fakes.ts';

function team() {
  const h = setup();
  for (const [id, name] of [['ag_jonas', 'Jonas'], ['ag_lea', 'Lea'], ['ag_max', 'Max'], ['ag_nora', 'Nora']]) h.org.add(agent(id, name));
  return h;
}

const statusLines = (h: ReturnType<typeof team>, chatId: string) =>
  h.chats.messages(chatId, { limit: 100 }).filter((message) => message.kind === 'status').map((message) => message.body);

test('R1 (was: a memory dip parked waiters until another turn ended): without memory pressure there is no fixed global cap – four agents start at once', async () => {
  const supervisor = new Supervisor({ os: { platform: 'win32' } });
  for (const gone of ['admit', 'maxHeavy', 'canAdmit', 'nudge']) assert.equal(gone in supervisor, false, `Supervisor.${gone} is gone`);
  const h = team();
  // B-080: no global place count either – the dispatcher has no maxConcurrent, its split lanes no slotFree; the one bound is the agent's own.
  assert.equal('maxConcurrent' in h.dispatcher, false, 'DispatcherImpl.maxConcurrent is gone');
  assert.equal('slotFree' in (Reflect.get(h.dispatcher, 'lanes') as { host: object }).host, false, 'LaneHost.slotFree is gone');
  assert.equal(h.dispatcher.capacity(), PARTS_AT_ONCE, 'owner 20.12.2026 (2.1.40): no setting – a whole group per agent');
  assert.equal(PARTS_AT_ONCE, 100, 'new parts do not wait; the memory guard holds an engine briefly while memory is short');
  const chats = ['ag_jonas', 'ag_lea', 'ag_max', 'ag_nora'].map((id) => h.chats.create({ agentIds: [id], createdBy: 'human' }));
  h.dispatcher.start();
  for (const chat of chats) h.chats.send({ conversationId: chat.id, body: 'go', authorId: 'human' });
  await flush();
  assert.equal(h.executor.calls.length, 4, 'nobody waits for capacity');
  assert.equal(h.executor.calls.some((call) => call.request.onStatus === undefined), false);
  for (const call of h.executor.calls) call.finish();
  await flush();
  assert.equal(openWakes(h.db).length, 0);
});

test('R2 (was: the split result ran first): the person\'s line of 15:30 runs before the agent\'s own split results of 16:18 on a priority-2 task', () => {
  const t1530 = Date.UTC(2026, 10, 7, 14, 30), t1618 = Date.UTC(2026, 10, 7, 15, 18);
  const wakes = [
    { id: 'w1', agentId: 'jonas', conversationId: 'ch_1to1', reason: 'message' as const, dueAt: t1530, createdAt: t1530, attempts: 0 },
    { id: 'w2', agentId: 'jonas', conversationId: 'ch_team', taskId: 'task_prio2', reason: 'child' as const, dueAt: t1618, createdAt: t1618, attempts: 0 },
  ];
  const groups = groupWakes(wakes);
  taskFacts(groups, (id: string) => (id === 'task_prio2' ? { priority: 2 } : undefined), t1618);
  assert.equal(nextGroup(groups, []).group?.conversationId, 'ch_1to1');
  // A line and a colleague's result in the same chat stay two groups (CEO 14.12.2026: no riding along); the line runs first.
  const both = groupWakes([
    { id: 'w3', agentId: 'jonas', conversationId: 'ch_team', reason: 'message' as const, dueAt: t1618, createdAt: t1618, attempts: 0 },
    { id: 'w4', agentId: 'jonas', conversationId: 'ch_team', taskId: 'task_prio2', reason: 'child' as const, dueAt: t1618, createdAt: t1618, attempts: 0 },
  ]);
  assert.equal(both.length, 2);
  assert.equal(nextGroup(both, []).group?.reason, 'message');
});

test('6.1.39 (was: a chat\'s own work never came up beside overdue tasks): what waited WAITED_MS goes by its age, below rank and priority', () => {
  const now = Date.UTC(2026, 11, 24, 22, 0), min = 60_000;
  const wake = (id: string, minutes: number, on: { taskId?: string; conversationId?: string }, reason: 'schedule' | 'message' = 'schedule') =>
    ({ id, agentId: 'jonas', reason, dueAt: now - minutes * min, createdAt: now - minutes * min, attempts: 0, ...on });
  const tasks: Record<string, { priority: 0 | 1 | 2; at?: number }> = { late: { priority: 0, at: now - 60 * min }, later: { priority: 0, at: now - 5 * min }, high: { priority: 2 } };
  const order = (...wakes: ReturnType<typeof wake>[]) => {
    const groups = groupWakes(wakes);
    taskFacts(groups, (id: string) => tasks[id], now);
    return groups.sort((a, b) => compareGroups(a, b)).map((group) => group.taskId ?? group.conversationId);
  };
  const late = wake('w1', 1, { taskId: 'late' }), later = wake('w2', 2, { taskId: 'later' });
  assert.deepEqual(order(late, wake('w3', 9, { conversationId: 'chat' })), ['late', 'chat'], 'an overdue task still goes before what came a moment ago');
  assert.equal(WAITED_MS, 10 * min);
  const old = wake('w3', 10, { conversationId: 'chat' });
  for (const wakes of [[late, later, old], [late, old, later], [old, late, later], [old, later, late], [later, late, old], [later, old, late]]) {
    assert.deepEqual(order(...wakes), ['chat', 'later', 'late'], 'the one that waits longest first, in whatever order they came');
  }
  assert.deepEqual(order(old, wake('w4', 1, { taskId: 'high' }), wake('w5', 0, { conversationId: 'person' }, 'message')), ['person', 'high', 'chat']);
});
test('a normal line from another chat is folded into the running turn, framed; one status line there; that chat runs first after this turn', async () => {
  const h = team();
  const work = h.chats.create({ title: 'Kernteam', agentIds: ['ag_jonas'], createdBy: 'human' });
  const mine = h.chats.create({ agentIds: ['ag_jonas'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: work.id, body: 'build the release', authorId: 'human' });
  await flush();
  const call = h.executor.last();
  const steered: string[] = [];
  call.request.control.engine = { steer: async (_runId: string, text: string) => { steered.push(text); return true; } } as unknown as Engine;
  h.wakes.wake({ agentId: 'ag_jonas', reason: 'schedule', note: 'weekly check' }); // own follow-up work waiting too
  const before = h.chats.members(mine.id).find((member) => member.memberId === 'ag_jonas')!.readSeq;
  h.chats.send({ conversationId: mine.id, body: 'Where are my messages?', authorId: 'human' });
  await flush();
  h.chats.send({ conversationId: mine.id, body: 'And the Play Store?', authorId: 'human' });
  await flush();
  assert.equal(steered.length, 2, 'each new line at the next step');
  assert.match(steered[0], /^New lines while I work:\n/);
  assert.ok(steered[0].includes(`[${mine.id} `), 'the line names its chat');
  assert.match(steered[0], / · Lena \(CEO\) · .*\] Where are my messages\?$/m);
  assert.doesNotMatch(steered[1], /Lena: Where are my messages/, 'a folded line is not folded twice');
  assert.equal(call.request.signal.aborted, false, 'a normal line never cuts the turn');
  assert.deepEqual(statusLines(h, mine.id), [], '13.11.2026: no waiting line – the work view shows the work');
  assert.equal(h.chats.members(mine.id).find((member) => member.memberId === 'ag_jonas')!.readSeq, before, 'the waiting chat\'s cursor stays');
  assert.ok(h.runItems.some((item) => item.kind === 'note' && (item.data.steered as { conversationId?: string } | undefined)?.conversationId === mine.id));
  call.finish();
  await flush();
  assert.equal(h.executor.last().request.conversationId, mine.id, 'that chat first, before the own schedule');
  h.executor.last().finish();
  await flush();
  assert.equal(h.executor.last().request.reason, 'schedule');
  h.executor.last().finish();
  await flush();
});

test('without a steering engine: no status line, and that chat runs right after', async () => {
  const h = team();
  const work = h.chats.create({ title: 'Secret plan', agentIds: ['ag_jonas'], createdBy: 'human' });
  const mine = h.chats.create({ agentIds: ['ag_jonas'], createdBy: 'human' });
  h.dispatcher.start();
  h.chats.send({ conversationId: work.id, body: 'go', authorId: 'human' });
  await flush();
  const call = h.executor.last();
  h.chats.send({ conversationId: mine.id, body: 'one', authorId: 'human' });
  h.chats.send({ conversationId: mine.id, body: 'two', authorId: 'human' });
  await flush();
  assert.deepEqual(statusLines(h, mine.id), []);
  call.finish();
  await flush();
  assert.equal(h.executor.last().request.conversationId, mine.id);
  h.executor.last().finish();
  await flush();

  for (const item of h.executor.calls) item.finish();
  await flush();
});

test("B-080 wave 3: after the turn the chat where a person waits runs before a colleague's chat named earlier – with and without steering", async () => {
  for (const steering of [true, false]) {
    const h = team();
    const work = h.chats.create({ title: 'Kernteam', agentIds: ['ag_jonas'], createdBy: 'human' });
    const room = h.chats.create({ title: 'Release room', agentIds: ['ag_jonas', 'ag_nora'], humans: false, createdBy: 'ag_nora' });
    const mine = h.chats.create({ agentIds: ['ag_jonas'], createdBy: 'human' });
    h.dispatcher.start();
    h.chats.send({ conversationId: work.id, body: 'build the release', authorId: 'human' });
    await flush();
    const call = h.executor.last();
    const steered: string[] = [];
    if (steering) call.request.control.engine = { steer: async (_runId: string, text: string) => { steered.push(text); return true; } } as unknown as Engine;
    h.chats.send({ conversationId: room.id, body: 'The build server is free again.', authorId: 'ag_nora', authorKind: 'agent' }); // first: a colleague
    await flush();
    h.chats.send({ conversationId: mine.id, body: 'Where are my messages?', authorId: 'human' }); // then: the person
    await flush();
    if (steering) assert.equal(steered.length, 2, 'both lines folded at the next step');
    assert.deepEqual(statusLines(h, room.id), [], 'a room of agents gets no waiting line');
    assert.deepEqual(statusLines(h, mine.id), []);
    call.finish();
    await flush();
    assert.equal(h.executor.last().request.conversationId, mine.id, "the person's chat first");
    h.executor.last().finish();
    await flush();
    assert.equal(h.executor.last().request.conversationId, room.id, "then the colleague's, in a turn of its own (no riders)");
    h.executor.last().finish();
    await flush();
    assert.equal(h.executor.calls.length, 3);
    assert.equal(openWakes(h.db).length, 0);
    await h.dispatcher.stop();
  }
});

test('a message wake handed over from another PC: important cuts (urgent), normal folds (steer), quiet only wakes', async () => {
  const h = team();
  const chat = h.chats.create({ agentIds: ['ag_jonas'], createdBy: 'human' });
  const calls: string[] = [];
  const s = {
    chats: h.chats, log: h.services.log,
    dispatcher: { urgent: async (agentId: string, id: string) => { calls.push(`urgent:${agentId}:${id}`); }, steer: async (agentId: string, id: string) => { calls.push(`steer:${agentId}:${id}`); return true; } },
  } as unknown as Pick<RuntimeServices, 'chats' | 'dispatcher' | 'log'>;
  const seen = () => h.chats.markRead(chat.id, 'ag_jonas', h.chats.messages(chat.id, { limit: 100 }).at(-1)!.seq);
  h.chats.send({ conversationId: chat.id, body: 'quiet note', authorId: 'human', silent: true });
  deliverHandedOver(s, 'ag_jonas', chat.id);
  assert.deepEqual(calls, [], 'quiet: the wake alone');
  h.chats.send({ conversationId: chat.id, body: 'normal', authorId: 'human' });
  deliverHandedOver(s, 'ag_jonas', chat.id);
  h.chats.send({ conversationId: chat.id, body: 'now!', authorId: 'human', priority: 'important' });
  deliverHandedOver(s, 'ag_jonas', chat.id);
  seen();
  deliverHandedOver(s, 'ag_jonas', chat.id);
  assert.deepEqual(calls, [`steer:ag_jonas:${chat.id}`, `urgent:ag_jonas:${chat.id}`], 'nothing unseen after the read: no call');
  deliverHandedOver(s, 'ag_lea', chat.id);
  assert.equal(calls.length, 2, 'not a member there: nothing');
  await flush();
});
