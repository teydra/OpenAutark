// Moonwalk on a phone: answers the calls of the job loop (shared/model/moon-call.ts) with steps of the Autark app, so the
// page class, the loop and the guard of the browser work a phone as they are.
// Owns: which step a command becomes, what the phone's answer means, and the reading a step brings back for the next look.
// Never: touches by itself. The app finds the thing again right before the touch (MoonScreen.java) and says no when the
// screen moved on. Never: judges a press (moonwalk/guard.ts), knows whose phone it is (moon-tool.ts).
import type { MoonAnswer, MoonCall, MoonHidden, MoonStep, MoonView } from '../../shared/model/moon-call.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { MoonLooks, whyNot } from '../../shared/model/moon-look.ts';
import { MoonVeil } from '../../shared/model/moon-veil.ts';
import { APP } from '../browser/moon-page.ts';
import { safeNode } from './app-driver.ts';
import { coverAt, listOf, middleOf, pointOf, readScreen, type MoonNode, type MoonScreen } from './moon-screen.ts';

/** One step `moon` for the app. `seen` and `row` name a reading the app still holds, so the thing itself never travels back. */
export interface MoonPhoneStep {
  /** Wait until the screen stands still before it is read, also for the window of an app that is just starting. After an act the
   *  phone does so by itself. */
  still?: true;
  seen?: number;
  act?: 'tap' | 'hold' | 'drag' | 'text' | 'enter' | 'scroll' | 'back';
  row?: number;
  x?: number;
  y?: number;
  toRow?: number;
  toX?: number;
  toY?: number;
  text?: string;
  /** text: in place of what stands there, behind it, or in place of the words `old`. */
  mode?: 'set' | 'add' | 'change';
  old?: string;
  /** scroll: towards the beginning. */
  up?: boolean;
}

export interface MoonPhoneSide {
  /** One step on the phone. It rejects when the link breaks or the job ends. */
  step(step: MoonPhoneStep): Promise<unknown>;
  /** Opens an app by the name under its icon. */
  open?(app: string): Promise<unknown>;
  /** Why nothing is touched in this app; undefined: it may be worked. */
  closed?(pkg: string): string | undefined;
}

const CHANGED = 'the screen changed: look again before continuing';
const NO_MORE = 'there is nothing more to scroll';
const WHY_LENGTH = 300;
/** The app's name for the keyboard among what lies over the app. */
export const KEYBOARD = 'keyboard';
/** Nothing secret is typed on a phone, and what its password fields hold never leaves it. */
const NOTHING: MoonHidden = { learn: () => {}, typed: () => {}, known: () => [], redact: (text) => text };

interface Now { screen: MoonScreen; rows: number[] }
interface Reply { done: boolean; why: string; over: string; changed: boolean; screen: MoonScreen | null }

const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0);
const words = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

function nodeOf(value: unknown, index: number): MoonNode {
  const raw = object(value);
  const on = (['edit', 'lines', 'filled', 'heading', 'down', 'up'] as const).filter((key) => raw[key] === true);
  const hint = words(raw.hint, 300);
  return { ...safeNode(value, index), ...(hint ? { hint } : {}), ...Object.fromEntries(on.map((key) => [key, true])) };
}

/** The screen in an answer of the app, or null when it could not read one. */
export function screenOf(value: unknown): MoonScreen | null {
  const raw = object(value);
  if (!Array.isArray(raw.nodes) || !whole(raw.width) || !whole(raw.height)) return null;
  const covers = (Array.isArray(raw.covers) ? raw.covers : []).slice(0, 100).flatMap((cover) => {
    const { bounds, name, from } = object(cover);
    return Array.isArray(bounds) && bounds.length === 4
      ? [{ bounds: bounds.map(whole) as [number, number, number, number], name: words(name, 80), ...(typeof from === 'number' ? { from: whole(from) } : {}) }] : [];
  });
  return {
    id: whole(raw.id), nodes: raw.nodes.slice(0, 3000).map(nodeOf), pkg: words(raw.pkg, 200), title: words(raw.title, 300), window: whole(raw.window),
    width: whole(raw.width), height: whole(raw.height), covers, ...(raw.front === true ? { front: true } : {}), ...(raw.locked === true ? { locked: true } : {}),
  };
}

export class MoonPhone {
  private readonly side: MoonPhoneSide;
  private readonly veil = new MoonVeil();
  private readonly looks = new MoonLooks(this.veil);
  /** The reading the numbers stand for. */
  private now: Now | null = null;
  /** The newest reading of the app. After a step it is not looked at yet. */
  private last: { screen: MoonScreen; changed: boolean; looked: boolean } | null = null;

