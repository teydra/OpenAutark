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
  /** Lines before this byte are three times as high, so a guess from the ones after it is wrong. */
  tall = 0;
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
  page() { return this.above + this.blocks.reduce((sum, block) => sum + this.heightOf(block), 0) + this.below; }
  phase(phase: Phase) { this.phases.push(phase); }
  draw(blocks: readonly Block[]) {
    this.blocks = blocks;
    this.most = Math.max(this.most, blocks.length);
    this.below = this.text.room();
    this.clamp();
    // Preact draws a moment later, never inside the call
    queueMicrotask(() => { if (this.blocks === blocks) this.measured(); });
  }
  place(layout: Layout, top: number | null) {
    this.above = layout.above;
    this.below = layout.below;
    if (top !== null) { this.top = top; this.moves++; }
    this.clamp();
  }

  lineOf(block: Block) { return this.line * (block.start < this.tall ? 3 : 1); }
  heightOf(block: Block) { return (block.text.split('\n').length - 1) * this.lineOf(block); }
  measured() { this.text.drawn(this.blocks, this.blocks.map((block) => this.heightOf(block))); }
  clamp() { this.top = Math.max(0, Math.min(this.top, this.page() - this.height)); }

  async scrollBy(px: number) { this.top += px; this.clamp(); this.text.moved(); await this.rest(); }
  async scrollTo(top: number) { this.top = top; this.clamp(); this.text.moved(); await this.rest(); }
  /** Until nothing is read or drawn any more. */
  async rest() { for (let i = 0; i < 40; i++) await new Promise((done) => { setImmediate(done); }); }

  /** The line at `y` of the view, with its fraction; null over a spacer. */
  lineAt(y = 0): number | null {
    let left = this.top + y - this.above;
    if (left < 0) return null;
    for (const block of this.blocks) {
      if (left < this.heightOf(block)) return block.start / WIDTH + left / this.lineOf(block);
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

/** A page whose reads wait until `answer`, once `wait.on`. */
function slowly(lines: number) {
  const ask = numbered(lines);
  const held: (() => void)[] = [];
  const wait = { on: false };
  const page = new Page(async (offset) => { if (wait.on) await new Promise<void>((done) => { held.push(done); }); return ask(offset); });
  const answer = async () => { wait.on = false; held.splice(0).forEach((done) => done()); await page.rest(); };
  return { page, wait, answer };
}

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
  assert.ok(page.page() < 8_000_000, 'no browser cuts the page off, also where a phone draws four pixels for one');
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

test('the place the person is at opens again at that very line, and the end stays the end', async () => {
  const page = await opened(HALF_GB);
  assert.deepEqual(page.text.here(), { at: 0, into: 0 });
  await page.scrollTo(page.page() * 0.4);
  await page.scrollBy(333);
  const line = page.lineAt()!;
  const again = new Page(numbered(HALF_GB + 5_000)); // a log that has grown meanwhile
  again.text.go(page.text.here()!);
  await again.rest();
  about(again.lineAt(), line, 'the same line');

  page.text.go('end');
  await page.rest();
  assert.equal(page.text.here(), 'end');
  await page.scrollBy(-10);
  assert.notEqual(page.text.here(), 'end', 'a little above it is a place of its own');
  page.height = 0;
  assert.equal(page.text.here(), null, 'a hidden tab knows no place');

  const shorter = new Page(numbered(1_000));
  shorter.text.go({ at: (HALF_GB / 2) * WIDTH, into: 40 });
  await shorter.rest();
  about(shorter.lineAt(shorter.height - 1), 1_000 - 1 / LINE, 'a file that got shorter than that shows its end');
});

test('the scroll bar pulled far away shows that part of the file, and on from there', async () => {
  const page = await opened(HALF_GB);
  for (const part of [0.5, 0.9, 0.2]) {
    await page.scrollTo(page.page() * part);
    const line = page.lineAt();
    assert.ok(line !== null && Math.abs(line / HALF_GB - part) < 0.02, `at ${part}: line ${line}`);
    await page.scrollBy(500);
    about(page.lineAt(), line + 500 / LINE, 'on from there');
  }
  await page.scrollTo(page.page());
  about(page.lineAt(page.height - 1), HALF_GB - 1 / LINE, 'pulled to the bottom: the end');
  await page.scrollTo(0);
  about(page.lineAt(), 0, 'pulled to the top: the start');
});

test('up to the top from the middle ends at the first line', async () => {
  const lines = 60_000;
  const page = await opened(lines);
  await page.scrollTo(page.page() / 2);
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

test('the scroll bar pulled on while a jump is read: the text of the place it was let go at', async () => {
  for (const [first, then] of [[0.01, 0.8], [0.6, 0], [0.3, 1]] as const) {
    const { page, wait, answer } = slowly(HALF_GB);
    page.text.go('start');
    await page.rest();
    wait.on = true;
    const total = page.page();
    await page.scrollTo(total * first);
    await page.scrollTo(total * then);
    await answer();
    const line = page.lineAt(then === 1 ? page.height - 1 : 0);
    assert.ok(line !== null && Math.abs(line / HALF_GB - then) < 0.02, `${first}, then ${then}: line ${line}`);
  }
});

test('the scroll bar pulled through a slow file asks for the first place and the last, not for each on the way', async () => {
  const ask = numbered(HALF_GB);
  const asked: number[] = [];
  const held: (() => void)[] = [];
  let slow = false;
  const page = new Page(async (offset) => { asked.push(offset); if (slow) await new Promise<void>((done) => { held.push(done); }); return ask(offset); });
  page.text.go('start');
  await page.rest();
  slow = true;
  asked.length = 0;
  const total = page.page();
  for (let part = 0.1; part < 0.8; part += 0.02) await page.scrollTo(total * part);
  await page.scrollTo(total * 0.8);
  assert.equal(asked.length, 1, `${asked.length} pieces asked for on the way`);
  slow = false;
  held.forEach((done) => done());
  await page.rest();
  const line = page.lineAt();
  assert.ok(line !== null && Math.abs(line / HALF_GB - 0.8) < 0.02, `line ${line}`);
  assert.ok(asked.length < 8, `${asked.length} pieces in all`);
});

test('End on a slow connection, scrolled on meanwhile: the end still comes', async () => {
  const { page, wait, answer } = slowly(HALF_GB);
  page.text.go('start');
  await page.rest();
  wait.on = true;
  page.text.go('end');
  await page.rest();
  await page.scrollTo(page.page() * 0.3);
  await page.scrollBy(400);
  await answer();
  about(page.lineAt(page.height - 1), HALF_GB - 1 / LINE, 'the end');
});

test('a jump that failed holds up no other one, and does not ask again by itself', async () => {
  const ask = numbered(HALF_GB);
  let broken = false;
  let asked = 0;
  const page = new Page(async (offset) => { asked++; if (broken) throw new Error('no connection'); return ask(offset); });
  page.text.go('start');
  await page.rest();
  broken = true;
  await page.scrollTo(page.page() * 0.5);
  assert.equal(page.phases.at(-1)!.is, 'failed');
  const once = asked;
  page.height -= 12; // the line under the text grows by the message and "Try again"
  page.text.moved();
  page.height += 12;
  await page.scrollBy(-3);
  assert.equal(asked, once, 'the same place is not asked for again');
  broken = false;
  await page.scrollTo(page.page() * 0.7);
  assert.deepEqual(page.phases.at(-1), { is: 'ready' });
  const line = page.lineAt();
  assert.ok(line !== null && Math.abs(line / HALF_GB - 0.7) < 0.02, `line ${line}`);
});

test('the scroll bar pulled away while a read ahead waits for the connection: there at once', async () => {
  const ask = numbered(HALF_GB);
  let stuck = Infinity;
  const page = new Page((offset) => (offset === stuck ? new Promise(() => {}) : ask(offset)));
  page.text.go('start');
  await page.rest();
  stuck = PIECE;
  for (let i = 0; i < 2_000 && page.lineAt(page.height - 1) !== null; i++) await page.scrollBy(730);
  assert.equal(page.phases.at(-1)!.is, 'loading');
  await page.scrollTo(page.page() / 2);
  const line = page.lineAt();
  assert.ok(line !== null && Math.abs(line / HALF_GB - 0.5) < 0.1, `line ${line}`);
});

test('lower lines near the end of the file keep the place, whichever comes first: the scroll event or the new heights', async () => {
  for (const event of [false, true]) {
    for (const back of [0, 4_000]) {
      const page = await opened(HALF_GB);
      page.text.go('end');
      await page.rest();
      if (back) await page.scrollBy(-back);
      const line = page.lineAt()!;
      page.line = LINE / 2;
      page.clamp(); // the browser pulls the position up before anything is measured
      if (event) page.text.moved();
      page.measured();
      await page.rest();
      if (back) about(page.lineAt(), line, `${back} px above the end, event ${event}`);
      else about(page.lineAt(page.height - 1), HALF_GB - 1 / page.line, `the last line at the bottom, event ${event}`);
    }
  }
});

test('scrolled back while a read ahead waits, or after it failed: the text that was there a moment ago', async () => {
  for (const fails of [false, true]) {
    const ask = numbered(HALF_GB);
    let lost = false;
    const page = new Page((offset) => (!lost ? ask(offset) : fails ? Promise.reject(new Error('no connection')) : new Promise(() => {})));
    page.text.go('start');
    await page.rest();
    for (let i = 0; i < 30; i++) await page.scrollBy(730);
    lost = true;
    for (let i = 0; i < 2_000 && page.lineAt(page.height - 1) !== null; i++) await page.scrollBy(730);
    assert.equal(page.phases.at(-1)!.is, fails ? 'failed' : 'loading');
    for (let i = 0; i < 30; i++) { await page.scrollBy(-730); assert.ok(page.lineAt() !== null, `step ${i} back: an empty view`); }
  }
});

test('Try again after scrolling back: the message goes', async () => {
  const ask = numbered(HALF_GB);
  let broken = false;
  const page = new Page(async (offset) => { if (broken) throw new Error('no connection'); return ask(offset); });
  page.text.go('start');
  await page.rest();
  broken = true;
  for (let i = 0; i < 2_000 && page.phases.at(-1)!.is !== 'failed'; i++) await page.scrollBy(700);
  await page.scrollBy(-1_400);
  broken = false;
  page.text.again();
  await page.rest();
  assert.deepEqual(page.phases.at(-1), { is: 'ready' });
});

test('far higher lines before the middle than guessed: up to the first line without a jump', async () => {
  const lines = 20_000;
  const page = await opened(lines);
  page.tall = (lines / 2) * WIDTH;
  page.measured();
  await page.rest();
  await page.scrollTo(page.page() * 0.6);
  let line = page.lineAt()!;
  for (let i = 0; i < 3_000 && page.top > 0; i++) {
    await page.scrollBy(-900);
    const now = page.lineAt();
    assert.ok(now !== null && now <= line && line - now < 900 / LINE + 0.01, `step ${i}: from line ${line} to ${now}`);
    line = now;
  }
  about(page.lineAt(), 0, 'the first line');
  assert.equal(page.above, 0);
});

test('closed while a read runs: its answer draws nothing', async () => {
  const { page, wait, answer } = slowly(HALF_GB);
  wait.on = true;
  page.text.go('start');
  await page.rest();
  page.text.stop();
  await answer();
  assert.equal(page.blocks.length, 0);
});

test('a hidden tab measures nothing and stands where it was', async () => {
  const page = await opened(HALF_GB);
  for (let i = 0; i < 60; i++) await page.scrollBy(700);
  const line = page.lineAt()!;
  page.height = 0;
  page.line = 0;
  page.measured();
  page.text.moved();
  await page.rest();
  page.height = 800;
  page.line = LINE;
  page.measured();
  await page.rest();
  about(page.lineAt(), line, 'shown again');
});
