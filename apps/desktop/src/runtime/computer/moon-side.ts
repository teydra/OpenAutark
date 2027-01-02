// A program on this PC as the hands of a Moonwalk job know a phone (phone/moon-run.ts): one step, one answer with the screen
// after it. An element is worked by itself wherever Windows can do that, so the person's mouse stays theirs; only what needs
// the pointer or the keyboard takes them, and never while the person uses them.
// Owns: which window a job is in, how each step is done there, the wait until it stands still, and the word for what went wrong.
// Never: judges a press (the worker does), says what a row is (moon-pc-screen.ts), looks for a program to start (moon-open.ts),
// or works in Autark's own windows, and outside Trust AI in Windows' questions about rights and passwords.

import { WorkforceError } from '../../shared/errors.ts';
import type { MoonPicture, MoonStroke } from '../../shared/model/moon-call.ts';
import type { MotionStyle } from '../../shared/model/pointer-motion.ts';
import type { MoonPhoneSide, MoonPhoneStep } from '../phone/moon-run.ts';
import type { MoonScreen } from '../phone/moon-touch.ts';
import type { ElementAction } from './element-act.ts';
import { isLeaseRefusal, type ComputerCaller } from './lease.ts';
import { fillPassword, withFilled, type LoginHands } from './moon-pc-login.ts';
import { OBJECT, pcMark, pcNothing, pcScreen, wordsOf, type PcReading, type PcRow } from './moon-pc-screen.ts';
import { breaks, has, held, isOff, keysOf, need, quietPress, Refused, whyOf, type Answer, OWN, asksIn, STEP_MS, STILL_MS, FRESH_MS, LONG_LOOK_MS, GLIDE_MS, EARLY_MS, OPEN_MS, YIELD_MS, YIELD_STEP_MS, TYPE_MAX, WHOLE_VALUE, KEPT } from './moon-pc-steps.ts';
import { pcGesture, pcPicture, type PcDrawHands } from './moon-pc-draw.ts';
import { besides, pageOf, plain, windowNamed, withBesides, worked, type PcAhead, type PcGlance } from './moon-windows.ts';
import { isPresenceRefusal } from './presence.ts';
import type { ComputerService, WindowInfo } from './service.ts';
import type { UiNode } from './tree.ts';

export type PcHands = Pick<ComputerService, 'windows' | 'focusWindow' | 'act' | 'click' | 'drag' | 'draw' | 'screenshot' | 'type' | 'key' | 'nodes' | 'refTo'>;

