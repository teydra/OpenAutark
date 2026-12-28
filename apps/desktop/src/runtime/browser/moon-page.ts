// Moonwalk: the tab as the job loop holds it (runtime/moonwalk/types.ts MoonPage). It is one class for both places where an
// agent has a browser: whichever side works the tab answers one function (moon-call.ts MoonRun), so a look or a command is
// one trip there and back, and settle brings the look that follows it along.
// Owns: what the loop reads after a look, the app's gate before a command, the paths of files that were handed over, and the
// veil over a typed secret on this side. Never: reads or presses anything itself (shared/model/moon-engine.ts), or decides
// whether a command is wise (runtime/moonwalk/guard.ts).

import type { ExpectedTarget } from '../../shared/model/commit-target.ts';
import type { MoonAnswer, MoonCall, MoonRun, MoonStep, MoonView } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { TIME_OVER } from '../../shared/model/moon-permit.ts';
import { MoonVeil } from '../../shared/model/moon-veil.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import type { MoonCommand, MoonDialog, MoonLook, MoonPage } from '../moonwalk/types.ts';
import { address } from '../moonwalk/words.ts';
import type { MoonGate } from './moon-gate.ts';

/** How the name of an app travels in the place of an address (runtime/phone/moon-run.ts). */
export const APP = 'app:';
/** So long the look that came with settle or go stands for the next one, when nothing was asked of the tab since. */
const SAME_LOOK_MS = 200;
const OVER = 'this Moonwalk job is over';
/** After these the thing itself has the focus. */
const FOCUSES: ReadonlySet<MoonCommand['do']> = new Set(['press', 'type', 'add', 'change', 'secret']);

export interface MoonPageOptions {
  /** The pointer travels in curves and typing takes a person's time. */
  human?: boolean;
  /** Stop the driver even while a click is travelling or a field is being filled. */
  signal?: AbortSignal;
  /** The app's gate for steps that send, post or pay (moon-gate.ts). */
  gate?: MoonGate;
  /** The one address the tool's own web gate has checked: the start address of the job. */
  passed?: string;
  /** Why an address stays closed here, whether it is the start, typed or behind a link. */
  refuse?: (address: string) => string | undefined;
  now?: () => number;
  /** A phone: what is opened by its name is an app. */
  apps?: boolean;
  /** With `apps`: a PC and its programs. */
  pc?: boolean;
}

export class MoonTabPage implements MoonPage {
  binding: MoonView['binding'];
  pending = false;
  ask = false;
  dialog: MoonDialog | null = null;
  focus: number | null = null;
  raw = '';
  url = '';
  order: number[] = [];
  index: Record<number, number> = {};
  kinds: Record<number, string> = {};
  state: Record<number, string> = {};
  names: Record<number, string> = {};
  labels: Record<number, string> = {};
  what: Record<number, string> = {};
  how: Record<number, string> = {};
  to: Record<number, string> = {};
  enter: Record<number, unknown> = {};
  floors: Record<number, 'final' | 'money' | null> = {};
  files: Record<string, string> = {};
  readonly apps: boolean;
  readonly pc: boolean;

  private readonly run: MoonRun;
  private readonly options: MoonPageOptions;
  private readonly now: () => number;
  private readonly veil = new MoonVeil();
  /** The look the fields above come from; the tab's side refuses numbers of an older one. */
  private seen = 0;
  private next: { view: MoonView; at: number } | null = null;
  /** When that look came in. The tab's side counts the time of the one allowed press from the same look. */
  private seenAt = 0;
  private closing?: Promise<void>;
  private readonly stop = (): void => { void this.close(); };

  constructor(run: MoonRun, options: MoonPageOptions = {}) {
    this.run = run;
    this.options = options;
    this.apps = options.apps === true;
    this.pc = options.pc === true;
    this.now = options.now ?? (() => performance.now());
  }

  /** Starts the job on its tab and looks once: the loop reads the address before its first own look. */
  async open(): Promise<this> {
    await this.run({ op: 'begin', human: this.options.human === true });
    try {
      // The side driver may not know this job until begin answers. Never let end get there first.
      const { signal } = this.options;
      signal?.throwIfAborted();
      signal?.addEventListener('abort', this.stop, { once: true });
      const first = await this.fresh();
      this.take(first);
      if (this.apps) this.next = first; // on a phone each look is a way of its own: the loop's first one, right after this, takes it again
    } catch (error) {
      await this.close();
      throw error;
    }
    return this;
  }

  async look(): Promise<MoonLook> {
    const kept = this.next && this.now() - this.next.at <= SAME_LOOK_MS ? this.next : null;
    return this.take(kept ?? await this.fresh());
  }

  private async fresh(): Promise<{ view: MoonView; at: number }> {
    const { view } = await this.call({ op: 'look' });
    if (!view) throw new Error('the tab gave no look');
    return { view, at: this.now() };
  }

  private take({ view, at }: { view: MoonView; at: number }): MoonLook {
    this.seenAt = at;
    this.next = null;
    this.fill(view);
    return { head: view.head, lines: view.lines, url: view.url };
  }

  async settle(): Promise<boolean> {
    const { changed, view } = await this.call({ op: 'settle' });
    this.keep(view);
    return changed === true;
  }

