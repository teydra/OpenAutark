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
  /** How high the page is right now, spacers and all. */
  page(): number;
  /** Draws exactly these blocks and answers with drawn() once they stand. */
  draw(blocks: readonly Block[]): void;
  /** Sets the spacers; `top` only when the scroll position has to move. */
  place(layout: Layout, top: number | null): void;
  phase(phase: Phase): void;
}

/** A place to open at: the file's start or end, or this many pixels below the line that holds the byte `at`. */
export type Spot = 'start' | 'end' | { at: number; into: number };

type Found = { blocks: readonly Block[]; place: Place | null };

export class TextScroll {
  readonly #bytes: FileBytes;
  readonly #screen: Screen;
  #text: TextBlocks | null = null;
  #blocks: readonly Block[] = [];
  #layout: Layout | null = null;
  /** Where the blocks being drawn stand, when they are a fresh run. */
  #place: Place | null = null;
  /** The scroll position last seen, to tell the person's scrolling from the browser's. */
  #top = 0;
  #busy = false;
  /** What the read on its way, or the one that failed, is for. */
  #doing: Step['do'] | 'go' = 'go';
  /** Where the view stood when it was asked for. */
  #askedAt = 0;
  #drawing = false;
  #failed: (() => void) | null = null;
  /** Counts the reads: the answer of one that was overtaken is dropped. */
  #turn = 0;
  #ended = false;

  constructor(bytes: FileBytes, screen: Screen) { this.#bytes = bytes; this.#screen = screen; }

  get ended(): boolean { return this.#ended; }

  /** Shows this place at the view's top; one past the file's end shows the end. */
  go(to: Spot): void {
    void this.#read(async (text) => {
      const from = to === 'end' ? null : await text.after(to === 'start' ? text.first : await text.borderAt(to.at));
      const block = from ?? await text.before(text.size);
      return { blocks: block ? [block] : [], place: !from ? 'end' : typeof to === 'object' ? to.into : 0 };
    }, () => this.go(to), 'go');
  }

  /** The view was scrolled or changed its size: reads on, or takes out what is far. */
  moved(): void {
    const view = this.#screen.view();
    if (this.#pulled(view)) return; // its new heights are about to come
    this.#top = view.top;
    if (this.#drawing || this.#ended || !this.#text || !this.#layout || !view.height) return;
    const step = nextStep(this.#layout, view, this.#text);
    if (this.#busy && this.#doing === 'go') return;
    // a read that waits for the connection, or failed, gives way to another step only: the text above is there while the one below is not.
    // After a jump that failed, a place more than a view away is another one
    const same = !step || (step.do === this.#doing && (this.#busy || step.do !== 'jump' || Math.abs(view.top - this.#askedAt) <= view.height));
    if ((this.#busy || this.#failed) && same) return;
    if (step) { void this.#read((text) => this.#step(text, step), () => this.moved(), step.do); return; }
    const [from, to] = near(this.#layout, view);
    if (to - from < this.#blocks.length) this.#draw({ blocks: this.#blocks.slice(from, to), place: null });
  }

  /** `blocks` stand on the page, each this high (also when they only changed their height). */
  drawn(blocks: readonly Block[], heights: readonly number[]): void {
    const view = this.#screen.view();
    if (!this.#text || !blocks.length || blocks !== this.#blocks || !view.height) return; // older blocks, or a hidden tab: it measures nothing
    const spans = blocks.map((block, index) => ({ start: block.start, end: block.end, height: heights[index]! }));
    const stood = this.#place === null && this.#pulled(view) ? { top: this.#top, height: view.height } : view;
    const { layout, top } = settle(this.#layout, spans, stood, this.#text, this.#place);
    this.#layout = layout;
    this.#place = null;
    this.#drawing = false;
    this.#screen.place(layout, Math.abs(top - view.top) < 0.5 ? null : top);
    this.#top = this.#screen.view().top;
    this.moved();
  }

  /** How high the page was below the spacer above: held free while blocks change, so the browser does not pull the position up. */
  room(): number { return this.#layout ? this.#layout.below + this.#layout.spans.reduce((sum, span) => sum + span.height, 0) : 0; }

  /** How far into the file the view reaches, and the file's size; null before anything stands. */
  reached(): { at: number; size: number } | null {
    const view = this.#screen.view();
    return this.#layout && this.#text ? { at: Math.round(byteAt(this.#layout, view.top + view.height, this.#text)), size: this.#text.size } : null;
  }

  /** The place the person is at, to open there again: the end when they are there. Null before anything stands, and in a hidden tab. */
  here(): Spot | null {
    const view = this.#screen.view();
    if (!this.#layout || !this.#text || !view.height) return null;
    const { above, spans } = this.#layout;
    if (spans.at(-1)!.end >= this.#text.size && view.top + view.height > above + this.room() - 2) return 'end';
    let into = view.top - above;
    for (const span of into < 0 ? [] : spans) {
      if (into < span.height) return { at: span.start, into };
      into -= span.height;
    }
    return { at: Math.round(byteAt(this.#layout, view.top, this.#text)), into: 0 };
  }

  /** After a failure: the same step once more. */
  again(): void {
    const failed = this.#failed;
    if (!failed) return;
    this.#failed = null;
    this.#screen.phase({ is: 'ready' }); // the person may have scrolled to where nothing is missing
    failed();
  }

  stop(): void { this.#ended = true; }

  /** The page got shorter under the view (a wider pane, smaller letters), so the browser pulled the position up: nobody scrolled. */
  #pulled(view: View): boolean { return view.top < this.#top && view.top + view.height >= this.#screen.page() - 2; }

  #draw(found: Found): void {
    this.#blocks = found.blocks;
    this.#place = found.place;
    this.#drawing = found.blocks.length > 0;
    this.#screen.draw(found.blocks);
  }

  async #read(work: (text: TextBlocks) => Promise<Found>, retry: () => void, doing: Step['do'] | 'go'): Promise<void> {
    const turn = ++this.#turn;
    this.#doing = doing;
    this.#askedAt = this.#screen.view().top;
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
    const asked = this.#screen.view(); // the person may scroll on while it is read
    const block = step.do === 'jump' ? await text.after(await text.borderAt(step.at)) : null;
    if (block) return { blocks: [block], place: { top: asked.top } };
    const last = await text.before(text.size);
    if (!last) throw new Error('The file ended early.');
    return { blocks: [last], place: { bottom: asked.top + asked.height } };
  }
}