export interface PcSideDeps extends Pick<PcDrawHands, 'aside'> {
  computer: PcHands;
  caller: ComputerCaller;
  signal: AbortSignal;
  /** Starts a program by its name; the windows that come up are found here. False: this PC has none of that name. */
  launch: (name: string, signal: AbortSignal) => Promise<boolean>;
  /** The window the job begins in; without it the one in front. */
  window?: number;
  motion?: MotionStyle;
  /** Trust AI: Windows' questions about rights and passwords are read and answered like any window. */
  trust?: boolean;
  /** The person gave this job, so a window it was told to close may be one they opened. */
  asked?: boolean;
  /** Hears where the next step lands, in physical pixels, just before it does (moon-work.ts draws a mark there). */
  mark?: (box: { x: number; y: number; width: number; height: number }) => void;
  /** The window in front as it was read while the person still spoke (moon-early.ts), for the first look of a job. */
  early?: () => Promise<PcGlance | undefined>;
  /** The program that was opened while the person still spoke (moon-ahead.ts): it is not started a second time. */
  ahead?: PcAhead;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class MoonPcSide implements MoonPhoneSide {
  readonly pc = true as const;
  private readonly deps: PcSideDeps;
  private readonly readings = new Map<number, PcReading>();
  private count = 0;
  private window: WindowInfo | undefined;
  private small: WindowInfo[] = []; // a browser's questions over the page in that window
  private wanted: number | undefined;
  /** The windows that stood there before the job or that it has seen: a new one in front belongs to what it just did. */
  private known: Set<number> | undefined;
  /** The windows a step of this job opened in front of the one it was in: a save window, a question. */
  private readonly over = new Set<number>();
  /** The window the job was in when Windows asked something: it goes on there once the question is gone. */
  private back: number | undefined;
  private calm = -Infinity; // when the newest reading was seen to stand still
  /** The field in which the step before this one marked everything: what is written there now takes its place. */
  private marked: string | undefined;
  /** For the first `open` only: a program that never came or was closed again is started like any other. */
  private ahead: PcAhead | undefined;

  constructor(deps: PcSideDeps) { this.deps = deps; this.wanted = deps.window; this.ahead = deps.ahead; }

  closed(pkg: string): string | undefined {
    if (pkg === OWN) return 'this is Autark\'s own window, no job works there: open the program with u "Name"';
    if (!this.deps.trust && asksIn(pkg)) return 'Windows asks for a permission or a password here, only the person answers that: stop with x and say so';
    return undefined;
  }

  /** Where the job is now, for the marks on the screen and for its card. */
  get place(): { hwnd: number; title: string; process: string } | undefined {
    return this.window && { hwnd: this.window.hwnd, title: this.window.title, process: this.window.process };
  }

  /** A row of the newest reading on the screen, in physical pixels. */
  boxOf(row: number): { x: number; y: number; width: number; height: number } | undefined {
    const rect = this.readings.get(this.count)?.rows[row]?.node.rect;
    return rect && { x: rect[0], y: rect[1], width: rect[2], height: rect[3] };
  }

  async step(step: MoonPhoneStep): Promise<Answer> {
    this.deps.signal.throwIfAborted();
    if (!step.act) {
      const last = this.readings.get(this.count);
      if (last && this.time() - this.calm <= FRESH_MS) return { done: true, changed: false, screen: last.screen };
      const early = last ? undefined : await this.glanced();
      if (early) return { done: true, changed: true, screen: early.screen };
      const { reading, changed } = await this.settle(last, step.still ? STILL_MS : 0);
      return { done: true, changed, screen: reading.screen };
    }
    this.calm = -Infinity;
    const marked = this.marked;
    this.marked = undefined;
    if (step.act === 'open') return this.open(step.app ?? '');
    const before = this.readings.get(step.seen ?? -1);
    if (!before) return { done: false, why: 'changed', screen: null };
    try {
      const field = step.row === undefined ? before.rows.find((row) => row.node.focused)?.node.rid : before.rows[step.row]?.node.rid;
      await this.do(marked && marked === field && step.mode === 'add' ? { ...step, mode: 'set' } : step, before);
      if (step.act === 'key' && keysOf(step.keys ?? '') === 'ctrl+a') this.marked = field;
    } catch (error) {
      this.deps.signal.throwIfAborted();
      const why = error instanceof Refused ? error.why : whyOf(error);
      if (why === undefined) throw error;
      // The time ran out while the element worked: a dialog it opened holds it. What the screen shows now decides.
      if (why !== 'late') return { done: false, why, ...(why === 'over' ? { over: 'another window' } : {}), screen: null };
    }
    const { reading, changed } = await this.settle(before, STILL_MS, step.act === 'scroll' ? GLIDE_MS : 0);
    if (!changed) this.calm = -Infinity; // what it did may still be on its way, a dialog above all
    return { done: true, changed, screen: reading.screen };
  }

  /** Free touches and shapes, and the window as a picture (moon-pc-draw.ts). */
  gesture(strokes: MoonStroke[], screen: MoonScreen): Promise<string | void> {
    this.calm = -Infinity;
    return pcGesture(this.drawHands(), this.readings.get(screen.id ?? -1), strokes);
  }

  picture(): Promise<MoonPicture> { return pcPicture(this.drawHands(), this.readings.get(this.count)); }

  private drawHands(): PcDrawHands {
    return { computer: this.deps.computer, signal: this.deps.signal, aside: this.deps.aside, how: () => this.how(), front: () => this.front(), politely: (go) => this.politely(go) };
  }

  /** Reads the window in front for a job that may come; presses nothing. */
  async glance(): Promise<PcGlance> {
    const { reading } = await this.settle(undefined, EARLY_MS);
    return { window: this.window, known: this.known ?? new Set(), reading, at: this.calm };
  }

  /** The glance as the job's first reading, while the same window with the same title is still in front. */
  private async glanced(): Promise<PcReading | undefined> {
    const { early, computer, signal } = this.deps;
    if (!early || this.wanted !== undefined) return undefined;
    const seen = await early();
    if (!seen?.window || this.time() - seen.at > EARLY_MS) return undefined;
    const now = (await computer.windows(signal)).find((w) => w.hwnd === seen.window!.hwnd);
    if (!now || now.title !== seen.window.title || now.foreground !== seen.window.foreground) return undefined;
    this.window = now;
    this.wanted = now.hwnd;
    this.known = seen.known;
    this.calm = this.time();
    return this.keep(seen.reading);
  }

  // ---- where the job is ----

  private async open(name: string): Promise<Answer> {
    const { computer, signal, caller } = this.deps;
    const ahead = this.ahead?.name === name ? this.ahead : undefined;
    this.ahead = undefined;
    const now = await computer.windows(signal);
    const windows = ahead?.windows ?? now;
    const had = new Set(windows.map((w) => w.hwnd));
    let found = windowNamed(now, name);
    if (found) {
      // Read and pressed by itself, a window works in the background too; only a minimized one shows nothing.
      if (found.minimized) await this.politely(() => computer.focusWindow(found!.hwnd, signal, caller));
    } else {
      if (!(await ahead?.opened) && !(await this.deps.launch(name, signal))) throw new WorkforceError('not_found', `This PC has no program "${name}". Use the name in its start menu, or words of an open window's title.`);
      let up = !!ahead; // opened earlier, it may stand there already
      for (const until = this.time() + OPEN_MS; !found && this.time() < until; up = false) {
        if (!up) await this.pause(STEP_MS * 2);
        const now = await computer.windows(signal);
        // A program that runs already brings its old window to the front instead of a new one.
        found = now.find((w) => worked(w) && !had.has(w.hwnd)) ?? windowNamed(now, name) ?? now.find((w) => worked(w) && w.foreground && !windows.find((o) => o.hwnd === w.hwnd)?.foreground);
      }
      if (!found) return { done: false, why: 'gone', screen: null };
    }
    this.known ??= had; // only now: without the program a job still begins in the window in front
    this.wanted = found.hwnd;
    this.window = undefined;
    const { reading } = await this.settle(undefined, STILL_MS);
    this.calm = -Infinity; // a program fills its window late
    return { done: true, changed: true, screen: reading.screen };
  }

  /** The window to read now: the job's own, a dialog or a new window that came in front of it, or what is left when it closed. */
  private async current(): Promise<WindowInfo | undefined> {
    const windows = await this.deps.computer.windows(this.deps.signal);
    const first = !this.known;
    this.known ??= new Set(windows.map((w) => w.hwnd));
    const front = pageOf(windows, windows.find((w) => w.foreground));
    const mine = pageOf(windows, windows.find((w) => w.hwnd === (this.wanted ?? this.window?.hwnd)));
    const asks = front && !front.app && asksIn(front.process);
    let next = mine;
    if (asks && mine && !asksIn(mine.process)) this.back = mine.hwnd;
    if (asks) next = front;
    else if (first && !mine) next = front && worked(front) ? front : windows.find((w) => worked(w) && !w.minimized);
    else if (front && worked(front) && front.hwnd !== mine?.hwnd && (!this.known.has(front.hwnd) || (!mine && front.pid === this.window?.pid))) next = front;
    else if (!mine) next = windows.find((w) => worked(w) && !w.minimized && w.pid === this.window?.pid) ?? this.behind(windows, front);
    if (next && mine && next !== mine && !asks && next.pid === mine.pid && !this.known.has(next.hwnd)) this.over.add(next.hwnd);
    for (const w of windows) this.known.add(w.hwnd);
    if (next) { this.window = next; this.wanted = next.hwnd; this.small = besides(windows, next); }
    return next;
  }

  /** Windows' question is gone: the window it stood over, else the one in front. */
  private behind(windows: WindowInfo[], front: WindowInfo | undefined): WindowInfo | undefined {
    if (!this.window || !asksIn(this.window.process)) return undefined;
    return windows.find((w) => w.hwnd === this.back && !w.minimized) ?? (front && worked(front) ? front : undefined);
  }

  // ---- reading ----

  private async read(): Promise<PcReading> {
    const { signal } = this.deps;
    for (let tries = 0; ; tries += 1) {
      const window = await this.current();
      const process = !window ? '' : window.app ? OWN : window.process;
      if (!window || this.closed(process)) return this.keep(pcNothing(window, process));
      try {
        const reading = this.keep(pcScreen(await withBesides(await this.hands.nodes(window.hwnd), this.small, this.hands.nodes), { process, rect: window.rect }, 0));
        if (this.over.has(window.hwnd)) reading.screen.front = true;
        return reading;
      } catch (error) {
        signal.throwIfAborted();
        // It closed between the list and the look: the next one is read.
        if (tries >= 2 || !(error instanceof WorkforceError) || error.code !== 'not_found') throw error;
        this.wanted = undefined;
        await this.pause(STEP_MS);
      }
    }
  }

  private keep(reading: PcReading): PcReading {
    this.count += 1;
    reading.screen.id = this.count;
    this.readings.set(this.count, reading);
    this.readings.delete(this.count - KEPT);
    return reading;
  }

  /** One look, and whether it took long. A window that opened while a slow one was read is the one to read. */
  private async look(): Promise<{ reading: PcReading; long: boolean }> {
    for (let again = false; ; again = true) {
      const from = this.time();
      const reading = await this.read();
      const long = this.time() - from >= LONG_LOOK_MS;
      if (again || !long || (await this.current())?.hwnd === reading.screen.window) return { reading, long };
    }
  }

  /** Reads until two looks are the same, at most so long; for `due` ms the same as before does not count. */
  private async settle(before: PcReading | undefined, max: number, due = 0): Promise<{ reading: PcReading; changed: boolean }> {
    const until = this.time() + max;
    const still = this.time() + due;
    const markOf = (reading: PcReading): string => pcMark(reading, !due);
    if (max) await this.pause(STEP_MS / 2);
    let from = this.time();
    let { reading, long } = await this.look();
    const waits = (now: string): boolean => !!before && this.time() < still && markOf(before) === now;
    const shown = (now: string): boolean => !!before && long && markOf(before) !== now;
    if (shown(markOf(reading))) { this.calm = this.time(); return { reading, changed: true }; }
    for (let mark = markOf(reading); this.time() < until;) {
      // From look to look: a window that takes long to read needs no pause on top.
      await this.pause(Math.max(0, STEP_MS - (this.time() - from)));
      from = this.time();
      ({ reading, long } = await this.look());
      const now = markOf(reading);
      if ((now === mark && reading.screen.nodes.length && !waits(now)) || shown(now)) { this.calm = this.time(); break; }
      mark = now;
    }
    return { reading, changed: !before || markOf(before) !== markOf(reading) };
  }

  // ---- acting ----

  private async do(step: MoonPhoneStep, before: PcReading): Promise<void> {
    const { computer } = this.deps;
    const how = this.how();
    const row = step.row === undefined ? undefined : before.rows[step.row];
    const point = (x = 0, y = 0): { x: number; y: number } => ({ x: x + before.origin.x, y: y + before.origin.y });
    const menu = !!before.screen.front && !!before.screen.covers?.length;
    const rect = row?.node.rect;
    if (rect) this.deps.mark?.({ x: rect[0], y: rect[1], width: rect[2], height: rect[3] });
    switch (step.act) {
      case 'tap': return this.press(need(row), point(step.x, step.y), menu);
      // On a pick or box that is off a small model means to set it; the menu there has nothing for it.
      case 'hold': return isOff(need(row).node) ? this.press(need(row), point(step.x, step.y), menu) : this.pointer(need(row), 'right_click');
      // A button takes one press: two could send a form twice, and Windows turned the pointer away right after a scroll.
      case 'double': return need(row).node.role === 'button' ? this.press(need(row), point(step.x, step.y), menu) : this.pointer(need(row), 'double_click');
      case 'drag': {
        const [from, to] = [point(step.x, step.y), point(step.toX, step.toY)];
        await this.front();
        await this.politely(() => computer.drag({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, durationMs: 500, ...how }));
        return;
      }
      case 'text':
        if (step.secret) return fillPassword(need(row), step.text ?? '', { site: before.screen.site, process: before.screen.pkg }, this.hands);
        if (step.row !== undefined) return this.write(need(row), step);
        await this.front(); // no field: the window itself takes the keys
        return this.type(step.text ?? '');
      case 'enter': case 'key': {
        if (!menu) await this.front();
        if (row) await this.cursor(row);
        await this.keys(step.act === 'enter' ? 'enter' : keysOf(step.keys ?? ''));
        return;
      }
      case 'scroll':
        await this.element(need(row), 'scroll', step.up ? 'page_up' : 'page_down');
        return;
      case 'back':
        if (!menu) await this.front();
        await this.keys(before.screen.front ? 'esc' : 'alt+left');
        return;
      default: throw new Refused('changed');
    }
  }

  private readonly hands: LoginHands = { filled: new Set(), nodes: async (window) => withFilled(await this.deps.computer.nodes({ window, signal: this.deps.signal, caller: this.deps.caller }), this.hands.filled), element: (...a) => this.element(...a), front: () => this.front(), cursor: (row) => this.cursor(row), keys: (combo, sure) => this.keys(combo, sure), type: (text, sure) => this.type(text, sure) };

  private how(): { caller: ComputerCaller; signal: AbortSignal; motion?: MotionStyle; asked?: boolean } {
    const { caller, signal, motion, asked } = this.deps;
    return { caller, signal, ...(motion ? { motion } : {}), ...(asked ? { asked } : {}) };
  }

  private async press(row: PcRow, at: { x: number; y: number }, menu: boolean): Promise<void> {
    const quiet = quietPress(row.node); // an element is pressed by itself where Windows can, so the person's pointer stays free
    if (quiet) {
      try {
        const after = await this.element(row, quiet);
        if (quiet !== 'select') return;
        // Some lists say yes to a choice and open nothing: only the click does what the person's own would.
        if (row.node.role !== 'listitem' && row.node.role !== 'dataitem') return;
        if (after?.selected) return;
        const now = await this.fresh(row);
        if (!now || now.selected) return;
      } catch (error) {
        // Said to be possible, but the element does not do it: the pointer can. Anything else stands.
        if (!(error instanceof WorkforceError) || error.code !== 'bad_request') throw error;
      }
    }
    if (row.node.rid && row.node.rect) return this.pointer(row, 'click');
    if (!menu) await this.front();
    await this.politely(() => this.deps.computer.click({ ...at, button: 'left', count: 1, ...this.how() }));
  }

  private async pointer(row: PcRow, action: 'click' | 'double_click' | 'right_click'): Promise<void> {
    try {
      await this.element(row, action);
    } catch (error) {
      if (!(error instanceof WorkforceError) || error.details?.covered !== true) throw error;
      await this.front();
      await this.element(row, action);
    }
  }

  private async element({ hwnd, node }: PcRow, action: ElementAction, value?: string): Promise<UiNode | undefined> {
    const { computer, caller } = this.deps;
    if (!node.rid) throw new Refused('off');
    const ref = computer.refTo({ hwnd, rid: node.rid, name: node.name ?? '', role: node.role, ...(node.rect ? { rect: node.rect } : {}), ...(node.patterns ? { patterns: node.patterns } : {}) }, caller);
    return (await this.politely(() => computer.act({ ref, action, ...(value === undefined ? {} : { value }), settleMs: 0, ...this.how() }))).now;
  }

  private async write(row: PcRow, { mode, text: given = '', old = '' }: MoonPhoneStep): Promise<void> {
    const { node } = row;
    const text = wordsOf(given);
    const words = wordsOf(node.value);
    // A picture among the words: setting the whole value would lose it, so there the new words are only typed.
    const has0 = node.value === undefined || (words && String(node.value).includes(OBJECT)) ? undefined : breaks(words);
    const settable = has(node, 'value') && !node.readonly;
    if (mode === 'change') {
      if (!settable || has0 === undefined || has0.length >= WHOLE_VALUE || !old || has0.split(old).length !== 2) throw new Refused('words');
      if (!(await this.put(row, has0.replace(old, () => text)))) throw new Refused('text');
      return;
    }
    // Behind the words of a field; in a document typed words keep how the rest of it looks.
    const whole = mode === 'set' ? text : node.role === 'edit' && has0 !== undefined && has0.length < WHOLE_VALUE ? has0 + text : undefined;
    if (settable && whole !== undefined && await this.put(row, whole)) return;
    await this.front();
    await this.cursor(row);
    await this.keys(mode === 'set' ? 'ctrl+a' : 'ctrl+end');
    if (mode === 'set' && !text) { await this.keys('delete'); return; }
    // A chat sends on Enter: a line break is typed as the one that never does.
    for (const [i, line] of breaks(text).split('\n').entries()) {
      if (i) await this.keys('shift+enter');
      await this.type(line);
    }
  }

  private async type(line: string, sure?: () => Promise<void>): Promise<void> {
    for (let at = 0; at < line.length; at += TYPE_MAX) await this.politely(() => this.deps.computer.type({ text: line.slice(at, at + TYPE_MAX), ...this.how() }), sure);
  }

  /** Sets the value of a field by itself. False: it did not take it. */
  private async put(row: PcRow, text: string): Promise<boolean> {
    const holds = (now?: UiNode): boolean => !!now && held(String(now.value ?? '')).startsWith(held(text.slice(0, WHOLE_VALUE)));
    try {
      if (holds(await this.element(row, 'set_value', text))) return true;
    } catch (error) {
      if (error instanceof WorkforceError && (error.code === 'bad_request' || error.code === 'unavailable')) return false;
      throw error;
    }
    return holds(await this.fresh(row)); // some programs show it a moment later
  }

  /** The element as it is right now. */
  private async fresh({ hwnd, node }: PcRow): Promise<UiNode | undefined> {
    const { computer, signal, caller } = this.deps;
    return (await computer.nodes({ window: hwnd, signal, caller })).nodes.find((one) => one.rid === node.rid);
  }

  /** Keys go where the cursor is: it has to be in this field at the moment they go. */
  private async cursor(row: PcRow): Promise<void> {
    if ((await this.element(row, 'focus'))?.focused) return;
    if (!(await this.fresh(row))?.focused) await this.pointer(row, 'click');
  }

  private async keys(combo: string, sure?: () => Promise<void>): Promise<void> { await this.politely(() => this.deps.computer.key({ combo, ...this.how() }), sure); }

  /** Brings the job's window in front, for what goes through mouse and keyboard. */
  private async front(): Promise<void> {
    const { computer, signal, caller } = this.deps;
    const hwnd = this.window?.hwnd;
    if (hwnd === undefined) throw new Refused('changed');
    if ((await computer.windows(signal)).find((w) => w.hwnd === hwnd)?.foreground) return;
    const { focused } = await this.politely(() => computer.focusWindow(hwnd, signal, caller));
    if (!focused) throw new Refused('over');
  }

  /** The person goes first, and another agent finishes: a step waits for both a little, then it says so. `sure` looks before each try. */
  private async politely<T>(go: () => Promise<T>, sure?: () => Promise<void>): Promise<T> {
    for (const until = this.time() + YIELD_MS; ;) {
      try {
        await sure?.();
        return await go();
      } catch (error) {
        const partly = error instanceof WorkforceError && error.details?.wheel !== undefined;
        if (partly || !(isPresenceRefusal(error) || isLeaseRefusal(error)) || this.time() >= until) throw error;
        await this.pause(YIELD_STEP_MS);
      }
    }
  }

  private time(): number { return (this.deps.now ?? Date.now)(); }

  private async pause(ms: number): Promise<void> {
    await (this.deps.wait ?? ((n: number) => new Promise<void>((done) => { setTimeout(done, n); })))(ms);
    this.deps.signal.throwIfAborted();
  }
}
