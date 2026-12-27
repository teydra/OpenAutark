// Read receipts while a turn runs (agents/read-receipt-notes.ts, Beta 21.12.2026): a person's read reaches the agent's
// running turn as an app note with its next tool result, once – not again at its next wake; taken back when the turn never
// got it; an idle agent hears it at its next wake and nothing is woken; a split part and a queued run get none; off Beta nothing.
// Review of PR 884: what the live block tells is marked as its attempt starts, so a chat change before the model's first answer
// notes it no second time, and an attempt never answered brings all of it back; a chat the agent left tells it nothing.
// Owns: these assertions only. Never: real engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { addAppNote, closeAppNotes, openAppNotes, takeAppNotes, withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { startReceiptNotes } from '../../../src/runtime/agents/read-receipt-notes.ts';
import { readReceiptsSection } from '../../../src/runtime/context/read-receipts.ts';
import { ConversationRepo } from '../../../src/runtime/chat/conversation-repo.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { agent, harness } from '../chat/harness.ts';

const NOTE = 'A person has read these lines of mine while I work (read u.d = user u on device d):';

function office(beta = true) {
  const h = harness();
  h.services.settings = { get: () => ({ profile: { name: 'Alex', timezone: 'UTC' }, preferences: { betaVersions: beta } }) } as never;
  h.services.numbers = { self: () => undefined, userOf: (ref: string) => (ref === HUMAN_ID ? { n: 1 } : undefined), deviceByRef: (ref: string) => (ref === 'dev_phone' ? { n: 7 } : undefined) } as never;
  for (const [id, name] of [['ag_lukas', 'Lukas'], ['ag_paula', 'Paula']]) h.org.add(agent(id, name));
  const lukas = h.chats.create({ agentIds: ['ag_lukas'], createdBy: HUMAN_ID });
  const paula = h.chats.create({ agentIds: ['ag_paula'], createdBy: HUMAN_ID });
  const say = (conversationId: string, authorId: string, body: string) => {
    h.clock.advance(1_000);
    return h.chats.send({ conversationId, authorId, authorKind: 'agent', body });
  };
  const noted: string[] = [];
  const off = startReceiptNotes(h.services, {
    runs: () => h.services.dispatcher.activity(), // the harness's `running`, as compose/services.ts wires dispatcher.activity()
    note: (runId, text, lost) => { noted.push(runId); return addAppNote(runId, text, lost); },
  });
  const run = (agentId: string, runId: string, extra: Partial<AgentActivity> = {}) => { h.running.push({ agentId, runId, note: '', startedAt: 0, ...extra }); openAppNotes(runId); };
  return { ...h, lukas, paula, say, noted, off, run };
}

test('a read while my turn runs comes with its next tool result, once, and not again at my next wake; an idle agent is not woken', () => {
  const o = office();
  const mine = o.say(o.lukas.id, 'ag_lukas', 'The draft is ready.');
  const hers = o.say(o.paula.id, 'ag_paula', 'Invoices are sorted.');
  o.run('ag_lukas', 'run_rrn_a');
  const wakes = o.wakeRows().length;
  try {
    o.chats.markRead(o.lukas.id, HUMAN_ID, mine.seq, 'dev_phone'); // read on the phone while Lukas works
    o.chats.markRead(o.paula.id, HUMAN_ID, hers.seq); // Paula is idle
    const out = withAppNotes('run_rrn_a', { content: [{ type: 'text', text: 'ok' }] });
    assert.deepEqual(out.content, [
      { type: 'text', text: ['## Read by', NOTE, `- ${o.lukas.id} #${mine.seq} read 1.7`].join('\n') },
      { type: 'text', text: 'ok' },
    ], 'with the next tool result, before its output');
    o.say(o.lukas.id, 'ag_lukas', 'More.'); // the chat changes again: nothing new was read
    assert.deepEqual(takeAppNotes('run_rrn_a'), [], 'not told twice');
    assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'not again at the next wake');
    assert.deepEqual(o.noted, ['run_rrn_a'], 'Paula has no running turn: no note for her');
    const idle = readReceiptsSection(o.services, 'ag_paula');
    assert.match(idle ? idle.text : '', new RegExp(`- ${o.paula.id} #${hers.seq} read 1$`), 'her next wake tells her');
    assert.equal(o.wakeRows().length, wakes, 'a read wakes nobody');
    assert.deepEqual(o.urgent, []);
  } finally { closeAppNotes('run_rrn_a'); o.off(); }
});

