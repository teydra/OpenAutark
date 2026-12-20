// Einfach-Runde 2 point 3 (owner 30.11.2026: "the runtime does all of it when a subscription is used up, not the chats – it
// never really aborts"): a turn that meets an account outage (a usage limit, nothing reachable) is no failure – its run ends
// 'interrupted', nothing goes to the chat (no failed bubble, no Paused line), and its outcome carries `wait`: its wake goes
// back (agents/dispatch-runs.ts) with the restart line (what went wrong, when) and runs the moment an account can
// (agents/dispatch-gate.ts). After a tool whose effect is unknown it still goes back, its line saying the turn was cut and
// the agent checks what it already did. A timeout or internal error goes back too and keeps its bubble; a setup error never
// goes back and keeps its bubble with Retry.
// Owns: these assertions only. Never: real engines, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { isRestartNote, RESTART_MAX } from '../../../src/runtime/agents/restart-note.ts';
import { healsItself } from '../../../src/runtime/agents/outages.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { STALL_IDLE_MS, stallError } from '../../../src/runtime/agents/stall-watch.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { setup, type Script } from './fixture.ts';

const LOST: EngineTurnResult = { text: '', stop: 'error', error: { code: 'unavailable', message: 'The connection to Claude Code was lost.' } };
const LIMIT: EngineTurnResult = { text: '', stop: 'limit', error: { code: 'rate_limited', message: 'The usage limit of this account was reached.', retryAfterMs: 4 * 3600_000 } };
const LOST_NOTE = /^My last turn stopped: .+ was not reachable at \d\d:\d\d \(The connection to Claude Code was lost\)\. I run again with the same context\.$/;
const LIMIT_NOTE = /^My last turn hit the plan's limit at \d\d:\d\d\. I am running again after the limit reset\.$/;

function rig() {
  const h = setup();
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const accounts: Account[] = [{ ...h.account, state: 'ok' }];
  Object.assign(h.services, { runs: journal, router: { route: async () => h.route } });
  Object.assign(h.services.accounts, { list: () => accounts, markLimited: () => {}, markUnavailable: () => false });
  Object.assign(h.services.catalog, { list: () => [] });
  // The input reaches the newest line, as a real turn's does: its answer's block is not held for lines it saw (agents/pre-send.ts).
  Object.assign(h.context, { delta: () => ({ text: 'Lena: see the attached PDF', images: [], lastSeq: h.chats.messages(h.chat.id, { limit: 200 }).at(-1)?.seq ?? 0 }) });
  let runs = 0;
  const turn = async (script: EngineTurnResult | Script) => {
    h.state.script = typeof script === 'function' ? script : async () => script;
    h.wakes.done(h.wakes.claim(h.tom.id, Number.MAX_SAFE_INTEGER).map((wake) => wake.id));
    return new TurnExecutor(() => h.services).execute(h.request({ runId: `run_${++runs}` }));
  };
  const own = () => h.chats.messages(h.chat.id, { limit: 200 }).filter((message) => message.authorId === h.tom.id && message.kind === 'text');
  const statusLines = () => h.chats.messages(h.chat.id, { limit: 200 }).filter((message) => message.kind === 'status' && /Paused|continues by itself/.test(message.body));
  return { ...h, journal, turn, own, statusLines };
}

test('healsItself: outages, usage limits and transient engine errors – never a setup the person must change or a Stop', () => {
  assert.equal(healsItself({ code: 'unavailable' }), true);
  assert.equal(healsItself({ code: 'unavailable', details: { setup: true } }), false);
  assert.equal(healsItself({ code: 'rate_limited' }), true);
  assert.equal(healsItself({ code: 'timeout' }), true);
  assert.equal(healsItself({ code: 'internal' }), true);
  assert.equal(healsItself({ code: 'internal', details: { setup: true } }), false);
  assert.equal(healsItself({ code: 'cancelled' }), false);
  assert.equal(healsItself(undefined), false);
});

for (const [name, failure, note] of [['an engine outage', LOST, LOST_NOTE], ['a usage limit', LIMIT, LIMIT_NOTE]] as const) {
  test(`${name} in a chat turn is no failure: nothing goes to the chat, the run is cut, its wake goes back with the restart line`, async () => {
    const h = rig();
    h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Summarize the report' });
    const first = await h.turn(failure);
    assert.equal(first.status, 'interrupted');
    assert.equal(first.messageId, undefined);
    assert.equal(h.journal.get(first.runId)?.status, 'interrupted', 'not marked failed');
    assert.match(first.wait?.note ?? '', note, 'what went wrong and why it runs again (restart-note.ts)');
    assert.ok(isRestartNote(first.wait!.note) && first.wait!.note.length <= RESTART_MAX);
    assert.deepEqual(h.own(), [], 'no red bubble');
    assert.deepEqual(h.statusLines(), [], 'no Paused line');

    h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'And the appendix' });
    const again = await h.turn(failure);
    assert.ok(again.wait, 'it goes back again');
    assert.deepEqual([h.own().length, h.statusLines().length], [0, 0]);

    const done = await h.turn({ text: `<chat to="${h.chat.id}">Here is the summary.</chat>`, stop: 'done' });
    assert.equal(done.wait, undefined);
    assert.deepEqual(h.own().map((message) => [message.state, message.body]), [['final', 'Here is the summary.']]);
  });
}

