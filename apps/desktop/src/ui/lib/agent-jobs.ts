// What still runs for an agent without a turn of its own: a command in the background, a job on a cloud machine. Whoever
// knows them keeps `agentJobs` and says in `jobDoor` how one is stopped and what it shows opened; the "Who is working"
// view (team/WhoWorks.tsx) draws one row per job under its agent, also when that agent has no turn. Empty: no row anywhere.
// Owns: the shape of such a row and the two signals. Never: asks the runtime for them, or markup.

import { signal } from '@preact/signals';
import type { ComponentChildren } from 'preact';

export interface AgentJob {
  /** Unique among all jobs; the row is keyed by it. */
  id: string;
  agentId: string;
  kind: 'command' | 'cloud';
  /** What it does in a person's words, one line ("Building the Android app"), not the raw command. */
  label: string;
  startedAt: number;
  /** queued: it has not started yet (no free slot, not on its machine) and can be stopped all the same. An ended job leaves the list. */
  state: 'queued' | 'running' | 'stopping';
  /** The person's other PC it runs on; absent: this one. */
  deviceId?: string;
  /** The cloud machine it runs on (kind 'cloud'). */
  machineId?: string;
}

export interface JobDoor {
  /** Ends exactly this job; a rejection's message is shown to the person. Absent: this session may not stop jobs. */
  stop?: (job: AgentJob) => Promise<unknown>;
  /** What stands under the row while it is open: details and output. Absent: the row does not open. */
  detail?: (job: AgentJob) => ComponentChildren;
}

export const agentJobs = signal<readonly AgentJob[]>([]);
export const jobDoor = signal<JobDoor>({});
