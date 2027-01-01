// One company's side of the floating bubble, for desktop.ts (its own file since 18.12.2026): whether this company has the
// bubble – one per person on this PC, the company with the lock (bubble-owner.ts) –, its opening and closing with it, and
// what the tray, the app's page, its rail icon and the PC's wake-up tell it. CEO 15.12.2026: the icon shows in every
// company; a click or pull on it here, while another company has the bubble, brings it here – a pull comes under the
// pointer, also when it was let go meanwhile. 22.12.2026: when nothing comes, the state says why (icon, Settings).
// 24.12.2026: the bubble's shortcut and its tray entry live in the company that has it, also while it is hidden. So that
// company ends itself to rest (company-rest.ts) only when another one is there to take the bubble over (keeps).
// 25.12.2026: on a virtual screen of ours (Linux) nobody sees a bubble: that company opens none and leaves the lock to the others.
// Owns: the open bubble of this company and the lock it waits for. Never: imports electron values (desktop.ts injects
// them), draws or moves the bubble (float-bar*.ts) or decides who gets the lock.

import type { BubbleCall, BubbleHandleState, BubbleHandleStep, BubbleWhy } from '../shared/api/desktop.ts';
import { IPC } from '../shared/api/desktop.ts';
import { BUBBLE_TAKE_MS, bubbleLockAddress, holdBubbleLock, type BubbleLock } from './bubble-owner.ts';
import { startFloatBar, type OpenFloatBar } from './float-bar-window.ts';

type Point = { x: number; y: number };
type BarDeps = Parameters<typeof startFloatBar>[1];

export interface BubbleWiringDeps extends Omit<BarDeps, 'home' | 'window'> {
  window: BarDeps['window'] & { pageToScreen(at: Point | null): Point | null };
  lock: Parameters<typeof bubbleLockAddress>[0];
  /** The first company of this PC: without a lock it alone has the bubble. */
  first: boolean;
  wayland: boolean;
  /** This company shows itself on a virtual screen of ours (linux-service.ts onOwnScreen). */
  unseen: boolean;
  testMode: boolean;
  /** The lock itself (default holdBubbleLock; a fake in tests). */
  hold?: typeof holdBubbleLock;
}

export interface BubbleWiring {
  /** After the main page (it is the first window); in a background start at once. */
  start(): void;
  /** The tray's Show/Hide bubble. */
  show(show: boolean): void;
  /** The app's page reports its call. */
  call(call: BubbleCall | null): void;
  /** The rail icon was clicked or pulled, and where its middle is in the page. */
  handle(step: BubbleHandleStep): void;
  home(at: Point | null): void;
  /** For the rail icon and Settings' lines. */
  state(): BubbleHandleState;
  /**
   * If this company ended now, this PC would have no bubble and no Ctrl+Alt+N: it has them, on the screen or hidden, and no
   * other company is known to wait for them – or nobody is known to have them yet, so they may be about to come here.
   */
  keeps(): boolean;
  /** The PC woke up or was unlocked. */
  wake(): void;
  /** Where Moonwalk's panel stands while it is open (DIP). */
  moonBounds(): { x: number; y: number; width: number; height: number } | undefined;
  /** Moonwalk takes a picture of the screen (true), or has it (false): its panel stays out of it. */
  moonAside(on: boolean): Promise<void> | undefined;
  close(): void;
}

export function wireBubble(electron: Parameters<typeof startFloatBar>[0], deps: BubbleWiringDeps): BubbleWiring {
  const { first, wayland, unseen } = deps;
  let opened: OpenFloatBar | null = null;
  let lock: BubbleLock | null = null;
  let homeAt: Point | null = null;
  let asked: 'moonwalk' | 'show' | 'pull' | 'park' | Point | null = null; // asked for here before it is ours: a click, a pull, or how a pull ended (on the icon, or there)
  let why: BubbleWhy | undefined;
  let waiting: ReturnType<typeof setTimeout> | undefined;

  const state = (): BubbleHandleState => ({ available: !!opened || !!lock, out: !!opened?.bar.shown, ...(opened?.moon ? { moonKeys: opened.moon.keyed } : {}), ...(wayland ? { wayland } : {}), ...(why ? { why } : {}) });
  const tell = (next: BubbleWhy | undefined) => { why = next; deps.renderer.send(IPC.bubbleState, state()); };
  const take = (how: 'moonwalk' | 'show' | 'pull') => {
    if (!lock) return;
    if (why === 'first') { tell(why); return; } // it cannot change while this app runs
    clearTimeout(waiting);
    if (why) tell(undefined); // the same reason again is news again
    asked = how;
    if (!lock.take()) { asked = null; return; }
    if (opened || why) return; // here at once, or it failed at once
    waiting = setTimeout(() => {
      const how = asked;
      asked = null;
      if (!opened && how && how !== 'park') tell(lock?.held ? 'other' : 'failed');
    }, BUBBLE_TAKE_MS + 500);
  };
  const open = () => {
    const how = asked;
    asked = null;
    clearTimeout(waiting);
    try {
      opened ??= startFloatBar(electron, { ...deps, home: () => deps.window.pageToScreen(homeAt) });
    } catch (error) { tell('failed'); throw error; }
    if (how === 'moonwalk') opened.moon?.open();
    else if (how === 'show') opened.bar.handle('press');
    else if (how === 'park') opened.bar.setHidden(true);
    else if (how === 'pull') opened.bar.handle('pull');
    else if (how) { opened.bar.handle('pull', how); opened.bar.handle('drop', how); }
    if (why || opened.moon) tell(undefined);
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
      if (lock || wayland || unseen) return;
      // No lock address (not Windows, Linux or macOS) or a macOS file system without locks: the first company alone.
      const address = bubbleLockAddress(deps.lock);
      if (!address) { if (first) open(); return; }
      lock = (deps.hold ?? holdBubbleLock)({ address, onOwn: open, onUnsupported: () => { if (first) open(); else why = 'first'; }, onLose: lose, log: deps.log });
    },
    show: (show) => { if (opened) opened.bar.setHidden(!show); else if (show) take('show'); },
    call: (call) => opened?.bar.setCall(call),
    handle: (step) => {
      if (step === 'moonwalk') { if (opened) opened.moon?.open(); else take('moonwalk'); }
      else if (opened) opened.bar.handle(step);
      else if (step === 'press') take('show');
      else if (step === 'pull') take('pull');
      else if (asked === 'pull' && step === 'drop') asked = electron.screen.getCursorScreenPoint();
      else if (asked === 'pull' && step === 'park') asked = 'park';
    },
    home: (at) => { homeAt = at; },
    state,
    keeps: () => opened ? !lock?.waited : !!lock && !lock.held && why !== 'first' && why !== 'failed',
    wake: () => opened?.wake(),
    moonBounds: () => opened?.moon?.bounds(),
    moonAside: on => opened?.moon?.aside(on),
    close: () => { clearTimeout(waiting); opened?.close(); lock?.dispose(); },
  };
}
