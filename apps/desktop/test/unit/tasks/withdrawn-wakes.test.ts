// A finished task starts no turn and a withdrawn request stops telling a colleague to wait (round 33): the queued
// schedule wake of a done or dropped task goes, and "Tom waits on me" goes when that wait ends or changes.
// Owns: these assertions only. Never: engines or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';

function setup() {
  const h = harness();
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_ava', 'Ava'], ['ag_bob', 'Bob']]) h.org.add(agent(id, name));
  const create = (title: string, input: { at?: number; repeat?: string; parentId?: string } = {}) => h.tasks.create({ title, assigneeId: 'ag_tom', createdBy: 'ag_tom', ...input });
  const wait = (id: string, who: string, why: string) => h.tasks.update(id, { status: 'waiting', waitingOn: { on: 'who', who, why } }, 'ag_tom');
  const finish = (id: string, status: 'done' | 'dropped' = 'done') => h.tasks.finish(id, { status, summary: 'Over' }, 'human');
  const scheduled = (id: string) => h.wakeRows().filter((row) => row.task_id === id && row.reason === 'schedule').length;
  /** What waits for `who`, as its notes. */
  const queued = (who: string) => h.wakeRows().filter((row) => row.agent_id === who).map((row) => row.note).join('\n');
  return { h, create, wait, finish, scheduled, queued };
}

test('a task done or dropped after its time rang starts no scheduled turn; its other wakes stay', () => {
  const { h, create, finish, scheduled } = setup();
  for (const status of ['done', 'dropped'] as const) {
    const task = create(`Ship ${status}`, { at: h.clock.now() });
    h.ring();
    h.wakes.wake({ agentId: 'ag_tom', reason: 'child', taskId: task.id, coalesceKey: `child:${status}`, note: 'A piece ended' });
    assert.equal(scheduled(task.id), 1);
    finish(task.id, status);
    assert.equal(scheduled(task.id), 0, `${status}: no turn for its time`);
    assert.ok(h.wakeRows().some((row) => row.task_id === task.id && row.reason === 'child'), 'news stays');
  }
});

test('a claimed scheduled wake is not taken from its run', () => {
  const { h, create, finish, scheduled } = setup();
  const task = create('Ship', { at: h.clock.now() });
  h.ring();
  h.wakes.claim('ag_tom');
  finish(task.id);
  assert.equal(scheduled(task.id), 1);
});

test('a request is withdrawn when its wait ends or changes; other requests to the same colleague stay', () => {
  const ends: Record<string, (s: ReturnType<typeof setup>, id: string) => unknown> = {
    done: ({ finish }, id) => finish(id),
    dropped: ({ finish }, id) => finish(id, 'dropped'),
    removed: ({ h }, id) => h.tasks.remove(id, 'human'),
    opened: ({ h }, id) => h.tasks.update(id, { status: 'open' }, 'ag_tom'),
    paused: ({ h }, id) => h.tasks.pause(id, 'human'),
    'waiting on another': ({ wait }, id) => wait(id, 'ag_bob', 'review'),
  };
  for (const [how, end] of Object.entries(ends)) {
    const s = setup();
    const build = s.create('Build');
    s.wait(build.id, 'ag_ava', 'review');
    s.wait(s.create('Docs').id, 'ag_ava', 'proofread');
    s.h.wakes.wake({ agentId: 'ag_ava', reason: 'message', note: 'An unrelated message' });
    assert.match(s.queued('ag_ava'), /waits on me for "Build"/);
    end(s, build.id);
    assert.doesNotMatch(s.queued('ag_ava'), /"Build"/, how);
    assert.match(s.queued('ag_ava'), /waits on me for "Docs"/, how);
    assert.match(s.queued('ag_ava'), /An unrelated message/, how);
    if (how === 'waiting on another') assert.match(s.queued('ag_bob'), /waits on me for "Build"/, 'the new one hears it');
  }
});

test('giving a waiting task away takes the old request with it', async () => {
  for (const to of ['ag_bob', 'human', 'team']) {
    const s = setup();
    const build = s.create('Build');
    s.wait(build.id, 'ag_ava', 'review');
    s.wait(s.create('Docs').id, 'ag_ava', 'proofread');
    const given = await s.h.tasks.give(build.id, to, 'ag_tom');
    assert.deepEqual([given.status, given.waitingOn], ['open', undefined], to);
    assert.doesNotMatch(s.queued('ag_ava'), /waits on me for "Build"/, to);
    assert.match(s.queued('ag_ava'), /waits on me for "Docs"/, to);
  }
});
