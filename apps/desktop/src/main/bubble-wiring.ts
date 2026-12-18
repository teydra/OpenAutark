// One company's side of the floating bubble, for desktop.ts (its own file since 18.12.2026): whether this company has the
// bubble – one per person on this PC, the company with the lock (bubble-owner.ts) –, its opening and closing with it, and
// what the tray, the app's page, its rail icon and the PC's wake-up tell it. CEO 15.12.2026: the icon shows in every
// company; a click or pull on it here, while another company has the bubble, brings it here.
// Owns: the open bubble of this company and the lock it waits for. Never: imports electron values (desktop.ts injects
// them), draws or moves the bubble (float-bar*.ts) or decides who gets the lock.

import type { BubbleCall, BubbleHandleState } from '../shared/api/desktop.ts';
import { IPC } from '../shared/api/desktop.ts';
import { bubbleLockAddress, holdBubbleLock, type BubbleLock } from './bubble-owner.ts';
import type { FloatBar } from './float-bar.ts';
import { startFloatBar, type OpenFloatBar } from './float-bar-window.ts';

type Point = { x: number; y: number };
type BarDeps = Parameters<typeof startFloatBar>[1];

export interface BubbleWiringDeps extends Omit<BarDeps, 'home' | 'window'> {
  window: BarDeps['window'] & { pageToScreen(at: Point | null): Point | null };
  lock: Parameters<typeof bubbleLockAddress>[0];
  /** The first company of this PC: without a lock it alone has the bubble. */
  first: boolean;
  wayland: boolean;
  testMode: boolean;
}

export interface BubbleWiring {
  /** After the main page (it is the first window); in a background start at once. */
  start(): void;
  /** The tray's Show/Hide bubble. */
  show(show: boolean): void;
  /** The app's page reports its call. */
  call(call: BubbleCall | null): void;
  /** The rail icon was clicked or pulled, and where its middle is in the page. */
  handle(step: Parameters<FloatBar['handle']>[0]): void;
  home(at: Point | null): void;
  /** For the rail icon and Settings' Wayland line. */
  state(): BubbleHandleState;
  /** The PC woke up or was unlocked. */
  wake(): void;
  close(): void;
}

export function wireBubble(electron: Parameters<typeof startFloatBar>[0], deps: BubbleWiringDeps): BubbleWiring {
  const { first, wayland } = deps;
  let opened: OpenFloatBar | null = null;
  let lock: BubbleLock | null = null;
  let homeAt: Point | null = null;
  let wanted = false; // asked for here while another company has it: it shows as soon as it is ours

  const take = () => { if (lock?.take()) wanted = true; };
  const open = () => {
    opened ??= startFloatBar(electron, { ...deps, home: () => deps.window.pageToScreen(homeAt) });
    if (wanted) { wanted = false; opened.bar.setHidden(false); }
  };
  const lose = () => {
    opened?.close();
    opened = null;
    deps.tray.setBubble(false);
    deps.renderer.send(IPC.bubbleState, { available: true, out: false });
  };

  return {
    start: () => {
      // Wayland: no bubble, no Ctrl+Alt+N, no tray entry (bubble-owner.ts runsOnWayland). A test profile keeps it closed –
      // its global shortcut and its one window would reach the person's own Autark – unless that test asks for it itself.
      // A test that asks for it opens the bubble window alone – never the lock, which belongs to the person's own Autark.
      if (deps.testMode) { if (process.env.WORKFORCE_TEST_BUBBLE === '1' && !wayland) open(); return; }
      if (lock || wayland) return;
      // No lock address (not Windows, Linux or macOS) or a macOS file system without locks: the first company alone.
      const address = bubbleLockAddress(deps.lock);
      if (!address) { if (first) open(); return; }
      lock = holdBubbleLock({ address, onOwn: open, onUnsupported: () => { if (first) open(); }, onLose: lose, log: deps.log });
    },
    show: (show) => { if (opened) opened.bar.setHidden(!show); else if (show) take(); },
    call: (call) => opened?.bar.setCall(call),
    handle: (step) => { if (opened) opened.bar.handle(step); else if (step === 'pull' || step === 'press') take(); },
    home: (at) => { homeAt = at; },
    state: () => ({ available: !!opened || !!lock, out: !!opened?.bar.shown, ...(wayland ? { wayland } : {}) }),
    wake: () => opened?.wake(),
    close: () => { opened?.close(); lock?.dispose(); },
  };
}
