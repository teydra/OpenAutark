// One notification on a link: ask for new rows, or take something fleeting (live runs, a tab position, a live answer) right now.
// Or: an agent that runs here has had more of a chat in a model call (`had`), so the windows there read their ticks again and
// ask for it (had-ask.ts). A PC from before that word takes it as "ask for new rows", which finds none.
// Owns: feed.changed for all devices and the link gate for what is fleeting (the two agree whose they are): a tab position
// only between a person's own PCs; live runs and `had` between the PCs of the company's CEOs, to another CEO's only those of
// chats they read (live.ts, co-ceo.ts). Answer hints go to the PCs of the CEO whose chat it is (answers.ts). Never: replays or forwards them.

import '../../../shared/api/methods-receipts.ts'; // the 'sync.seen' event (module augmentation)
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import { ceoReads } from './co-ceo.ts';
import { homeElsewhere, isCeoPc, isOwnPc, pcPerson } from './home.ts';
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

type Notice = LiveNotice | { answer: AnswerHint } | { position: TabPosition } | { had: true };

export class FeedNotices {
  private readonly core: DeviceSync;
  private readonly pokeMs: number;
  readonly answers: AnswerNotices;
  readonly linked = new Set<string>();
  private live?: LiveSync;
  private detachLive?: () => void;
  private poking?: ReturnType<typeof setTimeout>;
  /** The chats agents of this PC had more of since the linked PCs were last told. */
  private readonly had = new Set<string>();
  private telling?: ReturnType<typeof setTimeout>;

  constructor(core: DeviceSync, pokeMs = POKE_MS) {
    this.core = core;
    this.answers = new AnswerNotices(core, id => this.ceoPc(id));
    this.pokeMs = pokeMs;
  }

  get busy(): boolean { return this.poking !== undefined || this.telling !== undefined; }

  attach(): () => void {
    const positions = tabPositions(this.core.s);
    positions.send = (position) => { for (const id of this.linked) if (this.ceoPc(id) && isOwnPc(this.core.s.db, id)) this.tell(id, { position }); };
    const answersOff = this.answers.attach(this.linked, (id, answer) => this.tell(id, { answer }));
    const off = this.core.s.bus.on('chat.had', ({ conversationId, agentId }) => this.tellHad(conversationId, agentId));
    return () => { off(); answersOff(); positions.send = undefined; };
  }

  /** Gathered for a moment. Only of an agent that runs here: what another PC answered of its own goes no further, or two PCs would tell each other forever. */
  private tellHad(chatId: string, agentId: string): void {
    if (!this.linked.size || homeElsewhere(this.core.s, agentId)) return;
    this.had.add(chatId);
    if (this.telling) return;
    this.telling = setTimeout(() => {
      this.telling = undefined;
      const chats = [...this.had];
      this.had.clear();
      const { db } = this.core.s;
      for (const id of this.linked) {
        if (!this.ceoPc(id)) continue;
        const person = pcPerson(db, id);
        if (isOwnPc(db, id) || (person !== undefined && chats.some((chat) => ceoReads(this.core.s, person, chat)))) this.tell(id, { had: true });
      }
    }, this.pokeMs);
    unref(this.telling);
  }

  online(id: string): void {
    this.linked.add(id);
    this.linkUp(id);
  }

  /** Both say now whose the two devices are (pull.ts agreed): what runs here may go there. */
  agreed(id: string): void { this.linkUp(id); }

  /** The running work of `id` from its whole list again: a link to it carries from now on, the first one or one that took over. And the ticks: what its agents had while the link was down was not said here. */
  linkUp(id: string): void {
    if (!this.ceoPc(id)) return;
    this.live?.linkUp(id);
    this.core.s.bus.emit('sync.seen', {});
  }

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

  /** A scan finished: ask once more even when no new line was found. */
  scanned(id: string): void { if (this.linked.has(id)) this.tell(id); }

  private tell(id: string, notice?: Notice): void {
    void this.core.s.devices.call(id, CHANGED_METHOD, notice ?? {}).catch(() => undefined);
  }

  async changed(params: unknown, from: string): Promise<{ ok: true }> {
    if (params && typeof params === 'object' && ('runs' in params || 'live' in params || 'position' in params || 'answer' in params || 'had' in params)) {
      await this.ceoOnly(from);
      if ('answer' in params) this.answers.receive(params.answer, from);
      if ('runs' in params && Array.isArray(params.runs)) this.live?.receive(params.runs, from);
      if ('live' in params) this.live?.changed(params.live, from);
      if ('position' in params && isOwnPc(this.core.s.db, from)) tabPositions(this.core.s).receive(params.position, from);
      if ('had' in params) this.core.s.bus.emit('sync.seen', {}); // the open chats read their ticks again and ask that PC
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
    clearTimeout(this.telling);
    for (const id of this.linked) this.offline(id);
  }
}
