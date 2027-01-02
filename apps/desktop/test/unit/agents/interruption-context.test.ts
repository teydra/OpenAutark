// Owns: the one cut-off note (interruptionNote: `[note · <time>] ` and the restart line of agents/restart-note.ts, and what
// it already did) and the one label of every note (noteLines), through real persisted runs and the turn input builder.
// Never: uses live engines, accounts, network connections or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { BRIEF_INTERRUPTION_MS, interruptionNote, recordTurnInput } from '../../../src/runtime/agents/interruption-context.ts';
import { restartNote } from '../../../src/runtime/agents/restart-note.ts';
import { buildTurn, planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { setup } from './fixture.ts';

/** The recovery wake's note (system/install-record.ts): a restart line, which the cut-off note replaces. */
const WAKE_LINE = restartNote({ cause: 'restart' });

async function rig() {
  const h = setup();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  h.services.runs = runs;
  const original = h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Export the report' });
  const request = h.request({ runId: 'run_old' });
  const plan = (await planTurn(h.services, request))!;
  runs.start({ id: request.runId, agentId: h.tom.id, conversationId: h.chat.id, trigger: 'message' });
  recordTurnInput(h.services, plan, request, original.seq);
  const fail = (error = 'Internet connection lost') => runs.finish(request.runId, { status: 'failed', error });
  const next = h.request({ runId: 'run_next', reason: 'retry' });
  const context = (patch = {}, recap?: string) => interruptionNote(h.services, plan, { ...next, ...patch }, h.chats.messages(h.chat.id, { limit: 1 })[0].seq, 'UTC', recap);
  return { ...h, journal: runs, original, plan, fail, next, context };
}

test('a longer pause puts one note with the real cause and the time since before the actual input; the recovery wake note is folded in', async () => {
  const h = await rig();
  h.fail();
  h.clock.advance(BRIEF_INTERRUPTION_MS);
  h.services.context.delta = () => ({ text: 'CEO: Export the report', images: [], lastSeq: h.original.seq });
  const retry = { ...h.next, notes: [{ at: h.clock.now(), text: WAKE_LINE, reason: 'retry' as const }] };
  const turn = await buildTurn(h.services, h.plan, retry, h.route, []);
  const text = turn.input.map(part => part.type === 'text' ? part.text : '').join('');
  // the line the wake carried is the cut-off note's line (never a second wording, never said twice)
  assert.match(text, new RegExp(`\\[note · [^\\]]+\\] ${WAKE_LINE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.ok(text.indexOf(WAKE_LINE) < text.indexOf('CEO: Export the report'), 'the note comes before the input');
  assert.equal(text.split('My last turn').length, 2, 'said once');
});

test('a new CEO message and a cron event are visible even during a brief interruption', async () => {
  const h = await rig();
  h.fail();
  h.clock.advance(1000);
  const cronAt = h.clock.now();
  h.clock.advance(1000);
  const message = h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'What is happening?' });
  const context = h.context({ reason: 'message', notes: [{ at: cronAt, text: 'Send the invoice', reason: 'schedule' }] })!;
  assert.match(context, /My last turn stopped at .+ with an error: Internet connection lost\. I run again with the same context\.$/, 'new input since: the cut is said');
  assert.ok(message.seq > 0);
  assert.doesNotMatch(context, /What is happening\?|Send the invoice/, 'the lines and notes come below as themselves');
});

test('success clears the interruption context and another thread never inherits it', async () => {
  const h = await rig();
  h.fail();
  h.clock.advance(120_000);
  const other = h.chats.create({ agentIds: [h.tom.id], createdBy: 'human' });
  const otherPlan = (await planTurn(h.services, h.request({ conversationId: other.id })))!;
  assert.equal(interruptionNote(h.services, otherPlan, h.next, 0, 'UTC'), undefined);
  h.journal.start({ id: 'run_done', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'retry' });
  h.journal.finish('run_done', { status: 'done' });
  assert.equal(h.context(), undefined);
});

test('repeated failures retain the original pause and redact the cause', async () => {
  const h = await rig();
  h.fail();
  h.clock.advance(3600_000);
  h.journal.start({ id: 'run_retry', agentId: h.tom.id, conversationId: h.chat.id, trigger: 'retry' });
  recordTurnInput(h.services, h.plan, { ...h.next, runId: 'run_retry' }, h.original.seq);
  h.journal.finish('run_retry', { status: 'failed', error: 'Limit secret-value reached' });
  h.services.secrets.redact = text => text.replaceAll('secret-value', '[redacted]');
  h.clock.advance(1000);
  const context = h.context()!;
  assert.match(context, /Limit \[redacted\] reached/);
  assert.doesNotMatch(context, /secret-value/);
});

test('FIXREAL 5: a reminder about a quest brings the quest as it stands now in its own input text – whatever the live block keeps', async () => {
  const h = setup();
  h.services.runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const quest = h.tasks.create({ kind: 'quest', title: 'Einkauf prüfen', doneWhen: 'einkauf.txt ist noch da', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: h.tom.id });
  h.tasks.create({ title: 'Datei ansehen', parentId: quest.id, assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: h.tom.id });
  const request = h.request({ runId: 'run_note', reason: 'schedule', taskId: quest.id, notes: [{ text: 'Jetzt prüfen, ob einkauf.txt noch da ist.', at: h.clock.now(), reason: 'schedule' }], origin: { source: 'schedule:sch_1', label: 'Reminder' } });
  const plan = (await planTurn(h.services, request))!;
  const turn = await buildTurn(h.services, plan, request, h.route, []);
  const text = turn.input.map((part) => part.type === 'text' ? part.text : '').join('');
  assert.ok(text.includes(`"Einkauf prüfen"] Jetzt prüfen, ob einkauf.txt noch da ist.\nNow:\nEinkauf prüfen · ${quest.id} – done when einkauf.txt ist noch da.\nPerson: 0 open\nMe:\n  - "Datei ansehen" · task_`), text);

  // FIXREAL second round 3: a live block that carries the quest's section this turn (a new session) – the note does not repeat it.
  const current = { name: 'task', text: `## Current quest\n${quest.id} · open\nNow:\nEinkauf prüfen · ${quest.id} – done when einkauf.txt ist noch da.` };
  h.services.context.prompt = (() => ({ stable: 'stable', volatile: current.text, sections: [current] })) as never;
  const once = await buildTurn(h.services, plan, request, h.route, []);
  const input = once.input.map((part) => part.type === 'text' ? part.text : '').join('');
  assert.ok(input.includes('"Einkauf prüfen"] Jetzt prüfen, ob einkauf.txt noch da ist.') && !input.includes('\nNow:\n'), input);
  assert.ok(once.prompt.volatile.includes('## Current quest'), 'one copy – in the live block');
});
