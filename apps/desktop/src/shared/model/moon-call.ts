// Moonwalk: what the job loop asks of a tab, and what comes back. The loop runs in the runtime; the tab is worked where its
// DevTools line ends – in main for a tab of the person's side panel, in the runtime for the agent's own browser. So each
// call is one trip: a whole command, or a wait together with the look that always follows it.
// Owns: the shapes of these calls and the port a tab offers (MoonSeat). Never: behaviour, nor a hidden value in an answer –
// moon-look.ts takes those out before anything leaves the tab's side.

import type { ExpectedTarget, TargetRead } from './commit-target.ts';

/** One command for the hands (runtime/moonwalk/types.ts MoonCommand), with the path of a file that was handed over. */
export interface MoonStep {
  do: 'press' | 'double' | 'right' | 'hover' | 'type' | 'add' | 'change' | 'secret' | 'write' | 'key' | 'scroll' | 'drag' | 'touch' | 'upload' | 'back' | 'home' | 'address';
  n?: number;
  text?: string;
  old?: string;
  enter?: boolean;
  keys?: string;
  to?: number;
  side?: 'before' | 'after';
  up?: boolean;
  host?: string;
  open?: boolean;
  whole?: string;
  /** upload: the path behind the name in `text`. */
  file?: string;
  /** touch: the fingers, in the picture's pixels. */
  strokes?: MoonStroke[];
}

/** A browser's picture is at most this wide; the places the model names are its pixels. */
export const PICTURE_WIDTH = 1280;

/** One finger: when it goes down, how long it stays, and the way it takes. */
/** `expect`: what a person agreed to where it goes down. */
export interface MoonStroke { t: number; d: number; points: { x: number; y: number }[]; expect?: ExpectedTarget }

export const MOON_STEPS: readonly MoonStep['do'][] = [
  'press', 'double', 'right', 'hover', 'type', 'add', 'change', 'secret', 'write', 'key', 'scroll', 'drag', 'touch', 'upload', 'back', 'home', 'address',
];

/** The screen as a picture, base64. Its pixels are the unit of every place the model names. */
export interface MoonPicture { data: string; mime: string; width: number; height: number }

export type MoonCall =
  /** A job starts on the tab. `human`: the pointer travels in curves and typing takes a person's time. */
  | { op: 'begin'; human: boolean }
  | { op: 'look' }
  /** Waits until the page answered the last command and stands still; the look that follows comes with it. */
  | { op: 'settle' }
  /** `seen`: the look the numbers come from. `expect`: what a person agreed to press; anything else there stops the step. */
  | { op: 'do'; step: MoonStep; seen: number; expect?: ExpectedTarget }
  /** What the step would press: thing n, what is `at` a place of the picture, or whatever has the focus. For the app's own check (runtime/browser/commit-gate.ts). */
  | { op: 'aim'; n?: number; at?: { x: number; y: number }; seen: number }
  /** `passed`: the app's gate has checked this address, so its site is let through for this one opening. */
  | { op: 'go'; url: string; passed?: boolean }
  | { op: 'find'; text: string }
  /** Where thing n is, for a drawing that names it. */
  | { op: 'place'; n: number }
  /** The screen as a picture, and the list with everything that has a place, also what has no name. */
  | { op: 'picture' }
  | { op: 'full' }
  | { op: 'end' };

export const MOON_OPS: readonly MoonCall['op'][] = ['begin', 'look', 'settle', 'do', 'aim', 'go', 'find', 'place', 'picture', 'full', 'end'];

/** One thing of a look: its number, its place in the page's list, and what stands about it. */
export interface MoonThing {
  n: number; i: number; kind: string; state: string; name: string; what: string; to: string;
}

/** One look at the page as text. */
export interface MoonView {
  /** Counts the looks: a command names the one its numbers come from. */
  id: number;
  head: string;
  lines: string[];
  url: string;
  /** The address with its site as it is; a hidden value is taken out of the rest here too. */
  raw: string;
  /** On a phone or a PC: where a saved login would go (phone/moon-site.ts). '' where that can't be told for sure. */
  site?: string;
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
  /** aim at a place: where the link there leads. */
  to?: string;
  found?: unknown;
  place?: { x: number; y: number };
  /** picture; without one, `why` says why. */
  picture?: MoonPicture;
  /** full. */
  lines?: string[];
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
