// Who is working, over all chats: the running runs, the jobs that go on without a turn (lib/agent-jobs.ts) and the agents
// whose work waits for an AI model, as one block per agent for the view (WhoWorks.tsx) and one short line for its entry.
// Order: who needs the person first, then everyone at work in the order they began, then who has no model. An agent whose
// step waits stays in its place – only its words and its dot change –, so nothing moves while steps come and go.
// Parts an agent split into stand under that agent; they are never agents of their own here.
// Owns: the grouping, the counts and their words. Never: reads a signal, or adds a run its lists do not hold (what a
// person may not see is left out by the runtime, runtime/people/events.ts).

import type { HeldWork, OpenWork } from '../../shared/api/events.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { AgentJob } from '../lib/agent-jobs.ts';

export type WorkState = 'needs' | 'working' | 'waiting' | 'held';

export interface AgentWork {
  agentId: string;
  state: WorkState;
  /** Its own turns, oldest first. */
  runs: AgentActivity[];
  /** The parts it split into that run now, by their number. */
  parts: AgentActivity[];
  /** Commands and cloud jobs that run with or without a turn of it. */
  jobs: AgentJob[];
  /** Why no AI model can take its work. */
  held?: HeldWork;
  since: number;
}

export interface Work { needs: AgentWork[]; atWork: AgentWork[]; held: AgentWork[] }

export interface WorkInput {
  runs: readonly AgentActivity[];
  jobs: readonly AgentJob[];
  open: readonly OpenWork[];
  /** Whether a run's step waits for the person's answer (tasks/asks.ts isHeld). */
  needsYou: (run: AgentActivity) => boolean;
}

/** A run that does not move by itself now: its step waits, or its turn has not started yet. */
export const rests = (run: Pick<AgentActivity, 'waiting' | 'queued'>): boolean => !!run.waiting || run.queued !== undefined;

export function groupWork({ runs, jobs, open, needsYou }: WorkInput): Work {
  const byAgent = new Map<string, AgentWork>();
  const of = (agentId: string, since: number): AgentWork => {
    const known = byAgent.get(agentId);
    if (known) { known.since = Math.min(known.since, since); return known; }
    const fresh: AgentWork = { agentId, state: 'waiting', runs: [], parts: [], jobs: [], since };
    byAgent.set(agentId, fresh);
    return fresh;
  };
  for (const run of runs) of(run.agentId, run.startedAt)[run.split ? 'parts' : 'runs'].push(run);
  for (const job of jobs) of(job.agentId, job.startedAt).jobs.push(job);
  for (const { agentId, held } of open) if (held) of(agentId, Infinity).held = held;

  const work: Work = { needs: [], atWork: [], held: [] };
  for (const one of byAgent.values()) {
    one.runs.sort((a, b) => a.startedAt - b.startedAt);
    one.parts.sort((a, b) => a.split!.groupId.localeCompare(b.split!.groupId) || a.split!.idx - b.split!.idx);
    one.jobs.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
    const all = [...one.runs, ...one.parts];
    if (all.some(needsYou)) one.state = 'needs';
    else if (all.some((run) => !rests(run)) || one.jobs.some((job) => job.state !== 'queued')) one.state = 'working';
    else if (one.held && !all.length) one.state = 'held';
    (one.state === 'needs' ? work.needs : one.state === 'held' ? work.held : work.atWork).push(one);
  }
  const order = (a: AgentWork, b: AgentWork) => a.since - b.since || a.agentId.localeCompare(b.agentId);
  for (const list of [work.needs, work.atWork, work.held]) list.sort(order);
  return work;
}

/** Whether a plan's limit holds the work (it goes on by the clock or with paid use) – not a short pause, a key or a server that needs a hand. */
const atLimit = (held: HeldWork | undefined): boolean => !!held && (held.until !== undefined || !!held.paid) && !held.busy && !held.keyRefused && !held.notRunning;

/** What the agents without a model have in common: "at a limit", or "waiting for AI" when a limit is not the whole reason. */
export const heldWord = (held: readonly AgentWork[]): string => (held.every((one) => atLimit(one.held)) ? 'at a limit' : 'waiting for AI');

export interface CountPart { state: WorkState; count: number; text: string }

/** The entry's line in pieces: "1 needs you", "5 working", "2 waiting", "2 at a limit" – only those there are. */
export function countParts(work: Work): CountPart[] {
  const working = work.atWork.filter((one) => one.state === 'working').length;
  const waiting = work.atWork.length - working;
  const said: Array<[WorkState, number, string]> = [
    ['needs', work.needs.length, work.needs.length === 1 ? 'needs you' : 'need you'],
    ['working', working, 'working'],
    ['waiting', waiting, 'waiting'],
    ['held', work.held.length, heldWord(work.held)],
  ];
  return said.filter(([, count]) => count > 0).map(([state, count, word]) => ({ state, count, text: `${count} ${word}` }));
}

const LEADS: ReadonlySet<WorkState> = new Set(['needs', 'working']);

/** The same line where it does not fit: who needs the person and how many work stay in words, the rest is one number, "+3". */
export function shortCounts(parts: readonly CountPart[]): CountPart[] {
  const leading = parts.filter((part) => LEADS.has(part.state));
  const kept = leading.length ? leading : parts.slice(0, 1);
  const rest = parts.filter((part) => !kept.includes(part));
  const more = rest.reduce((sum, part) => sum + part.count, 0);
  return more ? [...kept, { state: 'waiting', count: more, text: `+${more}` }] : kept;
}

/** The line that folds an agent's parts: "3 parts working", "2 parts working · 1 waiting"; `more`: others of them stand above it. */
export function partsText(parts: ReadonlyArray<Pick<AgentActivity, 'waiting' | 'queued'>>, more = false): string {
  const waiting = parts.filter(rests).length;
  const moving = parts.length - waiting;
  const first = moving || waiting;
  const said = `${first} ${more ? 'more ' : ''}${first === 1 ? 'part' : 'parts'} ${moving ? 'working' : 'waiting'}`;
  return moving && waiting ? `${said} · ${waiting} waiting` : said;
}

/** Why a turn that was taken up has not started, where its PC does not say more. */
export const QUEUED_TEXT: Record<NonNullable<AgentActivity['queued']>, string> = {
  memory: 'Waiting for free memory',
  budget: 'Waiting for free memory',
  busy: 'Waiting for its turn',
  programs: 'Waiting for a free place',
};

/** What a job's row says beside its label ('' while it simply runs). */
export const JOB_TEXT: Record<AgentJob['state'], string> = { queued: 'Waiting to start', running: '', stopping: 'Stopping…' };
