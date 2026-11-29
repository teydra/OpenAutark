// No main PC: the person's scheduled posts are armed on every PC of theirs (home.ts scheduleFiresHere) – whichever is online
// sends, and a post's message id comes from the schedule and its due time (schedules/fire.ts postKey), so two PCs that both
// send write one message; a PC that comes back after a start waits SETTLE_MS for the sync (scheduler.ts settleUntil) and
// then sees the post or the pause that came meanwhile. The person's to-do rings stay on the CEO PC with the smallest id
// among those that are not gone (home.ts firesHere – out of reach for TAKEOVER_MS), stamped by ledger.ringedAt.
// Owns: these assertions only. Never: real timers, network or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { watchAwayFrom } from '../../../src/runtime/devices/sync/home.ts';
import { SETTLE_MS } from '../../../src/runtime/schedules/scheduler.ts';
import { ScheduleRepo } from '../../../src/runtime/schedules/repo.ts';
import { placeSchedules } from '../../../src/runtime/devices/sync/tables.ts';
import { link, makePc, Net, settle, type Pc } from './sync-net.ts';

const HOUR = 3_600_000;
const due = (pc: Pc, id: string) => pc.h.db.get<{ next_at: number | null }>('SELECT next_at FROM schedules WHERE id = ?', [id])?.next_at ?? null;

/** dev_a (the smaller id) and dev_b, linked, both watching their links; `leave` takes dev_a out of reach, `back` brings it again. */
function twoPcs() {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) watchAwayFrom(pc.h.db, pc.h.clock.now());
  const leave = () => { net.pcs.delete('dev_a'); b.repo.patch('dev_a', { status: 'offline', lastSeenAt: b.h.clock.now() }); };
  const back = () => { net.pcs.set('dev_a', a); b.repo.patch('dev_a', { status: 'online', lastSeenAt: b.h.clock.now() }); };
  return { net, a, b, leave, back };
}

const posts = (pc: Pc, chatId: string) => pc.h.chats.messages(chatId).filter((message) => message.meta?.via === 'schedule');

test('the person\'s post is armed on every PC; both send it at its time and write the same message – one row after the sync', async () => {
  const { a, b } = twoPcs();
  const chat = a.h.chats.create({ agentIds: [], createdBy: HUMAN_ID });
  const tea = a.h.scheduler.create({ ownerId: HUMAN_ID, kind: 'message', conversationId: chat.id, title: 'Tea', spec: { everyMs: HOUR }, payload: { body: 'Tea' } });
  await settle();
  assert.ok(tea.spec.at !== undefined, 'an interval is stored anchored');
  assert.deepEqual([due(a, tea.id), due(b, tea.id)], [tea.nextAt, tea.nextAt], 'both PCs hold the same due time');
  for (const pc of [a, b]) { pc.h.clock.advance(HOUR); pc.h.scheduler.tick(); }
  const [sentA, sentB] = [posts(a, chat.id), posts(b, chat.id)];
  assert.equal(sentA.length, 1);
  assert.equal(sentB.length, 1);
  assert.equal(sentA[0].id, sentB[0].id, 'the message id comes from the schedule and its due time');
  await settle();
  assert.deepEqual([posts(a, chat.id).length, posts(b, chat.id).length], [1, 1], 'the synced copy meets the other as the same row');
});

test('bridge 0.3.21: an old interval without a start starts at its createdAt – two PCs placing it at different times share its due times and write one message', async () => {
  const { a, b } = twoPcs();
  const chat = a.h.chats.create({ agentIds: [], createdBy: HUMAN_ID });
  await settle();
  const created = a.h.clock.now();
  const old = { id: 'sch_old00000000000001', ownerId: HUMAN_ID, conversationId: chat.id, kind: 'message' as const, title: 'Tea', spec: { everyMs: HOUR }, payload: { body: 'Tea' }, runs: 0, active: true, createdAt: created };
  for (const pc of [a, b]) new ScheduleRepo(pc.h.db).insert(old); // stored before intervals were anchored, on both PCs
  a.h.clock.set(created + 10 * 60_000);
  placeSchedules(a.h.services);
  b.h.clock.set(created + 35 * 60_000); // placed later on the other PC
  placeSchedules(b.h.services);
  assert.deepEqual([due(a, old.id), due(b, old.id)], [created + HOUR, created + HOUR], 'the same due time on both PCs');
  for (const pc of [a, b]) { pc.h.clock.set(created + HOUR); pc.h.scheduler.tick(); }
  const [sentA, sentB] = [posts(a, chat.id), posts(b, chat.id)];
  assert.deepEqual([sentA.length, sentB.length], [1, 1]);
  assert.equal(sentA[0].id, sentB[0].id, 'one occurrence, one message id');
  assert.deepEqual([due(a, old.id), due(b, old.id)], [created + 2 * HOUR, created + 2 * HOUR], 'the next due times stay the same');
  assert.equal(JSON.parse(a.h.db.get<{ spec: string }>('SELECT spec FROM schedules WHERE id = ?', [old.id])!.spec).at, created, 'its start is stored with the write');
  await settle();
  assert.deepEqual([posts(a, chat.id).length, posts(b, chat.id).length], [1, 1], 'one row after the sync');
});

