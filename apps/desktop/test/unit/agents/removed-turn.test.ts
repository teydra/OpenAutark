// 24.12.2026 (6.1.24): an agent that is removed works no further. Its running turn ends – by the app's button, by a colleague's or
// its own agents.archive, or by a removal on another linked PC, which brings 'agent.upserted' alone –, and with it its
// background commands, its cloud jobs and what Codex runs for its sessions; no turn follows and nobody is woken by them. Its
// task goes to its successor and is not paused. A restored agent and every other one work on.
// Its parts: splits/service.ts watch (test/unit/splits, test/unit/cloud/part-jobs-stop.test.ts).
// Owns: these checks with the real org, dispatcher, tasks and wake queue. Never: a real shell, engine or cloud.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { agentOrgTools } from '../../../src/runtime/tools/builtin/agents-org.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { RESOURCES } from '../store/helpers.ts';

type Job = { id: string; agentId: string };

/** Mia leads Tom and Eva. `jobs`: open cloud jobs, by the agent that started them. */
function company(t: TestContext, jobs: Job[] = []) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'removed-turn-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  const h = setup();
  const org = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const mia = org.create({ name: 'Mia', createdBy: HUMAN_ID });
  const tom = org.create({ name: 'Tom', managerId: mia.id, createdBy: HUMAN_ID });
  const eva = org.create({ name: 'Eva', managerId: mia.id, createdBy: HUMAN_ID });
  const ended: string[] = [];
  const cloud = { jobs: { open: () => jobs.filter((job) => !ended.includes(job.id)), stop: (id: string) => { ended.push(id); } } };
  const services = Object.assign(h.services, { org, cloud, paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text } });
  t.after(() => h.dispatcher.stop()); // also when a check fails: a dispatcher left running keeps the test run alive
  /** A person's line starts a turn of the agent. */
  const talk = async (agentId: string) => {
    const chat = h.chats.create({ agentIds: [agentId], createdBy: HUMAN_ID });
    h.chats.send({ conversationId: chat.id, body: 'Clean up the downloads.', authorId: HUMAN_ID });
    await flush();
    const turn = h.executor.last();
    assert.equal(turn.request.agent.id, agentId);
    return { chat, turn, runId: turn.request.runId };
  };
  const context = (agentId: string, runId: string) => ({
    agent: org.require(agentId), runId, mode: 'coding', signal: new AbortController().signal, status() {}, services,
  } as unknown as ToolContext);
  /** The row another PC sends: written by the sync, then this one event (devices/sync/tables.ts). */
  const removedElsewhere = (id: string) => {
    h.db.run('UPDATE agents SET archived_at = ?, updated_at = ? WHERE id = ?', [h.clock.now(), h.clock.now(), id]);
    h.bus.emit('agent.upserted', org.require(id));
  };
  const wakesOf = (id: string) => h.wakeRows().filter((row) => row.agent_id === id);
  return { h, org, mia, tom, eva, ended, talk, context, removedElsewhere, wakesOf };
}

const archiveTool = agentOrgTools.find((tool) => tool.name === 'agents.archive')!;

test('the button: the running turn ends at once, also with a call in flight, and no other follows', async (t) => {
  const { h, org, tom, eva, talk, wakesOf } = company(t);
  h.dispatcher.start();
  const other = await talk(eva.id);
  const { turn, runId } = await talk(tom.id);
  h.dispatcher.setCall({ agentId: tom.id, runId, callId: 'call_render' }, true); // a render of four minutes
  org.archive(tom.id, { by: HUMAN_ID });
  assert.equal(turn.request.signal.aborted, true, 'its engine and the call in flight end through this signal, Claude and Codex alike');
  assert.deepEqual([turn.request.control.stopKind, turn.request.control.taken], ['human', true], 'over for good, and no Stop of a person');
  await flush(20);
  assert.deepEqual([h.executor.calls.length, wakesOf(tom.id).length], [2, 0], 'nothing of it starts again');
  assert.equal(other.turn.request.signal.aborted, false, 'a colleague works on');
});

test('removed on another linked PC, where only the changed row arrives here', async (t) => {
  const { h, tom, talk, removedElsewhere, wakesOf } = company(t);
  h.dispatcher.start();
  const { turn } = await talk(tom.id);
  removedElsewhere(tom.id);
  assert.equal(turn.request.signal.aborted, true);
  await flush(20);
  assert.deepEqual([h.executor.calls.length, wakesOf(tom.id).length], [1, 0]);
});

