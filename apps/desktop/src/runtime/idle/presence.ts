// Presence (round 04.12.2026, DESIGN B3): what an agent is doing now, derived each time and never stored, so nothing can go
// stale (the rule chat/live.ts follows): `paused` (its row) · `working` (a running run – the caller says, chat/live.ts
// allActivity covers every device) · `open` (not running, and a check-in waits, it is stuck or it has open loops) · `idle`.
// Open loops come from the task rows every device has (loops.ts); the check-in's time and `stuck` are known where the agent
// runs (check-in.ts). teamNowSection is a lead's "## My team now" (at most three lines, names by state, no durations or
// steps – they would change every turn); checkInFacts is the "Check-ins" part of STATUS.md (root/status.ts).
// 04.12.2026 (DESIGN-2 §3): presence is how a stuck agent is seen – nobody is told, so no lead is carried along.
// Owns: those derivations and their words. Never: writes anything, or shows a team to an agent without reports.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { allActivity } from '../chat/live.ts';
import { profileZone, stampText } from '../context/time.ts';
import { openTasks, type LoopDeps } from './loops.ts';
import { checkInOf, readState } from './check-in.ts';

export type PresenceState = 'paused' | 'working' | 'open' | 'idle';

/** `open`: its open loop tasks; `nextLookAt`: when its check-in comes; `stuck`: since when it is stuck (epoch ms). */
export interface Presence { state: PresenceState; open: number; nextLookAt?: number; stuck?: number }

export type PresenceDeps = LoopDeps & Pick<RuntimeServices, 'db'>;

/** The agent's presence now (see the header); `working`: it has a running run (any lane, any device). */
export function presenceOf(s: PresenceDeps, agent: Pick<Agent, 'id' | 'status'>, working: boolean): Presence {
  const open = openTasks(s, agent.id).length;
  if (agent.status === 'paused') return { state: 'paused', open };
  if (working) return { state: 'working', open };
  let next: number | undefined;
  try { next = checkInOf(s.wakes, agent.id)?.at; } catch { next = undefined; }
  const stuck = readState(s, agent.id)?.stuckAt;
  const waiting = next !== undefined || stuck !== undefined || open > 0;
  return { state: waiting ? 'open' : 'idle', open, ...(next !== undefined ? { nextLookAt: next } : {}), ...(stuck !== undefined ? { stuck } : {}) };
}

export type TeamDeps = PresenceDeps & Pick<RuntimeServices, 'org' | 'bus' | 'dispatcher' | 'settings'>;

/** The agents with a running run, here or on another of the person's devices. */
function workingIds(s: Pick<RuntimeServices, 'bus' | 'dispatcher'>): Set<string> {
  try { return new Set(allActivity(s.bus, s.dispatcher.activity()).map((run) => run.agentId)); } catch { return new Set(); }
}

/** The agents that report to `leadId` (active ones). */
function reportsOf(s: Pick<RuntimeServices, 'org'>, leadId: string): Agent[] {
  return s.org.list().filter((agent) => agent.managerId === leadId && agent.id !== leadId && agent.archivedAt === undefined);
}

/**
 * "## My team now" for a lead – '' for an agent without reports (agents.list serves it): at most three lines, names by
 * state – "Working: Mika." · "Open, not running: Lea (2 tasks, next look 14:32), Tom (stuck since 13:10)." · "Idle: Ida.
 * Paused: Max.".
 */
export function teamNowSection(s: TeamDeps, agent: Pick<Agent, 'id'>): string {
  const reports = reportsOf(s, agent.id);
  if (!reports.length) return '';
  const working = workingIds(s);
  const zone = profileZone(s);
  const now = s.clock.now();
  const by: Record<PresenceState, string[]> = { working: [], open: [], idle: [], paused: [] };
  for (const report of reports) {
    const presence = presenceOf(s, report, working.has(report.id));
    by[presence.state].push(presence.state === 'open' ? `${report.name}${openWords(presence, zone, now)}` : report.name);
  }
  const rest = [by.idle.length ? `Idle: ${by.idle.join(', ')}.` : '', by.paused.length ? `Paused: ${by.paused.join(', ')}.` : ''].filter(Boolean).join(' ');
  const lines = [by.working.length ? `Working: ${by.working.join(', ')}.` : '', by.open.length ? `Open, not running: ${by.open.join(', ')}.` : '', rest].filter(Boolean);
  return ['## My team now', ...lines].join('\n');
}

/** " (2 tasks, next look 14:32)", " (stuck since 13:10)" – '' when there is nothing to say. */
function openWords(presence: Presence, zone: string, now: number): string {
  if (presence.stuck !== undefined) return ` (stuck since ${stampText(presence.stuck, zone, now)})`;
  const words = [presence.open ? `${presence.open} task${presence.open === 1 ? '' : 's'}` : '', presence.nextLookAt !== undefined ? `next look ${stampText(presence.nextLookAt, zone, now)}` : ''].filter(Boolean);
  return words.length ? ` (${words.join(', ')})` : '';
}

/** STATUS.md's "Check-ins" facts: the names of the agents open and not running (not stuck), and of the stuck ones. */
export function checkInFacts(s: TeamDeps): { open: string[]; stuck: string[] } {
  const working = workingIds(s);
  const open: string[] = [];
  const stuck: string[] = [];
  for (const agent of s.org.list().filter((item) => item.archivedAt === undefined)) {
    const presence = presenceOf(s, agent, working.has(agent.id));
    if (presence.state === 'open') (presence.stuck === undefined ? open : stuck).push(agent.name);
  }
  return { open, stuck };
}
