// macOS's three rights asked for once (22.12.2026, task 2.1.125): Autark's own window says what is still off, opens exactly that
// list in System Settings, stays beside it and ticks each right off as it arrives. It comes by itself when a right is off that
// the person has not left off before – the first run, a right lost since – and when an agent's work stops at one. Once the
// person has closed it, it stays away: then the app's status line says what is missing, and Settings › General opens it again.
// One click on a right that is off also repairs it: the entry macOS holds for Autark is removed first (system.ts says why).
// Owns: when the window shows, what the person left off, and the steps behind each button. Never: imports electron (wiring.ts),
// asks through a macOS window of its own accord, or restarts Autark without a click.

import { readFileSync, writeFileSync } from 'node:fs';
import { WorkforceError } from '../../shared/errors.ts';
import { MAC_RIGHTS, type MacRight, type MacRightsStatus, type MacRightState } from '../../shared/model/mac-rights.ts';
import { type TimerHooks, type Timers, timersOf } from '../timers.ts';
import { guideBody, type GuidePick } from './page.ts';
import type { Area, MacListNames, MacRightsSystem } from './system.ts';

/** The window (wiring.ts); tests pass a fake. */
export interface GuideWindow {
  /** The page's body, drawn again only when it differs. */
  draw(body: string): void;
  /** `front`: with the focus (the person opened Autark or asked); else it only appears, so typing goes on where it was. */
  show(front: boolean): void;
  /** Beside System Settings, above other windows; without its place at the screen's edge. */
  aside(settings?: Area): void;
  close(): void;
}

export interface MacRightsDeps extends TimerHooks {
  system: Pick<MacRightsSystem, 'has' | 'look' | 'renew' | 'open' | 'names' | 'copies' | 'remove'>;
  /** The first company: only its window comes by itself, or each open company would ask. */
  first: boolean;
  open(on: { pick(pick: GuidePick): void; closed(): void }): GuideWindow;
  /** The rights the person closed the window without; one file for all companies on this Mac. */
  left: { read(): MacRight[]; write(rights: MacRight[]): void };
  icon: string;
  /** The app's window hears the state (MacRightsRow.tsx, mac-rights-notice.ts). */
  changed(status: MacRightsStatus): void;
  /** Shows a file in Finder. */
  reveal(file: string): void;
  restart(): void;
  /** Autark is quitting: its windows close without the person having closed them. */
  quitting(): boolean;
  log(line: string): void;
}

const LOOK_MS = 1000; // while a list is open: the person sees the tick right after the switch; before, five times as long

/** The file behind `left`. Nothing readable: nothing left off, so the window may come once more. */
export function leftFile(file: string): MacRightsDeps['left'] {
  return {
    read: () => {
      try {
        const kept = (JSON.parse(readFileSync(file, 'utf8')) as { left?: unknown }).left;
        return Array.isArray(kept) ? MAC_RIGHTS.filter(right => kept.includes(right)) : [];
      } catch { return []; }
    },
    write: rights => { writeFileSync(file, JSON.stringify({ left: rights })); },
  };
}

export class MacRights {
  private readonly deps: MacRightsDeps;
  private readonly timers: Timers;
  private window: GuideWindow | null = null;
  private timer: unknown = null;
  private names: MacListNames | null = null;
  private copies: string[] = [];
  private stuck = false;
  private opened: MacRight | undefined;
  private needed: MacRight | undefined;
  /** The rights whose entry this window has renewed: a second click only opens the list, it must not undo the person's switch. */
  private readonly renewed = new Set<MacRight>();
  /** What a new process of Autark had at the last look; what macOS told this one can be older. */
  private now: Partial<Record<MacRight, boolean>> = {};
  /** Where System Settings was when the window went beside it. */
  private beside = '';
  private told = '';

  constructor(deps: MacRightsDeps) {
    this.deps = deps;
    this.timers = timersOf(deps);
  }

  status(): MacRightsStatus {
    const rights = Object.fromEntries(MAC_RIGHTS.map(right => [right, this.state(right)])) as MacRightsStatus['rights'];
    if (this.needed && rights[this.needed] === 'on') this.needed = undefined;
    return { rights, ...(this.needed ? { needed: this.needed } : {}) };
  }

  /** The person came to Autark: the window, if a right is off that they have not left off. A right that is on is forgotten
   *  there, so the window comes once more should macOS take it away. */
  async offer(): Promise<void> {
    if (this.window) return;
    if (this.off().length > 0) await this.look();
    if (this.window) return;
    if (!this.deps.first) { this.tell(); return; }
    const off = this.off(), left = this.deps.left.read(), still = left.filter(right => off.includes(right));
    if (still.length !== left.length) this.keep(still);
    if (off.some(right => !still.includes(right))) this.show();
    else this.tell();
  }

