// Scrolling through a text of any length: reads the block the person is coming to, has it drawn, puts it in its place and
// takes far ones out again, one step after the other. It knows the page only as a Screen, so a test can be one.
// Owns: the order of these steps, a jump that overtakes an older read, and what failed. Never: the numbers (window.ts),
// the cuts (blocks.ts) or the DOM (LongText.tsx).

import { TextBlocks, type Block } from './blocks.ts';
import { PIECE, type FileBytes } from './bytes.ts';
import { byteAt, near, nextStep, settle, type Layout, type Place, type Step, type View } from './window.ts';

export type Phase = { is: 'loading' } | { is: 'ready' } | { is: 'no-text' } | { is: 'failed'; error: unknown };

export interface Screen {
  view(): View;
  /** Draws exactly these blocks and answers with drawn() once they stand. */
  draw(blocks: readonly Block[]): void;
  /** Sets the spacers; `top` only when the scroll position has to move. */
  place(layout: Layout, top: number | null): void;
  phase(phase: Phase): void;
}

type Found = { blocks: readonly Block[]; place: Place | null };

export class TextScroll {
  readonly #bytes: FileBytes;
  readonly #screen: Screen;
  #text: TextBlocks | null = null;
  #blocks: readonly Block[] = [];
  #layout: Layout | null = null;
  /** Where the blocks being drawn stand, when they are a fresh run. */
  #place: Place | null = null;
  #busy = false;
  #drawing = false;
  #failed: (() => void) | null = null;
  /** Counts the reads: the answer of one that was overtaken is dropped. */
  #turn = 0;
  #ended = false;

  constructor(bytes: FileBytes, screen: Screen) { this.#bytes = bytes; this.#screen = screen; }

  get ended(): boolean { return this.#ended; }

  /** Shows the file's start or end. */
  go(to: 'start' | 'end'): void {
    void this.#read(async (text) => {
      const block = to === 'start' ? await text.after(text.first) : await text.before(text.size);
      return { blocks: block ? [block] : [], place: to };
    }, () => this.go(to));
  }

  /** The view was scrolled or changed its size: reads on, or takes out what is far. */
  moved(): void {
    const view = this.#screen.view();
    if (this.#busy || this.#drawing || this.#failed || this.#ended || !this.#text || !this.#layout || !view.height) return;
    const step = nextStep(this.#layout, view, this.#text);
    if (step) { void this.#read((text) => this.#step(text, step), () => this.moved()); return; }
    const [from, to] = near(this.#layout, view);
    if (to - from < this.#blocks.length) this.#draw({ blocks: this.#blocks.slice(from, to), place: null });
  }

  /** `blocks` stand on the page, each this high (also when they only changed their height). */
  drawn(blocks: readonly Block[], heights: readonly number[]): void {
    const view = this.#screen.view();
    if (!this.#text || !blocks.length || blocks !== this.#blocks || !view.height) return; // older blocks, or a hidden tab: it measures nothing
    const spans = blocks.map((block, index) => ({ start: block.start, end: block.end, height: heights[index]! }));
    const { layout, top } = settle(this.#layout, spans, view, this.#text, this.#place);
    this.#layout = layout;
    this.#place = null;
    this.#drawing = false;
    this.#screen.place(layout, Math.abs(top - view.top) < 0.5 ? null : top);
    this.moved();
  }

  /** How high the page was below the spacer above: held free while blocks change, so the browser does not pull the position up. */
  room(): number { return this.#layout ? this.#layout.below + this.#layout.spans.reduce((sum, span) => sum + span.height, 0) : 0; }

  /** How far into the file the view reaches, and the file's size; null before anything stands. */
  reached(): { at: number; size: number } | null {
    const view = this.#screen.view();
    return this.#layout && this.#text ? { at: Math.round(byteAt(this.#layout, view.top + view.height, this.#text)), size: this.#text.size } : null;
  }

  /** After a failure: the same step once more. */
  again(): void {
    const failed = this.#failed;
    this.#failed = null;
    failed?.();
  }

  stop(): void { this.#ended = true; }

  #draw(found: Found): void {
    this.#blocks = found.blocks;
    this.#place = found.place;
    this.#drawing = found.blocks.length > 0;
    this.#screen.draw(found.blocks);
  }

  async #read(work: (text: TextBlocks) => Promise<Found>, retry: () => void): Promise<void> {
    const turn = ++this.#turn;
    const overtaken = () => turn !== this.#turn || this.#ended;
    this.#busy = true;
    this.#failed = null;
    this.#screen.phase({ is: 'loading' });
    try {
      this.#text ??= await TextBlocks.open(this.#bytes);
      const found = this.#text && await work(this.#text);
      if (overtaken()) return;
      this.#busy = false;
      this.#screen.phase({ is: found ? 'ready' : 'no-text' });
      if (found) this.#draw(found);
    } catch (error) {
      if (overtaken()) return;
      this.#busy = false;
      this.#failed = retry;
      this.#screen.phase({ is: 'failed', error });
    }
  }

  async #step(text: TextBlocks, step: Step): Promise<Found> {
    const blocks = this.#blocks;
    if (step.do === 'after' || step.do === 'before') {
      const onward = step.do === 'after';
      const edge = onward ? blocks.at(-1)!.end : blocks[0]!.start;
      const block = await (onward ? text.after(edge) : text.before(edge));
      if (!block) throw new Error('The file ended early.');
      this.#bytes.warm(onward ? block.end + PIECE / 2 : block.start - PIECE / 2); // the next piece is there before the person is
      const [from, to] = near(this.#layout!, this.#screen.view());
      return { blocks: onward ? [...blocks.slice(from), block] : [block, ...blocks.slice(0, to)], place: null };
    }
    const block = step.do === 'jump' ? await text.after(await text.borderAt(step.at)) : null;
    if (block) return { blocks: [block], place: 'view' };
    const last = await text.before(text.size);
    if (!last) throw new Error('The file ended early.');
    return { blocks: [last], place: 'bottom' };
  }
}
