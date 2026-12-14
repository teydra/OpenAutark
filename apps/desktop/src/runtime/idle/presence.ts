// Presence: what an agent is doing now, derived each time and never stored, so nothing can go stale (the rule chat/live.ts
// follows): `paused` (its row) · `working` (a running run – the caller says, chat/live.ts allActivity covers every device) ·
// `open` (not running, and open tasks whose time is not ahead) · `idle`. teamNowSection is a lead's "## My team now" (at most
// three lines, names by state, no durations or steps – they would change every turn).
// Owns: those derivations and their words. Never: writes anything, or shows a team to an agent without reports.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { allActivity } from '../chat/live.ts';

export type PresenceState = 'paused' | 'working' | 'open' | 'idle';

/** `open`: its open tasks. */
export interface Presence { state: PresenceState; open: number }

export type PresenceDeps = Pick<RuntimeServices, 'tasks' | 'clock'>;

/** The agent's presence now (see the header); `working`: it has a running run (any lane, any device). */
export function presenceOf(s: PresenceDeps, agent: Pick<Agent, 'id' | 'status'>, working: boolean): Presence {
  let open = 0;
  try {
    const now = s.clock.now();
    open = s.tasks.openFor(agent.id).filter((task) => task.status === 'open' && !(task.at !== undefined && task.at > now)).length;
  } catch { /* unreadable: no open tasks */ }
  if (agent.status === 'paused') return { state: 'paused', open };
  if (working) return { state: 'working', open };
  return { state: open > 0 ? 'open' : 'idle', open };
}

export type TeamDeps = PresenceDeps & Pick<RuntimeServices, 'org' | 'bus' | 'dispatcher'>;

/** The agents with a running run, here or on another of the person's devices. */
function workingIds(s: Pick<RuntimeServices, 'bus' | 'dispatcher'>): Set<string> {
  try { return new Set(allActivity(s.bus, s.dispatcher.activity()).map((run) => run.agentId)); } catch { return new Set(); }
}

/**
 * "## My team now" for a lead – '' for an agent without reports (agents.list serves it): at most three lines, names by
 * state – "Working: Mika." · "Open, not running: Lea (2 tasks)." · "Idle: Ida. Paused: Max.".
 */
export function teamNowSection(s: TeamDeps, agent: Pick<Agent, 'id'>): string {
  const reports = s.org.list().filter((report) => report.managerId === agent.id && report.id !== agent.id && report.archivedAt === undefined);
  if (!reports.length) return '';
  const working = workingIds(s);
  const by: Record<PresenceState, string[]> = { working: [], open: [], idle: [], paused: [] };
  for (const report of reports) {
    const { state, open } = presenceOf(s, report, working.has(report.id));
    by[state].push(state === 'open' ? `${report.name} (${open} task${open === 1 ? '' : 's'})` : report.name);
  }
  const rest = [by.idle.length ? `Idle: ${by.idle.join(', ')}.` : '', by.paused.length ? `Paused: ${by.paused.join(', ')}.` : ''].filter(Boolean).join(' ');
  const lines = [by.working.length ? `Working: ${by.working.join(', ')}.` : '', by.open.length ? `Open, not running: ${by.open.join(', ')}.` : '', rest].filter(Boolean);
  return ['## My team now', ...lines].join('\n');
}
