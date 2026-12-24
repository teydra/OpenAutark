// 2.1.204 (23.12.2026): the person's "Stop all" (agents/work-stop.ts) ends every background command of shell.exec, also one
// whose turn is long over and that has no task. Its agent reads that once, after the Resume, also when it was just waiting for
// that command (a task paused with it: tasks/stop-notices.test.ts). A restart, too, leaves one word of a command: that its
// outcome is unknown.
// Owns: these checks with the real latch, dispatcher and wake queue. Never: a real shell, an engine.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { bindWorkStop, endWork, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { recoverBackground, stopBackgroundOf } from '../../../src/runtime/tools/builtin/background.ts';
import { fileTools } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

function stage(t: TestContext) {
  const data = mkdtempSync(path.join(os.tmpdir(), 'stop-all-'));
  t.after(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }));
  const h = setup();
  h.org.add(agent('ag_tom', 'Tom'));
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' });
  const services = Object.assign(h.services, { paths: { workspace: process.cwd(), data }, secrets: { redact: (text: string) => text } });
  const stop = new WorkStop({ services: () => h.services });
  bindWorkStop(h.services, stop);
  h.dispatcher.start();
  t.after(() => h.dispatcher.stop()); // also when a check fails: a dispatcher left running keeps the whole test run alive
  const children: Array<{ signal: AbortSignal; close: (code: number | null) => void }> = [];
  t.after(() => { for (const child of children) child.close(null); }); // so does a command still open then: its time limit is an hour
  const tool = fileTools({ shell: (_command, options) => {
    const child = Object.assign(new EventEmitter(), { pid: 100 + children.length, stdout: new EventEmitter(), stderr: null, kill: () => true });
    options.signal?.addEventListener('abort', () => setImmediate(() => child.emit('close', null)), { once: true });
    if (options.signal?.aborted) setImmediate(() => child.emit('close', null));
    children.push({ signal: options.signal!, close: (code) => child.emit('close', code) });
    return child as never;
  } }).find((item) => item.name === 'shell.exec')!;
  /** A background command whose turn is over; `taskId`: of that task. */
  const start = async (taskId?: string) => {
    const out = await tool.run({ command: 'npm run build', background: true } as never, {
      agent: { id: 'ag_tom', name: 'Tom' }, runId: 'run_1', conversationId: chat.id, mode: 'coding', signal: new AbortController().signal, status() {}, services, ...(taskId ? { taskId } : {}),
    } as unknown as ToolContext);
    return /as (bg_\w+)/.exec((out.content[0] as { text: string }).text)![1];
  };
  const notes = () => h.executor.calls.flatMap((call) => call.request.notes);
  const wakes = () => h.services.wakes.list('ag_tom');
  return { h, stop, children, start, notes, wakes, tool, services };
}

test('"Stop all" ends a background command whose turn is over; its agent reads that once, after the Resume', async (t) => {
  const { h, stop, children, start, notes, wakes } = stage(t);
  const id = await start();
  stop.stop();
  assert.equal(children[0].signal.aborted, true, 'at once');
  await flush(20);
  assert.deepEqual([h.executor.calls.length, wakes().length], [0, 1], 'nothing starts while all is stopped');
  stop.resume();
  await flush(20);
  assert.equal(h.executor.calls.length, 1);
  const said = notes().filter((note) => note.text.includes(id));
  assert.equal(said.length, 1);
  assert.match(said[0].text, /My background command "npm run build" \(bg_\w+\) was stopped: the person had stopped all agent work\./);
  h.executor.last().finish();
  await flush();
  assert.equal(wakes().length, 0);
  await h.dispatcher.stop();
});

test('5.1.19: this device left its company: its background command ends for that reason, not as the person\'s stop, and wakes nobody', async (t) => {
  const { h, children, start, wakes } = stage(t);
  await start();
  endWork(h.services, 'This device was removed from the company.');
  assert.equal(children[0].signal.aborted, true, 'at once');
  await flush(20);
  assert.deepEqual([h.executor.calls.length, wakes().length], [0, 0]);
  await h.dispatcher.stop();
});

