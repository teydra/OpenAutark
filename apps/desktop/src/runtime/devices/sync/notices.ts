// One notification on a link: ask for new rows, take an ephemeral snapshot right now, or take the wakes handed over
// for an agent that runs here (wakes.ts) – the one peer method for everything that is not a row.
// Owns: feed.changed for all devices and the CEO link gate for snapshots. Never: replays or forwards them.

import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { isCeoPc } from './home.ts';
import type { DeviceSync, Has } from './pull.ts';
import type { LiveSync } from './live.ts';
import { tabPositions } from './positions.ts';
import type { AgentActivity } from '../../../shared/model/runs.ts';
import type { TabPosition } from '../../../shared/api/methods-tabs.ts';

export const CHANGED_METHOD = 'feed.changed';
export const HAS_NS = 'sync.has';
export const POKE_MS = 300;

type Notice = { runs: AgentActivity[] } | { position: TabPosition };

export class FeedNotices {
  private readonly core: DeviceSync;
  private readonly pokeMs: number;
  readonly linked = new Set<string>();
  private live?: LiveSync;
  private detachLive?: () => void;
  private poking?: ReturnType<typeof setTimeout>;
  /** Wakes handed over by another device (wakes.ts receive). */
  wakes?: (params: unknown, from: string) => Promise<unknown>;

  constructor(core: DeviceSync, pokeMs = POKE_MS) {
    this.core = core;
    this.pokeMs = pokeMs;
  }

  get busy(): boolean { return this.poking !== undefined; }

  attach(): () => void {
    const positions = tabPositions(this.core.s);
    positions.send = (position) => this.broadcast({ position });
    return () => { positions.send = undefined; };
  }

  online(id: string): void {
    this.linked.add(id);
    if (this.ownPc(id)) this.live?.refresh?.();
  }

  offline(id: string): void {
    this.linked.delete(id);
    this.live?.linkDown(id);
    tabPositions(this.core.s).linkDown(id);
  }

  /** The ephemeral part of feed.changed bypasses paging, retries and the durable cursor. */
  attachLive(live: LiveSync): void {
    this.detachLive?.();
    this.live = live;
    this.detachLive = live.attach((runs) => this.broadcast({ runs }));
  }

  private ownPc(id: string): boolean {
    if (!this.linked.has(id) || !this.core.s.devices.online(id) || !isCeoPc(this.core.s.db, id)) return false;
    return this.core.peer(id)?.device.kind === 'pc';
  }

  private broadcast(notice: Notice): boolean {
    let sent = false;
    for (const id of this.linked) if (this.ownPc(id)) {
      this.tell(id, notice);
      sent = true;
    }
    return sent;
  }

  private tell(id: string, notice?: Notice): void {
    void this.core.s.devices.call(id, CHANGED_METHOD, notice ?? {}).catch(() => undefined);
  }

  changed(params: unknown, from: string): { ok: true } | Promise<unknown> {
    if (params && typeof params === 'object' && 'wakes' in params) return this.wakes ? this.wakes(params, from) : { ok: true };
    if (params && typeof params === 'object' && ('runs' in params || 'position' in params)) {
      if (!this.ownPc(from)) throw new WorkforceError('forbidden', 'Live updates are only for your own PCs.');
      if ('runs' in params && Array.isArray(params.runs)) this.live?.receive(params.runs, from);
      if ('position' in params) tabPositions(this.core.s).receive(params.position, from);
    } else void this.core.pull(from);
    return { ok: true };
  }

  /** Tells the linked devices that lack something to ask (gathered for a moment). */
  poke(): void {
    if (this.poking || !this.linked.size) return;
    this.poking = setTimeout(() => {
      this.poking = undefined;
      const latest = this.core.feed.latest();
      const kv = new KvRepo(this.core.s.db);
      for (const id of this.linked) {
        const n = this.core.peer(id)?.device.n;
        if (n === undefined || (kv.get<Has>(HAS_NS, String(n))?.after ?? 0) >= latest) continue;
        this.tell(id);
      }
    }, this.pokeMs);
    (this.poking as { unref?: () => void }).unref?.();
  }

  stop(): void {
    this.detachLive?.();
    this.live = undefined;
    clearTimeout(this.poking);
    for (const id of this.linked) this.offline(id);
  }
}
