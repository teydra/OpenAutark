// Moonwalk: the hands. One command on the things of the last look is done in the page, or refused in one line that says why.
// Owns: what each command means on a page – where it goes, what is checked right before it, and that a thing which is gone,
// covered or different by now is left alone. Never: decides whether a command is allowed (runtime/moonwalk/guard.ts before
// the call, runtime/browser/commit-gate.ts for what sends or pays), or lets a value it types come back as text.

import { DESCRIBE_TARGET, sameTarget, type ExpectedTarget, type TargetRead } from './commit-target.ts';
import { MoonBusy, type MoonStep, type MoonThing } from './moon-call.ts';
import { deep, quote, whyNot, type PageDialog, type Refusal } from './moon-look.ts';
import { TIME_OVER, type MoonPermit } from './moon-permit.ts';
import { Refused, type MoonPointer, type Place } from './moon-pointer.ts';
import { Halted, type MoonTab } from './moon-tab.ts';

/** How long a command waits for the person to be done with the tab. */
const PERSON_MS = 30_000;
/** How long a page may take to open its file window. */
const CHOOSER_MS = 600;
const USED = 'the person used this page just now, so nothing was done: look where it stands now';
const OPENED = 'a window of the page opened just now, so nothing was done: look at it';
const CLOSED = 'the window of the page is closed by now, so nothing was done: look where it stands';
const SWITCHED = 'another tab came to the front just now, so nothing was done: look at it';
const UNSEEN = 'its tab or the job ended while it was pressed';
const ONLY_ENTER = 'a field of one line takes no line break, so nothing was written: press enter as a key if that is meant';

/** Where a thing lies in the tab: the point to press, and its box. */
interface Spot extends Place { left: number; top: number; w: number; h: number }
/** The cursor stands in a field. `had`: something is marked, `live`: it searches while one types, `set`: it takes its value whole. */
interface Ready extends Refusal { had?: number; live?: boolean; set?: boolean }

/** What an element with this tag gets. A field of one line gets one line: a break typed into it is Enter, which is a step of its own. */
function lineFor(tag: string | undefined, text: string): string {
  return tag === 'INPUT' ? text.replace(/[\n\v\f\r\u2028\u2029]+$/, '').replace(/[\n\v\f\r\u2028\u2029]+/g, ' ') : text;
}

export class MoonHands {
  private readonly tab: MoonTab;
  private readonly pointer: MoonPointer;
  /** What goes into the field of a dialog when it is answered with OK. */
  private reply: { dialog: PageDialog; text: string } | undefined;
  /** When the time of the job is over; the one allowed press does not go after it. */
  private until = Infinity;

  constructor(tab: MoonTab, pointer: MoonPointer) {
    this.tab = tab;
    this.pointer = pointer;
  }

  /** One command. null: it was done; else one line that says why not. `seen`: the look its numbers come from. */
  async do(step: MoonStep, seen: number, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    this.until = step.within === undefined ? Infinity : tab.lookedAt + step.within;
    pointer.sent = false;
    try {
      return await this.go(step, seen, expect);
    } catch (error) {
      // Nothing of the one allowed press reached the page yet, so it is certain that it did not go: a reason, no error.
      if (step.permit && !pointer.sent && !(error instanceof MoonBusy)) return error instanceof Error ? error.message : String(error);
      throw error;
    }
  }

  private async go(step: MoonStep, seen: number, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    if (tab.moving) await tab.moving;
    if (await this.yields()) return USED;
    if (!tab.current) return SWITCHED;
    if (!tab.dialog) await tab.catchFiles(true);
    tab.chooser = null;
    try {
      if (seen !== tab.looks.id) throw new Refused('the page changed: look again before continuing');
      if (tab.dialog || tab.looks.ask) return step.permit ? OPENED : await this.answer(step);
      this.reply = undefined;
      return await this.work(step, expect);
    } catch (error) {
      if (error instanceof Refused) return error.message;
      const halted = error instanceof Halted;
      // Of the one allowed press only a window it opened shows that it arrived. Any other end under it leaves that open.
      if (step.permit && pointer.sent && !(halted && tab.dialog)) throw halted || tab.closed ? new Error(UNSEEN) : error;
      if (halted) return pointer.sent ? null : tab.dialog ? OPENED : SWITCHED; // what it did is on the page, the next look shows what came of it
      if (pointer.sent && (tab.moving || tab.closed)) return null; // it closed the very tab it was done in
      throw error;
    } finally {
      await pointer.letGo().catch(() => {});
    }
  }

