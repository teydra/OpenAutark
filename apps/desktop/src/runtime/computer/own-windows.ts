// Whose window is which on this PC: an agent closes only windows its own steps opened, never one the person opened or
// uses; another one only when the person asked for it (`asked: true`). The same rule as for browser tabs
// (main/side-driver/own-tabs.ts). Around every click, key, typed text, element step and opened front window the window
// list is read: a window that did not exist before the step, showing up to LATE_WINDOW_MS after it while the person gave
// no input (from PERSON_GRACE_MS before it), is that agent's. Unknown windows – every one after a restart – are the person's.
// Owns: that in-memory record (opener, taken over by the person, other agents who worked there), the close routes it
// knows (window_close, the close shortcuts, the title bar's close box) and the refusal. Never: closes, stores, or guesses
// when two agents' steps could have opened a window. Not seen: shell commands, menu entries (also the system and taskbar
// menus), a double click on the title bar's icon, and input of the person while the step itself runs. Not covered:
// computer.memory, which closes unused programs under the person's own switch.
// Windows lock screen and UAC (another input desktop): nothing is judged new or gone there. A helper that does not say it
// listed hidden windows too (an older desktop broker) makes no window anyone's.

import { WorkforceError } from '../../shared/errors.ts';
import { brokerState } from './broker.ts';
import type { HelperClient } from './helper.ts';
import type { ComputerCaller } from './lease.ts';
import type { Presence } from './presence.ts';

export const LATE_WINDOW_MS = 15_000;
/** A program the person started can take this long to show its window: after their input, none counts as an agent's. */
export const PERSON_GRACE_MS = LATE_WINDOW_MS;
/** The title bar's close box in screen pixels at 100 % (Windows: 46×32, top right; a Mac's red button: top left). */
const CLOSE_BOX = { width: 48, macWidth: 24, height: 32 };

interface Visible { hwnd: number; pid?: number; rect?: number[]; scale?: number; minimized?: boolean; foreground?: boolean }
/** One read of the windows: those shown, front to back, every window that exists, and whether that includes hidden ones. */
export interface Seen { visible: Visible[]; elsewhere: Visible[]; all: Set<number>; whole: boolean }
/** Runs before a step, on the windows as they are: refuses, or notes where the agent works. */
export type StepCheck = (seen: Seen | undefined) => void;

interface Owned { opener: ComputerCaller; pid: number | undefined; taken: boolean; others: Map<string, string> }
interface Pending { caller: ComputerCaller; at: number; until?: number; known: Set<number> }

export class OwnWindows {
  private readonly owned = new Map<number, Owned>();
  private pending: Pending[] = [];
  private lookedAt = 0;
  /** When the person last gave input, as far as the looks saw it. */
  private personAt = Number.NEGATIVE_INFINITY;
  private readonly deps: { now: () => number; helper: () => HelperClient; platform: () => NodeJS.Platform };

  constructor(deps: OwnWindows['deps']) {
    this.deps = deps;
  }

  /** One step of `caller` that may open a window; steps without a caller are not the agents' and pass as they are. */
  async step<T>(caller: ComputerCaller | undefined, run: () => Promise<T>, check?: StepCheck): Promise<T> {
    if (!caller) return this.personStep(run);
    const seen = await this.look();
    check?.(seen);
    const mine: Pending | undefined = seen?.whole ? { caller, at: this.deps.now(), known: new Set(seen.all) } : undefined;
    if (mine) this.pending.push(mine);
    try { return await run(); } finally {
      if (mine) mine.until = this.deps.now() + LATE_WINDOW_MS;
      await this.look();
    }
  }

  /** Input that opens nothing (move, scroll, bringing a window to the front): read first, or it hides the person's input before it. */
  async passing<T>(caller: ComputerCaller | undefined, run: () => Promise<T>): Promise<T> {
    if (!caller) return this.personStep(run);
    await this.look();
    return run();
  }

  /** A step without an agent behind it is the person's. */
  private async personStep<T>(run: () => Promise<T>): Promise<T> {
    try { return await run(); } finally { this.personAt = this.deps.now(); }
  }

  /** Before a list: what appeared or went since the last step. Nothing is read while there is nothing to settle. */
  async settle(): Promise<void> {
    if (this.pending.length || this.owned.size) await this.look();
  }