test('an account outage after a tool whose effect is unknown still goes back – cut, and the agent checks what it already did; partial text stays in the run journal', async () => {
  const h = rig();
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Export the report' });
  const cut = await h.turn(async (input) => {
    input.onEvent({ type: 'tool_start', callId: 'export', name: 'Bash', args: { command: 'export-report' }, own: true });
    input.onEvent({ type: 'text', delta: 'Exporting now' });
    return LOST; // the tool result never arrived
  });
  assert.equal(cut.status, 'interrupted');
  assert.equal(cut.messageId, undefined, 'no bubble, also with partial text');
  assert.match(cut.wait?.note ?? '', /^My last turn was cut off at \d\d:\d\d \(.*The connection to Claude Code was lost\)\. I check what it already did, then continue\.$/);
});

test('an engine timeout counts as the provider\'s outage (engines/provider-outage.ts): no bubble, it goes back', async () => {
  const h = rig();
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Summarize the report' });
  const timedOut = await h.turn({ text: '', stop: 'error', error: { code: 'timeout', message: 'Engine timed out.' } });
  assert.deepEqual([timedOut.status, timedOut.messageId, timedOut.wait !== undefined], ['interrupted', undefined, true]);
});

test('other failures keep their bubble with its error: an internal error goes back too, a setup error and an internal error after unknown effects do not', async () => {
  const cases: Array<[string, EngineTurnResult | Script, boolean]> = [
    ['internal', { text: '', stop: 'error', error: { code: 'internal', message: 'Engine exited.' } }, true],
    ['setup', { text: '', stop: 'error', error: { code: 'unavailable', message: 'Setup must change.', details: { setup: true } } }, false],
    ['internal after unknown effects', async (input) => {
      input.onEvent({ type: 'tool_start', callId: 'export', name: 'Bash', args: { command: 'export-report' }, own: true });
      return { text: '', stop: 'error', error: { code: 'internal', message: 'Engine exited.' } };
    }, false],
  ];
  for (const [name, failure, back] of cases) {
    const h = rig();
    h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Export the report' });
    const failed = await h.turn(failure);
    assert.equal(failed.status, 'failed', name);
    assert.ok(failed.messageId, name);
    const bubble = h.chats.message(failed.messageId!)!;
    assert.equal(bubble.state, 'failed', name);
    assert.ok(bubble.meta.error, `${name}: the reason is shown`);
    assert.equal(failed.wait !== undefined, back, `${name}: goes back`);
  }
});

test('a task turn\'s outage goes back too, its restart line names the task, and no line goes to its chat', async () => {
  const h = rig();
  const task = h.tasks.create({ conversationId: h.chat.id, title: 'Cut the intro', assigneeKind: 'agent', assigneeId: h.tom.id, createdBy: 'human' });
  h.state.script = async () => LOST;
  const outcome = await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_task', taskId: task.id, reason: 'task' }));
  assert.equal(outcome.status, 'interrupted');
  assert.match(outcome.wait?.note ?? '', /^My last turn on "Cut the intro" stopped: /);
  assert.deepEqual(h.statusLines(), []);
});

test('09.12.2026 (task 3.4.32): a turn cut for silence is the one outage the person is told – one plain line, no cooling, its wake still goes back', async () => {
  const h = rig();
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Summarize the report' });
  const cut = await h.turn({ text: '', stop: 'error', error: stallError(STALL_IDLE_MS) });
  assert.equal(cut.status, 'failed');
  assert.ok(cut.messageId, 'a line, not a silent retry loop');
  const bubble = h.chats.message(cut.messageId!)!;
  assert.equal(bubble.state, 'failed');
  assert.equal(bubble.meta.error, 'The model stopped answering (nothing for 10 minutes).');
  assert.ok(cut.wait, 'the wake goes back (with the doubling pause), as for any engine error that heals itself');
  assert.match(cut.wait!.note, /^My last turn stopped: .+ gave no output for 10 minutes/);
});
