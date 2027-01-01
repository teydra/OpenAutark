// Moonwalk on a phone: answers the calls of the job loop (shared/model/moon-call.ts) with steps of the Autark app, so the
// page class and the loop of the browser work a phone as they are.
// Owns: which step a command becomes, what the phone's answer means, and the reading a step brings back for the next look.
// Never: touches by itself. The app finds the thing again right before the touch (MoonScreen.java) and says no when the
// screen moved on. Never: judges a press (the worker does), knows whose phone it is (moon-tool.ts).
import type { MoonAnswer, MoonCall, MoonHidden, MoonPicture, MoonStep, MoonStroke, MoonView } from '../../shared/model/moon-call.ts';
import { fit } from '../../shared/model/moon-draw.ts';
import { colours } from './fuller.ts';
import { freeArea, places, unit } from './moon-places.ts';
import { readKey } from '../../shared/model/moon-keys.ts';
import { CHANGED, MoonLooks, whyNot } from '../../shared/model/moon-look.ts';
import { MoonVeil } from '../../shared/model/moon-veil.ts';
import { APP } from '../browser/moon-page.ts';
import { safeNode } from './app-driver.ts';
import { BREAKS, held, said } from './moon-words.ts';
import { sameThings, type Seen } from './moon-same.ts';
import { readScreen } from './moon-screen.ts';
import { barOn, Pages, takesLogin } from './moon-site.ts';
import { coverAt, listOf, middleOf, pointOf, type MoonNode, type MoonScreen } from './moon-touch.ts';

/** One step `moon` for the app. `seen` and `row` name a reading the app still holds, so the thing itself never travels back. */
export interface MoonPhoneStep {
  /** Wait until the screen stands still before it is read, also for the window of an app that is just starting. After an act the
   *  phone does so by itself. */
  still?: true;
  seen?: number;
  act?: 'open' | 'tap' | 'hold' | 'drag' | 'text' | 'enter' | 'scroll' | 'back' | 'double' | 'key';
  row?: number;
  x?: number;
  y?: number;
  toRow?: number;
  toX?: number;
  toY?: number;
  text?: string;
  /** text: in place of what stands there, behind it, or in place of the words `old`. */
  mode?: 'set' | 'add' | 'change';
  /** text: the password of a saved login. Only with it a password field is written in, and what it holds is never told back. */
  secret?: true;
  /** text, from a saved login: the row of the browser's address field. It has to say what it said at the look, or nothing goes in. */
  bar?: number;
  old?: string;
  /** scroll: towards the beginning. */
  up?: boolean;
  /** key: the keys as the worker names them ("ctrl+s"). Only a PC has it, and `double`. */
  keys?: string;
  /** open: the app, by the name under its icon. Its first still screen comes in the same answer. */
  app?: string;
}

export interface MoonPhoneSide {
  /** One step on the phone. It rejects when the link breaks or the job ends. */
  step(step: MoonPhoneStep): Promise<unknown>;
  /** Why nothing is touched in this app; undefined: it may be worked. */
  closed?(pkg: string): string | undefined;
  /** Android's home button. Without it nothing here goes to the home screen. */
  home?(): Promise<unknown>;
  /** The program of a PC, read as a screen (computer/moon-side.ts): it takes every key and a double press. */
  pc?: true;
  /** Fingers on the screen itself, in its own pixels; a sentence when it touched nothing. Without it: no free touch here. */
  gesture?(strokes: MoonStroke[], screen: MoonScreen): Promise<string | void>;
  /** The screen as a picture, `unit` wide (moon-places.ts). */
  picture?(): Promise<MoonPicture>;
}

const NO_MORE = 'there is nothing more to scroll';
const SECRET = 'a secret field: only a saved login goes in there, with p. Without one stop with x and say so';
/** In a field of one line a break is Enter, and nobody weighed that. */
const ONE_LINE = 'takes one line: write it without a line break';
const NOT_HERE = 'this can\'t be done here: take another way or stop with x';
const WHY_LENGTH = 300;
/** So much of a PC's document stays with the reading: a piece of it is only changed when it is known to stand there once. */
const LONG_TEXT = 4000;
const HIDDEN = '••••••••';
/** The app's name for the keyboard among what lies over the app. */
export const KEYBOARD = 'keyboard';
/** What a phone's password fields hold never leaves it, so there is nothing to learn; what a login put in is under the veil. */
const NOTHING: MoonHidden = { learn: () => {}, typed: () => {}, known: () => [], redact: (text) => text };