  /** Typed text goes to the window in front. */
  typing(caller: ComputerCaller | undefined): StepCheck {
    return (seen) => this.worked(caller, front(seen));
  }

  /** A shortcut goes to the window in front; a close shortcut only to the caller's own, once per step. */
  keys(caller: ComputerCaller | undefined, vks: number[], repeat: number, asked: boolean | undefined): StepCheck {
    return (seen) => {
      if (closesByKeys(vks, this.deps.platform())) {
        if (repeat > 1) throw new WorkforceError('bad_request', 'A close shortcut goes once per step, without repeat: the next window may not be yours.');
        const ahead = seen?.visible.find((window) => window.foreground);
        // Ctrl+Q / Cmd+Q quits the program: every window of it closes, not only the one in front.
        const quits = vks[vks.length - 1] === 0x51 && ahead?.pid !== undefined;
        for (const hwnd of quits ? [...seen!.visible, ...seen!.elsewhere].filter((window) => window.pid === ahead!.pid).map((window) => window.hwnd) : [ahead?.hwnd]) this.requireOwn(caller, hwnd, asked);
      }
      this.worked(caller, front(seen));
    };
  }

  /** A click: a left one on a window's close box closes it. Windows lists front to back, the others do not: there every window under the point counts. */
  clicking(caller: ComputerCaller | undefined, point: { x: number; y: number }, button: string, asked: boolean | undefined): StepCheck {
    return (seen) => {
      const under = button === 'left' ? seen?.visible.filter((window) => !window.minimized && inside(point, window.rect)) ?? [] : [];
      const platform = this.deps.platform();
      for (const window of platform === 'win32' ? under.slice(0, 1) : under) if (inCloseBox(point, window, platform)) this.requireOwn(caller, window.hwnd, asked);
    };
  }

  /** An element step: window_close, and a click or invoke on what sits in the window's close box. */
  element(caller: ComputerCaller | undefined, step: { action: string; hwnd: number; rect?: number[]; asked?: boolean }): StepCheck {
    return (seen) => {
      const hwnd = step.hwnd || front(seen);
      const window = seen?.visible.find((one) => one.hwnd === hwnd);
      const centre = step.rect && { x: step.rect[0]! + step.rect[2]! / 2, y: step.rect[1]! + step.rect[3]! / 2 };
      const box = /^(invoke|click|double_click)$/.test(step.action) && centre && window && inCloseBox(centre, window, this.deps.platform());
      if (step.action === 'window_close' || box) this.requireOwn(caller, hwnd, step.asked);
      else this.worked(caller, hwnd);
    };
  }

  /** `caller` worked in this window: another agent's window is now shared. */
  worked(caller: ComputerCaller | undefined, hwnd: number | undefined): void {
    const owned = caller && hwnd ? this.owned.get(hwnd) : undefined;
    if (owned && owned.opener.key !== caller!.key) owned.others.set(caller!.key, caller!.name);
  }

  /** Whether `caller` may close this window without being asked. */
  mine(caller: ComputerCaller | undefined, hwnd: number): boolean {
    return Boolean(caller) && !this.why(caller!, hwnd);
  }

  /** Reads the windows once: forgets closed ones, gives new ones their opener, notices the person taking one over. */
  async look(): Promise<Seen | undefined> {
    const seen = await this.read();
    if (!seen) return undefined;
    const presence = await this.deps.helper().call<Presence>('presence').catch(() => undefined);
    const now = this.deps.now();
    const idle = typeof presence?.idleMs === 'number' && !presence.idleUnknown ? presence.idleMs : undefined;
    // The newest input is the person's unless it is the helper's own (the same 150 ms slack as presence.ts).
    if (idle !== undefined && !(typeof presence!.injectedAgoMs === 'number' && idle + 150 >= presence!.injectedAgoMs)) this.personAt = Math.max(this.personAt, now - idle);
    if (secureDesktop()) return undefined;
    const pids = new Map(seen.visible.map((window) => [window.hwnd, window.pid]));
    // Gone, or its number now stands for another program's window.
    for (const [hwnd, owned] of this.owned) if (!seen.all.has(hwnd) || (pids.has(hwnd) && pids.get(hwnd) !== owned.pid)) this.owned.delete(hwnd);
    const ahead = this.owned.get(front(seen) ?? 0);
    if (ahead && (idle === undefined || this.personAt > this.lookedAt)) ahead.taken = true; // unknown input counts as the person's
    this.pending = this.pending.filter((step) => step.until === undefined || now < step.until);
    for (const window of seen.visible) {
      const by = this.pending.filter((step) => !step.known.has(window.hwnd));
      const one = new Set(by.map((step) => step.caller.key)).size === 1; // two agents' steps: nobody's
      if (one && seen.whole && !this.owned.has(window.hwnd) && idle !== undefined && this.personAt < by[0]!.at - PERSON_GRACE_MS) this.owned.set(window.hwnd, { opener: by[0]!.caller, pid: window.pid, taken: false, others: new Map() });
      for (const step of by) step.known.add(window.hwnd); // judged once
    }
    this.lookedAt = now;
    return seen;
  }

