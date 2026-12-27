// One notification on a link: ask for new rows, or take something fleeting (live runs, a tab position, a live answer) right now.
// Owns: feed.changed for all devices and the link gate for what is fleeting (the two agree whose they are): a tab position
// only between a person's own PCs; live runs between the PCs of the company's CEOs, to another CEO's only those of chats
// they read (live.ts); answer hints to the PCs of the CEO whose chat it is (answers.ts). Never: replays or forwards them.

import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { isCeoPc, isOwnPc } from './home.ts';
import type { DeviceSync, Has } from './pull.ts';
import type { LiveSync } from './live.ts';
import type { LiveAnswer, LiveNotice } from './live-wire.ts';
import { AnswerNotices, type AnswerHint } from './answers.ts';
import { tabPositions } from './positions.ts';
import type { TabPosition } from '../../../shared/api/methods-tabs.ts';
import { unref } from '../basics.ts';

export const CHANGED_METHOD = 'feed.changed';
export const HAS_NS = 'sync.has';
export const POKE_MS = 300;

type Notice = LiveNotice | { answer: AnswerHint } | { position: TabPosition };

export class FeedNotices {
  private readonly core: DeviceSync;
  private readonly pokeMs: number;
  readonly answers: AnswerNotices;
  readonly linked = new Set<string>();
  private live?: LiveSync;
  private detachLive?: () => void;
  private poking?: ReturnType<typeof setTimeout>;

  constructor(core: DeviceSync, pokeMs = POKE_MS) {
    this.core = core;
    this.answers = new AnswerNotices(core, id => this.ceoPc(id));
    this.pokeMs = pokeMs;
  }

  get busy(): boolean { return this.poking !== undefined; }

  attach(): () => void {
    const positions = tabPositions(this.core.s);
    positions.send = (position) => { for (const id of this.linked) if (this.ceoPc(id) && isOwnPc(this.core.s.db, id)) this.tell(id, { position }); };
    const off = this.answers.attach(this.linked, (id, answer) => this.tell(id, { answer }));
    return () => { positions.send = undefined; off(); };
  }

  online(id: string): void {
    this.linked.add(id);
    this.linkUp(id);
  }

  /** Both say now whose the two devices are (pull.ts agreed): what runs here may go there. */
  agreed(id: string): void { this.linkUp(id); }

  /** The running work of `id` from its whole list again: a link to it carries from now on, the first one or one that took over. */
  linkUp(id: string): void { if (this.ceoPc(id)) this.live?.linkUp(id); }

  offline(id: string): void {
    this.linked.delete(id);
    this.answers.offline(id);
    this.live?.linkDown(id);
    tabPositions(this.core.s).linkDown(id);
  }

  /** The ephemeral part of feed.changed bypasses paging, retries and the durable cursor. */
  attachLive(live: LiveSync): void {
    this.detachLive?.();
    this.live = live;
    this.detachLive = live.attach({ peers: () => [...this.linked].filter((id) => this.ceoPc(id)), send: (id, notice) => this.tell(id, notice) });
  }

  private ceoPc(id: string): boolean {
    if (!this.linked.has(id) || !this.core.s.devices.online(id) || !isCeoPc(this.core.s.db, id) || !this.core.agrees(id)) return false;
    return this.core.peer(id)?.device.kind === 'pc';
  }

  /** Refuses a device that is no PC of a CEO of this company, or with which this one has not agreed whose the two are. */
  private async ceoOnly(from: string): Promise<void> {
    if (!this.core.agrees(from)) await this.core.agree(from);
    if (!this.ceoPc(from)) throw new WorkforceError('forbidden', 'Live updates are only between the PCs of the company\'s CEOs.');
  }

  private tell(id: string, notice?: Notice): void {
    void this.core.s.devices.call(id, CHANGED_METHOD, notice ?? {}).catch(() => undefined);
  }

  async changed(params: unknown, from: string): Promise<{ ok: true }> {
    if (params && typeof params === 'object' && ('runs' in params || 'live' in params || 'position' in params || 'answer' in params)) {
      await this.ceoOnly(from);
      if ('answer' in params) this.answers.receive(params.answer, from);
      if ('runs' in params && Array.isArray(params.runs)) this.live?.receive(params.runs, from);
      if ('live' in params) this.live?.changed(params.live, from);
      if ('position' in params && isOwnPc(this.core.s.db, from)) tabPositions(this.core.s).receive(params.position, from);
    } else void this.core.pull(from);
    return { ok: true };
  }

  /** 'sync.live.follow' (live-wire.ts). */
  async follow(params: unknown, from: string): Promise<LiveAnswer> {
    await this.ceoOnly(from);
    if (!this.live) throw new WorkforceError('unavailable', 'This PC is stopping.');
    return this.live.follow(params, from);
  }

  /** Tells the linked devices that lack something to ask (gathered for a moment). */
  poke(): void {
    if (this.poking || !this.linked.size) return;
    this.poking = setTimeout(() => {
      this.poking = undefined;
      const latest = this.core.feed.latest();
      const kv = new KvRepo(this.core.s.db);
      for (const id of this.linked) {
        const device = this.core.peer(id)?.device;
        if (!device) continue;
        const has = kv.get<Has>(HAS_NS, String(device.n));
        if ((has?.after ?? 0) >= latest) continue;
        // A first ask or a retry still needs its wake. Changes to people and roles can also change the chats a phone sees.
        if (device.kind !== 'pc' && has && !has.unread && this.core.feed.onlyFolders(has.after, latest)) continue;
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