interface Reply { done: boolean; why: string; over: string; changed: boolean; screen: MoonScreen | null }

const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {});
const whole = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0);
const words = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

/** A model names the words of a field as it was shown them, with other marks and line ends: these are the ones that really stand there. */
function really(text: string, old: string): string {
  if (!old || text.includes(old)) return old;
  const [all, part] = [held(text), held(old.replaceAll('\\n', '\n'))];
  const at = all.indexOf(part);
  return at < 0 || all.includes(part, at + 1) ? old : text.slice(at, at + part.length);
}

function nodeOf(value: unknown, index: number): MoonNode {
  const raw = object(value);
  const on = (['edit', 'lines', 'long', 'filled', 'heading', 'down', 'up', 'login', 'apart'] as const).filter((key) => raw[key] === true);
  const hint = words(raw.hint, 300);
  const long = raw.long === true && raw.edit === true ? words(raw.text, LONG_TEXT) : '';
  return { ...safeNode(value, index), ...(long ? { text: long } : {}), ...(hint ? { hint } : {}), ...(typeof raw.doc === 'number' ? { doc: raw.doc } : {}), ...(typeof raw.rid === 'string' ? { rid: raw.rid } : {}), ...Object.fromEntries(on.map((key) => [key, true])) };
}

/** The screen in an answer of the app, or null when it could not read one. */
export function screenOf(value: unknown): MoonScreen | null {
  const raw = object(value);
  if (!Array.isArray(raw.nodes) || !whole(raw.width) || !whole(raw.height)) return null;
  const covers = (Array.isArray(raw.covers) ? raw.covers : []).slice(0, 100).flatMap((cover) => {
    const { bounds, name, from } = object(cover);
    return Array.isArray(bounds) && bounds.length === 4
      ? [{ bounds: bounds.map(whole) as [number, number, number, number], name: said(words(name, 80)), ...(typeof from === 'number' ? { from: whole(from) } : {}) }] : [];
  });
  return {
    id: whole(raw.id), nodes: raw.nodes.slice(0, 3000).map(nodeOf), pkg: words(raw.pkg, 200), title: words(raw.title, 300), ...(typeof raw.site === 'string' ? { site: words(raw.site, 300) } : {}), window: whole(raw.window),
    width: whole(raw.width), height: whole(raw.height), covers, ...(raw.front === true ? { front: true } : {}), ...(raw.locked === true ? { locked: true } : {}),
  };
}

export class MoonPhone {
  private readonly side: MoonPhoneSide;
  private readonly veil = new MoonVeil([said, held]);
  private readonly looks = new MoonLooks(this.veil);
  private readonly pages = new Pages();
  /** The reading the numbers stand for. */
  private now: Seen | null = null;
  /** The newest reading of the app. After a step it is not looked at yet. */
  private last: { screen: MoonScreen; changed: boolean; looked: boolean } | null = null;
  /** The row pressed last, in the reading the numbers stand for. */
  private pressed: number | undefined;
  /** The window without fields that took the words of the step just before. */
  private typed: number | undefined;
  constructor(side: MoonPhoneSide) { this.side = side; }

  /** The one function the page class asks. */
  readonly run = async (call: MoonCall): Promise<MoonAnswer> => {
    switch (call.op) {
      case 'begin': case 'end': return {};
      case 'look': return { view: this.view(await this.look()) };
      case 'settle': return this.settle();
      case 'do': {
        const why = await this.act(call.step, call.seen);
        return why ? { why } : {};
      }
      case 'aim': return { target: null };
      case 'go': return { why: 'a phone opens apps, not addresses' };
      case 'find': return { found: null };
      case 'place': {
        const bounds = this.node(call.n)?.bounds;
        if (!bounds || !this.now) return {};
        const k = unit(this.now.screen, this.side.pc);
        return { place: { x: Math.round((bounds[0] + bounds[2]) / 2 * k), y: Math.round((bounds[1] + bounds[3]) / 2 * k) } };
      }
      case 'picture': {
        const got = await this.picture();
        return typeof got === 'string' ? { why: got } : { picture: got };
      }
      case 'full': return { lines: await this.full() };
      default: throw new Error('unknown Moonwalk call');
    }
  };

  /** Opens the app a job begins in. It rejects with the phone's own reason. */
  async start(app: string): Promise<void> {
    if (!(await this.send({ act: 'open', app })).done) throw new Error(this.side.pc ? 'The program did not open.' : 'The phone did not open the app.');
  }

