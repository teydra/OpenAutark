// Wakes for an agent that runs on another device (moved from the row sync, identity-sync P6): whom a message wakes is
// decided once, on the device where it was written; the due wakes of an agent whose turns run elsewhere (home.ts) go there
// in that device's sync queue – after every unit queued before them, so a wake never overtakes the line it is for (before:
// an "owed" catch-up ahead of each wake). A device this one does not know the home of gets them through every online CEO
// device (one that knows it passes them on). No device online: they wait, and go once a device they are for is steady
// again (engine onSteady) – or to the device that goes on with the agent (takeover.ts). A wake that arrives is stored for
// an agent that runs here, or for one at home on a CEO device linked here (not the sender); anything else is dropped. A
// member's device sends no wakes (the company's device delivers their line itself, apply.ts).
// Owns: the hand-over and the arriving wake. Never: decides a wake (the dispatcher) or runs an agent.

import type { RuntimeServices, Wake, WakeRequest } from '../../contracts.ts';
import { parseScope } from '../../../shared/model/scope.ts';
import { chatWakeKey, deliverHandedOver } from '../../chat/delivery-route.ts';
import { fromEmployer } from './employee.ts';
import { homeElsewhere, isCeoPc, links, onEmployeePc, ownWake } from './home.ts';
import { handOverTargets } from './takeover.ts';
import type { SyncEngine } from './engine.ts';

export const WAKES_METHOD = 'sync.wakes';

const request = (wake: Wake): WakeRequest => ({ agentId: wake.agentId, reason: wake.reason, conversationId: wake.conversationId, taskId: wake.taskId, note: wake.note, origin: wake.origin, principal: wake.principal });

export class WakeHandOver {
  private readonly s: RuntimeServices;
  private readonly engine: Pick<SyncEngine, 'after'>;
  /** Agents whose wakes are on their way, and those whose hand-over failed (again when a device they go to is steady). */
  private readonly moving = new Set<string>();
  private readonly holding = new Set<string>();

  constructor(s: RuntimeServices, engine: Pick<SyncEngine, 'after'>) {
    this.s = s;
    this.engine = engine;
  }

  /** Listens to the due wakes; returns the off switch. */
  attach(): () => void {
    return this.s.scheduler.onDueWakes((agentIds) => { for (const id of agentIds) this.handOver(id); });
  }

  /** `peer` is steady (it holds what was queued for it): the wakes that wait for it go now. Without `peer`: every waiting wake. */
  resume(peer?: string): void {
    if (peer === undefined) this.holding.clear();
    for (const id of new Set([...this.s.wakes.dueAgents(), ...this.holding])) this.handOver(id, peer);
  }

  /** Due wakes of an agent that runs on another device go there; `linkedUp`: only to that device. */
  handOver(agentId: string, linkedUp?: string): void {
    if (this.moving.has(agentId) || (linkedUp === undefined && this.holding.has(agentId)) || fromEmployer(this.s.db, agentId)) return; // the company delivers its own
    const home = homeElsewhere(this.s, agentId);
    if (!home || onEmployeePc(this.s.db, home)) { this.holding.delete(agentId); if (home) this.s.wakes.done(this.s.wakes.claim(agentId).map((wake) => wake.id)); return; } // it runs here now – or on a member's device, whose own lines wake it there
    const known = links(this.s.db).filter(({ link }) => link.kind === 'ceo');
    const found = (known.some(({ record }) => record.id === home) ? [home] : known.map(({ record }) => record.id)).filter((id) => this.s.devices.online(id));
    const targets = handOverTargets(this.s, agentId, found);
    if (!targets || (linkedUp !== undefined && !targets.includes(linkedUp))) return;
    this.holding.delete(agentId);
    const wakes = this.s.wakes.claim(agentId);
    if (!wakes.length) return;
    this.moving.add(agentId);
    const requests = wakes.map(request);
    void Promise.all(targets.map((peer) => this.engine.after(peer, WAKES_METHOD, { wakes: requests }))).then((results) => {
      this.moving.delete(agentId);
      if (results.some(Boolean)) { this.s.wakes.done(wakes.map((wake) => wake.id)); return; }
      this.holding.add(agentId);
      this.s.wakes.release(wakes.map((wake) => wake.id), undefined, true); // unannounced: back when a device they go to is steady
    });
  }

  /** 'sync.wakes' from another device (see the header). */
  receive(params: unknown, from: string): { ok: true } {
    if (!isCeoPc(this.s.db, from)) return { ok: true };
    const wakes = (params as { wakes?: unknown } | undefined)?.wakes;
    for (const wake of Array.isArray(wakes) ? wakes : []) this.wakeHere(wake, from);
    return { ok: true };
  }

  private wakeHere(raw: unknown, from: string): void {
    const wake = (raw ?? {}) as Partial<WakeRequest>;
    if (typeof wake.agentId !== 'string' || typeof wake.reason !== 'string' || !this.s.org.get(wake.agentId)) return;
    const home = homeElsewhere(this.s, wake.agentId);
    if (home && (home === from || !isCeoPc(this.s.db, home))) return;
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const origin = wake.origin && typeof wake.origin.source === 'string' ? { source: wake.origin.source, label: String(wake.origin.label ?? '') } : undefined;
    if (ownWake(origin?.source)) return; // B-080: that device compared the agent's SYSTEM.md standard or a prompt with its own release (home.ts)
    const chat = text(wake.conversationId);
    const task = text(wake.taskId);
    // A message's wake merges with any wake for the same chat here (as a delivery here would make it).
    const coalesceKey = wake.reason === 'message' && chat && !task ? chatWakeKey(chat) : `linked:${wake.reason}:${chat ?? ''}:${task ?? ''}`;
    this.s.wakes.wake({ agentId: wake.agentId, reason: wake.reason, conversationId: chat, taskId: task, note: text(wake.note), coalesceKey, ...(origin ? { origin } : {}), principal: parseScope(wake.principal) });
    // The writer's device could not reach the turn running here – this device reads the line's level itself (fold or cut).
    if (!home && wake.reason === 'message' && chat) deliverHandedOver(this.s, wake.agentId, chat);
  }
}
