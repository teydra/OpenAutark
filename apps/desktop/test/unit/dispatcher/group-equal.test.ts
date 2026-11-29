// Group waking with the real dispatcher, delivery, wake queue and scheduler (a fake executor stands in for the turns): in
// an AI work group a line that @mentions nobody wakes the top agents (chat/group-wake.ts) after the sender's turn, never
// the sender; a three-agent discussion without @mentions ends in the loop guard instead of running on (B-080: one where
// every line @mentions the next keeps waking – an @mention always wakes).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { flush, openWakes, setup, type FakeCall } from './fakes.ts';

const FEW_SECONDS = 5_000;

/** Manager (lead), Mira and Tom in a work group without the person; `flat`: all three are top agents, else Mira and Tom report to the manager. */
function scene(flat = false) {
  const h = setup();
  h.org.add(agent('ag_mgr', 'Manager', { mode: 'manager' }));
  h.org.add(agent('ag_mira', 'Mira', flat ? {} : { managerId: 'ag_mgr' }));
  h.org.add(agent('ag_tom', 'Tom', flat ? {} : { managerId: 'ag_mgr' }));
  const room = h.chats.create({ title: 'Naming', agentIds: ['ag_mgr', 'ag_mira', 'ag_tom'], humans: false, createdBy: 'ag_mgr', lead: 'ag_mgr' });
  const turnsOf = (agentId: string) => h.executor.calls.filter((item) => item.request.agentId === agentId && item.request.conversationId === room.id);
  /** A line of a running turn (chat.send), or of no turn. */
  const say = (from: string | FakeCall, body: string) => h.chats.send(typeof from === 'string'
    ? { conversationId: room.id, authorId: from, authorKind: 'agent', body }
    : { conversationId: room.id, authorId: from.request.agentId, authorKind: 'agent', body, runId: from.request.runId });
  return { ...h, room, turnsOf, say };
}

test('in a work group of three a line that @mentions nobody wakes the top agent – after the sender\'s turn, never the sender', async () => {
  const h = scene();
  h.dispatcher.start();
  const direct = h.chats.create({ agentIds: ['ag_mgr'], createdBy: 'human' });
  h.chats.send({ conversationId: direct.id, body: 'Find a name for our note app with Mira and Tom.', authorId: 'human' });
  await flush();
  const manager = h.executor.last();
  h.say(manager, 'Shortlist: Notelo, Jotnest. Which one fits a note app?');
  manager.finish();
  await flush();
  assert.deepEqual([h.turnsOf('ag_mira').length, h.turnsOf('ag_tom').length, h.turnsOf('ag_mgr').length], [0, 0, 0], "the manager is the top agent and wrote the line: its reports are not woken");
  const asker = h.say('ag_mira', 'Notelo – short and clear.');
  await flush();
  const [back] = h.turnsOf('ag_mgr');
  assert.ok(back, "Mira's un-addressed line reaches the manager, the chat's top agent");
  assert.equal(back.request.reason, 'message');
  assert.equal(h.turnsOf('ag_tom').length, 0, 'not her colleague');
  assert.ok(asker);
  h.say(back, 'Notelo it is. Thanks!');
  back.finish();
  await flush();
  assert.deepEqual([h.turnsOf('ag_mgr').length, h.turnsOf('ag_mira').length, h.turnsOf('ag_tom').length], [1, 0, 0], 'the manager\'s closing line wakes nobody');
  assert.deepEqual(openWakes(h.db), []);
  await h.dispatcher.stop();
});

/** The room's open turns, one after another: each says one line (the clock moves 10 s) and ends; stops when no turn is open (ended) or after `max` lines. */
async function discuss(h: ReturnType<typeof scene>, text: (call: FakeCall, n: number) => string, max = 60): Promise<{ lines: number; ended: boolean }> {
  let lines = 0;
  for (;;) {
    const open = h.executor.calls.find((call) => !call.done && call.request.conversationId === h.room.id);
    if (!open) return { lines, ended: true };
    if (lines >= max) return { lines, ended: false };
    h.clock.advance(10_000);
    h.say(open, text(open, ++lines));
    open.finish();
    await flush();
  }
}

test('a three-agent discussion of top agents ends in the loop guard, never waking the author of a line', async () => {
  const h = scene(true);
  h.dispatcher.start();
  h.say('ag_mgr', 'Ideas for the app name, anyone?');
  await flush();
  assert.equal(h.turnsOf('ag_mira').length + h.turnsOf('ag_tom').length, 2, 'both other top agents are woken');
  const { lines, ended } = await discuss(h, (call, n) => `${call.request.agentId}: idea ${n}`);
  assert.ok(ended, `the discussion ended (${lines} lines)`);
  assert.ok(lines >= 10, `it was a discussion (${lines} lines)`);
  const all = h.chats.messages(h.room.id, { limit: 200 });
  const pause = all.findIndex((message) => message.kind === 'status' && message.body === 'Agent replies paused: back-and-forth without work in between');
  assert.ok(pause > 0, 'the loop guard stopped it');
  const before = all.slice(0, pause).filter((message) => message.kind === 'text').map((message) => message.authorId);
  assert.equal(before.filter((author, i) => i > 0 && author !== before[i - 1]).length, 12, 'at the twelfth change of speaker');
  const after = all.slice(pause + 1).filter((message) => message.kind === 'text').map((message) => message.authorId);
  // At most the other running turn (two run at a time here) and the one coalesced wake per agent woken before the pause.
  assert.ok(after.length <= 4, `afterwards only the turns already under way (${after.join(', ')})`);
  assert.deepEqual(openWakes(h.db), []);
  await h.dispatcher.stop();
});

test('B-080 (wake-routing A): three agents passing the word in a circle with @mentions keep waking each other – an @mention always wakes', async () => {
  const h = scene(true);
  const next: Record<string, string> = { ag_mgr: 'Mira', ag_mira: 'Tom', ag_tom: 'Manager' };
  h.dispatcher.start();
  h.say('ag_mgr', '@Mira your idea?');
  await flush();
  const { lines, ended } = await discuss(h, (call, n) => `@${next[call.request.agentId]} idea ${n}, yours?`, 40);
  assert.equal(ended, false, `the circle goes on (${lines} lines): before B-080 the guard ended it after twelve changes of speaker`);
  assert.equal(lines, 40);
  const all = h.chats.messages(h.room.id, { limit: 200 });
  assert.equal(all.some((message) => message.kind === 'status' && message.meta.status?.details?.guard), false, 'no pause line: 6 lines a minute stay under the rate cap');
  await h.dispatcher.stop(); // the turns still running end as interrupted
});