  /** The screen as the last step left it, for whoever goes on from here. Null when nobody may read it or a step broke off after it. */
  get left(): MoonScreen | null {
    const screen = this.last?.screen;
    if (!screen || screen.locked || this.side.closed?.(screen.pkg)) return null;
    const { secrets } = screen === this.now?.screen ? this.now.read : readScreen(screen);
    // "Show password" makes an ordinary field of it: what a login put in stays hidden there too.
    const shown = (node: MoonNode): MoonNode => ({ ...node, ...(node.text ? { text: this.veil.safe(node.text) } : {}), ...(node.desc ? { desc: this.veil.safe(node.desc) } : {}) });
    return { ...screen, nodes: screen.nodes.map((node, row) => (secrets.has(row) && node.text ? { ...node, text: HIDDEN } : shown(node))) };
  }

  // ---- reading ----

  /** The screen an app opened with came along with the opening, so a job's first look costs no second way to the phone. */
  private async look(): Promise<MoonScreen | null> {
    if (!this.now && this.last) return this.last.screen;
    return (await this.send(this.now ? {} : { still: true })).screen; // the first one: the app may be just opening
  }

  /** A step brings the still screen after it along, so the wait for it costs no second way to the phone. */
  private async settle(): Promise<MoonAnswer> {
    if (this.last && !this.last.looked) return { changed: this.last.changed, view: this.view(this.last.screen) };
    const { screen, changed } = await this.send({ still: true });
    return { changed, view: this.view(screen) };
  }

  private view(screen: MoonScreen | null): MoonView {
    if (!screen) throw new Error(this.side.pc ? 'The program did not show its window.' : 'The phone did not show its screen.');
    // A place no job works in is not read either: what a payment sheet or a question of Android says stays on the phone.
    const closed = this.side.closed?.(screen.pkg);
    const read = readScreen(closed ? { ...screen, nodes: [], title: '' } : screen);
    if (closed) read.read.lines = [[closed]];
    else if (this.side.gesture) {
      const k = unit(screen, this.side.pc);
      read.read.screen = { w: Math.round(screen.width * k), h: Math.round(screen.height * k) };
      const free = freeArea(screen, k);
      if (free) read.read.lines.push([`(empty area ${free}: m draws there)`]);
    }
    const same = this.now && this.pressed !== undefined && !closed ? sameThings(this.now, this.pressed, { screen, read }) : null;
    this.pressed = same?.pressed;
    this.now = { screen, read };
    if (this.last) this.last.looked = true;
    return { ...this.looks.view(read.read, null, NOTHING, { pending: false, kept: same?.kept }), site: this.siteOf(screen) };
  }

  /** Where a saved login would go on this screen; '' where that can't be told for sure, or where no job works. */
  private siteOf(screen: MoonScreen): string {
    if (screen.locked || this.side.closed?.(screen.pkg)) return '';
    return this.side.pc ? screen.site ?? '' : this.pages.site(screen);
  }

  private async send(step: MoonPhoneStep): Promise<Reply> {
    this.last = null; // whatever comes of it, the reading before is over
    const raw = object(await this.side.step(step));
    const reply = { done: raw.done === true, why: words(raw.why, 40), over: said(words(raw.over, 80)), changed: raw.changed === true || raw.why === 'gone' || raw.why === 'changed', screen: screenOf(raw.screen) };
    if (step.act && !reply.done && !reply.why) throw new Error(`The ${this.side.pc ? 'PC' : 'phone'} gave no readable answer; the step may have taken effect.`);
    if (reply.screen && !this.side.pc) this.pages.seen(reply.screen);
    if (reply.screen) this.last = { screen: reply.screen, changed: reply.changed, looked: false };
    return reply;
  }

  // ---- acting ----

  private row(n: number | undefined): number { return (n !== undefined && this.now?.read.rows[this.looks.thing(n)?.i ?? -1]) || 0; }
  private node(n: number | undefined): MoonNode | undefined { return n !== undefined && this.looks.thing(n) ? this.now?.screen.nodes[this.row(n)] : undefined; }

