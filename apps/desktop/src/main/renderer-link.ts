// Main's handle on the desktop renderer (the one app window, which may come and go).
// Owns: sending pushes only to a live, loaded page; queueing pushes that must survive a window
// being (re)created (navigate after a notification click); the prepare-restart request/ack
// (drafts flushed before an update or quit); the renderer's "safe to restart" flag; the page's pace: full speed while its
// voice is live or main waits for its drafts (a covered window is throttled otherwise), and for those drafts its process
// above normal; the log line that names the step a missing or refused confirmation stood at (names and ms only, never words).
// Never: talks RPC or holds app data – it only moves IPC messages.

import os from 'node:os';
import { IPC } from '../shared/api/desktop.ts';
import type { RestartStep } from '../shared/api/desktop.ts';
import { timersOf, type TimerHooks, type Timers } from './timers.ts';

export interface ContentsLike {
  readonly id: number;
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
  setBackgroundThrottling(allowed: boolean): void;
  getOSProcessId(): number;
}

/** Reads and sets a process's priority (node:os; a test brings its own). */
export interface Priorities { get(pid: number): number; set(pid: number, priority: number): void }

const HURRY = os.constants.priority.PRIORITY_ABOVE_NORMAL;

export interface RendererLinkOptions extends TimerHooks {
  /** The renderer's restart readiness changed (re-evaluate the update gate). */
  onReadyChange?(): void;
  /** The page finished loading (push the current runtime/update state). */
  onLoaded?(): void;
  log?(line: string): void;
  now?(): number;
  priorities?: Priorities;
}

/** One request to save the drafts: when it went out and which steps the page began since. */
interface Asked { at: number; steps: string[] }
interface PendingAck extends Asked { resolve(ok: boolean): void; timer: unknown }

const MAX_QUEUED = 20;
const MAX_STEPS = 12;

export class RendererLink {
  private readonly options: RendererLinkOptions;
  private readonly timers: Timers;
  private contents: ContentsLike | null = null;
  private loaded = false;
  private ready = false;
  private nextRequest = 1;
  private readonly acks = new Map<number, PendingAck>();
  /** The last request without an answer in time: a late answer still tells what held it. */
  private missed: (Asked & { id: number }) | null = null;
  private voiceLive = false;
  private fullSpeed = false;
  /** The page's process main raised while an answer is awaited, and its priority before. */
  private raised: { pid: number; before: number } | null = null;
  private queued: Array<{ channel: string; args: unknown[] }> = [];

  constructor(options: RendererLinkOptions = {}) {
    this.options = options;
    this.timers = timersOf(options);
  }

  /** webContents id of the current window (the IPC trust anchor), null without a window. */
  get contentsId(): number | null {
    return this.alive() ? this.contents!.id : null;
  }

  get isLoaded(): boolean { return this.alive() && this.loaded; }

  /** No window means no unsaved UI state: restart-safe. A loading page is not (yet) ready. */
  get rendererReady(): boolean {
    return this.alive() ? this.loaded && this.ready : true;
  }

  /** A new window (its page starts loading). */
  attach(contents: ContentsLike): void {
    this.detach();
    this.contents = contents;
    this.loaded = false;
    this.ready = false;
    this.voiceLive = false; // a new window starts throttled (window.ts) until its page reports a voice
    this.fullSpeed = false;
    this.raised = null;
  }

  /** The page's call, conversation or dictation is live: its timers keep full speed while the window is hidden or covered. */
  setVoiceLive(on: boolean): void {
    this.voiceLive = on;
    this.pace();
  }

  /** The window is gone: pending acks resolve true (nothing left to flush). */
  detach(): void {
    const had = this.contents !== null;
    this.contents = null;
    this.missed = null;
    this.loaded = false;
    this.ready = false;
    if (had) this.options.onReadyChange?.(); // no window = restart-safe now
    for (const [id, ack] of this.acks) {
      this.acks.delete(id);
      this.timers.clear(ack.timer);
      ack.resolve(true);
    }
  }

  /** did-navigate (main frame) or a renderer crash: the page state and its readiness are gone. */
  loading(): void {
    this.loaded = false;
    this.setReady(false);
  }

  /** did-finish-load: the page's listeners exist now; deliver queued pushes. */
  finishedLoading(): void {
    if (!this.alive()) return;
    this.loaded = true;
    const queued = this.queued;
    this.queued = [];
    this.options.onLoaded?.();
    for (const entry of queued) this.send(entry.channel, ...entry.args);
  }