  constructor(side: MoonPhoneSide) { this.side = side; }

  /** The one function the page class asks. */
  readonly run = async (call: MoonCall): Promise<MoonAnswer> => {
    switch (call.op) {
      case 'begin': case 'end': return {};
      case 'look': return { view: this.view((await this.send(this.now ? {} : { still: true })).screen) }; // the first one: the app may be just opening
      case 'settle': return this.settle();
      case 'do': {
        const why = await this.act(call.step, call.seen);
        return why ? { why } : {};
      }
      case 'aim': return { target: null };
      case 'go': return { why: 'a phone opens apps, not addresses' };
      case 'find': return { found: null };
      case 'size': {
        const bounds = this.node(call.n)?.bounds;
        return bounds ? { size: { w: bounds[2] - bounds[0], h: bounds[3] - bounds[1] } } : {};
      }
      default: throw new Error('unknown Moonwalk call');
    }
  };

  // ---- reading ----

  /** A step brings the still screen after it along, so the wait for it costs no second way to the phone. */
  private async settle(): Promise<MoonAnswer> {
    if (this.last && !this.last.looked) return { changed: this.last.changed, view: this.view(this.last.screen) };
    const { screen, changed } = await this.send({ still: true });
    return { changed, view: this.view(screen) };
  }

  private view(screen: MoonScreen | null): MoonView {
    if (!screen) throw new Error('The phone did not show its screen.');
    const { read, rows } = readScreen(screen);
    this.now = { screen, rows };
    if (this.last) this.last.looked = true;
    return this.looks.view(read, null, NOTHING, { pending: false });
  }

  private async send(step: MoonPhoneStep): Promise<Reply> {
    this.last = null; // whatever comes of it, the reading before is over
    const raw = object(await this.side.step(step));
    const reply = { done: raw.done === true, why: words(raw.why, 40), over: words(raw.over, 80), changed: raw.changed === true || raw.why === 'gone' || raw.why === 'changed', screen: screenOf(raw.screen) };
    if (step.act && !reply.done && !reply.why) throw new Error('The phone gave no readable answer; the step may have taken effect.');
    if (reply.screen) this.last = { screen: reply.screen, changed: reply.changed, looked: false };
    return reply;
  }

  // ---- acting ----

  private row(n: number | undefined): number { return (n !== undefined && this.now?.rows[this.looks.thing(n)?.i ?? -1]) || 0; }
  private node(n: number | undefined): MoonNode | undefined { return n !== undefined && this.looks.thing(n) ? this.now?.screen.nodes[this.row(n)] : undefined; }

  private async act(step: MoonStep, seen: number): Promise<string | null> {
    const { now } = this;
    if (seen !== this.looks.id || !now) return CHANGED;
    if (step.do === 'address') return this.open(step.whole ?? '');
    const screen = this.last?.screen ?? now.screen;
    if (screen.locked) return 'the phone is locked, only the person can open it: stop with x';
    const closed = this.side.closed?.(screen.pkg);
    if (closed) return closed;
    const n = step.n;
    // Keys and written words go where the cursor is; everything with a number needs the reading the number is from.
    const free = step.do === 'write' || step.do === 'key';
    if (!free && screen !== now.screen) return CHANGED;
    if (n !== undefined && !this.looks.thing(n)) return `${n} is not on this page`;
    const ask = free ? this.keys(step, screen) : this.touch(step, now.screen);
    if (typeof ask === 'string') return ask;
    const reply = await this.send({ ...ask, seen: screen.id });
    if (!reply.done) return this.whyNot(reply, n);
    return ask.act === 'scroll' && reply.screen && !reply.changed ? NO_MORE : null;
  }

  private async open(address: string): Promise<string | null> {
    const app = address.startsWith(APP) ? address.slice(APP.length).trim() : '';
    if (!app || !this.side.open) return 'a phone opens apps by their name: u "App name"';
    this.last = null;
    try {
      await this.side.open(app);
      return null;
    } catch (error) {
      return (error instanceof Error ? error.message : String(error)).slice(0, WHY_LENGTH);
    }
  }

