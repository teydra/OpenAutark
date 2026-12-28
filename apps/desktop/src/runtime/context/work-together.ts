// The Full Autark lead's view across jobs. Only explicit waits in work already loaded for My quests.
// One person's to-do may hold several jobs; two requests of the same person are not the same choice.
// Owns: these few facts. Never: reads another quest, decides that someone is free, asks, wakes or changes a task.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { isPaused, ownerOf, type Task, type TaskView } from '../../shared/model/tasks.ts';

export function workTogether(quests: readonly TaskView[], other: readonly TaskView[], me: string, now: number): string[] {
  const current = (t: Task) => !t.private && !isPaused(t) && (t.status === 'open' || t.status === 'waiting')
    && !t.ledger.watch && (t.at === undefined || t.at <= now);
  const own = (t: Task) => ownerOf(t) === me && current(t);
  const rows: Task[] = [...quests.filter(own).flatMap((q) => q.steps.filter(current)), ...other.filter(own)];
  const people = new Set(rows.filter((t) => t.assigneeKind === 'human' && t.status === 'open').map((t) => t.id));
  const held = new Map<string, Set<string>>();
  const direct: string[] = [];
  for (const task of rows) {
    if (task.assigneeKind !== 'agent' || task.status !== 'waiting') continue;
    const wait = task.waitingOn;
    if (wait?.on === 'who' && (wait.who === HUMAN_ID || isPersonId(wait.who))) direct.push(task.id);
    if (wait?.on !== 'task') continue;
    for (const id of wait.ids ?? []) {
      if (!people.has(id)) continue;
      const group = held.get(id) ?? new Set<string>();
      group.add(task.id);
      held.set(id, group);
    }
  }
  if (!held.size && !direct.length) return [];

  const lines = [...held].sort((a, b) => b[1].size - a[1].size).slice(0, 3).map(([id, jobs]) =>
    `- Person's to-do ${id} · ${jobs.size} waiting on it: ${[...jobs].slice(0, 3).join(', ')}${jobs.size > 3 ? ', …' : ''}`);
  for (const id of direct.slice(0, 3 - lines.length)) lines.push(`- ${id} waits directly for a person`);
  const mine = rows.find((t) => t.status === 'open' && ownerOf(t) === me && !('running' in t && t.running));
  if (mine) lines.push(`- Also open for me: ${mine.id} (check its state before starting)`);
  return ['Across jobs (already waiting, not new requests):', ...lines];
}
