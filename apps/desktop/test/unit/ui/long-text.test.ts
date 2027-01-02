// A text file of any length (the owner, 25.12.2026): its bytes come in pieces of 1 MiB, its text in blocks of whole lines.
// A character or a line that lies across a piece's border reads as if there were none. A file at its path can change
// while it is read: it keeps the size it was opened with.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GIVE_UP_MS, type PieceDeps } from '../../../src/ui/lib/files.ts';
import { pieceAt } from '../../../src/ui/lib/file-piece.ts';
import { BLOCK, LINES, TextBlocks, encodingOf, type Block } from '../../../src/ui/workspace/long-text/blocks.ts';
import { FileBytes, PIECE } from '../../../src/ui/workspace/long-text/bytes.ts';

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A file in memory, answering as files.piece does; `most` bytes at a time. */
function stored(bytes: Uint8Array, most = PIECE) {
  const asked: number[] = [];
  return { asked, file: new FileBytes(async (offset) => { asked.push(offset); return { bytes: bytes.slice(offset, offset + most), size: bytes.length }; }) };
}

async function opened(bytes: Uint8Array): Promise<TextBlocks> {
  const text = await TextBlocks.open(stored(bytes).file);
  assert.ok(text, 'it is text');
  return text;
}

async function forward(text: TextBlocks): Promise<Block[]> {
  const blocks: Block[] = [];
  for (let block = await text.after(text.first); block; block = await text.after(block.end)) blocks.push(block);
  return blocks;
}

async function backward(text: TextBlocks): Promise<Block[]> {
  const blocks: Block[] = [];
  for (let block = await text.before(text.size); block; block = await text.before(block.start)) blocks.unshift(block);
  return blocks;
}

/** Both ways through the file: no gap, no overlap, and together exactly `words`. */
async function readsAs(bytes: Uint8Array, words: string): Promise<void> {
  const text = await opened(bytes);
  for (const blocks of [await forward(text), await backward(text)]) {
    assert.equal(blocks[0]!.start, text.first);
    assert.equal(blocks.at(-1)!.end, bytes.length);
    blocks.slice(1).forEach((block, index) => assert.equal(block.start, blocks[index]!.end));
    blocks.forEach((block, index) => {
      assert.ok(block.end - block.start <= BLOCK && block.end > block.start);
      assert.ok(block.text.split('\n').length <= LINES + 1);
      assert.deepEqual([block.opens, block.closes], [index === 0, index === blocks.length - 1]);
    });
    assert.ok(blocks.map((block) => block.text).join('') === words, 'the blocks together are the file');
  }
}

test('a file that grows while it is read ends where it did when it was opened; one that got shorter says so', async () => {
  let bytes = new Uint8Array(2 * PIECE + 100).fill(65);
  const now = () => new FileBytes(async (offset) => ({ bytes: bytes.slice(offset, offset + PIECE), size: bytes.length }));
  const file = now();
  assert.equal((await file.read(2 * PIECE, 3 * PIECE)).length, 100);
  bytes = new Uint8Array(4 * PIECE).fill(66);
  assert.equal((await file.read(PIECE, PIECE + 10)).length, 10);
  assert.equal(await file.size(), 2 * PIECE + 100);
  assert.equal((await file.read(2 * PIECE, 3 * PIECE)).length, 100, 'the last piece stays as it was');
  assert.equal(await now().size(), 4 * PIECE, 'opened again: all of it');

  const cut = now();
  await cut.size();
  bytes = bytes.slice(0, PIECE);
  await assert.rejects(cut.read(PIECE, PIECE + 10), /changed on disk/);
});

test('a piece that failed is asked for again by the next read', async () => {
  let calls = 0;
  const file = new FileBytes(async () => { if (++calls === 1) throw new Error('gone'); return { bytes: utf8('here'), size: 4 }; });
  await assert.rejects(file.read(0, 4), /gone/);
  assert.deepEqual(await file.read(0, 4), utf8('here'));
});

test('a lost connection is waited out, a refusal is not, and a closed view ends it', async () => {
  let clock = 0;
  const waits: number[] = [];
  const answering = (answers: (Error | { data: string; size: number; mime: string })[]): PieceDeps => ({
    rpc: { call: async () => { const next = answers.length > 1 ? answers.shift()! : answers[0]!; if (next instanceof Error) throw next; return next; } } as unknown as PieceDeps['rpc'],
    wait: async (ms) => { waits.push(ms); clock += ms; },
    now: () => clock,
  });
  const lost = new Error('no connection');
  const piece = { data: Buffer.from('abc').toString('base64'), size: 3, mime: 'text/plain' };
  assert.deepEqual(await pieceAt('f', 0, undefined, answering([lost, lost, piece])), { bytes: utf8('abc'), size: 3, mime: 'text/plain' });
  assert.equal(waits.length, 2);
  await assert.rejects(pieceAt('f', 0, undefined, answering([Object.assign(new Error('no such file'), { code: 'not_found' })])), /no such file/);
  assert.equal(waits.length, 2, 'a refusal is not asked again');
  await assert.rejects(pieceAt('f', 0, () => false, answering([lost])), /no connection/);
  assert.equal(waits.length, 3);
  const before = clock;
  await assert.rejects(pieceAt('f', 0, undefined, answering([lost])), /no connection/);
  assert.ok(clock - before >= GIVE_UP_MS, 'it gives up only after its time');
});

test('characters of two, three and four bytes lie across the piece border at every place', async () => {
  const lines = Array.from({ length: 30_000 }, (_, nr) => `${nr} Grüße für 5 € 😀 aus Wien\n`).join('');
  for (let shift = 0; shift < 5; shift++) await readsAs(utf8('x'.repeat(shift) + lines), 'x'.repeat(shift) + lines);
});

test('UTF-16 both ways round, its pairs whole, and a line feed that only looks like one', async () => {
  const words = `${'Ċ Zeile 😀 ਊ\n'.repeat(9_000)}${'😀'.repeat(20_000)}`; // U+010A and U+0A0A hold the byte 10
  const little = Buffer.from(`\uFEFF${words}`, 'utf16le');
  await readsAs(new Uint8Array(little), words);
  await readsAs(new Uint8Array(Buffer.from(little).swap16()), words);
});

test('one stray byte in a log takes nothing from the rest: a control character, half a letter, a sign that stood broken in it', async () => {
  const words = 'Grüße aus Österreich – fertig\n'.repeat(500);
  for (const stray of [7, 26, 1, 11, 14]) {
    const sign = String.fromCharCode(stray);
    await readsAs(utf8(`${words}${sign}${words}`), `${words}${sign}${words}`);
  }
  await readsAs(new Uint8Array([0xbc, ...utf8(words)]), `\uFFFD${words}`);
  await readsAs(utf8('name: M\uFFFDller\n'.repeat(5)), 'name: M\uFFFDller\n'.repeat(5));
  assert.equal(encodingOf(new Uint8Array([...utf8(words), 0])), null, 'a zero byte stands in no text');
});