  /** What goes to the cursor or to the screen as a whole. */
  private keys(step: MoonStep, screen: MoonScreen): MoonPhoneStep | string {
    const row = screen.nodes.findIndex((node) => node.focused && node.edit);
    if (step.do === 'write') {
      if (row < 0) return 'no field is chosen: write with t and its number';
      return screen.nodes[row]?.password ? 'the cursor stands in a secret field, only the person fills it: stop with x and say so' : { act: 'text', row, mode: 'add', text: step.text ?? '' };
    }
    const { last: key, held } = readKey(step.keys ?? '');
    if (held) return `a phone has no key ${step.keys ?? ''}`;
    if (key === 'enter') return row < 0 ? 'no field is chosen: press the thing itself' : { act: 'enter', row };
    if (key === 'pageup' || key === 'pagedown') return this.scroll(screen, null, key === 'pageup');
    if (key === 'esc') return screen.front || screen.covers?.some((cover) => cover.name === KEYBOARD) ? { act: 'back' } : 'nothing lies in front that could be closed; b goes back';
    return `a phone has no key ${step.keys ?? ''}`;
  }

  private scroll(screen: MoonScreen, row: number | null, up: boolean): MoonPhoneStep | string {
    const list = listOf(screen, row, up);
    return list < 0 ? NO_MORE : { act: 'scroll', row: list, up };
  }

  private touch(step: MoonStep, screen: MoonScreen): MoonPhoneStep | string {
    const n = step.n;
    if (step.do === 'back') return { act: 'back' };
    if (step.do === 'scroll') return this.scroll(screen, n === undefined ? null : this.row(n), step.up === true);
    if (n === undefined) return 'this needs the number of a thing';
    const name = this.looks.thing(n)?.name ?? '';
    const row = this.row(n);
    const node = screen.nodes[row];
    if (node?.enabled === false) return whyNot({ off: true }, n, name) ?? CHANGED;
    switch (step.do) {
      case 'press': case 'right': {
        const at = pointOf(screen, row);
        return at ? { act: step.do === 'press' ? 'tap' : 'hold', row, ...at } : this.covered(screen, row, n);
      }
      case 'type': case 'add': case 'change': {
        if (!node?.edit) return `${n} "${name}" is no field to write in`;
        if (node.password) return `${n} "${name}" is a secret field, only the person fills it: stop with x and say so`;
        const mode = step.do === 'type' ? 'set' : step.do;
        return { act: 'text', row, mode, text: step.text ?? '', ...(mode === 'change' ? { old: step.old ?? '' } : {}) };
      }
      case 'drag': {
        const to = step.to;
        if (to === undefined || !this.looks.thing(to)) return `${to ?? 'the target'} is not on this page`;
        const toRow = this.row(to);
        const from = pointOf(screen, row);
        const end = pointOf(screen, toRow);
        if (!from) return this.covered(screen, row, n);
        if (!end) return this.covered(screen, toRow, to);
        const bounds = screen.nodes[toRow]?.bounds;
        const edge = !bounds || !step.side ? end.y : step.side === 'before' ? bounds[1] + 2 : bounds[3] - 3;
        return { act: 'drag', row, ...from, toRow, toX: end.x, toY: Math.max(0, Math.min(screen.height - 1, edge)) };
      }
      default: return 'a phone can\'t do this: take another way or stop with x';
    }
  }

  // ---- why not ----

  private covered(screen: MoonScreen, row: number, n: number): string {
    const at = middleOf(screen, row);
    const over = at ? coverAt(screen, at.x, at.y, row) : undefined;
    return this.whyNot({ why: over ? 'over' : 'off', over: over ?? '' }, n);
  }

  /** The app's one word in the words the loop knows from the browser. "Not on the page any more" lets it look and press once more. */
  private whyNot({ why, over }: Pick<Reply, 'why' | 'over'>, n: number | undefined): string {
    const name = this.looks.thing(n ?? -1)?.name ?? '';
    const it = n === undefined ? 'the field' : `${n} "${name}"`;
    switch (why) {
      case 'gone': return n === undefined ? CHANGED : whyNot({ gone: true }, n, name) ?? CHANGED;
      case 'off': return `${it} can't be used now`;
      case 'over': return over === KEYBOARD ? `the keyboard lies over ${it}: k esc closes it` : `"${over}" lies over ${it}`;
      case 'words': return `${it} has nothing with these words, or has them more than once`;
      case 'text': return `${it} did not take the text`;
      case 'enter': return 'this phone has no Enter for a field: press the button beside it';
      case 'end': return NO_MORE;
      case 'person': return 'Android broke the touch off, perhaps because the person touched the phone too: it may have had an effect, so look where it stands now';
      case 'locked': return 'the phone is locked, only the person can open it: stop with x';
      default: return CHANGED;
    }
  }
}