  async go(url: string): Promise<string | undefined> {
    const closed = this.options.refuse?.(url);
    if (closed) return closed;
    const { why, view } = await this.call({ op: 'go', url, ...(url === this.options.passed ? { passed: true } : {}) });
    this.keep(view);
    return why;
  }

  async find(text: string): Promise<unknown> { return (await this.call({ op: 'find', text })).found; }
  async size(n: number): Promise<{ w: number; h: number }> { return (await this.call({ op: 'size', n })).size ?? { w: 100, h: 100 }; }
  safe(text: string): string { return this.veil.safe(text); }

  async do(command: MoonCommand): Promise<string | null> {
    const step = this.step(command);
    if (typeof step === 'string') return step;
    const leads = this.leads(step);
    const closed = leads && this.options.refuse?.(leads);
    if (closed) return closed;
    const from = this.now();
    let expect: string | ExpectedTarget | undefined;
    try {
      expect = await this.allowed(command); // it may wait for the person's answer
      if (this.closing) throw new Error(OVER);
    } catch (error) {
      if (!command.permit || error instanceof MoonRefused) throw error;
      return error instanceof Error ? error.message : String(error); // nothing was handed over yet: this press did not go
    }
    if (typeof expect === 'string') return expect;
    if (step.within !== undefined) {
      const now = this.now();
      const left = step.within - (now - from);
      if (left <= 0) return TIME_OVER;
      step.within = left + (now - this.seenAt); // from the look on, so no wait on the way there makes it longer
    }
    if (command.do === 'secret' && !command.open) this.veil.conceal(command.text ?? '');
    const why = (await this.call({ op: 'do', step, seen: this.seen, ...(expect ? { expect } : {}) })).why ?? null;
    const { n } = command;
    const inField = command.do === 'press' || (n !== undefined && this.kinds[n] === 'field');
    if (n !== undefined && FOCUSES.has(command.do) && inField && (!why || why.startsWith('the page moved on'))) this.focus = n;
    return why;
  }

  /** The job is over. The tab stays open as it is; a call that still runs ends at once. */
  close(): Promise<void> {
    this.options.signal?.removeEventListener('abort', this.stop);
    this.next = null;
    // The loop's finally waits for the same cleanup that Stop started. A missing tab has ended the job itself.
    return this.closing ??= this.run({ op: 'end' }).then(() => {}, () => {});
  }

  // ---- before a command ----

  /** The command as the tab's side takes it, or why it can't be one. */
  private step(command: MoonCommand): MoonStep | string {
    const given = Object.fromEntries(Object.entries(command).filter(([key, value]) => key !== 'submit' && value !== undefined)) as unknown as MoonStep;
    const text = command.text ?? '';
    if (command.do === 'address' && this.apps) return { ...given, whole: APP + text.trim() };
    if (command.do === 'address') {
      const whole = command.whole ?? address(text, this.raw);
      return whole ? { ...given, whole } : `"${text.trim()}" is no web address`;
    }
    if (command.do === 'upload') {
      const file = Object.hasOwn(this.files, text) ? this.files[text] : undefined;
      return file ? { ...given, file } : `no file "${text}" was handed over`;
    }
    return given;
  }

  /** The address this step may open: its own, or that of the link it touches or gives keys to. */
  private leads(step: MoonStep): string | undefined {
    if (step.do === 'address') return step.whole;
    const keys = step.do === 'write' || (step.do === 'key' && readKey(step.keys ?? '').last === 'enter');
    const n = keys ? this.focus : step.n;
    return n === null || n === undefined ? undefined : this.to[n];
  }

  /** Only a missing or unreadable target goes back to the worker. A refusal stops the job. */
  private async allowed(command: MoonCommand): Promise<string | ExpectedTarget | undefined> {
    const { gate } = this.options;
    if (!gate || this.ask) return undefined; // a dialog of the page has OK and Cancel and nothing the gate could read
    const { n } = command;
    const { blocked, retry, expect } = await gate(command, async () => (await this.call({ op: 'aim', ...(n === undefined ? {} : { n }), seen: this.seen })).target ?? null);
    if (blocked !== undefined) throw new MoonRefused(blocked || 'The app did not approve this step.');
    return retry ?? expect;
  }

  // ---- what came back ----

  private async call(call: MoonCall): Promise<MoonAnswer> {
    if (this.closing) throw new Error(OVER);
    if (call.op !== 'look') this.next = null;
    return this.run(call);
  }

  private keep(view: MoonView | undefined): void { this.next = view ? { view, at: this.now() } : null; }

  private fill(view: MoonView): void {
    const by = <T>(of: (thing: MoonView['things'][number]) => T): Record<number, T> => Object.fromEntries(view.things.map((thing) => [thing.n, of(thing)]));
    this.binding = view.binding;
    this.seen = view.id;
    this.order = view.things.map((thing) => thing.n);
    this.index = by((thing) => thing.i);
    this.kinds = by((thing) => thing.kind);
    this.state = by((thing) => thing.state);
    this.names = by((thing) => thing.name);
    this.labels = by((thing) => thing.label ?? '');
    this.what = by((thing) => thing.what);
    this.how = by((thing) => thing.how);
    this.to = by((thing) => thing.to);
    this.enter = by((thing) => thing.enter);
    this.floors = by((thing) => thing.floor ?? null);
    this.focus = view.focus;
    this.raw = view.raw;
    this.url = view.url;
    this.ask = view.ask;
    this.dialog = view.dialog;
    this.pending = view.pending;
  }
}
