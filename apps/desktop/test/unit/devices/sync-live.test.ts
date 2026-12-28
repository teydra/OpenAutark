// Running work between CEO PCs while somebody looks at the one that hears of it: loss recovery, expiry and Stop. When
// nobody looks, and with an older PC: sync-live-look.test.ts.
// Owns: these assertions. Never: network, Electron or engines.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { AgentActivity, RunItem } from '../../../src/shared/model/runs.ts';
import { allActivity, chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { beginLook } from '../../../src/runtime/chat/looking.ts';
import { CANCEL_METHOD, LiveSync } from '../../../src/runtime/devices/sync/live.ts';
import { FOLLOW_METHOD } from '../../../src/runtime/devices/sync/live-wire.ts';
import { CHANGED_METHOD, PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { agent } from '../chat/harness.ts';
import { Net, link, makePc, settle, type Pc } from './sync-net.ts';

/** `pulseMs`/`ttlMs`: the pulse and the expiry (long by default: none within a test unless it asks for one). */
function withLive(pc: Pc, cancelled: string[], pulseMs = 60_000, ttlMs = 60_000) {
  const live = new LiveSync(pc.h.services, chatLiveOf(pc.h.bus)!, async (runId) => { cancelled.push(runId); return runId.startsWith('run_') ? 'stopped' : undefined; }, 0, pulseMs, ttlMs);
  pc.sync.core.notices.attachLive(live);
  pc.handlers.set(CANCEL_METHOD, (params, from) => live.cancel(params, from));
  after(() => pc.detach());
  return live;
}

function setup(pulseMs?: number, ttlMs?: number) {
  const net = new Net();
  const a = makePc(net, 'pc_a');
  const b = makePc(net, 'pc_b');
  link(a, b);
  for (const pc of [a, b]) {
    pc.h.org.add(agent('ag_tom', 'Tom'));
    pc.handlers.set(FOLLOW_METHOD, (params, from) => pc.sync.core.notices.follow(params, from));
    beginLook(pc.h.bus, () => true);
  }
  const cancelledA: string[] = [];
  const liveA = withLive(a, cancelledA, pulseMs, ttlMs);
  const liveB = withLive(b, [], pulseMs, ttlMs);
  const sent = () => net.calls.filter((entry) => entry.method === CHANGED_METHOD && entry.from === 'pc_a' && ofRuns(entry.params)).map((entry) => entry.params as Record<string, unknown>);
  return { net, a, b, liveA, liveB, cancelledA, sent };
}

const tom = (chatId: string, extra: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_tom', runId: 'run_tom', conversationId: chatId, note: 'bash', startedAt: 100, modelName: 'Opus 5.5', effort: 'high', toolCalls: 2, ...extra });
const call = (runId: string, file = 'C:/data/invoices.pdf'): RunItem => ({ id: 'ri_1', runId, seq: 1, kind: 'tool_call', name: 'Read', data: { callId: 'c1', args: { file_path: file } }, createdAt: 1 });
/** Whether a feed.changed is about running work. */
const ofRuns = (params: unknown) => Boolean(params && typeof params === 'object' && ('runs' in params || 'live' in params));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The running runs that work for a chat on that PC (chat/live.ts) – what its windows and phones show there. */
const liveOf = (pc: Pc, chatId: string) => chatLiveOf(pc.h.bus)!.of(chatId);

test('a run on A is one of B\'s running runs with A as its PC – in its chat and in agent.activity; its step and its end follow', async () => {
  const { a, b } = setup();
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Invoices' });
  await settle();
  assert.ok(b.h.chats.get(chat.id), 'the chat came over');
  const heard = b.h.of('agent.activity').length;
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  assert.deepEqual(liveOf(b, chat.id).map((run) => [run.runId, run.deviceId, run.modelName, run.note, run.chats]), [['run_tom', 'pc_a', 'Opus 5.5', 'bash', [chat.id]]]);
  assert.equal(liveOf(a, chat.id)[0]!.deviceId, undefined, 'on A it is A\'s own run');
  assert.deepEqual(allActivity(b.h.bus, []).map((entry) => [entry.runId, entry.deviceId, entry.toolCalls]), [['run_tom', 'pc_a', undefined]]);
  assert.ok(b.h.of('agent.activity').length > heard, 'B\'s windows and phones hear it – the one channel for running work');

  a.h.bus.emit('run.item', call('run_tom'));
  await settle();
  assert.match(liveOf(b, chat.id)[0]!.step ?? '', /invoices\.pdf/, 'the step follows');

  a.h.bus.emit('agent.activity', { active: [] });
  await settle();
  assert.deepEqual(liveOf(b, chat.id), [], 'the end follows');
  assert.deepEqual(allActivity(b.h.bus, []), []);
});

test('the feed carries only display fields; no changes to persistent rows, no pull or echo', async () => {
  const { net, a, b, sent } = setup();
  await settle();
  const seq = a.sync.core.feed.latest();
  const start = net.calls.length;
  a.h.bus.emit('agent.activity', { active: [{ ...tom('chat'), note: 'x'.repeat(500), origin: { source: 'todo-list', label: 'Task', mailProvenance: { appId: 'mail', messageIds: ['m1'] } }, hidden: 'not for the bar' } as AgentActivity] });
  await settle();
  assert.equal(sent().length, 1);
  assert.doesNotMatch(JSON.stringify(sent()), /toolCalls|hidden|deviceId|mailProvenance/);
  assert.equal(liveOf(b, 'chat')[0]?.note.length, 300);
  assert.equal(a.sync.core.feed.latest(), seq);
  assert.ok(!net.calls.slice(start).some((entry) => entry.method === PULL_METHOD || entry.from === b.id));
  a.handlers.delete(FOLLOW_METHOD); // from here on A is an older PC: B takes what it sends
  await b.sync.core.notices.changed({ runs: [null, {}, { ...tom('chat'), chats: ['chat', 2], deviceId: 'other' }] }, a.id);
  assert.deepEqual(liveOf(b, 'chat').map((run) => [run.deviceId, run.toolCalls, run.chats]), [[a.id, undefined, ['chat']]]);
});

test('22.11.2026: a pulse goes only while A has running work; B drops A\'s runs when A\'s messages stop', async () => {
  const { a, sent } = setup(40, 10_000);
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await wait(250);
  const pulses = () => sent().length;
  assert.ok(pulses() >= 2, `pulses while Tom works (${pulses()})`);
  a.h.bus.emit('agent.activity', { active: [] });
  await settle();
  const quiet = pulses();
  await wait(200);
  assert.equal(pulses(), quiet, 'nothing runs on A: no pulse');

  const { a: a2, b: b2 } = setup(60_000, 400);
  const chat2 = a2.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a2.h.bus.emit('agent.activity', { active: [tom(chat2.id)] });
  await settle();
  assert.equal(liveOf(b2, chat2.id)?.length, 1);
  await wait(800); // A's next pulse is far away: as if its messages stopped
  assert.deepEqual(liveOf(b2, chat2.id), [], 'gone after the expiry');
  assert.deepEqual(allActivity(b2.h.bus, []), [], 'and B\'s windows hear it');
});

test('22.11.2026 review: when the first whole state does not arrive, the next pulse round brings it – B holds the run within one pulse period', async () => {
  const { a, b } = setup(300, 10_000);
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  const receive = b.handlers.get(CHANGED_METHOD)!;
  let failing = 1;
  b.handlers.set(CHANGED_METHOD, async (params, from) => {
    if (failing-- > 0) throw new WorkforceError('timeout', 'The linked device did not answer in time.'); // behind a long catch-up, or a swap ate it
    return receive(params, from);
  });
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  assert.deepEqual(liveOf(b, chat.id), [], 'the first whole state was lost');
  await wait(700);
  assert.equal(liveOf(b, chat.id)?.[0].runId, 'run_tom', 'the next round brought it');
});

test('A\'s state leaves B when the link goes; it comes back at the next link-up', async () => {
  const { net, a, b } = setup();
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  assert.equal(liveOf(b, chat.id)?.length, 1);
  net.part(a, b);
  assert.deepEqual(liveOf(b, chat.id), [], 'dropped with the link');
  net.together(a, b);
  link(a, b);
  await settle();
  assert.equal(liveOf(b, chat.id)?.[0].deviceId, 'pc_a', 'sent again at link-up');
});

// Owner 19.11.2026 ("irgendwann wird es nicht mehr schön synchronisiert"): B dropped A's state on a link drop A never
// noticed, so A did not send again – A's next pulse finds B without it and brings the whole state.
test('B dropped A\'s state on a drop only B saw: A\'s next pulse brings it back', async () => {
  const { a, b } = setup(50, 10_000);
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  b.sync.core.offline(a.id); // only B saw the link go
  b.sync.core.online(a.id);
  assert.deepEqual(liveOf(b, chat.id), []);
  await wait(200);
  assert.deepEqual(liveOf(b, chat.id)?.map((run) => run.runId), ['run_tom']);
});

test('22.11.2026: a context fold travels with its mark – B\'s bar knows it is one', async () => {
  const { a, b } = setup();
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id, { runId: 'run_fold', fold: true })] });
  await settle();
  assert.deepEqual(liveOf(b, chat.id)?.map((run) => [run.runId, run.fold]), [['run_fold', true]]);
  assert.equal(liveOf(a, chat.id)?.[0].fold, true, 'and A\'s own');
});

