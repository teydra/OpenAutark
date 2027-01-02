// Tests for the agent-to-agent loop and cost guard (src/runtime/chat/loop-guard.ts) and how
// delivery applies it in group chats: rate limit per chat and minute, ping-pong and (B-050 round 4) discussion detection,
// reset rules (human message, task progress), isolation per chat, and the hand-over to the
// lead. B-080: an @mention always wakes and ends a back-and-forth pause, a line from a turn that did work (chat/delivery-route.ts)
// counts as progress, the rate pause lifts itself once the minute has room, and the lead's wake note is first person.
// Owns: these assertions only. Never: real timers or sleeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LoopGuard } from '../../../src/runtime/chat/loop-guard.ts';
import { journalWorked } from '../../../src/runtime/chat/delivery-route.ts';
import type { RunJournal } from '../../../src/runtime/contracts.ts';
import type { RunItem } from '../../../src/shared/model/runs.ts';
import type { CallLiveHub } from '../../../src/shared/model/call-live.ts';
import { useCallHub } from '../../../src/runtime/calls/live/hub-of.ts';
import { agent, fakeJournal, harness, type FakeCall } from './harness.ts';

const T0 = Date.UTC(2026, 9, 17, 9, 0, 0);
const S = 1000;

test('round 4, discussion: twelve changes of speaker among agents pause the chat – three in a circle, two out of step; one agent alone never', () => {
  const guard = new LoopGuard({ maxPerMinute: 1000 });
  const circle = Array.from({ length: 13 }, (_, i) => guard.agentMessage('conv_1', ['ag_a', 'ag_b', 'ag_c'][i % 3], T0 + i * 10 * S));
  assert.deepEqual(circle, [...Array<string>(12).fill('ok'), 'ping_pong'], 'the 13th line is the 12th change of speaker');
  assert.deepEqual(guard.pair('conv_1').sort(), ['ag_a', 'ag_b', 'ag_c'], 'the voices of the discussion');
  const outOfStep = ['ag_a', 'ag_a', 'ag_b', 'ag_a', 'ag_b', 'ag_b'];
  const verdicts: string[] = [];
  for (let i = 0; i < 40 && !verdicts.includes('ping_pong'); i++) verdicts.push(guard.agentMessage('conv_2', outOfStep[i % 6], T0 + i * 10 * S));
  assert.equal(verdicts.at(-1), 'ping_pong', 'two agents that never strictly alternate are stopped too');
  assert.ok(verdicts.length <= 20, `within 20 lines (${verdicts.length})`);
  for (let i = 0; i < 40; i++) assert.equal(guard.agentMessage('conv_3', 'ag_a', T0 + i * 10 * S), 'ok', 'one agent talking alone');
  guard.reset('conv_1');
  assert.deepEqual(['ag_a', 'ag_b', 'ag_c'].map((id, i) => guard.agentMessage('conv_1', id, T0 + (200 + i) * S)), ['ok', 'ok', 'ok'], 'a person or task progress starts the count over');
  const off = new LoopGuard({ maxPerMinute: 1000, pingPongTurns: 1000, discussionTurns: Infinity });
  for (let i = 0; i < 40; i++) assert.equal(off.agentMessage('conv_1', ['ag_a', 'ag_b', 'ag_c'][i % 3], T0 + i * S), 'ok', 'Infinity: off (bridged people)');
});

// ----------------------------------------------------------------- what counts as work (chat/delivery-route.ts)

const items = (calls: Array<FakeCall & { result?: boolean }>): RunItem[] => {
  const journal = fakeJournal();
  return journal.runs.items(journal.add('run_x', 'message', calls.map(({ result, ...call }) => ({ ...call, ...(result !== undefined ? { ok: result } : {}) }))));
};
const categories: Record<string, 'read' | 'think' | 'write_local'> = { 'files.read': 'read', 'chat.read': 'read', 'chat.send': 'think', 'tasks.update': 'think', 'files.write': 'write_local' };

// ----------------------------------------------------------------- applied by delivery

