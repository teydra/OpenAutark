// RPC contract part: the person's emergency stop of all agent work on one PC (21.10. 17:09 – the chat
// has no everyday Stop; runtime agents/work-stop.ts, handlers rpc/handlers/work.ts). Merged into
// Methods by module augmentation (methods.ts is at its size limit), like the other contract parts.
// Owns: the stop and single-job method shapes. Never: behaviour.

import type { WorkStopState } from '../model/work-stop.ts';

/** A job can outlive its turn. No command, output, script or paths in the list. */
export interface AgentJob {
  id: string;
  agentId: string;
  kind: 'command' | 'cloud';
  label: string;
  startedAt: number;
  state: 'queued' | 'running' | 'stopping';
  deviceId?: string;
  machineId?: string;
}

export type JobRef = Pick<AgentJob, 'kind' | 'id' | 'agentId' | 'startedAt'>;
export type RecentJob = JobRef & { label: string; endedAt: number; estimated?: true; state: 'done' | 'failed' | 'stopped' };
export type JobDetail = { output?: string; note?: string; ended?: boolean; machineName?: string };

declare module '../api/methods.ts' {
  interface Methods {
    'jobs.list': { params: void; result: AgentJob[] };
    'jobs.recent': { params: { machineId: string }; result: RecentJob[] };
    'jobs.detail': { params: JobRef; result: JobDetail };
    'jobs.stop': { params: JobRef; result: { ok: true } };
    /** Whether the person stopped all agent work on this PC (any paired device sees it). */
    'work.state': { params: void; result: WorkStopState };
    /** The person's emergency stop: every running turn ends now (tasks pause), no new turn until work.resume. */
    'work.stop': { params: void; result: WorkStopState };
    /** The person's Resume after work.stop: what waited runs; tasks the stop paused stay paused. */
    'work.resume': { params: void; result: WorkStopState };
  }
}
