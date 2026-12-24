// Wakes for an agent that runs on another device: whom a message wakes is decided once, on the device where it was
// written; the due wakes of an agent whose turns run elsewhere (home.ts) go there (sync.wakes), and that device first
// takes what this one has new, so a wake never overtakes the line it is for – and none goes while the two disagree whose
// they are. An agent whose device is not linked here gets them through every online CEO device (one that knows it passes
// them on). No device online: they wait, and go once a device they are for was caught up with (core.onPulled) – no other
// device takes the agent over meanwhile. One of them that is away is asked to start for them, which it does if its company rests
// (rest-wake.ts): when they come due, when their hand-over failed because it left, and when it turns offline while they wait. A wake
// that arrives is stored for an agent that runs here, or for one at home on a CEO device linked here (not the sender); anything else is dropped. A member's device sends no wakes (the company's
// device delivers their line itself, pull.ts).
// Owns: the hand-over and the arriving wake. Never: decides a wake (the dispatcher) or runs an agent.

import type { RuntimeServices, Wake, WakeRequest } from '../../contracts.ts';
import { chatWakeKey, deliverHandedOver } from '../../chat/delivery-route.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { fromEmployer } from './employee.ts';
import { homeElsewhere, isCeoPc, links, onEmployeePc, ownWake } from './home.ts';
import { isLeaving } from '../../agents/move.ts';
import { mayRest, wakeResting } from '../rest-wake.ts';
import type { DeviceSync } from './pull.ts';

export const WAKES_METHOD = 'sync.wakes';

const request = (wake: Wake): WakeRequest => ({ agentId: wake.agentId, reason: wake.reason, conversationId: wake.conversationId, taskId: wake.taskId, note: wake.note, origin: wake.origin });

export class WakeHandOver {
  private readonly s: RuntimeServices;
  private readonly core: Pick<DeviceSync, 'pull' | 'agree'>;
  /** Agents whose wakes are on their way, and those whose hand-over failed (again when a device they go to is reached). */
  private readonly moving = new Set<string>();
  private readonly holding = new Set<string>();
  /** Devices reached while an agent's wakes were on their way: that call may hang on the link before, so they go once more when it fails. */
  private readonly reached = new Map<string, Set<string>>();

  constructor(s: RuntimeServices, core: Pick<DeviceSync, 'pull' | 'agree'>) {
    this.s = s;
    this.core = core;
  }

  /** Listens to the due wakes; returns the off switch. */
  attach(): () => void {
    const due = this.s.scheduler.onDueWakes((agentIds) => { for (const id of agentIds) this.handOver(id); });
    const off = new Set<string>(); // an offline device is announced again for other reasons (its version, its goodbye): only turning offline counts
    const gone = this.s.bus.on('device.upserted', ({ id, status }) => {
      if (status !== 'offline') off.delete(id);
      else if (!off.has(id)) { off.add(id); this.startFor(id); }
    });
    return () => { due(); gone(); };
  }

  /** A device left while wakes for it were still here (they came due during its goodbye): it is asked to start for them. */
  private startFor(device: string): void {
    if (mayRest(this.s, device) && [...new Set([...this.s.wakes.dueAgents(), ...this.holding])].some((id) => !fromEmployer(this.s.db, id) && this.goesTo(id).includes(device))) wakeResting(this.s, device);
  }

  /** The CEO devices that may take an agent's wakes: its home, or every one linked here while its home is not. */
  private goesTo(agentId: string): string[] {
    const home = homeElsewhere(this.s, agentId);
    if (!home || onEmployeePc(this.s.db, home)) return [];
    const known = links(this.s.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record.id);
    return known.includes(home) ? [home] : known;
  }

  /** `peer` is reachable: the wakes that wait for it go now. */
  resume(peer: string): void {
    for (const id of new Set([...this.s.wakes.dueAgents(), ...this.holding, ...this.moving])) this.handOver(id, peer);
  }

  /** Due wakes of an agent that runs on another device go there; `linkedUp`: only to that device. */
  handOver(agentId: string, linkedUp?: string): void {
    if (linkedUp !== undefined && this.moving.has(agentId)) this.reached.set(agentId, (this.reached.get(agentId) ?? new Set<string>()).add(linkedUp));
    if (this.moving.has(agentId) || (linkedUp === undefined && this.holding.has(agentId)) || fromEmployer(this.s.db, agentId)) return; // the company delivers its own
    const home = homeElsewhere(this.s, agentId);
    if (!home || onEmployeePc(this.s.db, home)) { this.holding.delete(agentId); if (home) this.s.wakes.done(this.s.wakes.claim(agentId).map((wake) => wake.id)); return; } // it runs here now – or on a member's device, whose own lines wake it there
    const known = this.goesTo(agentId);
    const targets = known.filter((id) => this.s.devices.online(id));
    if (!targets.length) for (const id of known) wakeResting(this.s, id);
    if (isLeaving(this.s, agentId) || !targets.length || (linkedUp !== undefined && !targets.includes(linkedUp))) return;
    this.holding.delete(agentId);
    const wakes = this.s.wakes.claim(agentId);
    if (!wakes.length) return;
    this.moving.add(agentId);
    const requests = wakes.map(request);
    void Promise.all(targets.map((peer) => this.send(peer, requests))).then((results) => {
      this.moving.delete(agentId);
      const reached = this.reached.get(agentId) ?? [];
      this.reached.delete(agentId);
      if (results.some(Boolean)) { this.s.wakes.done(wakes.map((wake) => wake.id)); return; }
      this.holding.add(agentId);
      this.s.wakes.release(wakes.map((wake) => wake.id), undefined, true); // unannounced: back when a device they go to is reached
      for (const id of targets) if (mayRest(this.s, id)) wakeResting(this.s, id); // it left meanwhile, perhaps before they were held here again
      for (const peer of reached) this.handOver(agentId, peer);
    });
  }

  private async send(peer: string, wakes: WakeRequest[]): Promise<boolean> {
    if (!this.s.devices.online(peer)) return false;
    try {
      await this.core.agree(peer);
      if (!isCeoPc(this.s.db, peer)) return false;
      await this.s.devices.call(peer, WAKES_METHOD, { wakes });
      return true;
    } catch { return false; }
  }

  /** Wakes on sync.wakes from another device (see the header). */
  async receive(params: unknown, from: string): Promise<{ ok: true; wakes?: true }> {
    if (!isCeoPc(this.s.db, from)) return { ok: true };
    // The rows these wakes name come first; when they cannot, the sender keeps the wakes and sends them again.
    if (!await this.core.pull(from)) throw new WorkforceError('unavailable', 'The rows of these wakes are not here yet.');
    if (!isCeoPc(this.s.db, from)) return { ok: true }; // the lists that came with them say so now
    const wakes = (params as { wakes?: unknown } | undefined)?.wakes;
    for (const wake of Array.isArray(wakes) ? wakes : []) this.wakeHere(wake, from);
    return { ok: true, wakes: true };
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
    this.s.wakes.wake({ agentId: wake.agentId, reason: wake.reason, conversationId: chat, taskId: task, note: text(wake.note), coalesceKey, ...(origin ? { origin } : {}) });
    // The writer's device could not reach the turn running here – this device reads the line's level itself (fold or cut).
    if (!home && wake.reason === 'message' && chat) deliverHandedOver(this.s, wake.agentId, chat);
  }
}
