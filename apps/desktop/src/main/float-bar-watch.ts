// Keeps the bubble's page alive (float-bar-window.ts). CEO 18.12.2026 ("Ich kann sie nicht mehr bewegen. Ich kann sie auch
// nicht mehr aufmachen."): when the page crashed, was killed or hangs, its window stays on the screen and takes no drag
// and no tap any more. So a dead page is opened again at once, then at the one pace (shared/flow/again.ts), and a page
// that shows is asked every few seconds whether it still answers: Electron tells of a killed page, but in the real window
// it told neither of a forced crash nor of a page stuck in a loop. Two answers in a row must be missing, so a PC that
// slept or is busy does not lose a live page. While the page has a recording or a drag (inHand) it gets a minute, as ending
// it would throw that away; a page silent for longer is dead whatever it had.
// Owns: when the page counts as dead and when it is loaded again. Never: the window, the bubble's state or what it draws.

import { againIn, PACE } from '../shared/flow/again.ts';

/** How often a page that shows is asked, how long its answer may take, and how long a load may take. */
export const PING_EVERY_MS = 5_000;
export const PING_MS = 4_000;
export const LOAD_MS = 30_000;
const MISSES = 2;
const HELD_MISSES = 15; // about a minute
const LOGGED_TRIES = 3; // then every 50th: a page that never comes does not fill the log

/** What this needs of the window's page. */
export interface WatchedPage {
  /** Loads it; rejects when that failed. */
  load(): Promise<unknown>;
  /** Whether its script runs; a dead or stuck page never answers. */
  alive(): Promise<boolean>;
  /** Ends a stuck renderer, so that the next load gets a new one. */
  end(): void;
}

export interface WatchDeps {
  after(ms: number, fn: () => void): () => void;
  /** Whether the bubble shows; a hidden one is asked when it comes out. */
  shown(): boolean;
  /** Whether the page has a recording or a drag that ends with it. */
  inHand(): boolean;
  /** A page is there and empty: draw the state. */
  ready(): void;
  log(line: string): void;
}

export class PageWatch {
  private state: 'new' | 'loading' | 'up' | 'waiting' | 'closed' = 'new';
  private page: WatchedPage;
  private deps: WatchDeps;
  private round = 0; // one page's life: an answer from an older page counts for nothing
  private tries = 0; // loads since a page last answered
  private misses = 0;
  private asking = false;
  private cancel: () => void = () => {}; // the one timer: a load's limit, the next question, its limit or the next load

  constructor(page: WatchedPage, deps: WatchDeps) {
    this.page = page;
    this.deps = deps;
  }

  /** A page is there and drawn on. */
  get up(): boolean { return this.state === 'up'; }

  start(): void { this.load(); }

  /** Electron: the page finished loading. An error page does too, so it must say that its script runs. */
  loaded(): void {
    if (this.state !== 'loading') return;
    const round = this.round;
    this.page.alive().then((ok) => {
      if (round !== this.round) return;
      if (!ok) { this.dead('came without its script'); return; }
      this.state = 'up';
      this.deps.ready();
      this.next();
    }, () => undefined);
  }

  /** Electron: the page's process is gone. */
  gone(reason: string): void { if (this.state === 'up' || this.state === 'loading') this.dead(`is gone (${reason})`); }

  /** Now is a moment to know (the bubble came out, the PC woke up, the screen changed): ask, or load without waiting on. */
  check(): void {
    if (this.state === 'waiting') this.load();
    else if (this.state === 'up' && !this.asking) this.ask();
  }

  dispose(): void { this.cancel(); this.state = 'closed'; this.round++; }

  private load(): void {
    this.state = 'loading';
    const round = ++this.round;
    this.wait(LOAD_MS, () => this.dead('did not load', true));
    this.page.load().catch((error: unknown) => { if (round === this.round) this.dead(`did not load: ${error instanceof Error ? error.message : 'error'}`); });
  }

  private next(): void {
    this.cancel();
    this.asking = false;
    this.misses = 0;
    if (this.deps.shown()) this.wait(PING_EVERY_MS, () => this.ask());
  }

  private ask(): void {
    this.asking = true;
    const round = this.round;
    this.wait(PING_MS, () => this.miss());
    this.page.alive().then((ok) => {
      if (round !== this.round) return;
      if (!ok) { this.dead('lost its script'); return; }
      this.tries = 0;
      this.next();
    }, () => undefined);
  }

  private miss(): void {
    if (++this.misses < (this.deps.inHand() ? HELD_MISSES : MISSES)) this.ask();
    else this.dead('does not answer', true);
  }

  private dead(why: string, stuck = false): void {
    this.state = 'waiting';
    this.round++;
    this.asking = false;
    this.misses = 0;
    const tries = ++this.tries;
    if (tries <= LOGGED_TRIES || tries % 50 === 0) this.deps.log(`float bar page ${why}; loading it again (${tries})`);
    if (stuck) this.page.end();
    this.wait(tries === 1 && !stuck ? 0 : againIn(Math.max(1, tries - 1), PACE.page), () => this.load()); // an ended one is gone by then
  }

  private wait(ms: number, fn: () => void): void { this.cancel(); this.cancel = this.deps.after(ms, fn); }
}
