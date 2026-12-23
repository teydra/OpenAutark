// Round 12 (16.12.2026): after a restart nothing that was due silently disappears – the whole chain as main.ts runs it.
//  * overdue schedules: tasks/due.ts at the clock's start (wakes/clock.ts start → tick) wakes ONE run per task, with its task,
//    in the same transaction that stamps ledger.ringedAt and moves a repeating task past now (shared/model/repeat.ts
//    nextRepeat) – several missed rounds are one run, not a burst;
//  * interrupted runs: recoverTurns (agents/turn-wakes.ts → runs/journal.ts reconcile) marks a run without a terminal record
//    interrupted and its open effect unknown; ownership.recover wakes its task once, and the recap the resumed turn reads says
//    "verify before repeating" for that call instead of rerunning it (context/recent-actions.ts).
// Owns: these assertions only. Never: real timers or engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { recoverTurns } from '../../../src/runtime/agents/turn-wakes.ts';
import { recapText, recentActions } from '../../../src/runtime/context/recent-actions.ts';
import { TaskTimes } from '../../../src/runtime/tasks/due.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { agent, harness } from '../chat/harness.ts';

const M = 60_000;
const H = 60 * M;

/** A fresh start of the app over the same database: its task times join the one clock, which starts. */
function startApp(h: ReturnType<typeof harness>): void {
  new TaskTimes(h.services as ConstructorParameters<typeof TaskTimes>[0]).join(h.scheduler);
  h.scheduler.start();
}

test('the app was off over a due time: exactly one run at the start, with its task', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const task = h.tasks.create({ title: 'Send the report', notes: 'to Paul', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: h.clock.now() + H });
  h.clock.advance(3 * H); // Autark was closed when its time came
  startApp(h);
  const runs = () => h.wakeRows().filter((row) => row.reason === 'schedule');
  assert.equal(runs().length, 1, 'one run');
  assert.equal(runs()[0].task_id, task.id, 'with its task');
  assert.match(runs()[0].note!, /I noted for myself: "Send the report" – to Paul\. Now it is .* Ran 2 h late: Autark was not running\./);
  h.times.run(h.clock.now());
  assert.equal(runs().length, 1, 'stamped: a second pass adds none');
});

test('three missed intervals of a repeating task: one run, not three, and the next time is ahead', () => {
  const h = harness();
  h.org.add(agent('ag_ida', 'Ida'));
  const first = h.clock.now() + H;
  const task = h.tasks.create({ title: 'Check the inbox', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida', at: first, repeat: '1h' });
  h.clock.advance(3 * H + 10 * M); // off over the rounds at +1 h, +2 h and +3 h
  startApp(h);
  h.times.run(h.clock.now());
  assert.equal(h.wakeRows().filter((row) => row.task_id === task.id && row.reason === 'schedule').length, 1, 'one run');
  const row = h.tasks.get(task.id)!;
  assert.equal(row.at, first + 3 * H, 'the next round is the first after now');
  assert.ok(row.at! > h.clock.now());
});

test('a run whose journal has no terminal record is resumed once and its unknown call is not repeated blindly', () => {
  const h = harness();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  (h.services as { runs: RuntimeServices['runs'] }).runs = runs as unknown as RuntimeServices['runs'];
  h.org.add(agent('ag_ida', 'Ida'));
  const task = h.tasks.create({ title: 'Publish the package', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida' });
  runs.start({ id: 'run_cut', agentId: 'ag_ida', trigger: 'task', taskId: task.id });
  runs.item('run_cut', { kind: 'tool_call', name: 'files.read', data: { callId: 'c1', summary: 'Read package.json' }, effectStatus: 'none' });
  runs.item('run_cut', { kind: 'tool_result', name: 'files.read', data: { callId: 'c1', ok: true }, effectStatus: 'none' });
  runs.item('run_cut', { kind: 'tool_call', name: 'shell.exec', data: { callId: 'c2', summary: 'Run: npm publish' }, effectStatus: 'none' });
  // the app dies here: no result for c2, no finish

  const { runs: recovered } = recoverTurns(h.services);
  assert.deepEqual(recovered.runIds, ['run_cut']);
  assert.equal(runs.get('run_cut')!.status, 'interrupted', 'marked interrupted');
  h.ownership.recover({ interruptedRuns: recovered.runIds });
  h.ownership.recover({ interruptedRuns: recovered.runIds }); // a second pass must not double it
  const resumed = h.wakeRows().filter((row) => row.task_id === task.id); // the restart note merges into the task's one wake
  assert.equal(resumed.length, 1, 'resumed once');
  assert.match(resumed[0].note!, /"Publish the package" was cut off \(the app restarted\)\. I check what it already did/);

  const recap = recapText(recentActions(h.services, { agentId: 'ag_ida', taskId: task.id }), 'UTC')!;
  assert.match(recap, /files\.read: Read package\.json → done/, 'the completed result is kept');
  assert.match(recap, /shell\.exec: Run: npm publish → effect unknown – I verify before repeating/, 'the in-flight call is unknown, not rerun');
  assert.deepEqual(recoverTurns(h.services).runs.runIds, [], 'a later start finds nothing left to resume');
});

test('what goes on after a start is counted: a task and a chat alike, a chat once per agent, one whose agent is gone not (6.1.10)', () => {
  const h = harness();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  (h.services as { runs: RuntimeServices['runs'] }).runs = runs as unknown as RuntimeServices['runs'];
  for (const [id, name] of [['ag_ida', 'Ida'], ['ag_tom', 'Tom'], ['ag_old', 'Olga']]) h.org.add(agent(id, name));
  const task = h.tasks.create({ title: 'Publish the package', assigneeKind: 'agent', assigneeId: 'ag_ida', createdBy: 'ag_ida' });
  const chat = h.chats.create({ agentIds: ['ag_ida', 'ag_tom', 'ag_old'], createdBy: 'human' });
  const cut = (id: string, agentId: string, where: { taskId?: string; conversationId?: string }) => { runs.start({ id, agentId, trigger: 'message', ...where }); return id; };
  const go = (...runIds: string[]) => h.ownership.recover({ interruptedRuns: runIds });
  assert.equal(go(), 0, 'nothing was cut off');
  assert.equal(go(cut('run_1', 'ag_ida', { conversationId: chat.id })), 1, "a chat's turn");
  assert.equal(go('run_1'), 1, 'its wake is there already: it goes on all the same');
  const both = [cut('run_2', 'ag_ida', { conversationId: chat.id }), cut('run_3', 'ag_tom', { conversationId: chat.id })];
  assert.equal(go('run_1', ...both, cut('run_4', 'ag_ida', { taskId: task.id })), 3, 'two agents in one chat and a task');
  h.org.add(agent('ag_old', 'Olga', { archivedAt: 1 }));
  assert.equal(go(cut('run_5', 'ag_old', { conversationId: chat.id })), 0, 'nobody is there to go on');
});