function group(maxPerMinute?: number) {
  const h = harness({ maxPerMinute });
  h.org.add(agent('ag_mara', 'Mara', { mode: 'manager' }));
  h.org.add(agent('ag_tom', 'Tom', { managerId: 'ag_mara' }));
  h.org.add(agent('ag_lea', 'Lea', { managerId: 'ag_mara' }));
  const chat = h.chats.create({ title: 'Launch', agentIds: ['ag_mara', 'ag_tom', 'ag_lea'], createdBy: 'human' });
  const say = (from: string, to: string) => {
    h.wakes.cancel(to);
    h.clock.advance(5 * S);
    h.chats.send({ conversationId: chat.id, body: `@${h.org.get(to)!.name} next`, authorId: from });
    return h.wakes.pending(to) > 0;
  };
  /** A line without @ (the pick decides; without a decision model an agent's line wakes nobody). */
  const talk = (from: string) => { h.clock.advance(5 * S); h.chats.send({ conversationId: chat.id, body: 'next', authorId: from }); };
  const notes = () => h.chats.messages(chat.id).filter(m => m.kind === 'status' && m.meta.status?.details?.guard).map(m => m.body);
  return { ...h, chat, say, talk, notes };
}

/** Tom and Lea alone in a room (K3: a line of one wakes the other); `runs`: a fake journal for lines of runs. */
function pair(options: { maxPerMinute?: number; runs?: RunJournal } = {}) {
  const h = harness(options);
  h.org.add(agent('ag_tom', 'Tom'));
  h.org.add(agent('ag_lea', 'Lea'));
  const chat = h.chats.create({ title: 'Cut', agentIds: ['ag_tom', 'ag_lea'], humans: false, createdBy: 'ag_tom' });
  const other = (id: string) => (id === 'ag_tom' ? 'ag_lea' : 'ag_tom');
  const post = (from: string, body: string, runId?: string, gap = 5 * S) => {
    const to = other(from);
    h.wakes.cancel(to);
    h.clock.advance(gap);
    h.chats.send({ conversationId: chat.id, body, authorId: from, ...(runId ? { runId } : {}) });
    return h.wakes.pending(to) > 0;
  };
  const line = (from: string, runId?: string) => post(from, 'next', runId);
  const mention = (from: string, gap?: number) => post(from, `@${h.org.get(other(from))!.name} next`, undefined, gap);
  const notes = () => h.chats.messages(chat.id).filter(m => m.kind === 'status' && m.meta.status?.details?.guard).map(m => m.body);
  return { ...h, chat, line, mention, notes };
}

const PAUSED = 'Agent replies paused: back-and-forth without work in between';
const alternate = (n: number, say: (from: string, i: number) => boolean) => Array.from({ length: n }, (_, i) => say(i % 2 ? 'ag_lea' : 'ag_tom', i));

test('B-080, delivery: an @mention always wakes – ten alternating "@name next" lines between two agents, no pause line', () => {
  const g = group();
  const woken: boolean[] = [];
  for (let i = 0; i < 10; i++) woken.push(i % 2 ? g.say('ag_lea', 'ag_tom') : g.say('ag_tom', 'ag_lea'));
  assert.deepEqual(woken, Array<boolean>(10).fill(true), 'before B-080 the 8th to 10th woke nobody');
  assert.deepEqual(g.notes(), []);
  assert.equal(g.wakeRows().filter(w => w.reason === 'review').length, 0);
});

test('delivery: lines without @ between two agents still pause after 8 alternations, once; a group\'s lead gets the loop in its own voice', () => {
  const p = pair();
  assert.deepEqual(alternate(10, (from) => p.line(from)), [true, true, true, true, true, true, true, false, false, false]);
  assert.deepEqual(p.notes(), [PAUSED], 'one status line, not one per message');
  assert.equal(pausedIn(p, p.chat.id), true);
  const g = group();
  for (let i = 0; i < 8; i++) g.talk(i % 2 ? 'ag_lea' : 'ag_tom');
  assert.deepEqual(g.notes(), [PAUSED]);
  const review = g.wakeRows().filter(w => w.agent_id === 'ag_mara' && w.reason === 'review');
  assert.equal(review.length, 1, 'the lead (manager) is asked to sort it out');
  assert.equal(review[0].note, 'Tom and Lea answered each other here again and again with no work between the lines – I see what they are missing and settle it in this chat.');
});

