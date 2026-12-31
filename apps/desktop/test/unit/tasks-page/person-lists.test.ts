// What a person has under Tasks (src/shared/model/person-lists.ts): only their own to-dos – "To do", "Later", "Done today" – and,
// as a list of its own, the work of others that waits for their answer. The agents' tasks, parts and quests never list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { myLists } from '../../../src/shared/model/person-lists.ts';

const NOW = Date.UTC(2026, 10, 20, 8, 40);
const DAY_START = Date.UTC(2026, 10, 19, 23);
const DAY_END = DAY_START + 24 * 3_600_000;
let seq = 0;

function task(title: string, patch: Partial<Task> = {}): Task {
  seq++;
  return {
    id: `task_${String(seq).padStart(8, '0')}`, kind: 'todo', title, notes: '', status: 'open', assigneeKind: 'human', createdBy: 'human',
    priority: 0, ledger: {}, sort: seq, rev: 1, createdAt: NOW - 100_000 + seq, updatedAt: NOW, ...patch,
  };
}
const agent = { assigneeKind: 'agent' as const, assigneeId: 'ag_lukas' };
const titles = (list: readonly Task[]) => list.map((entry) => entry.title);

test('only the person\'s own to-dos, and others\' work that waits for them', () => {
  const lists = myLists([
    task('own'),
    task('asked of me', { createdBy: 'ag_lukas' }),
    task('the agent works', agent),
    task('the agent waits for me', { ...agent, status: 'waiting', waitingOn: { on: 'who', who: 'human', since: NOW, why: 'the logo' } }),
    task('the agent waits for another', { ...agent, status: 'waiting', waitingOn: { on: 'who', who: 'ag_mira', since: NOW, why: 'the review' } }),
    task('a colleague\'s', { assigneeId: 'per_meral0001' }),
    task('a quest', { kind: 'quest' }),
    task('tomorrow', { at: DAY_END + 9 * 3_600_000 }),
    task('at nine', { at: NOW + 1000 }),
  ], [], NOW, DAY_START, DAY_END);
  assert.deepEqual(titles(lists.todo), ['asked of me', 'at nine', 'own']);
  assert.deepEqual(titles(lists.waiting), ['the agent waits for me'], 'never among the person\'s own');
  assert.deepEqual(titles(lists.later), ['tomorrow']);
});

test('a colleague\'s list holds their to-dos and what waits for them, never this device\'s person\'s', () => {
  const meral = 'per_meral0001';
  const lists = myLists([
    task('own'),
    task('asked of Meral', { assigneeId: meral, createdBy: 'ag_lukas' }),
    task('Meral\'s own', { assigneeId: meral, createdBy: meral }),
    task('waits for Meral', { ...agent, status: 'waiting', waitingOn: { on: 'who', who: meral, since: NOW, why: 'the logo' } }),
    task('waits for me', { ...agent, status: 'waiting', waitingOn: { on: 'who', who: 'human', since: NOW, why: 'the logo' } }),
  ], [], NOW, DAY_START, DAY_END, meral);
  assert.deepEqual(titles(lists.todo), ['asked of Meral', 'Meral\'s own']);
  assert.deepEqual(titles(lists.waiting), ['waits for Meral']);
});

test('work a to-do of the person already asks about is that to-do, not a second row', () => {
  const work = task('send the offer', { ...agent, status: 'waiting', waitingOn: { on: 'who', who: 'human', since: NOW, why: 'a yes' } });
  const ask = task('may I send it?', { createdBy: 'system', ledger: { askedFor: work.id } });
  const lists = myLists([work, ask], [], NOW, DAY_START, DAY_END);
  assert.deepEqual([titles(lists.todo), titles(lists.waiting)], [['may I send it?'], []]);
});

test('done today: what the person finished since the day began, newest first', () => {
  const done = (title: string, completedAt: number, patch: Partial<Task> = {}) => task(title, { status: 'done', completedAt, ...patch });
  const lists = myLists([], [
    done('earlier', DAY_START + 1000), done('later', DAY_START + 2000), done('yesterday', DAY_START - 1000),
    done('the agent\'s', DAY_START + 3000, agent), task('dropped', { status: 'dropped', completedAt: DAY_START + 1 }),
  ], NOW, DAY_START, DAY_END);
  assert.deepEqual(titles(lists.done), ['later', 'earlier']);
});
