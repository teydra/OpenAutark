// The tasks a turn made, read from its journal: a tasks.save result names its task whether it made it or changed it, so
// the task's own making decides – this agent made it while the run went. A tasks.add result (a journal from before
// tasks.save took it in) always made one.
// Owns: that read. Never: counts a task by time alone – only tasks this run's own calls named.

import type { RuntimeServices } from '../contracts.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import type { Task } from '../../shared/model/tasks.ts';

type Services = Partial<Pick<RuntimeServices, 'tasks' | 'runs'>>;

/** The task a journaled tasks result names (its JSON part; another text line may stand in front); undefined when it cannot be read. */
export function namedTask(item: RunItem): string | undefined {
  const content = (item.data.output as { content?: Array<{ text?: unknown }> } | undefined)?.content ?? [];
  for (const part of content) {
    if (typeof part.text !== 'string') continue;
    try { const { taskId } = JSON.parse(part.text) as { taskId?: unknown }; if (typeof taskId === 'string') return taskId; } catch { /* not the JSON part */ }
  }
  return undefined;
}

/** The tasks `agentId` made in run `runId` by its own calls, in journal order; throws where the journal cannot be read. */
export function madeInRun(s: Services, agentId: string, runId: string): Task[] {
  if (!s.runs || !s.tasks) return [];
  const since = s.runs.get(runId)?.startedAt;
  const made = new Map<string, Task>();
  for (const item of s.runs.items(runId)) {
    if (item.kind !== 'tool_result' || (item.name !== 'tasks.save' && item.name !== 'tasks.add') || !item.data.ok) continue;
    const id = namedTask(item);
    const task = id ? s.tasks.get(id) : undefined;
    if (!task) continue;
    if (item.name === 'tasks.add' || (task.createdBy === agentId && since !== undefined && task.createdAt >= since)) made.set(task.id, task);
  }
  return [...made.values()];
}

/** Whether `agentId` made a task by its own calls in run `runId`; a journal that cannot be read says no. */
export function madeAny(s: Services, agentId: string, runId: string): boolean {
  try { return madeInRun(s, agentId, runId).length > 0; } catch { return false; }
}