  /** What a step would press or type into: thing n, or whatever has the focus. */
  async aim(n: number | undefined, seen: number): Promise<TargetRead | null> {
    const { tab } = this;
    if (!tab.current || tab.dialog || tab.looks.ask || seen !== tab.looks.id) return null;
    if (n === undefined) return await tab.call<boolean>('holds', null) ? this.read('__moon.hand()') : null;
    const thing = tab.looks.thing(n);
    return thing ? this.read(`__moon.el(${thing.i})`) : null;
  }

  async size(n: number): Promise<{ w: number; h: number }> {
    const thing = this.tab.looks.thing(n);
    const spot = thing ? await this.tab.call<Partial<Spot>>('spot', thing.i) : {};
    return spot.w && spot.h ? { w: spot.w, h: spot.h } : { w: 100, h: 100 };
  }

  // ---- before a command ----

  /** The person goes first. Whether they were at the tab: what is known of the page is old then. */
  private async yields(): Promise<boolean> {
    const { tab } = this;
    if (!tab.seat.person?.()) return false;
    const until = tab.clock.now() + PERSON_MS;
    while (tab.seat.person?.()) {
      if (tab.clock.now() >= until) throw new MoonBusy();
      await tab.clock.sleep(100);
    }
    return true;
  }

  private thing(n: number | undefined): MoonThing {
    const thing = n === undefined ? undefined : this.tab.looks.thing(n);
    if (!thing) throw new Refused(`${n} is not on this page`);
    return thing;
  }

  /** Where thing n can be pressed now. */
  private async at(n: number | undefined, point?: Place): Promise<Spot> {
    const thing = this.thing(n);
    const spot = await this.tab.call<Spot & Refusal>('spot', thing.i, ...(point ? [point] : []));
    const why = whyNot(spot, thing.n, thing.what);
    if (why) throw new Refused(why);
    return spot;
  }

  private async read(element: string): Promise<TargetRead | null> {
    const { tab } = this;
    const read = await tab.evaluate<TargetRead | null>(`(${DESCRIBE_TARGET})(${element}, false)`);
    return deep(read, (text) => tab.looks.clean(text, tab.seat.hidden)) as TargetRead | null;
  }

  /** The job checked a particular page, even when the app did not need to ask the person. */
  private async agree(element: string, expect: ExpectedTarget | undefined): Promise<void> {
    if (!await this.tab.call<boolean>('unchanged')) throw new Refused('the page changed: look again before continuing');
    if (!expect) return;
    const read = await this.read(element);
    if (sameTarget(expect, read)) return;
    const told = (it: { role?: string; name?: string } | null): string => (it ? quote(`${it.role ?? ''} ${it.name ?? ''}`) : 'nothing');
    throw new Refused(`this is not what was agreed to any more (it was ${told(expect)}, it is ${told(read)}), so nothing was done: look at it again`);
  }

  /** Brings the pointer over thing n. What was agreed to is checked again with the pointer already there, since a page may show something else the moment it comes. */
  private async reach(n: number | undefined, expect?: ExpectedTarget): Promise<Spot> {
    const { pointer } = this;
    const thing = this.thing(n);
    let spot = await this.at(n);
    for (let round = 0; ; round += 1) {
      await pointer.travel(spot.x, spot.y);
      await pointer.rest();
      await this.agree(`__moon.el(${thing.i})`, expect);
      const now = await this.at(n);
      if (now.x === spot.x && now.y === spot.y) return now; // even one pixel away may hit the button beside it
      if (round === 2) throw new Refused(`${thing.n} ${quote(thing.what)} does not stand still, so nothing was pressed`);
      spot = now;
    }
  }

  /** The one final press an agent allowed. The page proves it before the press and again while it arrives (moon-proof.ts); when nobody can tell whether it arrived, this throws. */
  private async once(i: number, permit: MoonPermit): Promise<null> {
    const { tab, pointer } = this;
    const why = await tab.call<string | null>('permits', i, permit);
    if (why) throw new Refused(why);
    const { seat } = tab;
    try {
      if (tab.clock.now() >= this.until) throw new Refused(TIME_OVER); // a person at the mouse or a slow page may have used it up
      await pointer.press('left');
    } catch (error) {
      if (error instanceof Refused) await tab.call('landed').catch(() => {});
      throw error;
    }
    const end = tab.dialog ? null : await tab.call<{ none: boolean; why: string } | null>('landed');
    if (end) throw end.none ? new Refused(end.why) : new Error(end.why);
    if (!tab.dialog && !tab.has(seat)) throw new Halted(); // the tab behind it answered, and that one knows nothing of the press
    return null;
  }

