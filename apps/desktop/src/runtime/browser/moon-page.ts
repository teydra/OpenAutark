// Moonwalk: the tab as the job loop holds it (runtime/moonwalk/types.ts MoonPage). It is one class for both places where an
// agent has a browser: whichever side works the tab answers one function (moon-call.ts MoonRun), so a look or a command is
// one trip there and back, and settle brings the look that follows it along.
// Owns: what the loop reads after a look, the app's gate before a command, the paths of files that were handed over, and the
// veil over a typed secret on this side. Never: reads or presses anything itself (shared/model/moon-engine.ts), or decides
// whether a command is wise (the working model does, moonwalk/rules.ts).

import type { ExpectedTarget } from '../../shared/model/commit-target.ts';
import type { MoonAnswer, MoonCall, MoonPicture, MoonRun, MoonStep, MoonStroke, MoonView } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { MoonVeil } from '../../shared/model/moon-veil.ts';
import { MoonRefused } from '../moonwalk/job-refused.ts';
import type { MoonCommand, MoonDialog, MoonLook, MoonPage } from '../moonwalk/types.ts';
import { address } from '../moonwalk/words.ts';
import { drawing } from '../tools/draw.ts';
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
  pending = false;
  ask = false;
  dialog: MoonDialog | null = null;
  focus: number | null = null;
  raw = '';
  url = '';
  site = '';
  order: number[] = [];
  index: Record<number, number> = {};
  kinds: Record<number, string> = {};
  state: Record<number, string> = {};
  names: Record<number, string> = {};
  what: Record<number, string> = {};
  to: Record<number, string> = {};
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

  private take({ view }: { view: MoonView }): MoonLook {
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
  async picture(): Promise<MoonPicture | string> {
    const { picture, why } = await this.call({ op: 'picture' });
    return picture ?? why ?? 'there is no picture of this screen';
  }
  async full(): Promise<string[]> { return (await this.call({ op: 'full' })).lines ?? []; }
  safe(text: string): string { return this.veil.safe(text); }

  async do(command: MoonCommand): Promise<string | null> {
    const step = command.do === 'touch' ? await this.touch(command.text ?? '') : this.step(command);
    if (typeof step === 'string') return step;
    const leads = this.leads(step);
    const closed = leads && this.options.refuse?.(leads);
    if (closed) return closed;
    const expect = step.do === 'touch' ? await this.fingers(command, step.strokes) : await this.allowed(command); // it may wait for the person's answer
    if (this.closing) throw new Error(OVER);
    if (typeof expect === 'string') return expect;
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

  /** The shape words as fingers. A thing's number in place of a point is where that thing is now. */
  private async touch(text: string): Promise<MoonStep | string> {
    const asked = new Set<number>();
    const places = new Map<number, { x: number; y: number }>();
    const at = (n: number): { x: number; y: number } => { asked.add(n); return places.get(n) ?? { x: 0, y: 0 }; };
    let strokes = drawing(text, { at });
    if (asked.size) {
      for (const n of asked) {
        const { place } = await this.call({ op: 'place', n });
        if (!place) return `${n} has no place on this screen`;
        places.set(n, place);
      }
      strokes = drawing(text, { at });
    }
    return typeof strokes === 'string' ? strokes : { do: 'touch', strokes };
  }

  /** Each finger is a press where it goes down: a closed link stays closed, and the gate sees what is there. */
  private async fingers(command: MoonCommand, strokes: MoonStroke[] = []): Promise<string | undefined> {
    const { refuse } = this.options;
    const closed = Object.values(this.to).some((to) => refuse?.(to));
    for (const stroke of strokes) {
      const at = stroke.points[0];
      if (!at) continue;
      const to = closed ? (await this.call({ op: 'aim', at, seen: this.seen })).to : undefined;
      const why = to && refuse?.(to);
      if (why) return why;
      const expect = await this.allowed(command, at);
      if (typeof expect === 'string') return expect;
      if (expect) stroke.expect = expect;
    }
    return undefined;
  }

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
  private async allowed(command: MoonCommand, at?: { x: number; y: number }): Promise<string | ExpectedTarget | undefined> {
    const { gate } = this.options;
    if (!gate || this.ask) return undefined; // a dialog of the page has OK and Cancel and nothing the gate could read
    const { n } = command;
    const { blocked, retry, expect } = await gate(command, async () => (await this.call({ op: 'aim', ...(n === undefined ? {} : { n }), ...(at ? { at } : {}), seen: this.seen })).target ?? null);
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
    this.seen = view.id;
    this.order = view.things.map((thing) => thing.n);
    this.index = by((thing) => thing.i);
    this.kinds = by((thing) => thing.kind);
    this.state = by((thing) => thing.state);
    this.names = by((thing) => thing.name);
    this.what = by((thing) => thing.what);
    this.to = by((thing) => thing.to);
    this.focus = view.focus;
    this.raw = view.raw;
    this.url = view.url;
    this.site = view.site ?? '';
    this.ask = view.ask;
    this.dialog = view.dialog;
    this.pending = view.pending;
  }
}
