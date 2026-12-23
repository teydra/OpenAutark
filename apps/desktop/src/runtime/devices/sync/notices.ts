// One notification on a link: ask for new rows, or take an ephemeral snapshot (live runs, a tab position) right now.
// Owns: feed.changed for all devices and the link gate for snapshots (the two agree whose they are): a tab position only
// between a person's own PCs; live runs between the PCs of the company's CEOs, to another CEO's only those of chats they read.
// Never: replays or forwards them.

import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { isCeoPc, isOwnPc } from './home.ts';
import type { DeviceSync, Has } from './pull.ts';
import type { LiveSync } from './live.ts';
import { tabPositions } from './positions.ts';
import type { AgentActivity } from '../../../shared/model/runs.ts';
import type { TabPosition } from '../../../shared/api/methods-tabs.ts';
import { unref } from '../basics.ts';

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
    if (this.ceoPc(id)) this.live?.refresh?.();
  }

  /** Both say now whose the two devices are (pull.ts agreed): what runs here may go there. */
  agreed(id: string): void { if (this.ceoPc(id)) this.live?.refresh?.(); }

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

  private ceoPc(id: string): boolean {
    if (!this.linked.has(id) || !this.core.s.devices.online(id) || !isCeoPc(this.core.s.db, id) || !this.core.agrees(id)) return false;
    return this.core.peer(id)?.device.kind === 'pc';
  }

  /** Whether a PC was there to tell: live runs pulse only then (live.ts attach). */
  private broadcast(notice: Notice): boolean {
    let sent = false;
    for (const id of this.linked) if (this.ceoPc(id)) {
      const mine = isOwnPc(this.core.s.db, id);
      if (!mine && 'position' in notice) continue;
      this.tell(id, mine || !('runs' in notice) ? notice : { runs: notice.runs.filter((run) => this.live?.shows(run.runId, id)) });
      sent = true;
    }
    return sent;
  }

  private tell(id: string, notice?: Notice): void {
    void this.core.s.devices.call(id, CHANGED_METHOD, notice ?? {}).catch(() => undefined);
  }

  async changed(params: unknown, from: string): Promise<{ ok: true }> {
    if (params && typeof params === 'object' && ('runs' in params || 'position' in params)) {
      if (!this.core.agrees(from)) await this.core.agree(from);
      if (!this.ceoPc(from)) throw new WorkforceError('forbidden', 'Live updates are only between the PCs of the company\'s CEOs.');
      if ('runs' in params && Array.isArray(params.runs)) this.live?.receive(params.runs, from);
      if ('position' in params && isOwnPc(this.core.s.db, from)) tabPositions(this.core.s).receive(params.position, from);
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
    unref(this.poking);
  }

  stop(): void {
    this.detachLive?.();
    this.live = undefined;
    clearTimeout(this.poking);
    for (const id of this.linked) this.offline(id);
  }
}