test('a paused agent finishes its turn; removed, it does not', async (t) => {
  const { h, org, tom, talk } = company(t);
  h.dispatcher.start();
  const { turn, chat } = await talk(tom.id);
  org.update(tom.id, { status: 'paused' });
  assert.equal(turn.request.signal.aborted, false);
  h.chats.send({ conversationId: chat.id, body: 'And the desktop.', authorId: HUMAN_ID }); // waits for the end of the pause
  org.archive(tom.id, { by: HUMAN_ID });
  assert.equal(turn.request.signal.aborted, true);
  await flush(20);
  assert.equal(h.executor.calls.length, 1, 'what the pause held starts no turn either');
});

test('a colleague\'s agents.archive ends it at once; the turn of that colleague works on', async (t) => {
  const { h, org, mia, tom, talk, context } = company(t);
  h.dispatcher.start();
  const boss = await talk(mia.id);
  const { turn } = await talk(tom.id);
  const call = { agentId: mia.id, runId: boss.runId, callId: 'call_archive' };
  h.dispatcher.setCall(call, true);
  await archiveTool.run({ id: tom.id, reason: 'done' } as never, context(mia.id, boss.runId));
  assert.ok(org.require(tom.id).archivedAt);
  assert.equal(turn.request.signal.aborted, true);
  h.dispatcher.setCall(call, false);
  assert.equal(boss.turn.request.signal.aborted, false);
});

test('its own agents.archive: the call returns its result, then the turn ends', async (t) => {
  const { h, org, tom, talk, context } = company(t);
  h.dispatcher.start();
  const { turn, runId } = await talk(tom.id);
  const call = { agentId: tom.id, runId, callId: 'call_archive' };
  h.dispatcher.setCall(call, true);
  const out = await archiveTool.run({ id: tom.id, reason: 'my work is done' } as never, context(tom.id, runId));
  assert.ok(!out.isError && org.require(tom.id).archivedAt);
  await flush();
  assert.equal(turn.request.signal.aborted, false, 'never inside its own call');
  h.dispatcher.setCall(call, false);
  assert.equal(turn.request.signal.aborted, true);
  await flush(20);
  assert.equal(h.executor.calls.length, 1);
});

test('restored before that call is over, it works on', async (t) => {
  const { h, org, tom, talk, context } = company(t);
  h.dispatcher.start();
  const { turn, runId } = await talk(tom.id);
  const call = { agentId: tom.id, runId, callId: 'call_archive' };
  h.dispatcher.setCall(call, true);
  await archiveTool.run({ id: tom.id, reason: 'a mistake' } as never, context(tom.id, runId));
  org.restore(tom.id);
  h.dispatcher.setCall(call, false);
  await flush();
  assert.equal(turn.request.signal.aborted, false);
});

for (const successor of [true, false]) {
  test(`a turn on a task ends at once; the task ${successor ? 'goes to the successor, open and not paused' : 'waits for the person when nobody can take it'}`, async (t) => {
    const { h, org, mia, tom, eva, talk, wakesOf } = company(t);
    if (!successor) { org.archive(eva.id); org.update(tom.id, { managerId: undefined }); org.create({ name: 'Ben', createdBy: HUMAN_ID }); org.archive(mia.id); }
    h.dispatcher.start();
    const { chat, turn: first } = await talk(tom.id);
    first.finish();
    await flush();
    const task = h.tasks.create({ conversationId: chat.id, title: 'Sort the invoices', assigneeKind: 'agent', assigneeId: tom.id, createdBy: HUMAN_ID });
    h.services.wakes.wake({ agentId: tom.id, reason: 'task', conversationId: chat.id, taskId: task.id });
    await flush(20);
    const turn = h.executor.last();
    assert.equal(turn.request.taskId, task.id);
    org.archive(tom.id, { by: HUMAN_ID });
    assert.equal(turn.request.signal.aborted, true, 'not after the two minutes a task given away leaves');
    await flush(20);
    const now = h.tasks.get(task.id)!;
    assert.equal(now.status, successor ? 'open' : 'waiting');
    if (successor) assert.equal(now.assigneeId, mia.id);
    assert.equal(wakesOf(tom.id).length, 0);
    assert.ok(h.executor.calls.slice(h.executor.calls.indexOf(turn) + 1).every((next) => next.request.agent.id !== tom.id));
  });
}

