// 29.12.2026 (3.1.65, Stanislaus: "one button in a chat, and with it you cancel all work of all AIs"): the one Stop of a chat. It
// writes one time on every agent it reaches (shared/model/org-chain.ts teamOf). That row goes to every linked PC like any other change of an
// agent, and each PC ends what it runs for that agent the moment the row arrives there – one that is off, once it is back. The
// agents rest until a person asks them for something (team-rest.ts goOn): the gates that hold a paused agent hold them too
// (shared/model/org.ts restsNow). A PC on an older version does not know the time: its running turns are stopped one by one.
// Owns: the press and the end of a stopped agent's work on this PC. Never: who may press (rpc/handlers/messages.ts), the split
// groups (splits/watch.ts, on the same event) or a live call.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { stoppedNow, type Agent } from '../../shared/model/org.ts';
import { teamOf } from '../../shared/model/org-chain.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import { chatLiveOf } from '../chat/live.ts';
import { fromEmployer } from '../devices/sync/employee.ts';
import { awaitedPc } from '../devices/sync/home.ts';
import { liveSyncOf } from '../devices/sync/live.ts';
import { SETTLE_MS } from './dispatch-incoming.ts';
import { settleWithin } from './dispatch-groups.ts';
import { endWorkOf } from './removed.ts';
import { stopInChat } from './stop-in-chat.ts';

/** Stops the chat's agents and everyone under them; the names of the PCs that are off and stop once they are back. */
export async function stopTeams(s: RuntimeServices, conversationId: string, by: string): Promise<string[]> {
  const agents = s.chats.members(conversationId).filter((member) => member.kind === 'agent' && member.leftAt === undefined).map((member) => member.memberId);
  const team = teamOf(s.org.list(), agents);
  const far = (chatLiveOf(s.bus)?.all() ?? []).filter((run) => run.deviceId !== undefined && team.includes(run.agentId));
  const own = team.filter((id) => !fromEmployer(s.db, id)); // my employer's agents are stopped by their own PC, which checks my rights
  s.org.mark?.(own, { stoppedAt: Math.max(s.clock.now(), ...own.map((id) => (s.org.get(id)?.goesOnAt ?? 0) + 1)) });
  const sync = liveSyncOf(s);
  await settleWithin([
    stopInChat(s, conversationId, undefined, by), // also who left the chat and still works for it
    ...far.map((run) => Promise.resolve(sync?.cancelOn(run.deviceId!, run.runId, { agentId: run.agentId, chatId: conversationId })).catch(() => false)),
  ], SETTLE_MS);
  return [...new Set(own.flatMap((id) => awaitedPc(s, id)?.name ?? []))];
}

/** What this PC runs for stopped agents ends here; the dispatcher feeds it (its start, 'agent.upserted'). */
export class StoppedWork {
  private readonly services: () => RuntimeServices;
  /** The end of the agent's running turn, when one runs. */
  private readonly turnOf: (agentId: string) => Promise<void> | undefined;
  /** agent → the Stop this PC has carried out last. */
  private readonly done = new Map<string, number>();

  constructor(services: () => RuntimeServices, turnOf: (agentId: string) => Promise<void> | undefined) {
    this.services = services;
    this.turnOf = turnOf;
  }

  /** Nothing runs yet. What waited before the Stop goes; what came during the rest waits for its end. */
  start(): void {
    const s = this.services();
    for (const agent of s.org.list()) {
      if (agent.stoppedAt === undefined) continue;
      this.done.set(agent.id, agent.stoppedAt);
      if (!stoppedNow(agent)) continue;
      this.dropBefore(s, agent.id, agent.stoppedAt);
    }
  }

  /** What waited when the Stop was pressed goes. */
  private dropBefore(s: RuntimeServices, agentId: string, at: number): void {
    const before = s.wakes.list(agentId).filter((wake) => wake.claimedAt === undefined && wake.createdAt <= at);
    if (before.length) s.wakes.done(before.map((wake) => wake.id));
  }

  changed(agent: Agent): void {
    const at = agent.stoppedAt;
    if (at === undefined || at <= (this.done.get(agent.id) ?? 0)) return;
    this.done.set(agent.id, at);
    const s = this.services();
    const failed = (error: unknown) => s.log.warn('work of a stopped agent not ended', { agentId: agent.id, error: String(error) });
    if (!stoppedNow(agent)) { // this PC was away: the Stop and the go-ahead after it arrive together
      const turns = s.dispatcher.activity().filter((run) => run.agentId === agent.id);
      this.dropBefore(s, agent.id, at);
      for (const run of turns) if (run.startedAt <= at) s.dispatcher.cancelRun?.(run.runId).catch(failed);
      if (turns.some((run) => run.startedAt > at)) return; // asked again here meanwhile: its commands and parts may be the new work's
      try { s.splits?.stop({ agentId: agent.id }, HUMAN_ID, 'Stopped: the person stopped its work.', true); } catch (error) { failed(error); }
      endWorkOf(s, agent.id, 'the person stopped its work', () => false, Promise.resolve());
      this.endMoonwalk(s, agent.id, failed);
      return;
    }
    const still = () => { const now = s.org.get(agent.id); return now !== undefined && stoppedNow(now); };
    const ended = this.turnOf(agent.id) ?? Promise.resolve();
    s.wakes.cancel(agent.id);
    s.dispatcher.interrupt(agent.id).catch(failed);
    endWorkOf(s, agent.id, 'the person stopped its work', still, ended);
    this.endMoonwalk(s, agent.id, failed);
    // the paused tasks of the turns that ended told their givers, who may be stopped too: nobody starts on that by itself
    void ended.then(() => { if (still()) s.wakes.cancel(agent.id); }).catch(failed);
  }

  private endMoonwalk(s: RuntimeServices, agentId: string, failed: (error: unknown) => void): void {
    try {
      const moon = moonLiveOf(s);
      for (const job of moon.state().jobs) if (job.agentId === agentId && !job.end) moon.stop(job.id);
    } catch (error) { failed(error); }
  }
}