test('an agent that waits for its command when "Stop all" comes reads after the Resume that it was stopped', async (t) => {
  const { h, stop, start, notes, tool, services } = stage(t);
  const id = await start();
  const turn = new AbortController();
  const waiting = tool.run({ wait: id, seconds: 300 } as never, {
    agent: { id: 'ag_tom', name: 'Tom' }, runId: 'run_2', mode: 'coding', signal: turn.signal, status() {}, services,
  } as unknown as ToolContext);
  await flush(5);
  stop.stop();
  turn.abort(); // as "Stop all" does in the same moment: nobody reads what the wait answers
  await waiting;
  await flush(20);
  stop.resume();
  await flush(20);
  const said = notes().filter((note) => note.text.includes(id));
  assert.equal(said.length, 1);
  assert.match(said[0].text, /the person had stopped all agent work/);
  h.executor.last().finish();
  await h.dispatcher.stop();
});

const silent = (id: string) => ({ agentId: 'ag_tom', reason: 'schedule' as const, coalesceKey: `command:${id}`, note: `${id} shows no sign of work` });

test('a turn that took the word that a command is silent and is cut after its end starts again with the end alone', async (t) => {
  const { h, start, children, notes } = stage(t);
  Object.assign(h.services.runs, { items: () => [] }); // the cut turn had done nothing: it gets one more try
  const id = await start();
  h.services.wakes.wake(silent(id));
  await flush(20);
  assert.deepEqual(notes().map((note) => note.text), [`${id} shows no sign of work`]);
  children[0].close(0);
  await flush(20);
  h.executor.last().finish({ status: 'interrupted' });
  await flush(20);
  assert.equal(h.executor.calls.length, 2);
  const again = h.executor.last().request.notes.map((note) => note.text).join('\n\n');
  assert.equal(again.split(`(${id}) ended`).length, 2, again);
  assert.doesNotMatch(again, /no sign of work/);
  h.executor.last().finish();
  await flush();
});

test('the same when Autark itself ended in that turn, after the end of the command or after "Stop all"', async (t) => {
  for (const how of ['ended', 'stopped'] as const) {
    const { h, stop, start, children, wakes } = stage(t);
    h.dispatcher.setHalted!(true);
    const id = await start();
    h.services.wakes.wake(silent(id));
    assert.equal(h.services.wakes.claim('ag_tom').length, 1, 'a turn takes it');
    if (how === 'ended') children[0].close(0); else stop.stop();
    await flush(20);
    h.services.wakes.reconcile(); // the next start
    const left = wakes().map((wake) => wake.note ?? '').join('\n\n');
    assert.equal(left.split(`(${id}) ${how === 'ended' ? 'ended' : 'was stopped'}`).length, 2, left);
    assert.doesNotMatch(left, /no sign of work/);
    await h.dispatcher.stop();
  }
});

test('after a restart the unread word that a command is silent gives way to the one that its outcome is unknown', async (t) => {
  const { h, start, children, wakes } = stage(t);
  h.dispatcher.setHalted!(true); // nobody reads
  const id = await start();
  h.services.wakes.wake({ agentId: 'ag_tom', reason: 'schedule', coalesceKey: `command:${id}`, note: `${id} shows no sign of work` });
  h.services.wakes.wake({ agentId: 'ag_tom', reason: 'schedule', coalesceKey: 'command:bg_other', note: 'bg_other ended' });
  assert.equal(recoverBackground(h.services), 1);
  const left = wakes().map((wake) => wake.note ?? '');
  assert.equal(left.length, 2, 'another command keeps its word');
  assert.equal(left.some((note) => note.includes(id)), false);
  assert.equal(left.filter((note) => /outcome is unknown/.test(note)).length, 1);
  children[0].close(0);
  await flush(20);
  await h.dispatcher.stop();
});

