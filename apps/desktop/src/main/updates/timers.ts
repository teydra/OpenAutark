// Named one-shot timers for the update service (check, restart countdown, install watchdog).
// Tests inject now/setTimer/clearTimer; without them main's real, unref'd timers run (main/timers.ts).
// Owns: arming, replacing and clearing a timer by name. Never: intervals – every timer fires
// once and its owner re-arms it when needed.

import { timersOf, type TimerHooks as Hooks, type Timers } from '../timers.ts';

export interface TimerHooks extends Hooks {
  now?(): number;
}

export class NamedTimers<K extends string> {
  private readonly hooks: TimerHooks;
  private readonly timers: Timers;
  private readonly handles = new Map<K, unknown>();

  constructor(hooks: TimerHooks) {
    this.hooks = hooks;
    this.timers = timersOf(hooks);
  }

  now(): number { return this.hooks.now ? this.hooks.now() : Date.now(); }

  has(name: K): boolean { return this.handles.has(name); }

  /** Replaces the timer of that name; it is gone (has() false) before fn runs. */
  set(name: K, fn: () => void, ms: number): void {
    this.clear(name);
    this.handles.set(name, this.timers.set(() => { this.handles.delete(name); fn(); }, ms));
  }

  clear(name: K): void {
    if (!this.handles.has(name)) return;
    const handle = this.handles.get(name);
    this.handles.delete(name);
    this.timers.clear(handle);
  }
}
