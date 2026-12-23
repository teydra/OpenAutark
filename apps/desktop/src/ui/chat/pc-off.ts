// Which of a chat's agents wait because the PC they run on is away (8-L13, CEO 20.12.2026 13:10: "agents can move to
// another PC, but NOT automatically"). 0.3.66 took the automatic takeover out; an agent whose PC is away waits for it.
// So the chat says so in one line, in words that claim no more than is known: "on, but Autark is closed there" where its helper
// answers, else "can't be reached" (23.12.2026, settings/device-start.ts; its Start stands there too). And the person – only the person – can bring the agent to this PC with one click
// (agents.update deviceId = this PC, the same move the agent page's "Works on" makes). Nothing moves by itself.
// Owns: the rule which agents count and the line's words. Never: moves an agent, reads a list or draws anything.

import type { Device } from '../../shared/model/devices.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Member } from '../../shared/model/chat.ts';
import type { StartView } from '../settings/device-start.ts';
import { runsOn } from '../team/runs-on.ts';

export interface PcOffAgent { id: string; name: string; pc: string; pcId: string }

/** The chat's active agent members whose PC is one of my own, not this one, and offline – in member order. */
export function agentsWithPcOff(members: readonly Pick<Member, 'memberId' | 'kind' | 'leftAt'>[], agents: ReadonlyMap<string, Pick<Agent, 'id' | 'name' | 'deviceId' | 'archivedAt'>>, pcs: readonly Device[]): PcOffAgent[] {
  const found: PcOffAgent[] = [];
  for (const member of members) {
    if (member.kind !== 'agent' || member.leftAt !== undefined) continue;
    const agent = agents.get(member.memberId);
    if (!agent || agent.archivedAt !== undefined) continue;
    const where = runsOn(agent, pcs);
    // A company PC (on an employee's PC) is not mine to move; one this PC does not know yet is not said to be away.
    if (!where?.id || where.here || where.company || where.online || !pcs.some((device) => device.id === where.id)) continue;
    found.push({ id: agent.id, name: agent.name, pc: where.name, pcId: where.id });
  }
  return found;
}

/**
 * `rests`: that PC's company stood still and ended itself; the work starts it (runtime/devices/rest-wake.ts).
 * "Lukas runs on Tower. Tower is on, but Autark is closed there – the work waits until it starts." – with what is known of that PC. */
export function pcOffLine({ name, pc }: Pick<PcOffAgent, 'name' | 'pc'>, known: Pick<StartView, 'waiting' | 'error'> & { rests?: boolean } = {}): string {
  if (known.error) return `${name} runs on ${pc}. ${known.error} The work waits there until it is back.`;
  if (known.waiting && known.rests) return `${name} runs on ${pc}. Autark is resting there and starts by itself when there is work.`;
  if (known.waiting) return `${name} runs on ${pc}. ${pc} is on, but Autark is closed there – the work waits until it starts.`;
  if (known.waiting === false) return `${name} runs on ${pc}, and ${pc} can't be reached – it may be off, asleep or offline. The work waits there until it is back.`;
  return `${name} runs on ${pc}, and ${pc} can't be reached right now – the work waits there until it is back.`;
}

/** The button: the move the person makes. */
export function moveHereLabel(thisPc: string | undefined): string {
  return thisPc ? `Move to ${thisPc}` : 'Move to this PC';
}
