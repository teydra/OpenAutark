// Moonwalk: the pointer and the keyboard of one tab. Normally straight there and at once; in human mode the pointer travels
// in slightly bent curves, slow at both ends, and typing takes a person's time.
// Owns: every single input that goes into the page. Each one is announced as the engine's own first, stops when the person
// uses the tab, and a button that is held down is let go again whatever happens. Never: decides what is pressed or typed.

import type { MoonClock, MoonSeat } from './moon-call.ts';
import { MOON_KEYS, readKey, type MoonKey } from './moon-keys.ts';
import type { MoonTab } from './moon-tab.ts';

/** A command that was not done, with its reason in one line. */
export class Refused extends Error {}

export const PERSON_CAME = 'the person used this page just now, so nothing more was done: look where it stands now';
const WRONG_FOCUS = 'the focus changed, so nothing was typed or pressed: look at the page again';
const MOVED_ON = 'the page moved on while the words went in, so the rest was not written: look where they stand now';
/** A long text typed like a person ends within one call: faster letters up to here, then the rest at once. */
const TYPE_MS = 40_000;
const TYPE_END_MS = 60_000;

export interface Place { x: number; y: number }
interface Button { button?: 'left' | 'right'; buttons?: number; clickCount?: number }

/** How a key goes in: its own data from the table, or a single letter, digit or sign. */
function keyData(last: string): MoonKey {
  const code = /^[a-z]$/.test(last) ? `Key${last.toUpperCase()}` : /^\d$/.test(last) ? `Digit${last}` : '';
  return MOON_KEYS[last] ?? [last, code, code ? last.toUpperCase().charCodeAt(0) : 0, last];
}

export class MoonPointer {
  human = false;
  /** Whether the command at work has done anything in the page yet; the pointer on its way there is nothing yet. */
  sent = false;
  private readonly tab: MoonTab;
  private readonly clock: MoonClock;
  private readonly random: () => number;
  private at: Place = { x: 640, y: 400 };
  /** A button is held down. `back`: where it is let go when the command ends early; without it, where the pointer is by then. */
  private held: { seat: MoonSeat; back?: Place } | null = null;

  constructor(tab: MoonTab, random: () => number) {
    this.tab = tab;
    this.clock = tab.clock;
    this.random = random;
  }

  // ---- one input ----

  /** The person goes first: only when they are not at the tab is the next input announced as the engine's own. */
  private mine(what: 'point' | 'key', x?: number, y?: number, acts = true): MoonSeat {
    const { seat } = this.tab;
    if (!this.tab.current) throw new Refused('the tab changed: look again before continuing');
    if (this.tab.dialog) throw new Refused('a window of the page opened: look at it before continuing');
    if (seat.person?.()) throw new Refused(PERSON_CAME);
    seat.own?.(what, x, y);
    if (acts) this.sent = true;
    return seat;
  }

  private mouse(type: string, x: number, y: number, more: Button = {}): Promise<unknown> {
    const going = this.mine('point', x, y, type !== 'mouseMoved' || !!more.buttons).send('Input.dispatchMouseEvent', { type, x, y, ...more });
    this.at = { x, y };
    return going;
  }

  private write(text: string): Promise<unknown> { return this.tab.unlessHeld(this.mine('key').send('Input.insertText', { text })); }

  private async stroke(down: Record<string, unknown>, up: Record<string, unknown>): Promise<void> {
    const seat = this.mine('key');
    await this.tab.unlessHeld(seat.send('Input.dispatchKeyEvent', down));
    await this.tab.unlessHeld(seat.send('Input.dispatchKeyEvent', { type: 'keyUp', ...up }));
  }

  // ---- the pointer ----

  /** The way of a hand to a place, as its stops. */
  private way(x: number, y: number, held: boolean): (Place & { t: number })[] {
    const { x: x0, y: y0 } = this.at;
    const [dx, dy] = [x - x0, y - y0];
    const far = Math.hypot(dx, dy);
    if (!this.human) return (held ? [0.1, 0.35, 0.7, 1, 1] : [1]).map((k) => ({ x: x0 + dx * k, y: y0 + dy * k, t: 0 }));
    const ms = 160 + 130 * Math.log2(1 + far / 40);
    const bend = (this.random() - 0.5) * far * 0.22;
    const steps = Math.max(6, Math.round(ms / 12));
    const [nx, ny] = far ? [-dy / far, dx / far] : [0, 0];
    return Array.from({ length: steps }, (_, i) => {
      const t = (i + 1) / steps;
      const s = t * t * t * (t * (t * 6 - 15) + 10);
      const off = Math.sin(Math.PI * s) * bend;
      return { x: x0 + dx * s + nx * off, y: y0 + dy * s + ny * off, t: t * ms };
    });
  }

  async travel(x: number, y: number, held = false): Promise<void> {
    const stops = this.way(x, y, held);
    stops[stops.length - 1] = { ...stops.at(-1)!, x, y };
    this.tab.seat.drawn?.([{ ...this.at, t: 0 }, ...stops], held);
    const pause = this.human ? stops.at(-1)!.t / stops.length - 1 : 0;
    for (const stop of stops) {
      await this.tab.unlessHeld(this.mouse('mouseMoved', stop.x, stop.y, held ? { button: 'left', buttons: 1 } : {}));
      if (pause > 0) await this.clock.sleep(pause);
    }
  }

  /** A hand stops for a moment before it presses. */
  async rest(): Promise<void> { if (this.human) await this.clock.sleep(30 + this.random() * 50); }

