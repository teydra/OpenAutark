// What the quest's owner reads when a to-do of its quest ended (runtime/tasks/transitions.ts pieceEnded): "Every to-do …
// is done" only when none was dropped (R84-E), and the one who closed the to-do is named, with the assignee when that is
// someone else (R84-F).
// Owns: these assertions only. Never: real engines, timers or a database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { pieceEnded } from '../../../src/runtime/tasks/transitions.ts';
import type { TaskServiceImpl } from '../../../src/runtime/tasks/service.ts';

function todo(id: string, extra: Partial<Task> = {}): Task {
  return { id, title: id, notes: '', kind: 'todo', createdBy: 'Lead', assigneeKind: 'agent', assigneeId: 'Kim', status: 'open', priority: 0, rev: 1, ledger: {}, ...extra } as Task;
}

/** The quest "Release" (owner Lead) with the given to-dos; returns the one note the owner was woken with. */
function noteAfter(ended: string, by: string, ...rows: Task[]): string | undefined {
  const quest = todo('Release', { kind: 'quest', assigneeId: 'Lead', doneWhen: 'the build ships' });
  const map = new Map([quest, ...rows].map((row) => [row.id, row]));
  const wakes: Array<{ note?: string }> = [];
  const t = {
    repo: { get: (id: string) => map.get(id), children: (id: string) => [...map.values()].filter((row) => row.parentId === id) },
    s: { org: { get: (id: string) => ({ id, name: id }) }, wakes: { wake: (wake: { note?: string }) => wakes.push(wake) } },
    update: () => undefined,
  } as unknown as TaskServiceImpl;
  pieceEnded(t, map.get(ended)!, by);
  return wakes[0]?.note;
}

const result = { summary: 'recorded', evidence: [], verification: 'claimed_by_agent' } as Task['result'];

test('E: a quest whose only to-do was dropped is not told that everything is done', () => {
  const note = noteAfter('Build', 'Kim', todo('Build', { parentId: 'Release', status: 'dropped', result }));
  assert.ok(note);
  assert.doesNotMatch(note, /Every to-do/);
  assert.match(note, /^No open to-dos left in "Release" \(some were dropped\) – it is done when the build ships\./);
});

test('E: an earlier dropped to-do counts too; with none dropped the old line stays', () => {
  const earlier = todo('Plan', { parentId: 'Release', status: 'dropped', result });
  const last = todo('Build', { parentId: 'Release', status: 'done', result });
  assert.match(noteAfter('Build', 'Kim', earlier, last)!, /^No open to-dos left in "Release" \(some were dropped\)/);
  const fine = todo('Plan', { parentId: 'Release', status: 'done', result });
  assert.match(noteAfter('Build', 'Kim', fine, last)!, /^Every to-do of "Release" is done – it is done when the build ships\./);
});

test('F: the one who marked it done is named, and the assignee beside them when it is someone else', () => {
  const build = todo('Build', { parentId: 'Release', status: 'done', result });
  const note = noteAfter('Build', 'Sam', build)!;
  assert.match(note, /Sam finished \(claimed, not checked yet\) "Build" \(Kim's to-do\), a to-do of my quest "Release"\./);
  assert.doesNotMatch(note, /Kim finished/);
  assert.match(noteAfter('Build', 'Kim', build)!, /Kim finished \(claimed, not checked yet\) "Build", a to-do of my quest/);
});