test('a note the turn never got is taken back: the next wake tells it', () => {
  const o = office();
  const mine = o.say(o.lukas.id, 'ag_lukas', 'Done.');
  o.run('ag_lukas', 'run_rrn_b');
  o.chats.markRead(o.lukas.id, HUMAN_ID, mine.seq);
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '', 'queued as a note: marked told');
  closeAppNotes('run_rrn_b'); // the attempt ended before a tool result took it
  const section = readReceiptsSection(o.services, 'ag_lukas');
  assert.match(section ? section.text : '', new RegExp(`- ${o.lukas.id} #${mine.seq} read 1$`));
  o.off();
});

test('the live block is told as its attempt starts: a chat change before the first answer notes nothing again; never answered, all comes back', () => {
  const o = office();
  const mine = o.say(o.lukas.id, 'ag_lukas', 'Done.');
  o.chats.markRead(o.lukas.id, HUMAN_ID, mine.seq, 'dev_phone'); // read before the turn: its live block tells it
  const section = readReceiptsSection(o.services, 'ag_lukas');
  assert.match(section ? section.text : '', new RegExp(`- ${o.lukas.id} #${mine.seq} read 1.7$`));
  o.run('ag_lukas', 'run_rrn_c');
  const ungive = section ? section.given() : () => {}; // turn-attempt.ts: right as the attempt opens its notes
  try {
    const later = o.say(o.lukas.id, 'ag_lukas', 'Still working.'); // the chat changes while the model has not answered yet
    assert.deepEqual(takeAppNotes('run_rrn_c'), [], 'what the block tells is not noted a second time');
    assert.deepEqual(o.noted, []);
    o.chats.markRead(o.lukas.id, HUMAN_ID, later.seq, 'dev_phone'); // a newer read: noted (not taken – the attempt ends first)
    assert.deepEqual(o.noted, ['run_rrn_c']);
  } finally { closeAppNotes('run_rrn_c'); } // the note was never taken: back
  ungive(); // the model never answered: the block's receipt is back as well
  const again = readReceiptsSection(o.services, 'ag_lukas');
  assert.match(again ? again.text : '', new RegExp(`- ${o.lukas.id} #${mine.seq} read 1.7\\n- ${o.lukas.id} #${mine.seq + 1} read 1.7$`), 'both at the next wake');
  o.off();
});

test('an agent that left the chat hears no more of its old lines there', () => {
  const o = office();
  const mine = o.say(o.lukas.id, 'ag_lukas', 'Done.');
  o.chats.markRead(o.lukas.id, HUMAN_ID, mine.seq);
  assert.notEqual(readReceiptsSection(o.services, 'ag_lukas'), '');
  new ConversationRepo(o.services.db).leave(o.lukas.id, 'ag_lukas', o.clock.now());
  assert.equal(readReceiptsSection(o.services, 'ag_lukas'), '');
  o.off();
});

test('a split part, a queued run and off Beta get no note', () => {
  for (const beta of [true, false]) {
    const o = office(beta);
    const mine = o.say(o.lukas.id, 'ag_lukas', 'Done.');
    o.run('ag_lukas', `run_rrn_split_${beta}`, { split: { id: 'sp_1', groupId: 'g_1', idx: 1, of: 1, parentRunId: 'run_x', title: 'Part' } });
    o.run('ag_lukas', `run_rrn_queued_${beta}`, { queued: 'memory' });
    o.chats.markRead(o.lukas.id, HUMAN_ID, mine.seq);
    assert.deepEqual(o.noted, []);
    for (const id of [`run_rrn_split_${beta}`, `run_rrn_queued_${beta}`]) closeAppNotes(id);
    assert.equal(readReceiptsSection(o.services, 'ag_lukas') !== '', beta, 'its next wake tells it on Beta');
    o.off();
  }
});