  /** Presses where the pointer is. */
  async press(button: 'left' | 'right' = 'left', again?: () => Promise<void>): Promise<void> {
    const { x, y } = this.at;
    this.tab.seat.drawn?.([{ x, y, t: 0 }], true);
    const seat = this.tab.seat;
    const all: Promise<unknown>[] = [];
    let broken: { error: unknown } | null = null;
    const send = (going: Promise<unknown>): void => { going.catch((error: unknown) => { broken ??= { error }; }); all.push(going); }; // it may fail while I still wait to let go
    for (let clickCount = 1; clickCount <= (again ? 2 : 1); clickCount += 1) {
      if (clickCount === 2 && again) {
        await this.tab.unlessHeld(Promise.all(all)); // the first click may replace the button
        await again();
      }
      send(this.mouse('mousePressed', x, y, { button, buttons: button === 'left' ? 1 : 2, clickCount }));
      if (this.human) await this.clock.sleep(50 + this.random() * 40);
      send(this.release(x, y, { button, clickCount }, seat));
    }
    await this.tab.unlessHeld(Promise.race([Promise.all(all), this.clock.sleep(1500)])); // a page that works on its press for long is looked at meanwhile
    const failed = broken as { error: unknown } | null;
    if (failed) throw failed.error; // the wait may have ended first
  }

  /** What went down comes up again, also when the person is at the tab by then. */
  private release(x: number, y: number, more: Button = {}, seat = this.tab.seat): Promise<unknown> {
    seat.own?.('point', x, y);
    this.at = { x, y };
    return seat.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, ...more });
  }

  /** The button goes down here and stays down. `back`: where it is let go when the way is cut short, else where it is by then. */
  async hold(back?: Place): Promise<void> {
    const down = this.mouse('mousePressed', this.at.x, this.at.y, { button: 'left', buttons: 1, clickCount: 1 });
    this.held = { seat: this.tab.seat, back };
    this.tab.seat.own?.('drag');
    await this.tab.unlessHeld(down);
  }

  /** One finger of a drawing: down at the first place, along the others in `ms`, up. */
  async draw(points: Place[], ms: number): Promise<void> {
    const [first, ...rest] = points;
    if (!first) return;
    await this.travel(first.x, first.y);
    this.tab.seat.drawn?.(points.map(({ x, y }) => ({ x, y, t: 0 })), true);
    await this.hold();
    const start = this.clock.now();
    for (const [i, { x, y }] of rest.entries()) {
      const wait = start + (ms * (i + 1)) / rest.length - this.clock.now();
      if (wait > 4) await this.clock.sleep(wait);
      await this.tab.unlessHeld(this.mouse('mouseMoved', x, y, { button: 'left', buttons: 1 }));
    }
    if (!rest.length) await this.clock.sleep(ms);
    await this.drop();
  }

  async drop(): Promise<void> {
    const seat = this.held?.seat ?? this.tab.seat;
    this.held = null;
    const gone = this.release(this.at.x, this.at.y, {}, seat);
    seat.own?.('dropped');
    await this.tab.unlessHeld(gone);
  }

  /** After every command: a button still held is let go – a dragged thing where it came from, so that it lands nowhere else. */
  async letGo(): Promise<void> {
    const { held } = this;
    this.held = null;
    if (!held || this.tab.closed) return;
    const { seat } = held;
    const { x, y } = held.back ?? this.at;
    seat.own?.('point', x, y);
    const both = Promise.all([seat.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'left', buttons: 1 }), this.release(x, y, {}, seat)]).catch(() => {});
    seat.own?.('dropped');
    if (!this.tab.dialog) await Promise.race([both, this.clock.sleep(1500)]); // a dialog keeps them until it is answered
  }

  // ---- the keyboard ----

  /** Before each insertion, even in slow typing: the very same field, never just some writable field. */
  async type(text: string, stays: () => Promise<boolean>): Promise<string | null> {
    if (!this.human) {
      if (!(await stays())) return WRONG_FOCUS;
      await this.write(text);
      return null;
    }
    const signs = [...text];
    const began = this.clock.now();
    const pace = Math.min(1, TYPE_MS / (signs.length * 67.5));
    for (let i = 0; i < signs.length; i += 1) {
      const sign = signs[i]!;
      if (!(await stays())) return i ? MOVED_ON : WRONG_FOCUS;
      if (this.clock.now() - began > TYPE_END_MS) { await this.write(signs.slice(i).join('')); return null; }
      if (/[\0-\x1f\x7f]/.test(sign)) await this.write(sign);
      else await this.stroke({ type: 'keyDown', text: sign, key: sign }, { key: sign });
      await this.clock.sleep((35 + this.random() * 65) * pace);
    }
    return null;
  }

  async key(combo: string, stays: () => Promise<boolean>): Promise<string | null> {
    const { last, held: modifiers, wrong } = readKey(combo);
    if (wrong) return `there is no key "${wrong}"`;
    const [key, code, windowsVirtualKeyCode, sign] = keyData(last);
    const text = modifiers & 6 ? undefined : sign; // with ctrl or cmd it writes nothing
    const one = { key, code, windowsVirtualKeyCode, modifiers, ...(modifiers === 2 && last === 'a' ? { commands: ['selectAll'] } : {}) };
    if (!(await stays())) return WRONG_FOCUS;
    await this.stroke({ type: text ? 'keyDown' : 'rawKeyDown', ...one, ...(text ? { text } : {}) }, one);
    return null;
  }
}