  /** An agent's work stopped at this right: the window, or, once the person has closed it, the word in the app's status line. */
  async need(right: MacRight): Promise<void> {
    if (!this.window) await this.look();
    if (this.window || this.state(right) === 'on') return;
    if (this.deps.first && !this.deps.left.read().includes(right)) { this.show(false); return; }
    this.needed = right;
    this.tell();
  }

  /** The person asked for the window (`front`), or it comes by itself. */
  show(front = true): void {
    this.needed = undefined;
    if (!this.window) {
      this.opened = undefined;
      this.stuck = false;
      this.renewed.clear();
      this.beside = '';
      this.window = this.deps.open({ pick: pick => { void this.pick(pick); }, closed: () => this.closed() });
      this.lookAgain();
      void this.deps.system.names().then(names => { this.names = names; this.draw(); this.window?.show(front); });
      void this.deps.system.copies().then(copies => { this.copies = copies; this.draw(); });
    } else {
      this.window.show(front);
    }
    this.tell();
  }

  /** Before anything looks at the screen: without the right macOS would ask by itself, each time. `byPerson`: they pressed
   *  something that needs it, so the window comes even if they closed it before; an agent's look, a share in a meeting too, never passes it. */
  mayLook(byPerson = false): void {
    if (this.deps.system.has('screen')) return;
    if (byPerson) this.show(); else void this.need('screen');
    throw new WorkforceError('unavailable', 'macOS does not let Autark see the screen yet. The switch for it is in Autark under Settings › General.');
  }

  dispose(): void {
    this.window?.close();
  }

  /** The mouse and keyboard belong to the helper, a new process each time; this one looks at the screen and opens files itself. */
  private state(right: MacRight): MacRightState {
    const has = this.deps.system.has(right), now = this.now[right] ?? has;
    if (right === 'control') return now ? 'on' : 'off';
    return has ? 'on' : now ? 'restart' : 'off';
  }

  private off(): MacRight[] {
    return MAC_RIGHTS.filter(right => this.state(right) === 'off');
  }

  /** Asks a new process, and once a list is open keeps the window beside System Settings. */
  private async look(): Promise<void> {
    const { rights, settings } = await this.deps.system.look();
    this.now = rights;
    const place = settings ? JSON.stringify(settings) : '';
    if (!this.window || !this.opened || !place || place === this.beside) return;
    this.beside = place;
    this.window.aside(settings);
  }

  private lookAgain(): void {
    this.timers.clear(this.timer); // closed and opened again while a look was out: one row of looks, not two
    this.timer = this.timers.set(() => { void this.look().then(() => this.draw()).finally(() => { if (this.window) this.lookAgain(); }); }, this.opened ? LOOK_MS : 5 * LOOK_MS);
  }

  private draw(): void {
    if (!this.window || !this.names) return;
    this.window.draw(guideBody({ rights: this.status().rights, names: this.names, opened: this.opened, copies: this.copies, stuck: this.stuck, icon: this.deps.icon }));
    this.tell();
  }

  /** The app's window hears a change, not each look. */
  private tell(): void {
    const status = this.status(), text = JSON.stringify(status);
    if (text === this.told) return;
    this.told = text;
    this.deps.changed(status);
  }

  private async pick(pick: GuidePick): Promise<void> {
    try {
      if (pick === 'close') this.window?.close();
      else if (pick === 'restart') this.deps.restart();
      else if (pick === 'copies') await this.removeCopies();
      else await this.turnOn(pick);
    } catch (error) {
      this.deps.log(`Mac rights: ${pick} failed: ${error instanceof Error ? error.message : 'error'}`);
    }
    this.draw();
  }

  private async turnOn(right: MacRight): Promise<void> {
    await this.look();
    if (this.state(right) !== 'off') return;
    this.opened = right;
    this.window?.aside();
    this.beside = '';
    this.draw();
    // no answer from a new process: this one may only not know yet that the switch is on, and removing the entry would undo it
    if (!this.renewed.has(right) && this.now[right] === false) {
      this.renewed.add(right);
      await this.deps.system.renew(right);
    }
    await this.deps.system.open(right);
  }

  private async removeCopies(): Promise<void> {
    for (const copy of [...this.copies]) {
      try {
        await this.deps.system.remove(copy);
        this.copies = this.copies.filter(one => one !== copy);
      } catch (error) {
        this.deps.log(`Mac rights: another Autark stayed: ${error instanceof Error ? error.message : 'error'}`);
        this.stuck = true;
        this.deps.reveal(copy);
      }
    }
  }

  private closed(): void {
    this.timers.clear(this.timer);
    this.window = null;
    if (this.deps.quitting()) return;
    this.keep(this.off());
    this.tell();
  }

  private keep(rights: MacRight[]): void {
    try { this.deps.left.write(rights); } catch (error) { this.deps.log(`Mac rights: not kept: ${error instanceof Error ? error.message : 'error'}`); }
  }
}
