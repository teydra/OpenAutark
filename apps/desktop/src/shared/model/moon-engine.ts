// Moonwalk: the engine of one job on one tab. It answers the calls of the job loop (moon-call.ts) wherever the tab's
// DevTools line ends: in main for a tab of the side panel, in the runtime for the agent's own browser.
// Owns: which part does which call, and that every word of an answer is free of hidden values, refusals and errors included.
// Never: knows whose tab it is or who may work it – the side that starts it decides that before it hands over a seat.

import type { MoonAnswer, MoonCall, MoonClock, MoonSeat } from './moon-call.ts';
import { MoonBusy } from './moon-call.ts';
import { full, linkAt, picture } from './moon-draw.ts';
import { MoonHands } from './moon-hands.ts';
import { deep } from './moon-look.ts';
import { MoonPointer } from './moon-pointer.ts';
import { MoonTab } from './moon-tab.ts';

/** An error of the browser is cut here; a refusal may quote a list of entries and gets more room. */
const ERROR_LENGTH = 300;
const WHY_LENGTH = 2000;

export class MoonEngine {
  private readonly tab: MoonTab;
  private readonly pointer: MoonPointer;
  private readonly hands: MoonHands;

  constructor(clock: MoonClock, random: () => number = Math.random) {
    this.tab = new MoonTab(clock);
    this.pointer = new MoonPointer(this.tab, random);
    this.hands = new MoonHands(this.tab, this.pointer);
  }

  /** The job starts on this tab. */
  async start(seat: MoonSeat, human: boolean): Promise<void> {
    this.pointer.human = human;
    await this.tab.begin(seat);
  }

  /** The tab at work opened another one: the job goes along. */
  follow(seat: MoonSeat): void { this.tab.follow(seat); }
  /** One of the job's tabs went. */
  gone(id: string): void { this.tab.gone(id); }
  /** The last of the job's tabs went. */
  get closed(): boolean { return this.tab.closed; }
  /** The tab the job is in now; a new tab counts from the moment it opened. */
  get tabId(): string | undefined { return this.tab.top; }
  /** The person uses the tab: from now on a file window it opens is theirs, until the next command. */
  personUsed(): void { if (!this.tab.closed) this.tab.catchFiles(false).catch(() => {}); }

  async run(call: MoonCall): Promise<MoonAnswer> {
    try {
      return await this.answer(call);
    } catch (error) {
      if (error instanceof MoonBusy) throw error;
      throw new Error(this.clean(error instanceof Error ? error.message : String(error)).slice(0, ERROR_LENGTH));
    }
  }

  /** The job is over; a call that still runs stops, and a button it holds is let go. */
  async end(): Promise<void> {
    const released = this.pointer.letGo().catch(() => {});
    await this.tab.end();
    await released;
  }

  private async answer(call: MoonCall): Promise<MoonAnswer> {
    const { tab, hands } = this;
    switch (call.op) {
      case 'begin': return {};
      case 'look': return { view: await tab.look() };
      case 'settle': {
        const changed = await tab.settle();
        return { changed, view: await tab.look() };
      }
      case 'do': return this.why(await hands.do(call.step, call.seen, call.expect));
      case 'aim': {
        const target = await hands.aim(call.n, call.seen, call.at);
        return { target, ...(target && call.at ? { to: await linkAt(tab, call.at) } : {}) };
      }
      case 'go': {
        if (!tab.closed && tab.seat.person?.()) throw new MoonBusy(); // nobody's page is taken away under their hands
        const why = await tab.open(call.url, call.passed);
        return why ? this.why(why) : { view: await tab.look() }; // what the browser shows instead of a page that failed is no page
      }
      case 'find': return { found: deep(await tab.call('find', call.text), (text) => this.clean(text)) };
      case 'place': return { place: await hands.place(call.n) };
      case 'picture': {
        const got = await picture(tab);
        return typeof got === 'string' ? this.why(got) : { picture: got };
      }
      case 'full': return { lines: (await full(tab)).map((line) => this.clean(line)) };
      case 'end': await this.end(); return {};
      default: throw new Error('unknown Moonwalk call');
    }
  }

  private why(why: string | null): MoonAnswer { return why ? { why: this.clean(why).slice(0, WHY_LENGTH) } : {}; }

  private clean(text: string): string {
    const { tab } = this;
    return tab.closed ? tab.veil.safe(text) : tab.looks.clean(text, tab.seat.hidden);
  }
}