test('its background commands end, also one whose turn is long over, and wake nobody; a colleague\'s runs on', async (t) => {
  const { h, org, tom, eva, context, wakesOf } = company(t);
  h.dispatcher.start();
  const children: Array<{ signal: AbortSignal; close: () => void }> = [];
  t.after(() => { for (const child of children) child.close(); });
  const shell = fileTools({ shell: (_command, options) => {
    const child = Object.assign(new EventEmitter(), { pid: 100 + children.length, stdout: new EventEmitter(), stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => setImmediate(() => child.emit('close', null)), { once: true });
    children.push({ signal: options.signal!, close: () => child.emit('close', null) });
    return child as never;
  } }).find((tool) => tool.name === 'shell.exec')!;
  for (const id of [tom.id, eva.id]) await shell.run({ command: 'npm run build', background: true } as never, context(id, `run_${id}`));
  org.archive(tom.id, { by: HUMAN_ID });
  assert.deepEqual(children.map((child) => child.signal.aborted), [true, false]);
  await flush(20);
  assert.deepEqual([h.executor.calls.length, wakesOf(tom.id).length], [0, 0]);
});

test('a command its turn still held ends too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { org, tom, context, h } = company(t);
  h.dispatcher.start();
  let signal: AbortSignal | undefined;
  const child = Object.assign(new EventEmitter(), { pid: 100, stdout: new EventEmitter(), stderr: null, kill: () => true });
  t.after(() => { child.emit('close', null); });
  const shell = fileTools({ shell: (_command, options) => { signal = options.signal; return child as never; } }).find((tool) => tool.name === 'shell.exec')!;
  const asked = shell.run({ command: 'npm test' } as never, context(tom.id, 'run_1'));
  for (let minute = 0; minute < 5; minute++) { await flush(); t.mock.timers.tick(60_000); }
  assert.match((((await asked) as { content: Array<{ text: string }> }).content[0]).text, /wait: "run_\w+"/, 'it runs on and is held');
  assert.equal(signal!.aborted, false);
  org.archive(tom.id, { by: HUMAN_ID });
  assert.equal(signal!.aborted, true);
});

test('its cloud jobs end with it', (t) => {
  const jobs: Job[] = [];
  const { h, org, tom, eva, ended } = company(t, jobs);
  jobs.push({ id: 'job_tom', agentId: tom.id }, { id: 'job_eva', agentId: eva.id });
  h.dispatcher.start();
  org.archive(tom.id, { by: HUMAN_ID });
  assert.deepEqual(ended, ['job_tom']);
});

test('a cloud job that ran on for an agent removed while Autark was off here ends at the start', (t) => {
  const jobs: Job[] = [];
  const { h, tom, eva, ended, removedElsewhere } = company(t, jobs);
  jobs.push({ id: 'job_tom', agentId: tom.id }, { id: 'job_eva', agentId: eva.id });
  removedElsewhere(tom.id); // nothing listens yet
  assert.deepEqual(ended, []);
  h.dispatcher.start();
  assert.deepEqual(ended, ['job_tom']);
});

test('its sessions leave their engine once its turn is over, so Codex ends what they still run; the bindings stay for a restore', async (t) => {
  const { h, org, tom, eva, talk } = company(t);
  h.dispatcher.start();
  const { turn } = await talk(tom.id);
  const sessions = new SessionStore(h.db);
  const bind = (agentId: string, conversationId: string, ref: string) => sessions.save({ agentId, conversationId, engine: 'codex', accountId: 'acc_1', ref, cursorSeq: 0, generation: 1, updatedAt: 1 });
  bind(tom.id, 'main', 'th_tom');
  bind(tom.id, 'split:spl_1', 'th_part');
  bind(eva.id, 'main', 'th_eva');
  const left: string[] = [];
  Object.assign(h.services, {
    accounts: { get: (id: string) => ({ id }) },
    engines: { get: () => ({ unload: async (account: { id: string }, ref: string) => { assert.ok(turn.done, 'never under a running turn'); left.push(`${account.id} ${ref}`); } }) },
  });
  org.archive(tom.id, { by: HUMAN_ID });
  assert.deepEqual(left, []);
  await flush(20);
  assert.deepEqual(left, ['acc_1 th_tom'], 'a part\'s session goes with the part (splits/release.ts)');
  assert.equal(sessions.get(tom.id, 'main', 'codex')?.ref, 'th_tom');
});
