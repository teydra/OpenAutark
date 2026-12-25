// Scrolling through a text of any length (the owner, 25.12.2026), on a page made of numbers: every line is 20 px high and
// the scroll position is held between 0 and the page's end, as a browser does it. What the person reads never jumps, no
// line is missing, and only a few blocks stand on the page, however long the file.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block } from '../../../src/ui/workspace/long-text/blocks.ts';
import { FileBytes, PIECE, type AskPiece } from '../../../src/ui/workspace/long-text/bytes.ts';
import { TextScroll, type Phase, type Screen } from '../../../src/ui/workspace/long-text/scroll.ts';
import type { Layout } from '../../../src/ui/workspace/long-text/window.ts';

const LINE = 20;
/** Every line is 64 bytes and starts with its number, so any piece of a file of any size can be made on the spot. */
const WIDTH = 64;
const lineOf = (nr: number) => `${String(nr).padStart(12, '0')} ${'.'.repeat(WIDTH - 14)}\n`;

function numbered(lines: number): AskPiece {
  const size = lines * WIDTH;
  return async (offset) => {
    const end = Math.min(size, offset + PIECE);
    const first = Math.floor(offset / WIDTH);
    let text = '';
    for (let nr = first; nr * WIDTH < end; nr++) text += lineOf(nr);
    return { bytes: new TextEncoder().encode(text).slice(offset - first * WIDTH, end - first * WIDTH), size };
  };
}

/** The page: spacer, blocks, spacer. */
class Page implements Screen {
  top = 0;
  height = 800;
  /** Pixels per line; a narrower page has higher ones. */
  line = LINE;
  above = 0;
  below = 0;
  blocks: readonly Block[] = [];
  phases: Phase[] = [];
  /** The most blocks that ever stood here, and how often the scroll position was moved. */
  most = 0;
  moves = 0;
  readonly text: TextScroll;

  constructor(ask: AskPiece) { this.text = new TextScroll(new FileBytes(ask), this); }

  view() { return { top: this.top, height: this.height }; }
  phase(phase: Phase) { this.phases.push(phase); }
  draw(blocks: readonly Block[]) {
    this.blocks = blocks;
    this.most = Math.max(this.most, blocks.length);
    this.below = this.text.room();
    this.#clamp();
    // Preact draws a moment later, never inside the call
    queueMicrotask(() => { if (this.blocks === blocks) this.measured(); });
  }
  place(layout: Layout, top: number | null) {
    this.above = layout.above;
    this.below = layout.below;
    if (top !== null) { this.top = top; this.moves++; }
    this.#clamp();
  }

  heightOf(block: Block) { return (block.text.split('\n').length - 1) * this.line; }
  measured() { this.text.drawn(this.blocks, this.blocks.map((block) => this.heightOf(block))); }
  total() { return this.above + this.blocks.reduce((sum, block) => sum + this.heightOf(block), 0) + this.below; }
  #clamp() { this.top = Math.max(0, Math.min(this.top, this.total() - this.height)); }