  // ---- the commands ----

  private async answer(step: MoonStep): Promise<string | null> {
    const { tab, pointer } = this;
    const { dialog } = tab;
    if (!dialog) return CLOSED;
    if (tab.seenDialog !== dialog) return OPENED;
    if (step.do === 'type') {
      if (dialog.type !== 'prompt' || this.thing(step.n).i !== 2) return 'only the answer field of a question takes text';
      this.reply = { dialog, text: step.text ?? '' };
      return null;
    }
    if (step.do !== 'press') return 'the window asks first: press OK or Cancel';
    const { i } = this.thing(step.n);
    if (i === 2) return null; // its field has the cursor already
    const reply = i === 0 && this.reply?.dialog === dialog ? this.reply.text : undefined;
    this.reply = undefined;
    tab.answered();
    pointer.sent = true;
    const gone = await tab.seat.send('Page.handleJavaScriptDialog', { accept: i === 0, ...(reply !== undefined ? { promptText: reply } : {}) })
      .then(() => null, (error: unknown) => { if (/no dialog/i.test(String(error))) return CLOSED; throw error; }); // the person answered it
    if (tab.dialog === dialog) tab.dialog = null; // the next one may be open already
    return gone;
  }

  private async work(step: MoonStep, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    const { n, text = '' } = step;
    await tab.mark(/^(path|hover|scroll|write)$/.test(step.do) ? 60 : 260);
    if (!tab.current) return SWITCHED;
    if (tab.seat.person?.()) return USED; // they came while the page was asked
    switch (step.do) {
      case 'press': case 'double': case 'right': {
        const { x, y } = await this.reach(n, expect);
        if (step.permit) return this.once(this.thing(n).i, step.permit);
        const again = async (): Promise<void> => {
          await this.agree(`__moon.el(${this.thing(n).i})`, expect);
          await this.at(n, { x, y });
        };
        await pointer.press(step.do === 'right' ? 'right' : 'left', step.do === 'double' ? again : undefined);
        return null;
      }
      case 'hover': { const spot = await this.at(n); await pointer.travel(spot.x, spot.y); return null; }
      case 'type': case 'add': case 'change': case 'secret': return this.fill(step, expect);
      case 'write': case 'key': {
        await this.agree('__moon.hand()', expect);
        const expected = n === undefined ? undefined : this.thing(n).i;
        const focused = () => expected === undefined ? tab.call<boolean>('holds', null) : tab.call<boolean>('holds', null, null, expected);
        if (step.do === 'key') return pointer.key(step.keys ?? '', focused);
        const line = lineFor((await tab.call<{ tag?: string }>('kind', null)).tag, text);
        return text && !line ? ONLY_ENTER : pointer.type(line, focused);
      }
      case 'scroll': {
        const i = n === undefined ? null : this.thing(n).i;
        pointer.sent = true;
        return (await tab.call<{ moved: boolean }>('scroll', i, step.up ? -1 : 1)).moved ? null : 'there is nothing more to scroll';
      }
      case 'drag': return this.drag(step, expect);
      case 'path': return this.path(step, expect);
      case 'upload': return this.upload(step, expect);
      case 'back':
        pointer.sent = true;
        await tab.unlessHeld(tab.seat.send('Runtime.evaluate', { expression: 'history.back()' }));
        return null;
      case 'address': {
        if (!step.whole) return `"${text}" is no web address`;
        const why = await tab.open(step.whole);
        return why ? `${text || step.whole} does not open (${why})` : null;
      }
      default: return `unknown command ${String(step.do)}`;
    }
  }

