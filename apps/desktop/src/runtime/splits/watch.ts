// The stops of parts that come as events (S13, SplitService.watch): the person's work-stop stops every running and waiting
// part; pausing, stopping (agents/team-stop.ts, telling nobody) or archiving an agent stops its parts; deleting a chat stops the groups split there. Settled groups whose
// block has no turn left to ride in (their chat deleted, their agent archived) end as stopped. Their origin is told each time
// (gather.ts groupEnded): that wake waits while it is paused or all work is stopped, and is dropped when it is archived.
//   a part that stays (stays.ts) goes on after a pause and after stopped work (`later`): its turn is cut, and the next one has
//   the same lines and notes again. With its task finished or its chat deleted its place is gone (runner.ts leavePlaces),
//   wherever it was split.
// Owns: which event stops what. Never: how a part or a group is stopped (stop.ts, runner.ts).

import { HUMAN_ID } from '../../shared/ids.ts';
import { stoppedNow } from '../../shared/model/org.ts';
import { LIVE_SPLITS, type SplitCore } from './core.ts';
import { cancelSplitWakes, groupEnded } from './gather.ts';
import type { SplitRunner } from './runner.ts';
import type { StopHow } from './stay-life.ts';

export const CHAT_REMOVED = 'Stopped: the chat it was split in was deleted.';
const WORK_STOPPED = 'Stopped: the person stopped all agent work.';
const TEAM_STOPPED = 'Stopped: the person stopped its work.';

/** Listens from now on; returns the unsubscribe. */
export function watchStops(core: SplitCore, runner: SplitRunner): () => void {
  const { bus } = core.deps;
  const offs = [
    bus.on('work.state', (state) => { if (state.stopped) stopLive(core, runner, {}, WORK_STOPPED, { later: true }); }),
    // A resumed task's queued parts start, a finished one lets go of the part that stays there. Deferred: the spend check
    // announces the task once before it pauses it.
    bus.on('task.upserted', () => queueMicrotask(() => { leavePlaces(core, runner); runner.pump(); })),
    bus.on('agent.upserted', (agent) => {
      if (agent.archivedAt !== undefined) {
        stopLive(core, runner, { agentId: agent.id }, `Stopped: ${agent.name} was archived.`);
        endSettled(core, { agentId: agent.id }); // its fan-in wake is dropped: those results are never gathered
      }
      else if (stoppedNow(agent)) stopLive(core, runner, { agentId: agent.id }, TEAM_STOPPED, { later: true, quiet: true });
      else if (agent.status === 'paused') stopLive(core, runner, { agentId: agent.id }, `Stopped: ${agent.name} was paused.`, { later: true });
      else queueMicrotask(() => runner.pump()); // back on this PC, maybe without the part that stayed somewhere: its place is free then
    }),
    // The person deleted the chat: the work split there ends. Its origin reads so outside that chat – a task may still wait for it.
    bus.on('conversation.removed', ({ id }) => {
      try { runner.stop({ conversationId: id }, HUMAN_ID, CHAT_REMOVED, { chatGone: true }); } catch (error) { core.deps.log.warn('splits of a removed chat not stopped', { error: String(error) }); }
      leavePlaces(core, runner);
      endSettled(core, { conversationId: id });
    }),
  ];
  return () => { for (const off of offs) off(); };
}

function leavePlaces(core: SplitCore, runner: SplitRunner): void {
  try { runner.leavePlaces(); } catch (error) { core.deps.log.warn('a part whose place is gone not ended', { error: String(error) }); }
}

/** Settled groups that can no longer be gathered (their chat is gone, their agent archived) end as stopped; their sessions go. */
function endSettled(core: SplitCore, q: { agentId?: string; conversationId?: string }): void {
  try {
    const groups = core.repo.listGroups({ ...q, statuses: ['settled'] });
    core.commands.dropAll(q, q.agentId ? 'Stopped: its agent was archived.' : CHAT_REMOVED); // also of parts whose result was read
    for (const group of groups) {
      core.repo.updateGroup(group.id, { status: 'stopped' });
      cancelSplitWakes(core, group);
      if (q.conversationId) groupEnded(core, group, CHAT_REMOVED, true); // archived: nobody is left to wake
      core.release(core.repo.listSplits({ groupId: group.id }));
    }
    core.emit(groups.map((group) => group.id));
  } catch (error) {
    core.deps.log.warn('settled splits not ended', { ...q, error: String(error) });
  }
}

/** Stops as the person when anything still runs or waits there (cheap no-op otherwise). */
function stopLive(core: SplitCore, runner: SplitRunner, q: { agentId?: string }, reason: string, how: StopHow = {}): void {
  try {
    if (!core.repo.listSplits({ ...q, statuses: LIVE_SPLITS }).length) return;
    runner.stop(q, HUMAN_ID, reason, how);
  } catch (error) {
    core.deps.log.warn('splits not stopped', { ...q, error: String(error) });
  }
}
