// Owns: pacing new sync link-ups and bringing a phone's link-up forward the moment its page can receive again.
// Never: reconnects a transport, shortens a call's deadline or tries a non-sync RPC.
//
// A phone's page sleeps while its app is in the background (Android pauses the WebView): a call to it waits there and runs
// when the page comes to the front (live trace on 0.3.34, 06.12.2026: the lists call was handed to the page at once, its
// page got it 93 s later, the moment it was in front, and the whole catch-up ended 45 ms after that). Two things follow:
// - page(): the page's ready signal (sent on every return to the front) links up now when the waiting lists call is lost
//   – the page never got it, or got it on an older page – instead of letting it run into its 120 s deadline. The page
//   answers the ready probe after every frame posted before it, so a lists call it has not reported by then is lost; a
//   call that crossed the probe gets GRACE_MS to show up.
// - later(): a phone that says when it wakes (it sent a page state on this link) and whose link-up ran into the deadline
//   while its page was not ready in front is not asked again every 30 s (a 120 s call every 2.5 min all night): its next
//   link-up waits for its ready signal, with a safety round on PACE.asleep. A phone that never says it (an app before
//   0.3.31) keeps PACE.link – its link-up waiting at the page is what reaches it when it wakes.
import { againIn, PACE } from '../../../shared/flow/again.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import type { PhonePageState } from '../phones/page-state.ts';
import type { SyncEngine } from './engine.ts';
import { SLOW_MS, type Link } from './link.ts';
import { tracePhoneSync } from './phone-trace.ts';

/** After the page's ready signal, how long a lists call it has not reported yet may still show up before it is replaced. */
export const GRACE_MS = 750;

export class LinkRetry {
  private readonly tries = new Map<string, number>();
  /** Link-ups in a row that ran into the deadline while the phone's page slept (PACE.asleep counts these). */
  private readonly sleeps = new Map<string, number>();
  private readonly phoneTimers = new Map<string, unknown>();
  private readonly graceTimers = new Map<string, unknown>();
  private readonly pages = new Map<string, PhonePageState>();
  /** Tests make them manual. */
  timers: Timers = realTimers;

  private readonly engine: SyncEngine;

  constructor(engine: SyncEngine) { this.engine = engine; }

  reset(id: string): void { this.tries.delete(id); this.sleeps.delete(id); }

  start(link: Link): void {
    if (link.peer.device.kind !== 'phone') return;
    const id = link.peer.id;
    this.clearTimer(id);
    link.trace = tracePhoneSync(this.engine.s, () => this.pages.get(id));
  }

  /** The current page's state. Ready: a waiting link-up whose lists call the page lost starts again now; a steady link stays. */
  page(id: string, page: PhonePageState): void {
    this.pages.set(id, page);
    if (!page.ready) return;
    const link = this.engine.links.get(id);
    if (!link) { if (this.phoneTimers.has(id)) this.resume(id); return; } // its next try waits: now instead
    const lists = link.lists;
    if (!lists) return; // steady, or past the lists: its other calls keep their deadlines
    const age = this.engine.s.clock.now() - lists.at;
    if (lists.page && age < SLOW_MS) return; // the page has it and is answering
    if (lists.page || (lists.posted !== undefined && lists.posted < page.gen) || age >= SLOW_MS) { this.resume(id, link); return; }
    // Not reported by the page: lost, unless it crossed the ready probe – then its report comes within moments.
    this.clearGrace(id);
    this.graceTimers.set(id, this.timers.set(() => {
      this.graceTimers.delete(id);
      if (this.engine.links.get(id) === link && link.lists === lists && !lists.page) this.resume(id, link);
    }, GRACE_MS));
  }

  /**
   * Link up again while online after growing pauses, or after an explicit delay (0: the way back is proven). `error`: what
   * broke the last link-up – a phone's deadline while its page sleeps waits for the page (see the head of this file).
   */
  later(id: string, look = true, ms?: number, error?: unknown): void {
    const phone = this.engine.peer(id)?.device.kind === 'phone';
    if (phone && this.phoneTimers.has(id)) {
      if (ms !== 0) return; // already waiting; only the proven way may bring it forward
      this.clearTimer(id);
    }
    const asleep = phone && ms === undefined && this.asleep(id, error);
    const tries = (this.tries.get(id) ?? 0) + (ms === undefined && !asleep ? 1 : 0);
    this.tries.set(id, tries);
    let wait = ms ?? againIn(tries, PACE.link);
    if (asleep) {
      const sleeps = (this.sleeps.get(id) ?? 0) + 1;
      this.sleeps.set(id, sleeps);
      wait = againIn(sleeps, PACE.asleep);
      if (sleeps === 1) this.engine.s.log.info('sync waits for the phone\'s page', { device: this.engine.peer(id)?.device.n, ms: wait });
    }
    const timer = this.timers.set(() => {
      if (phone) this.phoneTimers.delete(id);
      // If the device is not online the link-up starts when its channel comes (device.upserted).
      if (!this.engine.linked(id)) {
        if (this.engine.s.devices.online(id)) this.engine.online(id, look);
        else this.engine.s.log.info('sync try again waits for the device\'s link', { device: this.engine.peer(id)?.device.n, tries });
      }
    }, wait);
    if (phone) this.phoneTimers.set(id, timer);
  }

  offline(id: string): void {
    this.clearTimer(id);
    this.clearGrace(id);
    this.pages.delete(id);
    this.sleeps.delete(id);
  }

  stop(): void {
    for (const id of [...this.phoneTimers.keys()]) this.clearTimer(id);
    for (const id of [...this.graceTimers.keys()]) this.clearGrace(id);
    this.pages.clear();
  }

  /** The phone's call ran into its deadline while its page – one that says when it wakes – was not ready in front. */
  private asleep(id: string, error: unknown): boolean {
    const page = this.pages.get(id);
    return (error as { code?: unknown } | undefined)?.code === 'timeout' && page !== undefined && !(page.ready && page.front);
  }

  /** The waiting link-up (if any) is dropped and a new one starts now, from a fresh pace. */
  private resume(id: string, link?: Link): void {
    this.clearGrace(id);
    link?.trace?.phase('resume');
    this.reset(id);
    this.engine.online(id);
  }

  private clearTimer(id: string): void {
    const timer = this.phoneTimers.get(id);
    if (timer !== undefined) this.timers.clear(timer);
    this.phoneTimers.delete(id);
  }

  private clearGrace(id: string): void {
    const timer = this.graceTimers.get(id);
    if (timer !== undefined) this.timers.clear(timer);
    this.graceTimers.delete(id);
  }
}
