// Where each agent runs and is at home, by device (identity-sync P9, 30.11.2026) – the one read behind devices.list (each
// PC's agents), STATUS.md (an agent at home on a communication-only device) and communication only (refused while an agent
// is at home on the device). An agent runs on one device at a time: the device its row names (devices/sync/home.ts
// homeElsewhere; none = this device) – the agent's lease of identity-sync §3.5 (P6c keeps it in that same field); it is at
// home there and on its homes (sync/home.ts homesOf: one of them goes on with it while the one it runs on is off).
// Owns: that read and how an agent is named in it ("2 Lukas": its user number from the legend, then its name).
// Never: writes, moves an agent or decides who takes it over (devices/sync/takeover.ts).

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/numbers.ts'; // RuntimeServices.numbers
import type { Agent } from '../../shared/model/org.ts';
import { homeElsewhere, homesOf, selfId } from './sync/home.ts';

/** An active agent, its label, the device row it runs on (its lease) and the device rows it is at home on (that one first). */
export interface AgentPlace { agent: Agent; label: string; runsOn: string; homes: string[] }

type Reads = Pick<RuntimeServices, 'db' | 'org'> & Partial<Pick<RuntimeServices, 'numbers'>>;

/** "2 Lukas" – the agent's user number (the legend's) and its name; the name alone while it has no number. */
export function agentLabel(s: Partial<Pick<RuntimeServices, 'numbers'>>, agent: Pick<Agent, 'id' | 'name'>): string {
  let n: number | undefined;
  try { n = s.numbers?.userOf(agent.id)?.n; } catch { n = undefined; }
  return n === undefined ? agent.name : `${n} ${agent.name}`;
}

/** Every active agent with where it runs and where it is at home ([] when the agents cannot be read). */
export function agentPlaces(s: Reads): AgentPlace[] {
  try {
    const self = selfId(s.db);
    return s.org.list().filter((agent) => !agent.archivedAt).map((agent) => {
      const runsOn = homeElsewhere(s, agent.id) ?? self;
      return { agent, label: agentLabel(s, agent), runsOn, homes: [...new Set([runsOn, ...homesOf(s.db, agent)])].filter(Boolean) };
    });
  } catch {
    return [];
  }
}

/**
 * The labels of the agents that hold on to the device with row id `ref` – what refuses making it communication only: it
 * runs them, or their row names it. One that names no homes follows the person's PCs and needs nothing changed first.
 */
export function atHomeOn(s: Reads, ref: string): string[] {
  return agentPlaces(s).filter((place) => place.runsOn === ref || place.agent.homes?.includes(ref)).map((place) => place.label);
}
