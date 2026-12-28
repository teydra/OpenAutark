// Exercise the row action with a synthetic window, port state and in-process call recorder.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TaskView } from '../../../src/shared/model/tasks.ts';

test('desktop sends the displayed row once, without an answer, identity, extra read or fallback', async (t) => {
  const page = Object.assign(new EventTarget(), { workforce: { connect() {} }, location: new URL('app://app/') });
  Object.assign(globalThis, { window: Object.assign(page, { top: page }) });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const { desktopPort, rpc, LOST_TEXT } = await import('../../../src/ui/lib/rpc.ts');
  const { tick } = await import('../../../src/ui/tasks/page-actions.ts');
  const { putTask, taskViews } = await import('../../../src/ui/lib/task-map.ts');
  const at = Date.UTC(2031, 4, 8);
  const task: TaskView = {
    id: 'task_sample', kind: 'todo', status: 'open', createdBy: 'human', assigneeKind: 'human',
    title: 'Pack samples', notes: '', createdAt: at, updatedAt: at, sort: 0, priority: 0,
    progress: { done: 0, total: 0 }, steps: [], conversationTitle: '', running: false,
    rev: 3, at, ledger: { repeat: 'daily', repeatFrom: at - 1000, doneCount: 2 }, widget: { type: 'timer' },
  };
  const newer = { ...task, rev: 4, at: at + 86_400_000, ledger: { ...task.ledger, doneCount: 3 } };
  putTask(newer);
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  t.mock.method(rpc, 'call', async (method: string, params: Record<string, unknown>) => {
    calls.push({ method, params });
    if (params.rev === task.rev) throw new Error(LOST_TEXT);
    return { ...newer, rev: 5 };
  });
  assert.ok(desktopPort);
  assert.equal(await tick(task), false);
  assert.equal(calls.length, 0);
  desktopPort.value = Symbol();
  assert.equal(await tick(task), false);
  assert.equal(calls.length, 1);
  const { method, params: { clientId, ...row } } = calls[0];
  assert.equal(method, 'todos.tickDesktop');
  assert.match(String(clientId), /^up_/);
  assert.deepEqual(row, { id: task.id, rev: 3, at, repeat: 'daily', repeatFrom: at - 1000, doneCount: 2 });
  assert.equal(taskViews.peek().get(task.id)?.rev, 4);
  assert.equal(await tick(newer), true);
  assert.deepEqual(calls.map(call => call.method), ['todos.tickDesktop', 'todos.tickDesktop']);
  assert.equal(taskViews.peek().get(task.id)?.rev, 5);
});