test('Autark ends while it keeps the end of a command, or the word after the restart: its agent reads one word of it, never two', async (t) => {
  /** Autark ends right before the row of the command goes. */
  const dies = () => {
    const { delete: gone } = KvRepo.prototype;
    return t.mock.method(KvRepo.prototype, 'delete', function (this: KvRepo, ...row: Parameters<typeof gone>) {
      if (row[0] === 'shell.background') throw new Error('Autark ended here');
      return gone.apply(this, row);
    });
  };
  for (const how of ['ended', 'stopped', 'after the restart'] as const) {
    const { h, stop, start, children, wakes } = stage(t);
    const said = () => wakes().map((wake) => wake.note ?? '').join('\n\n');
    h.dispatcher.setHalted!(true); // nobody reads
    const id = await start();
    h.services.wakes.wake(silent(id));
    const crash = dies();
    if (how === 'ended') children[0].close(0);
    if (how === 'stopped') stop.stop();
    if (how === 'after the restart') recoverBackground(h.services);
    await flush(20);
    assert.ok(crash.mock.callCount() > 0, how);
    crash.mock.restore();
    recoverBackground(h.services); // the next start
    const left = said();
    assert.deepEqual([left.split('npm run build').length - 1, /no sign of work/.test(left)], [1, false], `${how}: ${left}`);
    recoverBackground(h.services);
    assert.equal(said(), left, 'nothing more at the one after it');
    if (how === 'after the restart') children[0].close(0);
    await flush(20);
    await h.dispatcher.stop();
  }
});

test('Autark ends in the middle of "Stop all", before it reached the command: the next start says that it was stopped, not that its outcome is unknown', async (t) => {
  const { h, stop, children, start, notes, wakes, services } = stage(t);
  h.dispatcher.setHalted!(true); // nobody reads
  const id = await start();
  services.wakes.wake(silent(id));
  // Only the latch was kept: that start of Autark reads it back (compose/services.ts) and finds the command's row.
  bindWorkStop(services, { stopped: true, signal: AbortSignal.abort() } as unknown as WorkStop);
  assert.equal(recoverBackground(services), 1);
  assert.deepEqual(wakes().map((wake) => [wake.reason, wake.note]), [['schedule', `My background command "npm run build" (${id}) was stopped: the person had stopped all agent work.`]]);
  assert.equal(recoverBackground(services), 0, 'once');
  bindWorkStop(services, stop);
  h.dispatcher.setHalted!(false);
  await flush(20);
  assert.equal(notes().filter((note) => note.text.includes(id)).length, 1, 'read after the Resume');
  children[0].close(0);
  await flush(20);
});
test('one that starts while all is stopped ends at once; one begun after the Resume is its own again', async (t) => {
  const { h, stop, children, start } = stage(t);
  stop.stop();
  await start();
  assert.equal(children.every((child) => child.signal.aborted), true);
  await flush(20);
  stop.resume();
  await flush(20);
  const before = children.length;
  await start();
  assert.equal(children.length, before + 1);
  assert.equal(children.at(-1)!.signal.aborted, false);
  children.at(-1)!.close(0);
  await flush(20);
  stop.stop(); // an ended one listens no more
  assert.equal(children.at(-1)!.signal.aborted, false);
  await h.dispatcher.stop();
});

test('the command of a task stopped before it keeps its own reason and wakes nobody, also after the Resume', async (t) => {
  const { h, stop, children, start, wakes } = stage(t);
  await start('task_before');
  assert.equal(stopBackgroundOf('task_before', 'its task was stopped'), 1);
  stop.stop();
  assert.deepEqual(children.map((child) => child.signal.aborted), [true]);
  await flush(20);
  assert.equal(wakes().length, 0);
  stop.resume();
  await flush(20);
  assert.equal(h.executor.calls.length, 0);
  await h.dispatcher.stop();
});