test('a PC that was off: the other sends; coming back it waits for the sync, sees the post and only moves on', async () => {
  const { a, b, leave, back } = twoPcs();
  const chat = a.h.chats.create({ agentIds: [], createdBy: HUMAN_ID });
  const tea = a.h.scheduler.create({ ownerId: HUMAN_ID, kind: 'message', conversationId: chat.id, title: 'Tea', spec: { everyMs: HOUR }, payload: { body: 'Tea' } });
  await settle();

  leave(); // dev_a is off from now on – its due time (in 1 h) stays in its row
  b.h.clock.advance(HOUR);
  b.h.scheduler.tick();
  assert.equal(posts(b, chat.id).length, 1, 'dev_b is online: it sends, no takeover wait');

  await a.h.scheduler.stop();
  a.h.clock.advance(2 * HOUR); // dev_a starts again: its own due time is long over
  a.h.scheduler.start();
  assert.equal(posts(a, chat.id).length, 0, 'right after its start the person\'s posts wait for the sync');
  back();
  assert.ok(await a.sync.catchUp('dev_b', undefined), 'the rows of dev_b reach dev_a');
  await settle();
  assert.equal(posts(a, chat.id).length, 1, 'the post came along');
  a.h.clock.advance(SETTLE_MS);
  a.h.scheduler.tick();
  assert.equal(posts(a, chat.id).length, 1, 'dev_a sees the stamp (plannedAt) and does not send the missed hour again');
  assert.ok((due(a, tea.id) ?? 0) > a.h.clock.now(), 'its due time moved on to the next hour');
});

test('a pause made while a PC was off reaches it before its old due time can send', async () => {
  const { a, b, leave, back } = twoPcs();
  const chat = a.h.chats.create({ agentIds: [], createdBy: HUMAN_ID });
  const note = a.h.scheduler.create({ ownerId: HUMAN_ID, kind: 'message', conversationId: chat.id, title: 'Hello', spec: { at: a.h.clock.now() + HOUR }, payload: { body: 'Hello' } });
  await settle();
  leave();
  b.h.scheduler.update(note.id, { active: false }, HUMAN_ID); // the person pauses it on dev_b
  await a.h.scheduler.stop();
  a.h.clock.advance(2 * HOUR);
  a.h.scheduler.start();
  back();
  assert.ok(await a.sync.catchUp('dev_b', undefined));
  await settle();
  a.h.clock.advance(SETTLE_MS);
  a.h.scheduler.tick();
  assert.equal(posts(a, chat.id).length, 0, 'paused elsewhere: not sent');
  assert.equal(a.h.scheduler.get(note.id)?.active, false);
});

test('the person\'s to-do rings on the next PC while the smallest is gone; the PC that comes back does not ring it again', async () => {
  const { a, b, leave, back } = twoPcs();
  const ringOf = (pc: Pc) => (pc.h.ownership as unknown as { ring(): number }).ring();
  const todo = a.h.tasks.create({ title: 'Zahnarzt anrufen', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + HOUR });
  await settle();
  assert.equal(ringOf(a), 0, 'the first pass only marks where the rings start');
  assert.equal(ringOf(b), 0);

  leave();
  for (const pc of [a, b]) pc.h.clock.advance(HOUR + 1_000);
  assert.equal(ringOf(b), 1, 'dev_a is gone: dev_b rings');
  assert.deepEqual(b.h.notified.map((note) => [note.kind, note.taskId]), [['todo', todo.id]]);
  assert.ok((b.h.tasks.get(todo.id)?.ledger.ringedAt ?? 0) > 0, 'it stamps the row');

  back();
  assert.ok(await a.sync.catchUp('dev_b', undefined), 'the row of dev_b reaches dev_a with its stamp');
  await settle();
  assert.equal(ringOf(a), 0, 'dev_a had not rung it: the stamp says dev_b did');
  assert.equal(a.h.notified.length, 0);
});

test('while the smaller PC is there (or no watch runs), only it fires: the old rule stands', async () => {
  const { a, b } = twoPcs();
  const ringOf = (pc: Pc) => (pc.h.ownership as unknown as { ring(): number }).ring();
  a.h.tasks.create({ title: 'Brot kaufen', assigneeKind: 'human', createdBy: HUMAN_ID, at: a.h.clock.now() + HOUR });
  await settle();
  ringOf(a); ringOf(b);
  for (const pc of [a, b]) pc.h.clock.advance(HOUR + 1_000);
  assert.equal(ringOf(b), 0, 'dev_a is online: dev_b does not ring');
  assert.equal(ringOf(a), 1);
});
