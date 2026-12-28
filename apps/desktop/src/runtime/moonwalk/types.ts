// Moonwalk: an agent gives one job in words, and a small fast model works a browser tab until it is done.
// These are the seams between its three halves: the job loop (job.ts), the tab it sees and works (a MoonPage: the side
// panel's tab or the agent's own browser), and the model it asks (a MoonAsk: a plan's or a key's account).
// Owns: the shapes only. Never: behaviour, or an import from a half – each half can be tested with a stand-in.

import type { MoonPermit } from '../../shared/model/moon-permit.ts';

/** One command for the hands. The loop reads it from a line of the model (words.ts parse). */
export interface MoonCommand {
  do: 'press' | 'double' | 'right' | 'hover' | 'type' | 'add' | 'change' | 'secret' | 'write' | 'key' | 'scroll' | 'drag' | 'path' | 'upload' | 'back' | 'address';
  /** The number of a thing on the last look. */
  n?: number;
  text?: string;
  /** change: the words that go. */
  old?: string;
  /** type: Enter afterwards. */
  enter?: boolean;
  /** key: the separate Enter of a type-and-submit command. */
  submit?: boolean;
  /** press: the one final press the agent allowed. It goes only when the page proves that button, content and recipient fit. */
  permit?: MoonPermit;
  /** With `permit`: how many milliseconds the job still has. When they are over, the press does not go any more. */
  within?: number;
  keys?: string;
  /** drag: the thing it is dropped on, and beside which edge. */
  to?: number;
  side?: 'before' | 'after';
  up?: boolean;
  /** path: points in per cent of the thing's box. */
  points?: [number, number][];
  /** secret: the only host the value may be written on; open: a field that is no password field (a user name). */
  host?: string;
  open?: boolean;
  /** address: the whole address that was checked. It is the one that is opened. */
  whole?: string;
}

export interface MoonLook { head: string; lines: string[]; url: string }
export interface MoonDialog { type: string; text: string; value?: string; id?: number }

/** One tab, and what that tab opens itself (a new tab, a dialog, an upload). Nothing else of the PC or of other tabs. */
export interface MoonPage {
  /** Opaque stamps for routes and exact form state. Never model input. */
  binding?: { route: string; values: string } | undefined;
  /** The page as text; the same thing keeps its number on every page. It fills the fields below. */
  look(): Promise<MoonLook>;
  /** One command. null: done; else one line that says why not. With `permit` a line means that the press did not go, an error that nobody knows. */
  do(command: MoonCommand): Promise<string | null>;
  /** Waits until the page answered the last command and stands still. Whether anything changed. */
  settle(): Promise<boolean>;
  /** Opens an address. An empty answer: it opened; else why not. */
  go(url: string): Promise<string | undefined>;
  /** Text of the page that is not in the last look. */
  find(text: string): Promise<unknown>;
  size(n: number): Promise<{ w: number; h: number }>;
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
  /** The things of the last look, in reading order, and what stands about each. */
  order: number[];
  index: Record<number, number>;
  kinds: Record<number, string>;
  state: Record<number, string>;
  names: Record<number, string>;
  /** What a reader hears a button called, where that is less than its name: "Send message" for one that also holds a hidden "Sending...". */
  labels?: Record<number, string>;
  /** The name with the place it stands in. */
  what: Record<number, string>;
  how: Record<number, string>;
  /** Where a link leads. */
  to: Record<number, string>;
  /** What Enter does in a field. */
  enter: Record<number, unknown>;
  /** What a press on it, or Enter in it, does at the least, where the page's reader knows more than its name says: a phone. */
  floors?: Record<number, 'final' | 'money' | null>;
  /** Files handed over for an upload: name → path. */
  files: Record<string, string>;
  /** A phone: `u` names an app, not an address. */
  readonly apps?: boolean;
  /** A PC, with `apps`: what is opened is a program, and a step is told in the words of a mouse. */
  readonly pc?: boolean;
}

/** What one call to a model used. `dollars` is left out when a plan pays and no price is known. */
export interface MoonBill { model: string; in: number; write: number; read: number; out: number; dollars?: number; first: number; ms: number; check?: boolean; cut?: boolean }

/** Which kind of thinking a call needs; the model line chooses the model for it from the company's accounts. */
export type MoonRole = 'work' | 'check' | 'second-check' | 'pick-login';

export interface MoonQuestion {
  role: MoonRole;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  /** Every line the moment it is complete. */
  onLine?: (line: string) => void;
  max?: number;
  timeoutMs?: number;
  tries?: number;
  signal?: AbortSignal;
}
export type MoonAsk = (question: MoonQuestion, bill: MoonBill[]) => Promise<string>;

/** The logins the agent handed over. The loop and the model see names only; a value goes from here to the hands. */
export interface MoonLogins {
  noted(host: string): string[];
  open(): { name: string; about: string }[];
  allow(name: string, host: string): void;
  about(name: string): string;
  value(ref: string, host: string): Promise<{ value: string } | { why: string }>;
}