test('7-1.3, delivery: in a live call agents answering each other without @ are never paused as a back-and-forth; once the call ended they are', () => {
  const p = pair();
  let live = true;
  useCallHub(p.services, { byChat: (id: string) => (live && id === p.chat.id ? { conversationId: id } : undefined) } as unknown as CallLiveHub);
  assert.deepEqual(alternate(12, (from) => p.line(from)), Array<boolean>(12).fill(true), 'before 7-1.3 the 8th line of a call paused the agents');
  assert.deepEqual(p.notes(), []);
  live = false;
  assert.deepEqual(alternate(10, (from) => p.line(from)), [true, true, true, true, true, true, true, false, false, false]);
  assert.deepEqual(p.notes(), [PAUSED]);
});

test('B-080, delivery: 21 agent lines in one minute – the 21st wakes nobody; 61 s later the next one wakes, with no person\'s line', () => {
  const p = pair();
  const woken = alternate(21, (from) => p.mention(from, S));
  assert.deepEqual(woken, [...Array<boolean>(20).fill(true), false]);
  assert.deepEqual(p.notes(), ['Agent replies paused: message rate limit']);
  assert.equal(pausedIn(p, p.chat.id), true);
  assert.equal(p.mention('ag_lea', 61 * S), true);
  assert.deepEqual(p.notes(), ['Agent replies paused: message rate limit'], 'one line for the pause');
});

test('B-080 (loop-guard-ineffective, live wpp0p6v8 22:30 / zycn09tg 03:06): lines from runs that did work never pause; talk-only runs do', () => {
  const journal = fakeJournal();
  const p = pair({ runs: journal.runs });
  const work: FakeCall[][] = [[{ name: 'files.write', category: 'write_local' }], [{ name: 'apply_patch', own: true }], [{ name: 'shell', own: true }]];
  const woken = Array.from({ length: 12 }, (_, i) => p.line(i % 2 ? 'ag_lea' : 'ag_tom', journal.add(`run_w${i}`, 'message', work[i % 3])));
  assert.deepEqual(woken, Array<boolean>(12).fill(true), 'every line wakes the other');
  assert.deepEqual(p.notes(), []);

  const talk = pair({ runs: journal.runs });
  const reads: FakeCall[][] = [[{ name: 'chat.read', category: 'read' }], [{ name: 'files.read', category: 'read' }], [], [{ name: 'chat.send', category: 'think' }], [{ name: 'files.write', category: 'write_local', ok: false }]];
  const talked = Array.from({ length: 8 }, (_, i) => talk.line(i % 2 ? 'ag_lea' : 'ag_tom', journal.add(`run_t${i}`, 'message', reads[i % 5])));
  assert.deepEqual(talked, [...Array<boolean>(7).fill(true), false], 'a pause at line 8 as before');
  assert.deepEqual(talk.notes(), [PAUSED]);
  assert.equal(talk.line('ag_lea', journal.add('run_task', 'message', [{ name: 'tasks.update', category: 'think' }])), true, 'a line from a run with tasks.update lifts it');
  assert.equal(talk.line('ag_tom', journal.add('run_t9', 'message', [])), true, 'and the next talk line wakes the colleague again');
});

test('delivery: after a rate pause, a human message lets agents answer each other again (regression)', () => {
  const g = group(4);
  const woken = Array.from({ length: 6 }, (_, i) => g.say(i % 3 === 0 ? 'ag_tom' : i % 3 === 1 ? 'ag_lea' : 'ag_mara', i % 3 === 0 ? 'ag_lea' : i % 3 === 1 ? 'ag_mara' : 'ag_tom'));
  assert.deepEqual(woken, [true, true, true, true, false, false]);
  assert.deepEqual(g.notes(), ['Agent replies paused: message rate limit']);
  g.chats.send({ conversationId: g.chat.id, body: 'Carry on, all of you', authorId: 'human' });
  assert.equal(g.say('ag_tom', 'ag_lea'), true);
  assert.deepEqual(g.notes(), ['Agent replies paused: message rate limit'], 'no second pause line right after the person spoke');
});

/** Whether agents' wakes are paused in that chat now (the delivery's loop guard; 13.11.2026: no public reader any more). */
function pausedIn(h: { delivery: unknown }, conversationId: string): boolean {
  return (h.delivery as { router: { guard: { paused(id: string): boolean } } }).router.guard.paused(conversationId);
}