  private requireOwn(caller: ComputerCaller | undefined, hwnd: number | undefined, asked: boolean | undefined): void {
    const why = caller && !asked ? this.why(caller, hwnd) : undefined;
    if (why) throw new WorkforceError('forbidden', `${why} It stays open. If the person asked you to close it, close it with asked: true.`);
  }

  private why(caller: ComputerCaller, hwnd: number | undefined): string | undefined {
    const owned = hwnd ? this.owned.get(hwnd) : undefined;
    if (!owned) return "You did not open this window: it counts as the person's.";
    if (owned.opener.key !== caller.key) return `You did not open this window: ${owned.opener.name} did.`;
    if (owned.taken) return 'The person has used this window since you opened it: it is theirs now.';
    const other = owned.others.values().next().value;
    return other ? `${other} works in this window too.` : undefined;
  }

  /** `all: true` also lists hidden windows (Windows): one only shown, or brought from another virtual desktop, is not new. */
  private async read(): Promise<Seen | undefined> {
    const list = await this.deps.helper().call<unknown>('windows', { all: true }).catch(() => undefined);
    if (!Array.isArray(list) || secureDesktop()) return undefined; // the desktop this very list came from
    const windows = list.filter((item): item is Visible & { hidden?: boolean } => typeof item?.hwnd === 'number');
    const whole = this.deps.platform() !== 'win32' || list.some((item) => item?.all === true);
    return { visible: windows.filter((window) => !window.hidden), elsewhere: windows.filter((window) => window.hidden && window.pid !== undefined), all: new Set(windows.map((window) => window.hwnd)), whole };
  }
}

/** The lock screen or a UAC prompt lists only its own windows. */
const secureDesktop = (): boolean => brokerState.via === 'broker' && (brokerState.desktop ?? 'default').toLowerCase() !== 'default';

const front = (seen: Seen | undefined): number | undefined => seen?.visible.find((window) => window.foreground)?.hwnd;

function inside(point: { x: number; y: number }, rect: number[] | undefined): boolean {
  return Boolean(rect) && point.x >= rect![0]! && point.y >= rect![1]! && point.x < rect![0]! + rect![2]! && point.y < rect![1]! + rect![3]!;
}

/** Without a known scale the box is twice as high: it then still holds the middle of the button at 200 %. */
function inCloseBox(point: { x: number; y: number }, window: Visible, platform: NodeJS.Platform): boolean {
  const { rect, scale } = window;
  if (!inside(point, rect) || point.y >= rect![1]! + CLOSE_BOX.height * (scale ?? 2)) return false;
  return platform === 'darwin' ? point.x < rect![0]! + CLOSE_BOX.macWidth * (scale ?? 1) : point.x >= rect![0]! + rect![2]! - CLOSE_BOX.width * (scale ?? 1);
}

/** Alt+F4, Ctrl+F4, Ctrl+W (also with Shift), Ctrl+Q; on a Mac Cmd+W and Cmd+Q. */
export function closesByKeys(vks: number[], platform: NodeJS.Platform): boolean {
  const main = vks[vks.length - 1];
  const held = new Set(vks.slice(0, -1));
  if (main === 0x73) return held.has(0x12) || held.has(0x11);
  if (main !== 0x57 && main !== 0x51) return false;
  return held.has(0x11) || (platform === 'darwin' && held.has(0x5b));
}