  /** Text goes into field n: as its new text, at its end, in place of some words, or as a value nobody may read. */
  private async fill(step: MoonStep, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    const { n, i, kind, what } = this.thing(step.n);
    const element = `__moon.el(${i})`;
    const why = (answer: Refusal): string | null => whyNot(answer, n, what);
    const hidden = step.do === 'secret';
    const field = await tab.call<Refusal & { tag: string; type: string }>('kind', i);
    if (field.gone || field.changed) return why(field);
    if (hidden && (!step.host || await tab.evaluate<string>('location.hostname') !== step.host)) return `${n} is not on ${step.host ?? 'its site'} any more, nothing was written`;
    if (hidden && !step.open && field.type !== 'password') return `${n} "${what}" is no password field, everybody could read it there`;
    const given = step.text ?? '';
    const text = lineFor(field.tag, given);
    if (given && !text) return ONLY_ENTER;
    if (hidden && !given.startsWith(text)) return `${n} "${what}" takes one line and this value has several, so nothing was written`;
    if (kind !== 'field' && kind !== 'choice') {
      const it = hidden ? undefined : [...tab.looks.all()].find((other) => other.kind === kind && other.what.toLowerCase() === text.toLowerCase());
      return `${n} "${what}" takes no text, it is pressed${it ? `; press ${it.n} for "${it.what}"` : ''}`;
    }
    await this.agree(element, expect);
    if (hidden) {
      tab.seat.hidden.typed(text);
      if (!step.open) tab.veil.conceal(text);
    }
    const choose = async (): Promise<string | null> => { pointer.sent = true; return why(await tab.call<Refusal>('set', i, text)); };
    if (field.tag === 'SELECT') return choose();
    if (pointer.human) { await this.reach(step.n, expect); await pointer.press(); }
    const ready = step.do === 'change' ? await tab.call<Ready>('mark', i, step.old ?? '') : await tab.call<Ready>('cursor', i, step.do !== 'add');
    const off = why(ready);
    if (off) return off;
    if (ready.set) return choose();
    const stays = () => tab.call<boolean>('holds', i, hidden && !step.open ? step.host : null);
    if (text || ready.had) {
      const cut = text ? await pointer.type(text, stays) : await pointer.key('delete', stays);
      if (cut) return cut;
    }
    await tab.mark(ready.live ? 600 : step.enter ? 260 : 50);
    if (!step.enter) return null;
    if (await tab.call<boolean>('holds', i) === false) return `the page moved on from ${n} "${what}" while the words went in, so Enter was not pressed: look where they stand now`;
    await this.agree(element, expect);
    return pointer.key('enter', stays);
  }

  /** Thing n is put on another thing, or before or after it. */
  private async drag(step: MoonStep, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    await this.at(step.to);
    const from = await this.at(step.n);
    let to = await this.at(step.to);
    const still = await this.at(step.n);
    if (Math.abs(still.y - from.y) > 1) to = await this.at(step.to); // bringing one into view moved the other
    const y = step.side === 'before' ? to.top + to.h * 0.15 : step.side === 'after' ? to.top + to.h * 0.85 : to.y;
    const { x: x0, y: y0 } = await this.at(step.n);
    await pointer.travel(x0, y0);
    await this.agree(`__moon.el(${this.thing(step.n).i})`, expect);
    await this.at(step.n, { x: x0, y: y0 });
    await pointer.hold({ x: x0, y: y0 });
    await pointer.travel(to.x, y, true);
    await tab.clock.sleep(pointer.human ? 120 : 30);
    await this.at(step.to, { x: to.x, y });
    await pointer.drop();
    return null;
  }

  /** A way with the button held, in per cent of the thing's box: a line, a circle, a signature. */
  private async path(step: MoonStep, expect?: ExpectedTarget): Promise<string | null> {
    const { pointer } = this;
    const box = await this.at(step.n);
    const [first, ...rest] = (step.points ?? []).map(([px, py]) => ({ x: box.left + (box.w * px) / 100, y: box.top + (box.h * py) / 100 }));
    if (!first) return 'a way needs its points';
    await pointer.travel(first.x, first.y);
    await this.agree(`__moon.el(${this.thing(step.n).i})`, expect);
    await this.at(step.n, first);
    await pointer.hold();
    await pointer.trace(rest);
    await pointer.drop();
    return null;
  }

  /** The file is handed over the moment the page opens its file window; the window itself never shows. */
  private async upload(step: MoonStep, expect?: ExpectedTarget): Promise<string | null> {
    const { tab, pointer } = this;
    if (!step.file) return `no file "${step.text ?? ''}" was handed over`;
    await this.reach(step.n, expect);
    await pointer.press();
    const until = tab.clock.now() + CHOOSER_MS;
    while (tab.chooser === null && tab.clock.now() < until) await tab.pause(until - tab.clock.now());
    const { chooser } = tab;
    if (chooser === null) return `${step.n} opened no file window`;
    tab.chooser = null;
    if (!tab.current) return SWITCHED;
    if (tab.seat.person?.()) return USED;
    await tab.unlessHeld(tab.seat.send('DOM.setFileInputFiles', { files: [step.file], backendNodeId: chooser }));
    return null;
  }
}
