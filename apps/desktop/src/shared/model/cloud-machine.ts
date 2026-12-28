// A cloud machine: a Linux VM of a Claude Code cloud session that agents give whole jobs to (runtime/cloud/machines.ts,
// jobs.ts). It is no device: it has no number, no key and no row in the devices table, so sync, calls and the tools with a
// `device` cannot reach it. Its record stays on the PC that started it.
// Owns: the shapes of a machine and a job, shown() – what a reader sees –, hasSession(), standsSince(), overAt() and replaced(). Never: reads, sends or stores.

export type MachineState = 'starting' | 'ready' | 'working' | 'asleep' | 'failed' | 'signed_out' | 'limit';

/** Why a machine is `failed`: every one has its sentence in shared/text/cloud-text.ts. slow: Claude Code on this PC did not finish
 *  asking it, which says nothing about the machine. */
export type MachineWhy = 'no_answer' | 'slow' | 'no_session' | 'no_git' | 'window_closed' | 'gone' | 'offline' | 'setup' | 'other';

export interface CloudMachine {
  id: string; // 'cm_…'
  name: string;
  /** Account.id of the Claude Code plan the session belongs to. */
  account: string;
  session?: string; // 'session_…'; absent while starting
  /** Proves that a marker line came from the runner of this machine. It lies in the machine's repository, so it is no secret, but no window or agent needs it. */
  key: string;
  startedAt: number;
  /** When it came into the list: started anew it keeps its place there. */
  addedAt?: number;
  /** What this PC knows now. working and asleep are derived (shown). */
  state: Exclude<MachineState, 'working' | 'asleep'>;
  since: number;
  why?: MachineWhy;
  /** Claude Code's own words, when it gave any. */
  detail?: string;
  /** When a used-up plan is free again. */
  freeAt?: number;
  /** The last sign of life in the session's transcript. */
  activeAt?: number;
  /** Since when its plan is switched off in Settings: it gets no new job until the plan is on again. The state stays, for a job that runs there is still looked after. */
  off?: number;
}

/** queued: waits here for a machine that is free. sent: on its way there (`unsent`: only its files), no marker yet. running: the runner said so. */
export type JobState = 'queued' | 'sent' | 'running' | 'done' | 'failed' | 'stopped';
export type JobWhy = 'exit' | 'timeout' | 'changed' | 'asleep' | 'lost' | 'no_answer' | 'no_result' | 'not_sent' | 'unknown' | 'gone' | 'refused' | 'not_stopped';

/** A file of a job on this PC: what goes in (path) or came out (path once it is written). */
export interface CloudFile { name: string; path?: string; bytes?: number; problem?: string }

export interface CloudJob {
  id: string; // 'cj_…'
  /** The machine that has it. While it is queued without `after` this says nothing: the first free machine takes it (cloud/line.ts). */
  machine: string;
  /** The job whose files it builds on: it runs on that one's machine (`machine`) and on no other. */
  after?: string;
  /** The session its work is tied to: the one it was handed to, or that of the job it builds on. Absent in a row from before 0.3.76-beta.8. */
  session?: string;
  name: string;
  agentId: string;
  /** The part of the agent that started it: its end is that part's (splits/commands.ts). */
  splitId?: string;
  taskId?: string;
  /** The drop its task already had when the job was given (Task.completedAt); only a later one ends the job. */
  drop?: number;
  conversationId?: string;
  at: number;
  minutes: number;
  /** Kept only until the machine has it. */
  script?: string;
  state: JobState;
  /** When the hand-over began, then the last send of its script that may have arrived, then when it was seen to run. */
  sentAt?: number;
  /** When this PC learned the outcome. Missing on records from before the recent jobs list. */
  endedAt?: number;
  /** With `sent`: its script has not gone out yet, so nothing of it can run there. Absent there, nobody here knows. */
  unsent?: true;
  exit?: number;
  why?: JobWhy;
  detail?: string;
  ms?: number;
  /** Bytes the job printed, and the last 4,000 of them. */
  out?: number;
  tail?: string;
  files: CloudFile[];
  results: CloudFile[];
  /** Its agent or the person wants it ended; the machine does not know yet. */
  stopping?: boolean;
  /** Why somebody else stopped it, until whoever started it was told. */
  notice?: string;
  /** Its agent or part was told that only a person lets it go on: since when the plan is signed out or switched off (standsSince). */
  held?: number;
  /** Its agent was woken or its part has the end (or nobody has to be told). */
  told?: boolean;
  /** The further machine asked for with it, until that is ready or its agent has read why not. `over`: what ended that start (cloud/further.ts). */
  further?: { id: string; name: string; at: number; over?: string };
}

