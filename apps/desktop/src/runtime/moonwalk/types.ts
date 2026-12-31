// Moonwalk: an agent gives one job in words, and a small fast model works a browser tab until it is done.
// These are the seams between its three halves: the job loop (job.ts), the tab it sees and works (a MoonPage: the side
// panel's tab or the agent's own browser), and the model it asks (a MoonAsk: a plan's or a key's account).
// Owns: the shapes only. Never: behaviour, or an import from a half – each half can be tested with a stand-in.

import type { MoonPicture } from '../../shared/model/moon-call.ts';

export type { MoonPicture };
/** One command for the hands. The loop reads it from a line of the model (words.ts parse). */
export interface MoonCommand {
  do: 'press' | 'double' | 'right' | 'hover' | 'type' | 'add' | 'change' | 'secret' | 'write' | 'key' | 'scroll' | 'drag' | 'touch' | 'upload' | 'back' | 'home' | 'address';
  /** The number of a thing on the last look. */
  n?: number;
  text?: string;
  /** change: the words that go. */
  old?: string;
  /** type: Enter afterwards. */
  enter?: boolean;
  /** key: the separate Enter of a type-and-submit command. */
  submit?: boolean;
  keys?: string;
  /** drag: the thing it is dropped on, and beside which edge. */
  to?: number;
  side?: 'before' | 'after';
  up?: boolean;
  /** touch: `text` holds shape words, a line after line (tools/draw.ts), in the pixels of the screen's picture. */
  /** secret: the only host the value may be written on; open: a field that is no password field (a user name). */
  host?: string;
  open?: boolean;
  /** address: the whole address, as the program reads it out of the words. It is the one that is opened. */
  whole?: string;
}

export interface MoonLook { head: string; lines: string[]; url: string }
export interface MoonDialog { type: string; text: string; value?: string; id?: number }

/** One tab, and what that tab opens itself (a new tab, a dialog, an upload). Nothing else of the PC or of other tabs. */
export interface MoonPage {
  /** The page as text; the same thing keeps its number on every page. It fills the fields below. */
  look(): Promise<MoonLook>;
  /** One command. null: done; else one line that says why not. */
  do(command: MoonCommand): Promise<string | null>;
  /** Waits until the page answered the last command and stands still. Whether anything changed. */
  settle(): Promise<boolean>;
  /** Opens an address. An empty answer: it opened; else why not. */
  go(url: string): Promise<string | undefined>;
  /** Text of the page that is not in the last look. */
  find(text: string): Promise<unknown>;
  /** The screen as it stands, or one sentence why there is no picture of it. */
  picture?(): Promise<MoonPicture | string>;
  /** Everything on the screen with its place, also what has no name. */
  full?(): Promise<string[]>;
  /** The text without a value the hands typed as a secret. */
  safe(text: string): string;
  close(): Promise<void>;
  /** Something the last command sent off is still without an answer. */
  readonly pending: boolean;
  /** A dialog of the page asks; only it can be answered. */
  ask: boolean;
  dialog: MoonDialog | null;
  focus: number | null;
  /** The address as it is (raw) and without secrets (url). */
  raw: string;
  url: string;
  /** With `apps`: the site a browser shows, `app:<package>` or `pc:<program>`, '' where it can't be told for sure. */
  readonly site?: string;
  /** The things of the last look, in reading order, and what stands about each. */
  order: number[];
  index: Record<number, number>;
  kinds: Record<number, string>;
  state: Record<number, string>;
  names: Record<number, string>;
  /** The name with the place it stands in. */
  what: Record<number, string>;
  /** Where a link leads. */
  to: Record<number, string>;
  /** Files handed over for an upload: name → path. */
  files: Record<string, string>;
  /** A phone: `u` names an app, not an address. */
  readonly apps?: boolean;
  /** A PC, with `apps`: what is opened is a program, and a step is told in the words of a mouse. */
  readonly pc?: boolean;
}

/** What one call to a model used. `dollars` is left out when a plan pays and no price is known. `by`: not the worker's call. */
export interface MoonBill { model: string; in: number; write: number; read: number; out: number; dollars?: number; first: number; ms: number; cut?: boolean; by?: 'help' }

/** Which kind of thinking a call needs; the model line chooses the model for it from the company's accounts. `work`: the next
 *  steps on this screen. `help`: the same question to a stronger model, while the worker is stuck. */
export type MoonRole = 'work' | 'help' | 'pick-login';

export interface MoonQuestion {
  role: MoonRole;
  system: string;
  /** `picture` goes with the newest message alone. */
  messages: { role: 'user' | 'assistant'; content: string; picture?: MoonPicture }[];
  /** Every line the moment it is complete. */
  onLine?: (line: string) => void;
  /** The model that is about to answer, before its first line. `repeats`: it writes lines twice without meaning it. */
  onModel?: (model: string, repeats: boolean) => void;
  max?: number;
  timeoutMs?: number;
  tries?: number;
  signal?: AbortSignal;
}
export type MoonAsk = (question: MoonQuestion, bill: MoonBill[]) => Promise<string>;

/** What a quick press is chosen from: the order, the screen as it stands, and what was done so far, in words. */
export interface MoonNow {
  job: string;
  look: MoonLook;
  page: MoonPage;
  did: readonly string[];
  signal: AbortSignal;
  /** The person said more while the job runs: their newest words, everything they said before, and how many steps were done by then. */
  last?: { words: string; before: string; did: number };
  /** The worker is asked at the same moment, so a late answer costs the job nothing. */
  beside?: boolean;
}

/** What a quick choice can be besides a press: one step back, the home screen, or the screen scrolled on or back. */
export type MoonMove = 'back' | 'home' | 'down' | 'up';

/**
 * A step found faster than the worker finds it: the number of one thing on this screen, a move or an app to open, and the model that chose it, or
 * null when it is not sure. The loop asks it after the prepared steps, at the same moment as the worker (job.ts `answer`). It cannot do harm by being
 * wrong about a last step: a press that could pay, send, delete or agree to something goes to the worker whatever it says.
 */
/** `asked`: how long the answer took, `sure`: how sure it was, 0 to 1; both for the log. */
export interface MoonFound { n?: number; move?: MoonMove; app?: string; model: string; asked?: number; sure?: number }
export type MoonQuick = (now: MoonNow) => Promise<MoonFound | null>;

/** The logins the agent handed over. The loop and the model see names only; a value goes from here to the hands. */
export interface MoonLogins {
  noted(place: string): string[];
  /** Those that may be picked for a place none is noted for. */
  open(place: string): { name: string; about: string }[];
  /** Lets the picked one go there. False: it may not. */
  allow(name: string, place: string): Promise<boolean>;
  about(name: string): string;
  value(ref: string, host: string): Promise<{ value: string } | { why: string }>;
}
