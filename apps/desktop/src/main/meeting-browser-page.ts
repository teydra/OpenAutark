// A seat's page in the PC's own Chrome or Edge, through both of its lives (meeting-browser.ts): unseen and steered for the
// meeting, and plain on the person's screen while they sign in, which nobody steers or reads. Signed in or closed again, it goes
// back into the meeting unseen. It ends itself before it takes the PC's memory.
// Owns: which of the two lives runs, and that limit. Never: reads what stands on a sign-in page, or ends a browser it did not start.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { execFile, spawnDesktopApp, type ChildProcess } from '../host/child-process.ts';
import { memoryOf } from '../host/process-memory.ts';
import { PLAIN, SeatBrowser } from './meeting-browser.ts';

/** What meeting-window.ts needs of a seat's page, whichever window or browser it is in. */
export interface SeatPage {
  /** The first page is there: a script sent before is lost with the empty frame. Fails when it never comes. */
  ready(): Promise<unknown>;
  gone(): boolean;
  /** Why it is gone, where that is known. */
  why?: string;
  url(): string;
  /** As if a person had clicked: sound and sharing need that. */
  run<T>(code: string): Promise<T>;
  /** Onto the person's screen, for a step only they can do. `again`: the meeting's page loads anew. */
  show(again: boolean): void;
  destroy(): void;
}

export interface BrowserPageInit {
  file: string;
  profile: string;
  script: string;
  url: string;
  /** The person is done or closed the window: it is unseen again. */
  back(): void;
  spawn?: typeof spawnDesktopApp;
  memory?: typeof memoryOf;
  watchMs?: number;
}

/** One seat took about 1 GB in our trials (2 Jan 2027); far beyond that something grows that should not. */
export const MOST_MB = 2_500;
const WATCH_MS = 30_000;
const SIGNED_MS = 1_500; // the sign-in's last page sets its cookies

/** How many accounts are signed in to this profile; the browser itself keeps that list. */
function accounts(profile: string): number {
  try {
    const { account_info } = JSON.parse(readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')) as { account_info?: unknown[] };
    return account_info?.length ?? 0;
  } catch { return 0; } // no profile yet, or just being written
}

/** Asks the browser to close, as a click on its X does: only then is the sign-in kept. */
function closePlain(child: ChildProcess): void {
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid)], () => undefined);
  else child.kill('SIGTERM');
}

/** Where a person signs in for this meeting: at Google, or in Teams itself, which takes work and personal accounts. */
function signInAt(meeting: string): string {
  const { hostname, origin } = new URL(meeting);
  return hostname === 'meet.google.com' ? `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(meeting)}` : `${origin}/v2/`;
}

/** A profile belongs to one running browser: the next seat starts once the last one's has ended. */
const held = new Map<string, Promise<void>>();

export class BrowserPage implements SeatPage {
  private readonly init: BrowserPageInit;
  private browser!: SeatBrowser;
  private plain: ChildProcess | null = null;
  /** The person's own window, until it has closed. */
  private leaving?: Promise<void>;
  private shown = false;
  private over = false;
  private opened!: Promise<void>;
  private readonly free: Promise<void>;
  private release!: () => void;
  private watch?: ReturnType<typeof setInterval>;
  why?: string;

  constructor(init: BrowserPageInit) {
    this.init = init;
    this.free = held.get(init.profile) ?? Promise.resolve();
    held.set(init.profile, new Promise((done) => { this.release = done; }));
    this.steer();
  }

  get profile(): string { return this.init.profile; }
  /** An account is signed in to this browser. */
  signedIn(): boolean { return accounts(this.init.profile) > 0; }
  ready(): Promise<unknown> { return this.opened; }
  gone(): boolean { return this.over || (!this.shown && this.browser.over); }
  url(): string { return this.browser.url(); }
  run<T>(code: string): Promise<T> { return this.browser.run<T>(code); }

  show(): void {
    if (this.shown || this.over) return;
    this.shown = true;
    void this.person().catch(() => undefined).then(() => {
      if (!this.over) this.steer();
      this.shown = false;
      this.init.back();
    });
  }

  destroy(): void {
    this.over = true;
    clearInterval(this.watch);
    if (this.plain) closePlain(this.plain);
    void Promise.allSettled([this.browser.end(), this.leaving]).then(this.release);
  }

  private steer(): void {
    const { file, profile, script, url, spawn } = this.init;
    const browser = this.browser = new SeatBrowser({ file, profile, script, ...(spawn ? { spawn } : {}) });
    this.opened = this.free.then(() => (this.over ? undefined : browser.open(url))).catch((error: unknown) => {
      if (!this.over && !this.shown) this.why ??= `its browser did not open the meeting: ${error instanceof Error ? error.message : String(error)}`;
      browser.kill();
      throw error;
    });
    this.opened.catch(() => undefined); // who asks next hears it
    clearInterval(this.watch);
    this.watch = setInterval(() => { void this.measure(browser); }, this.init.watchMs ?? WATCH_MS);
    this.watch.unref?.();
  }

  private async measure(browser: SeatBrowser): Promise<void> {
    if (browser.over) { clearInterval(this.watch); return; }
    const mb = await browser.processes().then((pids) => (this.init.memory ?? memoryOf)(pids, path.basename(this.init.file))).catch(() => null);
    if (mb === null || mb <= MOST_MB || browser.over || this.shown) return;
    this.why = `its browser grew to ${(mb / 1024).toFixed(1)} GB of memory and was closed before it slowed this PC down`;
    this.over = true;
    clearInterval(this.watch);
    void browser.end();
  }

  /** The person's own sign-in. Resolves once they have closed the window; a Google account signed in closes it by itself. */
  private async person(): Promise<void> {
    const { file, profile, url, spawn = spawnDesktopApp } = this.init;
    clearInterval(this.watch);
    await this.browser.end(); // one profile, one browser
    if (this.over) return;
    const before = accounts(profile);
    const child = this.plain = spawn(file, [`--user-data-dir=${profile}`, ...PLAIN, '--disable-background-mode', '--new-window', signInAt(url)], { stdio: 'ignore' });
    let closing: ReturnType<typeof setTimeout> | undefined;
    const look = setInterval(() => { if (!closing && accounts(profile) > before) closing = setTimeout(() => closePlain(child), SIGNED_MS); }, 1_000);
    look.unref?.();
    await (this.leaving = new Promise<void>((done) => { child.once('exit', () => done()); child.once('error', () => done()); }));
    clearTimeout(closing);
    clearInterval(look);
    this.plain = null;
  }
}