  async scrollBy(px: number) { this.top += px; this.#clamp(); this.text.moved(); await this.rest(); }
  async scrollTo(top: number) { this.top = top; this.#clamp(); this.text.moved(); await this.rest(); }
  /** Until nothing is read or drawn any more. */
  async rest() { for (let i = 0; i < 40; i++) await new Promise((done) => { setImmediate(done); }); }

  /** The line at `y` of the view, with its fraction; null over a spacer. */
  lineAt(y = 0): number | null {
    let left = this.top + y - this.above;
    if (left < 0) return null;
    for (const block of this.blocks) {
      if (left < this.heightOf(block)) return block.start / WIDTH + left / this.line;
      left -= this.heightOf(block);
    }
    return null;
  }
}

async function opened(lines: number): Promise<Page> {
  const page = new Page(numbered(lines));
  page.text.go('start');
  await page.rest();
  return page;
}
const about = (is: number | null, should: number, what: string, off = 0.01) => assert.ok(is !== null && Math.abs(is - should) < off, `${what}: line ${is}, not ${should}`);

const HALF_GB = (512 * 1024 * 1024) / WIDTH;

test('the start of a file of 512 MB stands at once, from its first piece', async () => {
  const asked: number[] = [];
  const ask = numbered(HALF_GB);
  const page = new Page((offset) => { asked.push(offset); return ask(offset); });
  page.text.go('start');
  await page.rest();
  about(page.lineAt(), 0, 'at the top');
  assert.ok(page.lineAt(page.height - 1) !== null, 'the view is full');
  assert.deepEqual(asked, [0]);
  assert.deepEqual(page.phases.at(-1), { is: 'ready' });
  assert.ok(page.total() < 33_000_000, 'no browser cuts the page off');
});

test('scrolling moves the text by exactly as much, down and up again', async () => {
  const page = await opened(HALF_GB);
  let line = 0;
  for (let i = 0; i < 400; i++) { await page.scrollBy(730); line += 730 / LINE; about(page.lineAt(), line, `down, step ${i}`); }
  for (let i = 0; i < 400; i++) { await page.scrollBy(-730); line -= 730 / LINE; about(page.lineAt(), line, `up, step ${i}`); }
  about(page.lineAt(), 0, 'back at the top');
  assert.equal(page.top, 0);
  assert.ok(page.most <= 20, `${page.most} blocks at most`);
});

test('through a whole file no line is missing, and its end is the end', async () => {
  const lines = 30_000;
  const page = await opened(lines);
  const seen = new Set<number>();
  for (let i = 0; i < 2_000; i++) {
    for (let y = 0; y < page.height; y += LINE) { const line = page.lineAt(y); if (line !== null) seen.add(Math.floor(line)); }
    const before = page.lineAt();
    await page.scrollBy(page.height - LINE);
    if (page.lineAt() === before) break;
  }
  assert.equal(seen.size, lines);
  assert.equal(page.blocks.at(-1)!.closes, true);
  about(page.lineAt(page.height - 1), lines - 1 / LINE, 'the last line stands at the bottom');
});

test('End and Start go there directly', async () => {
  const page = await opened(HALF_GB);
  page.text.go('end');
  await page.rest();
  about(page.lineAt(page.height - 1), HALF_GB - 1 / LINE, 'the end');
  assert.deepEqual(page.text.reached(), { at: HALF_GB * WIDTH, size: HALF_GB * WIDTH });
  let line = page.lineAt()!;
  for (let i = 0; i < 200; i++) { await page.scrollBy(-610); line -= 610 / LINE; about(page.lineAt(), line, `up from the end, step ${i}`); }
  page.text.go('start');
  await page.rest();
  about(page.lineAt(), 0, 'the start');
  assert.equal(page.top, 0);
});

test('the scroll bar pulled far away shows that part of the file, and on from there', async () => {
  const page = await opened(HALF_GB);
  for (const part of [0.5, 0.9, 0.2]) {
    await page.scrollTo(page.total() * part);
    const line = page.lineAt();
    assert.ok(line !== null && Math.abs(line / HALF_GB - part) < 0.02, `at ${part}: line ${line}`);
    await page.scrollBy(500);
    about(page.lineAt(), line + 500 / LINE, 'on from there');
  }
  await page.scrollTo(page.total());
  about(page.lineAt(page.height - 1), HALF_GB - 1 / LINE, 'pulled to the bottom: the end');
  await page.scrollTo(0);
  about(page.lineAt(), 0, 'pulled to the top: the start');
});

test('up to the top from the middle ends at the first line', async () => {
  const lines = 60_000;
  const page = await opened(lines);
  await page.scrollTo(page.total() / 2);
  let line = page.lineAt()!;
  for (let i = 0; i < 3_000 && page.top > 0; i++) {
    await page.scrollBy(-900);
    line = Math.max(0, line - 900 / LINE);
    about(page.lineAt(), line, `step ${i}`);
  }
  about(page.lineAt(), 0, 'the first line');
});

test('a page that gets narrower keeps the line the person reads', async () => {
  const page = await opened(HALF_GB);
  for (let i = 0; i < 60; i++) await page.scrollBy(700);
  const line = page.lineAt()!;
  page.line = 2 * LINE;
  page.measured();
  await page.rest();
  about(page.lineAt(), line, 'higher lines');
  page.line = LINE;
  page.measured();
  await page.rest();
  about(page.lineAt(), line, 'and back');
});

test('a read that failed says why, and Try again goes on where it was', async () => {
  const ask = numbered(HALF_GB);
  let broken = false;
  const page = new Page(async (offset) => { if (broken) throw new Error('no connection'); return ask(offset); });
  page.text.go('start');
  await page.rest();
  broken = true;
  for (let i = 0; i < 2_000 && page.phases.at(-1)!.is !== 'failed'; i++) await page.scrollBy(700);
  const last = page.phases.at(-1)!;
  assert.ok(last.is === 'failed' && /no connection/.test(String(last.error)));
  const line = page.lineAt();
  broken = false;
  page.text.again();
  await page.rest();
  assert.deepEqual(page.phases.at(-1), { is: 'ready' });
  if (line !== null) about(page.lineAt(), line, 'the same place');
  await page.scrollBy(700);
  assert.ok(page.lineAt() !== null, 'and on');
});

test('a jump overtakes a slower read', async () => {
  const ask = numbered(HALF_GB);
  let hold: (() => void) | null = null;
  let slow = false;
  const page = new Page(async (offset) => { if (slow && offset) await new Promise<void>((done) => { hold = done; }); return ask(offset); });
  page.text.go('start');
  await page.rest();
  slow = true;
  page.text.go('end');
  await page.rest();
  page.text.go('start');
  await page.rest();
  hold!();
  await page.rest();
  about(page.lineAt(), 0, 'the later wish holds');
});

test('a file that is no text, an empty one, and one shorter than the view', async () => {
  const no = new Page(async () => ({ bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0]), size: 7 }));
  no.text.go('start');
  await no.rest();
  assert.deepEqual(no.phases.at(-1), { is: 'no-text' });
  const empty = await opened(0);
  assert.deepEqual([empty.phases.at(-1), empty.blocks.length], [{ is: 'ready' }, 0]);
  const short = await opened(3);
  assert.deepEqual([short.top, short.above, short.below, short.blocks.length], [0, 0, 0, 1]);
});