test('a Stop on B reaches A\'s dispatcher; a run nobody has is no run', async () => {
  const { a, b, liveB, cancelledA } = setup();
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  assert.equal(liveB.deviceOf('run_tom'), 'pc_a');
  assert.equal(await liveB.cancelOn('pc_a', 'run_tom'), true);
  assert.deepEqual(cancelledA, ['run_tom'], 'A stops its own run');
  assert.equal(liveB.deviceOf('run_unknown'), undefined, 'no PC runs it');
});

test('20.11.2026: a Stop from a bar a moment behind stops the run of that agent its chat shows on A now', async () => {
  const { net, a, liveB } = setup();
  const cancelled: string[] = [];
  const liveA = new LiveSync(a.h.services, chatLiveOf(a.h.bus)!, async (runId) => { cancelled.push(runId); return runId === 'run_tom' ? 'stopped' : 'ended'; }, 0);
  a.handlers.set(CANCEL_METHOD, (params, from) => liveA.cancel(params, from));
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  await settle();
  assert.equal(await liveB.cancelOn('pc_a', 'run_old', { agentId: 'ag_tom', chatId: chat.id }), true);
  assert.deepEqual(cancelled, ['run_old', 'run_tom'], 'the old run is over there; the one the chat shows now stops');
  a.h.bus.emit('agent.activity', { active: [] });
  await settle();
  assert.equal(await liveB.cancelOn('pc_a', 'run_old', { agentId: 'ag_tom', chatId: chat.id }), true, 'over and nothing else running: done');
  net.up = false;
  assert.equal(await liveB.cancelOn('pc_a', 'run_tom'), false, 'a PC that does not answer stops nothing');
});

