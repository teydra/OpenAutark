// 2.1.204 (23.12.2026): the person's "Stop all" (agents/work-stop.ts) ends every background command of shell.exec, also one
// whose turn is long over and that has no task. Its agent reads that once, after the Resume; a task paused with it stays paused.
// Owns: these checks with the real latch, dispatcher and wake queue. Never: a real shell, an engine.

import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { agent } from '../chat/harness.ts';
import { flush, setup } from '../dispatcher/fakes.ts';
import { bindWorkStop, WorkStop } from '../../../src/runtime/agents/work-stop.ts';
import { stopBackgroundOf } from '../../../src/runtime/tools/builtin/background.ts';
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
  const children: Array<{ signal: AbortSignal; close: (code: number | null) => void }> = [];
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
  return { h, stop, children, start, notes, wakes };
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

test('a task stopped before or with it keeps its own reason: that command wakes nobody, also after the Resume', async (t) => {
  const { h, stop, children, start, wakes } = stage(t);
  await start('task_before');
  await start('task_with');
  assert.equal(stopBackgroundOf('task_before', 'its task was stopped'), 1);
  stop.stop();
  assert.equal(stopBackgroundOf('task_with', 'its task was stopped'), 1);
  assert.deepEqual(children.map((child) => child.signal.aborted), [true, true]);
  await flush(20);
  assert.equal(wakes().length, 0);
  stop.resume();
  await flush(20);
  assert.equal(h.executor.calls.length, 0);
  await h.dispatcher.stop();
});
