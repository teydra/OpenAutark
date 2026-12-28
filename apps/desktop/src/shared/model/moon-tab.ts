// Moonwalk: one tab on its DevTools line, and the tabs it opens itself. It knows when the page answered the last command and
// stands still – from what the browser reports, never from a fixed time – and asks the eyes in the page (moon-eyes.ts).
// Owns: the line's events, the page's own world, following a new tab and coming back, opening an address, the waiting.
// Never: presses or types (moon-hands.ts), or hears of a tab that this one did not open.

import type { MoonClock, MoonSeat, MoonView } from './moon-call.ts';
import { MOON_EYES, MOON_WORLD } from './moon-eyes.ts';
import { MoonLooks, type EyesRead, type PageDialog } from './moon-look.ts';
import { MoonVeil } from './moon-veil.ts';

const EVENTS = [
  'Runtime.executionContextCreated', 'Runtime.executionContextDestroyed', 'Runtime.executionContextsCleared',
  'Page.frameRequestedNavigation', 'Page.frameStartedNavigating', 'Page.frameStartedLoading', 'Page.domContentEventFired', 'Page.frameStoppedLoading', 'Page.navigatedWithinDocument',
  'Network.requestWillBeSent', 'Network.loadingFinished', 'Network.loadingFailed',
  'Page.javascriptDialogOpening', 'Page.javascriptDialogClosed', 'Page.fileChooserOpened',
];
/** The longest a page may take to stand still after a command, and the longest one question to it may wait for its next document. */
const SETTLE_MS = 12_000;
const ANSWER_MS = 10_000;
/** A line that is kept open is no loading; something the last command sent off gets longer. */
const LOADS_MS = 4000;
const SAVES_MS = 9000;
/** The document went away under the question: the next one is asked. */
const LEFT = /context|navigated|closed|collected|session/i;

/** Nothing answers now: a dialog holds the page, or the tab at work went and another one takes its place. */
export class Halted extends Error {}

const STOP = Symbol('stop');
/** The world of the eyes in the present document. Chrome names it in its event; createIsolatedWorld tells only its number. */
interface World { id?: number; unique?: string }

export class MoonTab {
  readonly veil = new MoonVeil();
  readonly looks = new MoonLooks(this.veil);
  readonly clock: MoonClock;
  dialog: PageDialog | null = null;
  /** The exact question of the last look, even if another one asks the same words. */
  seenDialog: PageDialog | null = null;
  private dialogId = 0;
  /** The file field whose window the page just opened. */
  chooser: number | null = null;
  /** The way to another tab, while it lasts. */
  moving: Promise<void> | null = null;
  /** The last of the tabs is gone. */
  closed = false;
  /** The tab the job began in and the ones it opened, the newest last. */
  private readonly seats: MoonSeat[] = [];
  /** The one whose line I am on. */
  private here: MoonSeat | null = null;
  private seen: MoonSeat | null = null;
  /** A new tab or document has no numbers or focus of the old one. */
  get current(): boolean { return !this.moving && this.here !== null && this.here === this.seen; }
  private offs: (() => void)[] = [];
  private script: string | undefined;
  private frame = '';
  private world: World | null = null;
  private nav = false;
  private readonly net = new Map<string, { t: number; writes: boolean }>();
  private readonly late = new Set<string>();
  private signs = 0;
  private base: { since: number; signs: number; rev: number | null; wait: number } | null = null;
  private waiting: (() => void)[] = [];
  private readonly stops = new Set<() => void>();
  private catching = false;

  constructor(clock: MoonClock) { this.clock = clock; }

  /** The tab that is worked now. */
  get seat(): MoonSeat {
    const seat = this.here ?? this.seats.at(-1);
    if (!seat) throw new Error('the tab was closed');
    return seat;
  }
  /** The tab the job is in, or on its way to. */
  get top(): string | undefined { return this.seats.at(-1)?.id; }

  /** Is it still one of the job's tabs? */
  has(seat: MoonSeat): boolean { return this.seats.includes(seat); }

  // ---- which tab ----
  async begin(seat: MoonSeat): Promise<void> { this.seats.push(seat); await this.take(seat); }