test('a late Stop ends the same job or nothing – never another job of that agent in the chat', async () => {
  const { a, liveB } = setup();
  const cancelled: string[] = [];
  const running = new Set(['run_flyer', 'run_page2']);
  const liveA = new LiveSync(a.h.services, chatLiveOf(a.h.bus)!, async (runId) => { cancelled.push(runId); return running.has(runId) ? 'stopped' : 'ended'; }, 0);
  a.handlers.set(CANCEL_METHOD, (params, from) => liveA.cancel(params, from));
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const [page, flyer] = ['Page', 'Flyer'].map((title) => a.h.tasks.create({ title, assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human' }).id);
  a.h.db.run('INSERT INTO runs (id, agent_id, conversation_id, task_id, trigger, status) VALUES (?, ?, ?, ?, ?, ?)', ['run_page1', 'ag_tom', chat.id, page!, 'task', 'done']);
  await settle();
  const press = (runId: string) => liveB.cancelOn('pc_a', runId, { agentId: 'ag_tom', chatId: chat.id });
  a.h.bus.emit('agent.activity', { active: [tom(chat.id, { runId: 'run_flyer', taskId: flyer! })] });
  await settle();
  assert.equal(await press('run_missing'), false, 'no guess even with just one unrelated task');
  assert.deepEqual(cancelled.splice(0), ['run_missing']);
  assert.equal(await press('run_page1'), true, 'the page\'s run is over and nothing of it runs');
  assert.deepEqual(cancelled.splice(0), ['run_page1'], 'the flyer goes on');
  a.h.bus.emit('agent.activity', { active: [tom(chat.id, { runId: 'run_flyer', taskId: flyer! }), tom(chat.id, { runId: 'run_page2', taskId: page! })] });
  await settle();
  assert.equal(await press('run_page1'), true);
  assert.deepEqual(cancelled.splice(0), ['run_page1', 'run_page2'], 'the page\'s next run stops');
  assert.equal(await press('run_unknown'), false, 'a run this PC does not know, and two jobs: no guess');
  assert.deepEqual(cancelled.splice(0), ['run_unknown']);
});

test('only a CEO link sends live work or a Stop', async () => {
  const { a, liveA, net } = setup();
  const employee = makePc(net, 'pc_emp');
  link(a, employee, 'per_1');
  const phone = makePc(net, 'phone', { kind: 'phone' });
  link(a, phone);
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom('chat')] });
  await settle();
  for (const peer of [employee, phone]) {
    assert.ok(!net.calls.some((call) => call.to === peer.id && (call.method === FOLLOW_METHOD || call.method === CHANGED_METHOD && ofRuns(call.params))));
    for (const refused of [() => a.sync.core.notices.changed({ runs: [] }, peer.id), () => a.sync.core.notices.changed({ live: { n: 1, look: true } }, peer.id), () => a.sync.core.notices.follow({ look: true }, peer.id)]) {
      await assert.rejects(refused, (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
    }
  }
  await assert.rejects(liveA.cancel({ runId: 'run_tom' }, 'pc_emp'), (error: unknown) => error instanceof WorkforceError && error.code === 'forbidden');
});

test('2.1.189: a waiting step on A waits on B too, since the same moment', async () => {
  const { a, b } = setup();
  const chat = a.h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human', title: 'Invoices' });
  await settle();
  a.h.bus.emit('agent.activity', { active: [tom(chat.id)] });
  a.h.bus.emit('run.item', { id: 'ri_w', runId: 'run_tom', seq: 1, kind: 'tool_call', name: 'shell.exec', data: { callId: 'c1', own: true, summary: 'Waiting for tests', args: { wait: 'run_1' } }, createdAt: 1 });
  await settle();
  const [here] = liveOf(a, chat.id), [there] = liveOf(b, chat.id);
  assert.deepEqual([there!.step, there!.waiting, there!.stepSince], ['Waiting for tests', true, here!.stepSince]);
  assert.ok(here!.stepSince);
});