  private async act(step: MoonStep, seen: number): Promise<string | null> {
    const { now } = this;
    if (seen !== this.looks.id || !now) return CHANGED;
    if (step.do === 'address') return this.open(step.whole ?? '');
    const screen = this.last?.screen ?? now.screen;
    if (screen.locked) return this.locked;
    const closed = this.side.closed?.(screen.pkg);
    if (closed) return closed;
    if (step.do === 'home') {
      if (!this.side.home) return NOT_HERE;
      await this.side.home();
      this.last = null; // the key brings no screen along
      this.typed = undefined;
      return null;
    }
    // Fingers go where the model says, whatever stands there by now: no new look between the lines of one drawing.
    if (step.do === 'touch') return this.draw(step.strokes ?? [], screen);
    const n = step.n;
    // Keys and written words go where the cursor is; everything with a number needs the reading the number is from.
    const free = step.do === 'write' || step.do === 'key';
    if (!free && screen !== now.screen) return CHANGED;
    if (n !== undefined && !this.looks.thing(n)) return `${n} is not on this page`;
    const ask = free ? this.keys(step, screen, now) : this.touch(step, now);
    if (typeof ask === 'string') return ask;
    this.typed = undefined;
    this.pressed = ask.act === 'tap' || ask.act === 'double' || ask.act === 'hold' ? ask.row : undefined;
    const reply = await this.send({ ...ask, seen: screen.id });
    if (reply.done && ask.act === 'text' && ask.row === undefined) this.typed = screen.window;
    if (!reply.done) {
      const why = this.whyNot(reply, n);
      return ask.secret && reply.why === 'text' && !this.side.pc ? `${why}, perhaps the Autark app on this phone is too old to fill a login` : why;
    }
    return ask.act === 'scroll' && reply.screen && !reply.changed ? NO_MORE : null;
  }

  private async draw(strokes: MoonStroke[], screen: MoonScreen): Promise<string | null> {
    if (!this.side.gesture) return NOT_HERE;
    const k = unit(screen, this.side.pc);
    const fitted = fit(strokes, Math.round(screen.width * k), Math.round(screen.height * k));
    if (typeof fitted === 'string') return fitted;
    this.last = null; // the fingers bring no screen along
    this.typed = undefined;
    const real = (value: number, size: number): number => Math.min(size - 1, Math.round(value / k));
    return await this.side.gesture(fitted.map((stroke) => ({ ...stroke, points: stroke.points.map(({ x, y }) => ({ x: real(x, screen.width), y: real(y, screen.height) })) })), screen) ?? null;
  }

  /** e: everything with its place; a picture, where there is one, gives the areas without words their rough colour. */
  private async full(): Promise<string[]> {
    const now = this.now;
    if (!now) return [];
    const got = await this.picture().catch(() => '');
    const colour = typeof got === 'string' ? undefined : colours({ data: Buffer.from(got.data, 'base64'), scale: now.screen.width / got.width });
    return places(now.screen, now.read, this.looks.all(), unit(now.screen, this.side.pc), colour);
  }

  private async picture(): Promise<MoonPicture | string> {
    if (!this.side.picture) return `${this.side.pc ? 'a program' : 'this phone'} gives no picture: e names what is there`;
    const screen = this.last?.screen ?? this.now?.screen;
    if (screen?.locked) return this.locked;
    // A place no job works in is not pictured either.
    return (screen && this.side.closed?.(screen.pkg)) || this.side.picture();
  }

  private async open(address: string): Promise<string | null> {
    const app = address.startsWith(APP) ? address.slice(APP.length).trim() : '';
    if (!app) return this.side.pc ? 'programs open by their name: u "Program name"' : 'a phone opens apps by their name: u "App name"';
    try {
      await this.start(app);
      return null;
    } catch (error) {
      const why = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ');
      // The phone's sentence is written for an agent with other tools: a job gets the way it can go itself.
      if (/has no readable window/.test(why)) return 'nothing readable is in front: look again';
      if (!/did not come to the front/.test(why)) return why.slice(0, WHY_LENGTH);
      const empty = /no readable app is in front/.test(why) ? ', nothing readable is in front' : '';
      return `"${app}" did not come to the front${empty}: ${this.side.home ? 'h, then press its icon' : 'look again'}`;
    }
  }

  private get locked(): string { return `the ${this.side.pc ? 'PC' : 'phone'} is locked, only the person can open it: stop with x`; }

