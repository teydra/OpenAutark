// Live "who is working" state of tasks, derived from the bus event `agent.activity` (published by the
// dispatcher). Used by tasks/service.ts for a task's `running` (its spinner in lists and chips); a chat's working state comes from its rows (B-075, chat/service.ts).
// Owns: the latest activity snapshot and change detection per task.
// Never: invents activity from model text – only runtime state counts ("activity truth").

import type { Bus } from '../bus.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';

export class ActivityTracker {
  private active: AgentActivity[] = [];
  private readonly unsubscribe: () => void;

  /** `onChange` receives the ids of the tasks whose working state changed. */
  constructor(bus: Bus, onChange: (tasks: string[]) => void) {
    this.unsubscribe = bus.on('agent.activity', ({ active }) => {
      const before = this.active;
      this.active = active;
      onChange(changedTasks(before, active));
    });
  }

  /** A turn runs on this task – with `agentId`, a turn of that agent (B-080 wave 3: the owner's own turn, tasks/transitions.ts). */
  running(taskId: string, agentId?: string): boolean {
    return this.active.some(item => item.taskId === taskId && (!agentId || item.agentId === agentId));
  }

  dispose(): void {
    this.unsubscribe();
  }
}

/** The tasks whose set of working agents differs between two snapshots. */
function changedTasks(before: AgentActivity[], after: AgentActivity[]): string[] {
  const agentsByTask = (list: AgentActivity[]) => {
    const map = new Map<string, string>();
    for (const item of list) {
      if (!item.taskId) continue;
      map.set(item.taskId, [...(map.get(item.taskId)?.split(',') ?? []), item.agentId].sort().join(','));
    }
    return map;
  };
  const a = agentsByTask(before);
  const b = agentsByTask(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter(id => a.get(id) !== b.get(id));
}