  /** The page opened a tab: go along. */
  follow(seat: MoonSeat): void { this.seats.push(seat); this.move(seat); }

  /** A tab went. When it was the one at work, the tab that had opened it is next. */
  gone(id: string): void {
    const i = this.seats.findIndex((seat) => seat.id === id);
    if (i < 0) return;
    const [seat] = this.seats.splice(i, 1);
    if (this.here === seat) { this.drop(); this.here = null; }
    if (i < this.seats.length) return;
    const back = this.seats.at(-1);
    if (back) this.move(back); else this.closed = true;
    this.halt();
  }

  /** The job is over: a call that still runs stops here, and the tab is left as it was found. */
  async end(): Promise<void> {
    this.seats.length = 0;
    this.closed = true;
    this.halt();
    await this.leave();
  }

  private move(seat: MoonSeat): void {
    this.signs += 1;
    const way = (this.moving ?? Promise.resolve()).then(() => (this.seats.at(-1) === seat ? this.take(seat) : undefined)).catch(() => {}).then(() => { if (this.moving === way) this.moving = null; });
    this.moving = way;
  }

  private async take(seat: MoonSeat): Promise<void> {
    await this.leave();
    if (this.closed || this.top !== seat.id) return;
    this.here = seat;
    this.seen = null;
    Object.assign(this, { frame: '', world: null, nav: false, dialog: null, chooser: null });
    this.net.clear();
    this.late.clear();
    this.offs = EVENTS.map((event) => seat.on(event, (p) => this.event(event, p ?? {})));
    await Promise.all(['Page.enable', 'Runtime.enable', 'Network.enable'].map((method) => seat.send(method)));
    this.frame = String((await seat.send('Page.getFrameTree')).frameTree.frame.id);
    const added = await seat.send('Page.addScriptToEvaluateOnNewDocument', { source: MOON_EYES, worldName: MOON_WORLD, runImmediately: true });
    if (this.here !== seat) {
      if (added?.identifier) await seat.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: added.identifier }).catch(() => {});
      return;
    }
    this.script = added?.identifier;
    await this.catchFiles(true);
    if (!this.world) await this.enter();
    if (await this.evaluate<string>('document.readyState', false).catch(() => '') === 'loading') this.nav = true;
  }

  private drop(): void { for (const off of this.offs.splice(0)) off(); }

  /** Leaves the tab as it was found: no script for its next pages, its file windows its own again. */
  private async leave(): Promise<void> {
    this.drop();
    const { here, script, catching, dialog, world } = this;
    Object.assign(this, { here: null, script: undefined, catching: false });
    const left = Promise.all([
      here && script && here.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script }).catch(() => {}),
      here && world && here.send('Runtime.evaluate', {
        expression: 'globalThis.__moon?.end?.()', ...(world.unique ? { uniqueContextId: world.unique } : { contextId: world.id }),
      }).catch(() => {}),
      here && catching && here.send('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {}),
    ]);
    if (!dialog) await left; // an open dialog keeps them until it is answered
  }

  /** While the job works, a file window of the page comes to the job; the moment the person uses the tab, it is theirs. */
  async catchFiles(on: boolean): Promise<void> {
    if (this.catching === on) return;
    this.catching = on;
    await this.seat.send('Page.setInterceptFileChooserDialog', { enabled: on }).catch(() => {});
  }

  // ---- what the browser reports ----
  private event(method: string, p: any): void {
    const main = p.frameId === this.frame;
    switch (method) {
      case 'Runtime.executionContextCreated':
        if (p.context?.name === MOON_WORLD && this.frame && p.context.auxData?.frameId === this.frame) {
          if (this.world?.id !== p.context.id || this.world?.unique !== p.context.uniqueId) this.seen = null;
          this.world = { id: p.context.id, unique: p.context.uniqueId };
          this.wake();
        }
        break;
      case 'Runtime.executionContextDestroyed': {
        const { world } = this;
        if (world && (world.unique && p.executionContextUniqueId ? world.unique === p.executionContextUniqueId : world.id === p.executionContextId)) { this.world = null; this.seen = null; }
        break;
      }
      case 'Runtime.executionContextsCleared': this.world = null; this.seen = null; break;
      case 'Page.frameRequestedNavigation': case 'Page.frameStartedNavigating': case 'Page.frameStartedLoading': if (main) { this.nav = true; this.signs += 1; } break;
      case 'Page.domContentEventFired': case 'Page.frameStoppedLoading': if (!p.frameId || main) { this.nav = false; this.wake(); } break;
      case 'Page.navigatedWithinDocument': this.signs += 1; break;
      case 'Network.requestWillBeSent':
        if (/^(Document|XHR|Fetch|Script)$/.test(p.type)) { this.net.set(p.requestId, { t: this.clock.now(), writes: !/^(GET|HEAD|OPTIONS)$/.test(p.request?.method ?? 'POST') }); this.signs += 1; }
        break;
      case 'Network.loadingFinished': case 'Network.loadingFailed': this.net.delete(p.requestId); this.late.delete(p.requestId); this.wake(); break;
      case 'Page.javascriptDialogOpening': this.dialog = { id: ++this.dialogId, type: String(p.type), text: String(p.message ?? ''), value: String(p.defaultPrompt ?? '') }; this.signs += 1; this.halt(); break;
      case 'Page.javascriptDialogClosed': this.dialog = null; this.wake(); break;
      case 'Page.fileChooserOpened': this.chooser = typeof p.backendNodeId === 'number' ? p.backendNodeId : null; this.signs += 1; this.wake(); break;
      default:
    }
  }

  private wake(): void { for (const go of this.waiting.splice(0)) go(); }
  private halt(): void { for (const stop of [...this.stops]) stop(); this.wake(); }

  /** Until the browser reports something this waits for, at most `ms`. */
  async pause(ms: number): Promise<void> { await Promise.race([new Promise<void>((go) => { this.waiting.push(go); }), this.clock.sleep(ms)]); }

  /** The answer, or Halted the moment none can come any more. */
  async unlessHeld<T>(sent: Promise<T>): Promise<T> {
    let stop = (): void => {};
    const stopped = new Promise<typeof STOP>((go) => { stop = () => go(STOP); });
    this.stops.add(stop);
    if (this.dialog || this.closed) stop();
    try {
      const first = await Promise.race([sent, stopped]);
      if (first === STOP) throw this.closed ? new Error('the tab was closed') : new Halted();
      return first;
    } finally { this.stops.delete(stop); }
  }

  // ---- asking the page ----
  /** The world of the eyes, when no event named it: it may be there from an earlier job, or its news got lost. */
  private async enter(): Promise<void> {
    const made = await this.seat.send('Page.createIsolatedWorld', { frameId: this.frame, worldName: MOON_WORLD }).catch(() => null);
    if (typeof made?.executionContextId === 'number') this.world ??= { id: made.executionContextId };
  }

  async evaluate<T>(expression: string, follow = true): Promise<T> {
    const until = this.clock.now() + ANSWER_MS;
    for (let round = 0; this.clock.now() < until; round += 1) {
      if (follow && this.moving) await this.moving;
      if (this.closed) throw new Error('the tab was closed');
      if (!this.world) await this.pause(250);
      if (!this.world && round % 4 === 3) await this.enter();
      const { world } = this;
      if (!world) continue;
      const where = world.unique ? { uniqueContextId: world.unique } : { contextId: world.id };
      try {
        const r = await this.unlessHeld(this.seat.send('Runtime.evaluate', { expression, ...where, returnByValue: true, awaitPromise: true }));
        if (!r.exceptionDetails) return r.result?.value as T;
        const said = String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        if (!/__moon is not defined/.test(said)) throw new Error(`in the page: ${said}`);
        await this.unlessHeld(this.seat.send('Runtime.evaluate', { expression: MOON_EYES, ...where })); // a world of ours without the eyes
      } catch (error) {
        const said = error instanceof Error ? error.message : String(error);
        if (error instanceof Halted && !this.dialog) continue; // it closed again, or another tab is next
        if (error instanceof Halted || !LEFT.test(said) || said.startsWith('in the page')) throw error;
        if (this.world === world) { this.world = null; this.seen = null; } // the next page may be there already when the old one says goodbye
      }
    }
    throw new Error('the page does not answer');
  }

  call<T>(name: string, ...args: unknown[]): Promise<T> { return this.evaluate<T>(`__moon.${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`); }

  // ---- waiting ----
  /** A command begins. `wait`: how long an answer to this kind of command may take to show. */
  async mark(wait: number): Promise<void> {
    this.late.clear();
    this.base = { since: this.clock.now(), signs: this.signs, rev: this.dialog ? null : await this.call<number>('rev'), wait };
  }
  /** A dialog was answered: whatever comes then is a change. */
  answered(): void { this.base = { since: this.clock.now(), signs: this.signs - 1, rev: null, wait: 0 }; }

  /** Something the last command sent off is still without an answer. */
  get pending(): boolean { return this.late.size > 0; }

  /** Until the page answered the last command and stands still: at once when it does, else as long as an answer to this kind of command may take. */
  async settle(): Promise<boolean> {
    const { clock } = this;
    const { since, signs, rev, wait } = this.base ?? { since: clock.now(), signs: this.signs, rev: null, wait: 0 };
    const end = clock.now() + SETTLE_MS;
    await clock.sleep(4);
    while (clock.now() < end) {
      if (this.dialog || this.chooser !== null || this.closed) return true;
      if (this.moving) { await this.moving; continue; }
      this.tidy(since);
      if (this.nav || this.net.size) { await this.pause(50); continue; }
      let still: { rev: number };
      try { still = await this.call<{ rev: number }>('still', 40, 700); } catch (error) { if (error instanceof Halted) continue; throw error; }
      if (this.nav || this.net.size || this.dialog || this.moving) continue;
      if (this.signs === signs && rev !== null && still.rev === rev && clock.now() - since < wait) { await clock.sleep(10); continue; } // a new page counts from 0, so rev differs there too
      return rev === null || this.signs !== signs || still.rev !== rev;
    }
    return true;
  }

  private tidy(since: number): void {
    const now = this.clock.now();
    for (const [id, request] of this.net) {
      const saves = request.writes && request.t >= since;
      if (now - request.t <= (saves ? SAVES_MS : LOADS_MS)) continue;
      this.net.delete(id);
      if (saves) this.late.add(id);
    }
  }

  // ---- seeing and opening ----
  /** When the look whose numbers count now was begun. The time of the one allowed press counts from there. */
  lookedAt = 0;

  async look(): Promise<MoonView> {
    for (;;) {
      if (this.moving) await this.moving;
      const at = this.clock.now();
      const world = this.world;
      let read: EyesRead | null = null;
      if (!this.dialog) {
        try { read = await this.call<EyesRead>('read'); } catch (error) { if (!(error instanceof Halted)) throw error; }
      }
      if (!read && !this.dialog) continue; // the dialog closed while I looked
      if (this.moving || (read && world !== this.world)) continue;
      this.seen = this.here;
      this.lookedAt = at;
      this.seenDialog = read ? null : this.dialog;
      return this.looks.view(read, this.seenDialog, this.seat.hidden, { pending: this.pending, held: this.seat.held?.() });
    }
  }

  /** Opens an address and waits until it stands. An answer says why it did not open. */
  async open(url: string, passed = false): Promise<string | null> {
    if (!/^https?:\/\//i.test(url)) return 'only web pages open here';
    if (this.moving) await this.moving;
    const { seat } = this;
    const work = async (): Promise<string | null> => {
      this.nav = true;
      this.base = null;
      try {
        const r = await this.unlessHeld(seat.send('Page.navigate', { url }));
        if (r?.errorText || !r?.loaderId) this.nav = false;
        if (r?.errorText) return String(r.errorText);
      } catch (error) { if (error instanceof Halted) return null; this.nav = false; throw error; } // the old page asks before it goes
      await this.settle();
      return null;
    };
    const why = passed && seat.pass ? await seat.pass(url, work) : await work();
    return seat.held?.() ?? why;
  }
}
