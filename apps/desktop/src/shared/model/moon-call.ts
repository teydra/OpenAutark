// Moonwalk: what the job loop asks of a tab, and what comes back. The loop runs in the runtime; the tab is worked where its
// DevTools line ends – in main for a tab of the person's side panel, in the runtime for the agent's own browser. So each
// call is one trip: a whole command, or a wait together with the look that always follows it.
// Owns: the shapes of these calls and the port a tab offers (MoonSeat). Never: behaviour, nor a hidden value in an answer –
// moon-look.ts takes those out before anything leaves the tab's side.

import type { ExpectedTarget, TargetRead } from './commit-target.ts';
import type { MoonPermit } from './moon-permit.ts';

/** One command for the hands (runtime/moonwalk/types.ts MoonCommand), with the path of a file that was handed over. */
export interface MoonStep {
  do: 'press' | 'double' | 'right' | 'hover' | 'type' | 'add' | 'change' | 'secret' | 'write' | 'key' | 'scroll' | 'drag' | 'path' | 'upload' | 'back' | 'address';
  n?: number;
  text?: string;
  old?: string;
  enter?: boolean;
  keys?: string;
  to?: number;
  side?: 'before' | 'after';
  up?: boolean;
  points?: [number, number][];
  host?: string;
  open?: boolean;
  whole?: string;
  /** upload: the path behind the name in `text`. */
  file?: string;
  /** press: the one final press the agent allowed. The page has to show exactly this right before it, else nothing is pressed. */
  permit?: MoonPermit;
  /** With `permit`: the press goes only within so many milliseconds from the look its number comes from. */
  within?: number;
}

export const MOON_STEPS: readonly MoonStep['do'][] = [
  'press', 'double', 'right', 'hover', 'type', 'add', 'change', 'secret', 'write', 'key', 'scroll', 'drag', 'path', 'upload', 'back', 'address',
];

export type MoonCall =
  /** A job starts on the tab. `human`: the pointer travels in curves and typing takes a person's time. */
  | { op: 'begin'; human: boolean }
  | { op: 'look' }
  /** Waits until the page answered the last command and stands still; the look that follows comes with it. */
  | { op: 'settle' }
  /** `seen`: the look the numbers come from. `expect`: what a person agreed to press; anything else there stops the step. */
  | { op: 'do'; step: MoonStep; seen: number; expect?: ExpectedTarget }
  /** What the step would press: thing n, or whatever has the focus. For the app's own check (runtime/browser/commit-gate.ts). */
  | { op: 'aim'; n?: number; seen: number }
  /** `passed`: the app's gate has checked this address, so its site is let through for this one opening. */
  | { op: 'go'; url: string; passed?: boolean }
  | { op: 'find'; text: string }
  | { op: 'size'; n: number }
  | { op: 'end' };

export const MOON_OPS: readonly MoonCall['op'][] = ['begin', 'look', 'settle', 'do', 'aim', 'go', 'find', 'size', 'end'];

/** One thing of a look: its number, its place in the page's list, and what stands about it. `label`: what a reader hears a button called, where that is less than its name. */
export interface MoonThing {
  n: number; i: number; kind: string; state: string; name: string; label?: string;
  what: string; how: string; to: string; enter: unknown; floor?: 'final' | 'money';
}

/** One look at the page as text. */
export interface MoonView {
  /** Opaque stamps for routes and exact form state. Never model input. */
  binding?: { route: string; values: string };
  /** Counts the looks: a command names the one its numbers come from. */
  id: number;
  head: string;
  lines: string[];
  url: string;
  /** The address with its site as it is; a hidden value is taken out of the rest here too. */
  raw: string;
  focus: number | null;
  ask: boolean;
  dialog: { id?: number; type: string; text: string; value?: string } | null;
  pending: boolean;
  things: MoonThing[];
}

export interface MoonAnswer {
  /** Why it was not done, in one line; left out when it was. */
  why?: string;
  /** settle: whether anything changed since the last command. */
  changed?: boolean;
  /** settle, look and go. */
  view?: MoonView;
  /** aim; null: that thing is not there any more. */
  target?: TargetRead | null;
  found?: unknown;
  size?: { w: number; h: number };
}

/** Whichever side the tab is worked on answers this one function. */
export type MoonRun = (call: MoonCall) => Promise<MoonAnswer>;

/** The part of HiddenFields a look needs (shared/secrets/hidden-fields.ts). */
export interface MoonHidden {
  learn(raw: unknown): void;
  typed(value: string): void;
  known(): readonly string[];
  redact(text: string): string;
}

/** One tab as the engine drives it: a DevTools line and the few things only its place knows. */
export interface MoonSeat {
  id: string;
  send(method: string, params?: Record<string, unknown>): Promise<any>;
  on(event: string, listener: (params: any) => void): () => void;
  hidden: MoonHidden;
  /** The engine is about to send this input itself, so nobody takes it for the person's. */
  own?(what: 'point' | 'key' | 'drag' | 'dropped', x?: number, y?: number): void;
  /** The person used this tab just now. */
  person?(): boolean;
  /** Runs one opening whose address the app's gate has checked. */
  pass?<T>(url: string, work: () => Promise<T>): Promise<T>;
  /** A move to a site that is not open was held back since the last question: its line, else nothing. */
  held?(): string | undefined;
  /** Where the pointer went, for whoever watches. */
  drawn?(path: { x: number; y: number; t: number }[], pressed: boolean): void;
}

/** The clock of the side it runs on. */
export interface MoonClock { now(): number; sleep(ms: number): Promise<unknown> }

/** The person kept using the tab for longer than a command waits. */
export class MoonBusy extends Error {
  constructor() {
    super('the person is using this tab');
    this.name = 'MoonBusy';
  }
}
