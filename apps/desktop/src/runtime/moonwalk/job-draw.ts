// The lines of an answer that are no single press: free touches, gathered into one gesture while the one before still runs,
// waits, a pad typed key by key, and the picture and the full list the worker asks for.
// Owns: when those lines take their turn, and what the next question shows. Never: reads a shape (tools/draw.ts) or touches
// a screen (the hands).

import { numberTexts } from './display.ts';
import { act } from './job-action.ts';
import { keyFor, signsIn } from './pad.ts';
import { JobNext } from './job-next.ts';
import type { Read } from './job-page.ts';
import type { MoonPicture } from './types.ts';
import { changes } from './words.ts';
import { drawing } from '../tools/draw.ts';

/** `z` alone: how often the screen is read, and how long at most. */
const LOOK_MS = 400;
const CHANGE_MS = 6_000;
const LONGEST_WAIT_MS = 10_000;
/** To try whether lines fit into one gesture, any place does for a thing's number. */
const ANYWHERE = { at: () => ({ x: 0, y: 0 }) };

export class JobDraw extends JobNext {
  /** `m` and `z` lines that wait for the hands. */
  private readonly pen: string[] = [];
  private strokes: Promise<void> | null = null;
  protected moving = false;
  private sketched = false;
  /** What this answer asked to see. */
  protected wantsPicture = false;
  protected wantsFull = false;
  protected paused = false;
  private shot: MoonPicture | null = null;

  /** An answer that only waits or looks did something. */
  protected get watching(): boolean {
    return this.wantsPicture || this.wantsFull || this.paused;
  }

  /** Types on a pad, key by key. A sign without a key: nothing goes. A key that is gone on the way: the rest does not go. */
  protected async pad(text: string, line: string): Promise<void> {
    const { page } = this;
    const signs = signsIn(text);
    const lost = signs.filter((sign) => !keyFor(page, sign));
    if (!signs.length || lost.length) {
      this.failed.push(signs.length ? `n: no key here for ${[...new Set(lost)].join(' ')}, so nothing was typed. Write only signs that stand on a key` : 'n: it names no key');
      return;
    }
    this.onPad();
    this.typed.start(numberTexts(page, this.at.last.lines));
    for (const [i, sign] of signs.entries()) {
      if (i) {
        await this.settle();
        await this.look();
      }
      const key = page.ask || this.waiting ? null : keyFor(page, sign);
      if (!key) {
        if (!this.waiting) this.failed.push(`n: only the first ${i} of ${signs.length} keys went, then the screen had no key ${sign}. See what stands there now`);
        return;
      }
      await act(this, { do: key.long ? 'right' : 'press', n: key.n }, line);
      if (this.failed.length) {
        this.failed.push(`n: ${i} of ${signs.length} keys went before that`);
        return;
      }
      this.typed.key(sign);
    }
  }

  /** The words of an `m` or a `z 300` line go to the hands: at once, or with the next gesture while one runs. */
  protected sketch(words: string): void {
    this.pen.push(words);
    if (this.moving) return;
    this.moving = true;
    this.strokes = this.draw();
    this.strokes.catch(() => {}); // lift() meets it
  }

  /** Waits until everything drawn so far has gone. */
  protected async lift(): Promise<void> {
    const strokes = this.strokes;
    this.strokes = null;
    await strokes;
  }

  private async draw(): Promise<void> {
    try {
      while (this.pen.length && !this.failed.length && !this.end) {
        let words = this.pen.shift()!;
        while (this.pen.length && Array.isArray(drawing(`${words}\n${this.pen[0]}`, ANYWHERE))) words += `\n${this.pen.shift()}`;
        const only = /^z (\d+)$/.exec(words);
        if (only) {
          await this.pause(+only[1]);
          continue;
        }
        await act(this, { do: 'touch', text: words }, `m ${words}`);
        this.going = null;
        if (!this.failed.length) this.sketched = true;
      }
    } finally {
      this.pen.length = 0;
      this.moving = false;
    }
  }

  /** `z`: so long, or without a time until the screen has changed. */
  protected async pause(ms?: number): Promise<void> {
    const sleep = (time: number): Promise<void> => this.wait(new Promise((done) => { setTimeout(done, time); }));
    if (ms !== undefined) return sleep(Math.min(ms, LONGEST_WAIT_MS));
    const before = this.at.last;
    const until = performance.now() + CHANGE_MS;
    do {
      await sleep(LOOK_MS);
      await this.settle();
      await this.look();
    } while (changes(before, this.at.last) === null && performance.now() < until);
    this.dirty = false;
  }

  /** Whether the answer drew. Where the text shows nothing of it, the picture comes along, else the worker never sees its drawing. */
  protected drew(before: Read): boolean {
    if (!this.sketched) return false;
    this.sketched = false;
    if (changes(before, this.at.last) === null) this.wantsPicture = true;
    return true;
  }

  /** What the worker asked to see, as words of its next question; a picture goes along with them (`show`). */
  protected async eyes(): Promise<string> {
    const { page } = this;
    const full = this.wantsFull && page.full ? await this.wait(page.full()) : null;
    const picture = this.wantsPicture ? await this.wait(page.picture?.() ?? Promise.resolve('there is none here')) : null;
    this.wantsFull = this.wantsPicture = this.paused = false;
    this.shot = typeof picture === 'string' ? null : picture;
    const seen = picture === null ? '' : typeof picture === 'string' ? `NO PICTURE: ${picture}\n` : `The PICTURE of the screen as it is now, ${picture.width} x ${picture.height}, is attached.\n`;
    return `${seen}${full ? `EVERYTHING ON THE SCREEN:\n${full.join('\n')}\n` : ''}`;
  }

  /** The next question. Only the newest picture travels. */
  protected show(content: string): void {
    for (const message of this.messages) delete message.picture;
    this.messages.push({ role: 'user', content, ...(this.shot ? { picture: this.shot } : {}) });
    this.shot = null;
  }
}
