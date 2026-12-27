// Where a run belongs: `run.item` names only its run, and it travels on its agent's own stream (server.ts forward), kept from
// whoever may not read the run's chat (own-events.ts). Both ask here, so a run is read once.
// 25.12.2026: out of server.ts, which had grown past its limit.
// Owns: the small memory of runs → agent, chat and split; none of the three changes in a run's life, and run.upserted carries
// the journal's own row (runs/journal.ts). Never: sends anything (server.ts does) or says who may hear it (own-events.ts does).
import type { Run } from '../../shared/model/runs.ts';

/** This many runs are remembered; the one not heard of the longest goes first. */
const KEPT_RUNS = 512;

export type RunHome = Pick<Run, 'agentId' | 'conversationId' | 'splitId'>;

export class RunAgents {
  private readonly homes = new Map<string, RunHome>();
  private readonly read: (runId: string) => Run | undefined;

  constructor(read: (runId: string) => Run | undefined) {
    this.read = read;
  }

  remember(run: Run | undefined): void {
    if (!run?.id || !run.agentId) return;
    this.homes.delete(run.id);
    this.homes.set(run.id, { agentId: run.agentId, conversationId: run.conversationId, splitId: run.splitId });
    if (this.homes.size > KEPT_RUNS) this.homes.delete(this.homes.keys().next().value!);
  }

  /** The run's agent, chat and split, looked up when it was not heard of here; undefined for a run nobody knows. */
  home(runId: string | undefined): RunHome | undefined {
    if (!runId) return undefined;
    const known = this.homes.get(runId);
    if (known) return known;
    try {
      this.remember(this.read(runId));
      return this.homes.get(runId);
    } catch {
      return undefined;
    }
  }

  of(runId: string | undefined): string | undefined {
    return this.home(runId)?.agentId;
  }
}