  setReady(ready: boolean): void {
    const next = ready === true && this.alive();
    if (next === this.ready) return;
    this.ready = next;
    this.options.onReadyChange?.();
  }

  /** Push to the page if it is there; dropped otherwise (state is re-read on load). */
  send(channel: string, ...args: unknown[]): void {
    if (!this.alive()) return;
    try { this.contents!.send(channel, ...args); } catch { /* window closing */ }
  }

  /** Push that must reach a page that may still be loading (or about to be created). */
  sendWhenLoaded(channel: string, ...args: unknown[]): void {
    if (this.isLoaded) { this.send(channel, ...args); return; }
    this.queued.push({ channel, args });
    if (this.queued.length > MAX_QUEUED) this.queued = this.queued.slice(-MAX_QUEUED);
  }

  /**
   * Asks the page to save drafts before a restart/quit. True when it confirmed, when there is
   * no page, or while it is still loading (nothing typed yet); false on refusal or timeout.
   */
  prepareRestart(timeoutMs: number): Promise<boolean> {
    if (!this.alive() || !this.loaded) return Promise.resolve(true);
    const id = this.nextRequest++;
    return new Promise(resolve => {
      const timer = this.timers.set(() => {
        const pending = this.acks.get(id);
        if (!pending) return;
        this.acks.delete(id);
        this.missed = { id, at: pending.at, steps: pending.steps };
        this.tell('gave no answer', pending);
        this.pace();
        resolve(false);
      }, timeoutMs);
      this.acks.set(id, { resolve, timer, at: this.now(), steps: [] });
      this.pace(); // before the question: a throttled page may not get to it for seconds
      this.send(IPC.prepareRestart, id);
    });
  }

  /** prepareRestartStep from the page: it begins this step now. */
  step(id: number, step: RestartStep): void {
    const asked = this.acks.get(id) ?? (this.missed?.id === id ? this.missed : undefined);
    if (asked && asked.steps.length < MAX_STEPS) asked.steps.push(`${step} at ${this.now() - asked.at} ms`);
  }

  /** prepareRestartAck from the page. */
  ack(id: number, ok: boolean): void {
    const pending = this.acks.get(id);
    if (!pending) {
      if (this.missed?.id !== id) return;
      this.tell(ok === true ? 'confirmed too late' : 'refused too late', this.missed);
      this.missed = null;
      return;
    }
    this.acks.delete(id);
    this.timers.clear(pending.timer);
    if (ok !== true) this.tell('refused', pending);
    this.pace();
    pending.resolve(ok === true);
  }

  private tell(what: string, asked: Asked): void {
    this.options.log?.(`drafts before a restart: the window ${what} (${this.now() - asked.at} ms); steps begun: ${asked.steps.join(', ') || 'none'}`);
  }

  private now(): number { return this.options.now?.() ?? Date.now(); }

  /** Full speed while the voice is live or an answer is awaited, throttled as before otherwise. */
  private pace(): void {
    if (!this.alive()) return;
    const asked = this.acks.size > 0, full = this.voiceLive || asked;
    if (!asked) this.lower();
    if (full !== this.fullSpeed) {
      this.fullSpeed = full;
      try { this.contents!.setBackgroundThrottling(!full); } catch { /* window closing */ }
    }
    if (asked) this.raise();
  }

  /**
   * On a PC whose programs want more processor than there is, the page got to the question only after up to 28 s, at full
   * speed too; with its process above normal within 4 ms (measured 29.12.2026 on GitHub's Windows machines).
   */
  private raise(): void {
    if (this.raised) return;
    try {
      const pid = this.contents!.getOSProcessId();
      if (pid <= 0) return;
      const before = this.priorities.get(pid);
      this.priorities.set(pid, HURRY);
      this.raised = { pid, before };
    } catch { /* not allowed (Linux, macOS) or the page is gone: asked as it is */ }
  }

  /** Back as it was, unless Chromium set another one meanwhile (the window was shown or covered). */
  private lower(): void {
    const raised = this.raised;
    this.raised = null;
    if (!raised) return;
    try { if (this.priorities.get(raised.pid) === HURRY) this.priorities.set(raised.pid, raised.before); } catch { /* it ended */ }
  }

  private get priorities(): Priorities { return this.options.priorities ?? { get: os.getPriority, set: os.setPriority }; }

  private alive(): boolean {
    return this.contents !== null && !this.contents.isDestroyed();
  }
}
