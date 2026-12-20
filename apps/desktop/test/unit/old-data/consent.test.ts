// Old data after a set-aside start (runtime/old-data/consent.ts, owner 17.12.2026 "vereinfachen … einen Task … die KI"):
// one question per set-aside folder; only a yes gives the Manager one task, a no or a decline gives none; "Bring back all"
// is offered only while the folder opens and restarts through main; nothing is copied or written by code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';
import { askConsent, NO, QUESTION, RECOVER_TITLE, RESTORE, settleConsent, startOldData, YES } from '../../../src/runtime/old-data/consent.ts';
import { SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { agent, harness, tick } from '../chat/harness.ts';
import { writeOldProfile } from '../repair/old-profile.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';

const NOW = Date.UTC(2026, 11, 7, 9);

type Todo = { id: string; title: string; status: string; assigneeKind?: string; assigneeId?: string; notes?: string; origin?: { label: string }; widget?: { options?: Array<{ value: string; label: string }> }; result?: { answer?: unknown } };

/** A fresh data folder whose start set `oldDir` aside, with fakes for the services the question uses. */
function setup(options: { opens?: boolean; note?: Record<string, unknown> } = {}) {
  const { dir, cleanup } = tempDir('wf-old-data-');
  const oldDir = path.join(dir, 'Company-old-2026-12-07T08-00-00');
  if (options.opens) writeOldProfile(oldDir); else mkdirSync(path.join(oldDir, 'skills'), { recursive: true });
  const data = path.join(dir, 'Company');
  mkdirSync(data, { recursive: true });
  const writeNote = (patch: Record<string, unknown> = {}) => writeFileSync(path.join(data, OLD_PROFILE_FILE),
    JSON.stringify({ reason: 'older_schema', schema: 91, path: oldDir, at: NOW - 1000, ...options.note, ...patch }));
  writeNote();
  const todos = new Map<string, Todo>();
  const clientIds = new Map<string, string>();
  const staged: number[] = [];
  const s = {
    paths: { data, workspace: path.join(data, 'workspace'), temp: path.join(data, 'tmp') }, log: new MemoryLogger(),
    host: { repairBringBack: async (schema: number) => { staged.push(schema); } },
    org: { list: () => [{ id: 'ag_manager', name: 'Lena', template: 'manager', createdAt: NOW - 5000 }] },
    tasks: {
      create: (input: Omit<Todo, 'id' | 'status'>, opts: { clientId?: string } = {}) => {
        const known = opts.clientId ? clientIds.get(opts.clientId) : undefined;
        if (known) return todos.get(known)!;
        const todo: Todo = { ...input, id: `task_${todos.size + 1}`, status: 'open' };
        todos.set(todo.id, todo);
        if (opts.clientId) clientIds.set(opts.clientId, todo.id);
        return todo;
      },
      list: (filter: { status?: string[]; clientIdPrefix?: string } = {}) => [...todos.values()].filter((todo) => (!filter.status || filter.status.includes(todo.status))
        && (!filter.clientIdPrefix || [...clientIds].some(([key, id]) => id === todo.id && key.startsWith(filter.clientIdPrefix!)))),
    },
  } as unknown as Parameters<typeof askConsent>[0];
  const ask = () => askConsent(s) as unknown as Todo | undefined;
  const settle = (todo: Todo, live: boolean) => settleConsent(s, todo as never, live);
  const agentTasks = () => [...todos.values()].filter((item) => item.assigneeKind === 'agent');
  return { s, dir, data, oldDir, todos, staged, writeNote, ask, settle, agentTasks, cleanup };
}

const values = (todo: Todo | undefined) => (todo?.widget?.options ?? []).map((option) => option.value);

test('nothing set aside: nothing is asked', (t) => {
  const f = setup();
  t.after(f.cleanup);
  rmSync(path.join(f.data, OLD_PROFILE_FILE));
  assert.equal(f.ask(), undefined);
  assert.equal(f.todos.size, 0);
});

test('one question per set-aside folder; only a yes gives the Manager one task, a no or a decline gives none', (t) => {
  for (const [answer, status, expected] of [[{ choice: YES }, 'done', 1], [{ choice: NO }, 'done', 0], [{ declined: true }, 'done', 0], [{ declined: true }, 'dropped', 0]] as const) {
    const f = setup();
    t.after(f.cleanup);
    const todo = f.ask()!;
    assert.equal(todo.title, QUESTION);
    assert.equal(todo.assigneeKind, 'human');
    assert.deepEqual(values(todo), [YES, NO], 'a folder that does not open is not offered back');
    assert.match(todo.notes ?? '', /Nothing was deleted/);
    assert.equal(f.ask(), todo, 'asked once');
    assert.equal(f.todos.size, 1);
    f.settle(todo, true);
    assert.equal(f.agentTasks().length, 0, 'no task while the person has not answered');
    Object.assign(todo, { status, result: { answer } });
    f.settle(todo, true);
    f.settle(todo, false);
    assert.equal(f.agentTasks().length, expected, JSON.stringify(answer));
    if (expected) {
      assert.equal(f.agentTasks()[0].title, RECOVER_TITLE);
      assert.equal(f.agentTasks()[0].assigneeId, 'ag_manager');
      assert.match(f.agentTasks()[0].notes ?? '', /never write, move, rename or delete anything in/);
    }
    assert.deepEqual(f.staged, []);
    assert.deepEqual(readdirSync(f.data), [OLD_PROFILE_FILE], 'nothing is copied or written by code');
  }
});

test('a folder that opens is also offered back; that choice stages the restart once, only when it just came, and gives no agent task', (t) => {
  const f = setup({ opens: true });
  t.after(f.cleanup);
  const todo = f.ask()!;
  assert.deepEqual(values(todo), [YES, RESTORE, NO]);
  assert.match(todo.notes ?? '', /Bring back all my old data: Autark restarts .*linked again/);
  Object.assign(todo, { status: 'done', result: { answer: { choice: RESTORE } } });
  f.settle(todo, false);
  assert.deepEqual(f.staged, [], 'an old answer read at a start does not restart again');
  f.settle(todo, true);
  assert.deepEqual(f.staged, [SCHEMA_VERSION]);
  assert.equal(f.agentTasks().length, 0);
});

test('a swap the start refused is told once in a question of its own; a folder brought back gets its own question', (t) => {
  const f = setup({ opens: true });
  t.after(f.cleanup);
  const first = f.ask()!;
  Object.assign(first, { status: 'done', result: { answer: { choice: RESTORE } } });
  f.writeNote({ restoreProblem: 'Your old data could not be brought back: its folder is in use. Nothing was moved.' });
  const again = f.ask()!;
  assert.notEqual(again.id, first.id);
  assert.match(again.notes ?? '', /^Your old data could not be brought back/);
  assert.equal(f.ask(), again, 'told once');
  f.writeNote({ reason: 'restored', at: NOW + 1 });
  const restored = f.ask()!;
  assert.notEqual(restored.id, again.id);
  assert.match(restored.notes ?? '', /You brought back your older Autark data/);
});

test('a folder whose question the takeover before 0.3.70 asked is not asked again', (t) => {
  const f = setup();
  t.after(f.cleanup);
  mkdirSync(path.join(f.data, 'old-data'));
  writeFileSync(path.join(f.data, 'old-data', 'takeover.json'), '{}');
  assert.equal(f.ask(), undefined);
  assert.ok(existsSync(path.join(f.data, 'old-data', 'takeover.json')), 'its marker stays');
});

test('with the real task service: the question wakes nobody, and the yes gives the Manager its task through the answer hook', async (t) => {
  for (const [answer, expected] of [[{ choice: YES }, 1], [{ choice: NO }, 0]] as const) {
    const f = setup();
    t.after(f.cleanup);
    const h = harness();
    h.org.add(agent('ag_lena', 'Lena', { template: 'manager' }));
    const s = { ...h.services, paths: f.s.paths, log: f.s.log } as unknown as Parameters<typeof askConsent>[0];
    const todo = askConsent(s)!;
    assert.equal(todo.assigneeKind, 'human');
    assert.equal(h.wakes.pending('ag_lena'), 0, 'the question wakes no agent');
    const stop = startOldData(s as Parameters<typeof startOldData>[0]);
    t.after(stop);
    assert.equal(h.tasks.answer({ taskId: todo.id, answer, by: 'human' })?.status, 'done');
    await tick();
    const work = h.tasks.list().filter((task) => task.assigneeKind === 'agent');
    assert.equal(work.length, expected, JSON.stringify(answer));
    if (expected) assert.equal(work[0].assigneeId, 'ag_lena');
    stop();
  }
});
