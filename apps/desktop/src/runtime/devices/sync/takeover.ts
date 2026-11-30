// Umzug 21.11.2026 (owner: an agent goes on where it is when its PC is gone); identity-sync P6c: the agent's lease is its
// row's device (where it runs). Any of the agent's homes (Agent.homes) takes the lease once the holder – one of my PCs – has
// been out of reach for TAKEOVER_MS: the online home with the smallest id (home.ts goesOn), this PC when it is that one. It
// writes itself as the agent's PC through the org service (the row is stamped and travels; the PC it left stays one of its
// homes), keeps whose agent it took and logs one line; the arrival (agents/move.ts) writes the one line the agent reads and
// runs its wakes here; its schedules follow the lease (home.ts firesHere). No "settled" gate: the record entries are units
// that merge by id, so whatever the old holder did meanwhile meets this device's work at their next link-up
// (kinds/record.ts). wakes.ts handOver asks here where an agent's due wakes go (handOverTargets): they wait while its record
// is still on its way from this PC (agents/move.ts, leaving); with none of their PCs online they go to the home that takes
// the lease. While one of my PCs is out of reach, a look every RECHECK_MS (and at every device change) – no busy loop.
// When the old PC is online again, the agent hears once that it stays here (no wake for that).
// Owns: that decision, its timer, the taken-from list (kv 'move.taken') and announcing an agent's wakes again. Never:
// cuts a run, dials, or sends a wake itself (wakes.ts does).
import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import { clockText, profileZone } from '../../context/time.ts';
import { DevicesRepo } from '../repo.ts';
import { goesOn, homeElsewhere, isCeoPc, links, liveHomes, selfId, standIn, TAKEOVER_MS, watchAwayFrom } from './home.ts';

/** How often waiting agents (and PCs not yet away for TAKEOVER_MS) are looked at again. */
export const RECHECK_MS = 30_000;
/** kv: the agents this PC took over, with the PC they came from. */
export const TAKEN_NS = 'move.taken';

export interface TakeoverDeps {
  /** The line the agent reads in its next turn here (agents/move.ts noteMove). */
  note(agentId: string, text: string): void;
  /** Its record is still on its way from this PC: its wakes wait (agents/move.ts). */
  leaving(agentId: string): boolean;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
}

const attached = new WeakMap<object, Takeover>();

/** The agent's due wakes are announced again: the dispatcher or wakes.ts handOver takes them where it runs now. */
export function announceWakes(s: RuntimeServices, agentId: string): void {
  try {
    const wakes = s.wakes.claim(agentId);
    if (wakes.length) s.wakes.release(wakes.map((wake) => wake.id), s.clock.now(), true);
  } catch (error) {
    s.log.warn('wakes not announced again', { agentId, error: String(error) });
  }
}

/**
 * wakes.ts handOver: where an agent's due wakes go – `targets` (its PC or my CEO PCs that are online), the stand-in when
 * none is online and another PC goes on with it; undefined: they stay here for now (its record is still on its way, or
 * nobody goes on with it yet – this PC looks again, and takes it when it is the stand-in).
 */
export function handOverTargets(s: RuntimeServices, agentId: string, targets: string[]): string[] | undefined {
  const takeover = attached.get(s);
  if (takeover?.deps.leaving(agentId)) return undefined;
  if (targets.length) return targets;
  const to = takeover ? standIn(s, agentId) : undefined;
  if (to && to !== selfId(s.db)) return [to];
  takeover?.held(agentId);
  return undefined;
}

/** The line an agent reads when it goes on here because its PC `home` is gone. */
export function goneLine(s: RuntimeServices, home: string): string {
  const devices = new DevicesRepo(s.db);
  const record = devices.get(home);
  const name = record?.name ?? home;
  const me = devices.self()?.name ?? 'this PC';
  const zone = profileZone(s);
  const seen = record?.lastSeenAt ?? s.clock.now();
  return `My PC ${name} has not been reachable since ${clockText(seen, zone)}, so I go on on ${me}; what I did there meanwhile joins my record once it is back. `
    + `Files and programs that only ${name} has are out of reach until it is back.`;
}

