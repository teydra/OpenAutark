// Which agent a run belongs to: `run.item` names only its run, and it travels on its agent's own stream (server.ts forward).
// 25.12.2026: out of server.ts, which had grown past its limit.
// Owns: the small runId → agentId memory. Never: sends anything (server.ts does).
import type { Run } from '../../shared/model/runs.ts';

/** This many runs are remembered; the one not heard of the longest goes first. */
const KEPT_RUNS = 512;

export class RunAgents {
  private readonly agents = new Map<string, string>();
  private readonly read: (runId: string) => Run | undefined;

  constructor(read: (runId: string) => Run | undefined) {
    this.read = read;
  }

  remember(run: Run | undefined): void {
    if (!run?.id || !run.agentId) return;
    this.agents.delete(run.id);
    this.agents.set(run.id, run.agentId);
    if (this.agents.size > KEPT_RUNS) this.agents.delete(this.agents.keys().next().value!);
  }

  /** The run's agent, looked up when it was not heard of here; undefined for a run nobody knows. */
  of(runId: string | undefined): string | undefined {
    if (!runId) return undefined;
    const known = this.agents.get(runId);
    if (known) return known;
    try {
      const run = this.read(runId);
      this.remember(run);
      return run?.agentId;
    } catch {
      return undefined;
    }
  }
}