  /** What goes to the cursor or to the screen as a whole. */
  private keys(step: MoonStep, screen: MoonScreen, now: Seen): MoonPhoneStep | string {
    const row = screen.nodes.findIndex((node) => node.focused && node.edit);
    if (step.do === 'write') {
      const text = step.text ?? '';
      // A calculator has no field at all: its window itself takes what is typed. Where fields stand, the words belong into one.
      if (row < 0 && this.side.pc && !BREAKS.test(text) && !screen.nodes.some((node) => node.edit)) return { act: 'text', mode: 'add', text };
      if (row < 0) return 'no field is chosen: write with t and its number';
      if ((screen === now.screen ? now.read : readScreen(screen)).secrets.has(row)) return `the cursor stands in ${SECRET}`;
      return BREAKS.test(text) && !screen.nodes[row]?.lines ? `the field with the cursor ${ONE_LINE}` : { act: 'text', row, mode: 'add', text };
    }
    const { last: key, held } = readKey(step.keys ?? '');
    if (key === 'enter') {
      // It goes where the cursor is: an app can move it by itself, so a field named for it has to hold it.
      // Without a field it would press whatever button is chosen, so it only ends what was just typed into the window itself.
      if (row < 0) return this.typed !== undefined && this.typed === screen.window ? { act: 'key', keys: 'enter' } : 'no field is chosen: press the thing itself';
      if (step.n !== undefined && screen === now.screen && this.row(step.n) !== row) return CHANGED;
    }
    if (this.side.pc && (held || !/^(?:enter|pageup|pagedown)$/.test(key))) {
      return { act: 'key', keys: step.keys ?? '', ...(row < 0 ? {} : { row }) };
    }
    if (held) return `a phone has no key ${step.keys ?? ''}`;
    if (key === 'enter') return { act: 'enter', row };
    if (key === 'pageup' || key === 'pagedown') return this.scroll(screen, null, key === 'pageup');
    if (key === 'esc') return screen.front || screen.covers?.some((cover) => cover.name === KEYBOARD) ? { act: 'back' } : 'nothing lies in front that could be closed; b goes back';
    return `a phone has no key ${step.keys ?? ''}`;
  }

  private scroll(screen: MoonScreen, row: number | null, up: boolean): MoonPhoneStep | string {
    const list = listOf(screen, row, up);
    return list < 0 ? NO_MORE : { act: 'scroll', row: list, up };
  }

  private touch(step: MoonStep, { screen, read }: Seen): MoonPhoneStep | string {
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
      case 'double': {
        const at = pointOf(screen, row);
        if (!this.side.pc) return NOT_HERE;
        return at ? { act: 'double', row, ...at } : this.covered(screen, row, n);
      }
      case 'type': case 'add': case 'change': {
        if (!node?.edit) return `${n} "${name}" is no field to write in`;
        if (read.secrets.has(row)) return `${n} "${name}" is ${SECRET}`;
        const text = step.text ?? '';
        if (BREAKS.test(text) && !node.lines) return `${n} "${name}" ${ONE_LINE}`;
        const mode = step.do === 'type' ? 'set' : step.do;
        return { act: 'text', row, mode, text, ...(mode === 'change' ? { old: really(node.text ?? '', step.old ?? '') } : {}) };
      }
      case 'secret': return this.login(step, { screen, read }, row, n);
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
      default: return NOT_HERE;
    }
  }

  /** A value of a saved login: only on the place it was given out for, a password only into a real password field, a user name never into one. */
  private login({ host, open, text = '' }: MoonStep, { screen, read }: Seen, row: number, n: number): MoonPhoneStep | string {
    const node = screen.nodes[row];
    const it = `${n} "${this.looks.thing(n)?.name ?? ''}"`;
    if (!node?.edit) return `${it} is no field to write in`;
    if (!host || host !== this.siteOf(screen)) return CHANGED;
    if (!(this.side.pc ? node.login : takesLogin(screen, row))) return `${it} takes no saved login, it can't be told whose field it is: stop with x and say so`;
    if (open && read.secrets.has(row)) return `${it} is a secret field, no user name goes in there`;
    if (!open && !node.password) return `${it} is no password field, everybody could read it there`;
    if (!text || BREAKS.test(text)) return 'this saved login can\'t be typed into a field: stop with x and say so';
    if (!open) this.veil.conceal(text);
    const bar = this.side.pc ? -1 : barOn(screen);
    return { act: 'text', row, mode: 'set', text, ...(open ? {} : { secret: true as const }), ...(bar < 0 ? {} : { bar }) };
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
      case 'person': if (this.side.pc) return 'the person is using the mouse or the keyboard: look where it stands now, or stop with x';
        return 'Android broke the touch off, perhaps because the person touched the phone too: it may have had an effect, so look where it stands now';
      case 'agent': return 'another agent has the mouse and the keyboard: look again, or stop with x';
      case 'forbidden': return NOT_HERE;
      case 'locked': return this.locked;
      case 'changed': return CHANGED;
      default: return 'the step was refused without a reason known here: look where it stands now'; // never CHANGED: a sign-in repeats after that one
    }
  }
}
