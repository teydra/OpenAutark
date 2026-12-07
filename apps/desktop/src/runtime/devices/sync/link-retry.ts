// Owns: pacing new sync link-ups and bringing only a ready phone's retry forward.
// Never: reconnects a transport, shortens deadlines or tries a non-sync RPC.
import { againIn, PACE } from '../../../shared/flow/again.ts';
import type { PhonePageState } from '../phones/page-state.ts';
import type { SyncEngine } from './engine.ts';
import { SLOW_MS, type Link } from './link.ts';
import { tracePhoneSync } from './phone-trace.ts';

export class LinkRetry {
  private readonly tries = new Map<string, number>();
  private readonly phoneTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pages = new Map<string, PhonePageState>();

  private readonly engine: SyncEngine;

  constructor(engine: SyncEngine) { this.engine = engine; }

  reset(id: string): void { this.tries.delete(id); }

  start(link: Link): void {
    if (link.peer.device.kind !== 'phone') return;
    const id = link.peer.id;
    this.clearTimer(id);
    link.trace = tracePhoneSync(this.engine.s, () => this.pages.get(id));
  }

  /** The current page can receive again. Leave fast/steady links and other RPCs alone. */
  page(id: string, page: PhonePageState): void {
    this.pages.set(id, page);
    if (!page.ready) return;
    const link = this.engine.links.get(id);
    const lists = link?.lists;
    if (link ? !lists || this.engine.s.clock.now() - lists.at < SLOW_MS : !this.phoneTimers.has(id)) return;
    link?.trace?.phase('resume');
    this.reset(id);
    this.engine.online(id);
  }

  /** Link up again while online after growing pauses, or after an explicit delay (0: the way back is proven). */
  later(id: string, look = true, ms?: number): void {
    const phone = this.engine.peer(id)?.device.kind === 'phone';
    if (phone && this.phoneTimers.has(id)) {
      if (ms !== 0) return; // already waiting; only the proven way may bring it forward
      this.clearTimer(id);
    }
    const tries = (this.tries.get(id) ?? 0) + (ms === undefined ? 1 : 0);
    this.tries.set(id, tries);
    const timer = setTimeout(() => {
      if (phone) this.phoneTimers.delete(id);
      // If the device is not online the link-up starts when its channel comes (device.upserted).
      if (!this.engine.linked(id)) {
        if (this.engine.s.devices.online(id)) this.engine.online(id, look);
        else this.engine.s.log.info('sync try again waits for the device\'s link', { device: this.engine.peer(id)?.device.n, tries });
      }
    }, ms ?? againIn(tries, PACE.link));
    if (phone) this.phoneTimers.set(id, timer);
    (timer as { unref?: () => void }).unref?.();
  }

  offline(id: string): void {
    this.clearTimer(id);
    this.pages.delete(id);
  }

  stop(): void {
    for (const id of this.phoneTimers.keys()) this.clearTimer(id);
    this.pages.clear();
  }

  private clearTimer(id: string): void {
    const timer = this.phoneTimers.get(id);
    if (timer !== undefined) clearTimeout(timer);
    this.phoneTimers.delete(id);
  }
}