/** Whether there is a session a job could go to: one was made, and Claude has not said that it is gone. */
export const hasSession = (machine: Pick<CloudMachine, 'session' | 'why'>): boolean => machine.session !== undefined && machine.why !== 'gone';

/** Since when only a person brings the machine back for a new job: its plan is signed out or switched off. */
export const standsSince = (machine: Pick<CloudMachine, 'state' | 'since' | 'off'>): number | undefined => (machine.state === 'signed_out' ? machine.since : machine.off);

export const OPEN_JOB: ReadonlySet<JobState> = new Set(['queued', 'sent', 'running']);
/** The key of the wake that brings a job's word to its agent. */
export const jobWakeKey = (id: string): string => `cloud:${id}`;

const LATE_MS = 2 * 60_000;
/** From when on a job without a word counts as late. */
export const overAt = (job: Pick<CloudJob, 'sentAt' | 'at' | 'minutes'>): number => (job.sentAt ?? job.at) + job.minutes * 60_000 + LATE_MS;

/** Whether the session a job's work is tied to is no longer its machine's: started anew, a machine keeps its id and has an empty
 *  disk. A row without a session is judged by its times. `earlier`: the job it builds on. */
export function replaced(job: Pick<CloudJob, 'session' | 'state' | 'after' | 'sentAt' | 'at'>, machine: Pick<CloudMachine, 'session' | 'startedAt'>, earlier?: Pick<CloudJob, 'sentAt'>): boolean {
  if (job.session !== undefined) return machine.session !== job.session;
  if (job.state === 'queued' && !job.after) return false; // tied to none yet
  return machine.startedAt > (job.sentAt ?? earlier?.sentAt ?? job.at);
}

/** A machine with nothing to do is paused by Claude about this long after its last activity (measured 22.12.2026). */
export const ASLEEP_AFTER_MS = 5 * 60_000;

const LIMIT_MS = 30 * 60_000;
/** Until when a used-up plan is left alone: the time Claude named, else half an hour from the last try. */
export const limitUntil = (machine: Pick<CloudMachine, 'since' | 'freeAt'>): number => machine.freeAt ?? machine.since + LIMIT_MS;

/** What a reader sees: working while a job is open, asleep once nothing happened for five minutes – from the clock, without a read. */
export function shown(machine: Pick<CloudMachine, 'state' | 'since' | 'activeAt' | 'freeAt'>, openJobs: number, now: number): MachineState {
  if (machine.state === 'limit' && openJobs === 0 && now >= limitUntil(machine)) return 'asleep'; // nobody looked since; the next job tries
  if (machine.state !== 'ready') return machine.state;
  if (openJobs > 0) return 'working';
  return now - (machine.activeAt ?? machine.since) >= ASLEEP_AFTER_MS ? 'asleep' : 'ready';
}

/** What an agent weighs before it starts a further machine, in one place.
 *  Usage: tokens of the team's machine on 23.12.2026, the step from tokens to the plan calculated (range 0.001 to 0.07 %); the
 *  share of the 5-hour limit is not known; a machine that waited 97 minutes made no model call (6.1.12, cloud-usage/result.md).
 *  Start: from the agent's call to a machine that takes jobs (folder, window, upload, first signed line). It took 33, 47, 92 and 150 s
 *  on 23.12.2026, longer the busier the PC, so this stands only until a start was timed here (cloud/further.ts startSeconds). */
export const CLOUD_FACTS = { weekPercentPerHour: 0.005, startSeconds: 150, idleMinutes: 30 } as const;

/** A machine as windows, phones and agents see it (no key). */
export interface CloudMachineView {
  id: string;
  name: string;
  state: MachineState;
  since: number;
  why?: MachineWhy;
  detail?: string;
  freeAt?: number;
  /** Since when its plan is switched off. */
  off?: number;
  /** The session on claude.ai. */
  url?: string;
  account: string;
  jobs: Array<Pick<CloudJob, 'id' | 'name' | 'state' | 'at' | 'sentAt' | 'agentId'>>;
}
