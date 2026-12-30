// An agent's digest can describe work elsewhere. Offer only the jobs the call's chat can
// stop, never another chat's work, a split part or the voice itself.
// Owns: which Stop buttons an agent in the call gets, and their names. Never: stops anything (chat/StopRun.tsx does).
import type { CallAgentState } from '../../shared/model/call-live.ts';
import { can } from '../lib/session.ts';
import { taskViews } from '../lib/task-map.ts';
import { runsIn } from '../lib/working.ts';
import { jobTitle } from '../chat/jobs.ts';
import { barStopRun } from '../chat/live-text.ts';

export function callStops(agent: Pick<CallAgentState, 'agentId' | 'name'>, chatId: string) {
  const allowed = can('runs.cancel');
  const runs = runsIn(chatId).filter((run) => run.agentId === agent.agentId && barStopRun(run, allowed));
  return runs.map((run) => {
    // Name simultaneous jobs, respecting the chat's own rule for showing a title.
    let label: string | undefined;
    if (runs.length > 1) {
      const task = run.taskId ? taskViews.value.get(run.taskId) : undefined;
      label = jobTitle({ key: run.runId, state: 'working', run, task }, chatId) ?? (run.taskId ? 'Task ' + run.taskId : 'Chat');
    }
    return {
      runId: run.runId, label, name: label ? agent.name + ': ' + label : agent.name,
      // A task Stop follows its run only; a chat Stop follows the agent's line as in chat.
      shown: run.taskId ? undefined : { agentId: agent.agentId, chatId },
    };
  });
}