const realTimers = {
  set: (fn: () => void, ms: number) => { const handle = setTimeout(fn, ms); (handle as { unref?: () => void }).unref?.(); return handle; },
  clear: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class Takeover {
  readonly deps: TakeoverDeps;
  private readonly s: RuntimeServices;
  private readonly since: number;
  /** My PCs out of reach here (their agents' leases are looked at until they are back or taken). */
  private readonly away = new Set<string>();
  private timer?: unknown;

  constructor(s: RuntimeServices, deps: TakeoverDeps) {
    this.s = s;
    this.deps = deps;
    this.since = s.clock.now();
  }

  /** Answers wakes.ts and listens to device changes; returns the off switch. */
  attach(): () => void {
    attached.set(this.s, this);
    watchAwayFrom(this.s.db, this.since);
    try { for (const { record, link } of links(this.s.db)) if (link.kind === 'ceo' && !this.s.devices.online(record.id)) this.away.add(record.id); } catch { /* no devices */ }
    const off = this.s.bus.on('device.upserted', (device) => {
      if (device.kind !== 'pc' || device.self) return;
      if (device.status === 'online') { this.away.delete(device.id); this.back(device.id); }
      else if (device.outdated) this.away.delete(device.id); // identity-sync P2: below the floor it runs on and updates (floor.ts) – nobody takes its agents over
      else if (isCeoPc(this.s.db, device.id)) this.away.add(device.id);
      this.recheck();
    });
    this.rearm();
    return () => {
      off();
      this.disarm();
      if (attached.get(this.s) === this) attached.delete(this.s);
    };
  }

  /** The agent's due wakes found no online PC to go to: its lease is looked at now. */
  held(agentId: string): void {
    this.check(agentId);
    this.rearm();
  }

  /** The leases of every agent whose holder is one of my PCs out of reach (the timer, a device change). */
  recheck(): void {
    const repo = new DevicesRepo(this.s.db);
    for (const pc of [...this.away]) if (!repo.get(pc) || this.s.devices.online(pc)) this.away.delete(pc);
    try { for (const agent of this.s.org.list()) if (agent.homes?.length) this.check(agent.id); } catch (error) { this.s.log.warn('leases not looked at', { error: String(error) }); }
    // A PC away for TAKEOVER_MS was looked at past the limit: what waits now waits for a device change (a home online).
    const now = this.s.clock.now();
    for (const pc of [...this.away]) if (now - Math.max(repo.get(pc)?.lastSeenAt ?? 0, this.since) >= TAKEOVER_MS) this.away.delete(pc);
    this.rearm();
  }

  private rearm(): void {
    if (!this.away.size) { this.disarm(); return; }
    if (this.timer !== undefined) return;
    this.timer = (this.deps.timers ?? realTimers).set(() => { this.timer = undefined; this.recheck(); }, RECHECK_MS);
  }

  private disarm(): void {
    if (this.timer !== undefined) (this.deps.timers ?? realTimers).clear(this.timer);
    this.timer = undefined;
  }

  /** Takes the agent's lease when this PC is the home that goes on with it; its wakes go to that home when another is. */
  private check(agentId: string): void {
    const s = this.s;
    try {
      const agent = s.org.get(agentId);
      const home = agent && !agent.archivedAt ? homeElsewhere(s, agentId) : undefined;
      // Back, gone, at home nowhere else, or a holder this PC never linked (the CEO PC that knows it decides): not mine to take.
      if (!agent || !home || !agent.homes?.length || s.devices.online(home) || !isCeoPc(s.db, home)) return;
      const { to, soon } = goesOn(s, agentId);
      if (soon) { this.away.add(home); return; } // looked at again once it is away long enough
      if (!to) return; // none of its homes online: a device change looks again
      if (to !== selfId(s.db)) { announceWakes(s, agentId); return; } // wakes.ts hands them to that home (handOverTargets)
      const now = s.clock.now();
      new KvRepo(s.db).set(TAKEN_NS, agentId, home, now);
      s.log.info('agent lease taken', { agentId, from: home });
      // This PC holds the lease now (no deviceId), and the PC it left stays one of its homes; stamped, it travels.
      s.org.update(agentId, { deviceId: undefined, homes: liveHomes(s.db, [...agent.homes, home]) }, { by: 'system', reason: 'takeover' });
    } catch (error) {
      s.log.warn('takeover not checked', { agentId, error: String(error) });
    }
  }
  /** `pc` is online again: each agent this PC took from it and still runs hears once that it stays here. */
  private back(pc: string): void {
    const s = this.s;
    try {
      const kv = new KvRepo(s.db);
      const name = new DevicesRepo(s.db).get(pc)?.name ?? pc;
      const me = new DevicesRepo(s.db).self()?.name ?? 'this PC';
      for (const { key: agentId, value: from } of kv.list<string>(TAKEN_NS)) {
        if (from !== pc) continue;
        kv.delete(TAKEN_NS, agentId);
        if (s.org.get(agentId) && !homeElsewhere(s, agentId)) this.deps.note(agentId, `${name} is reachable again; I stay on ${me}.`);
      }
    } catch (error) {
      s.log.warn('takeover return not noted', { pc, error: String(error) });
    }
  }
}
