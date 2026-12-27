// A text file of any length (the owner, 25.12.2026): its bytes come in pieces of 1 MiB, its text in blocks of whole lines.
// A character or a line that lies across a piece's border reads as if there were none. A file at its path can change
// while it is read: it keeps the size it was opened with.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GIVE_UP_MS, type PieceDeps } from '../../../src/ui/lib/files.ts';
import { pieceAt, piecePathAt } from '../../../src/ui/lib/file-piece.ts';
import { BLOCK, LINES, TextBlocks, encodingOf, type Block } from '../../../src/ui/workspace/long-text/blocks.ts';
import { RpcError } from '../../../src/ui/lib/rpc-error.ts';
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

test('bytes across a piece border come in one, and a piece held is not asked for twice', async () => {
  const bytes = new Uint8Array(3 * PIECE + 77).map((_, index) => index % 251);
  const { file, asked } = stored(bytes);
  assert.deepEqual(await file.read(PIECE - 5, PIECE + 5), bytes.slice(PIECE - 5, PIECE + 5));
  assert.deepEqual(await file.read(3 * PIECE + 70, 9 * PIECE), bytes.slice(3 * PIECE + 70));
  assert.equal((await file.read(9 * PIECE, 10 * PIECE)).length, 0);
  assert.deepEqual(asked, [0, PIECE, 3 * PIECE]);
  await file.read(0, 10);
  assert.equal(asked.length, 3);
});

test('only the last pieces stay in memory', async () => {
  const { file, asked } = stored(new Uint8Array(8 * PIECE));
  for (let nr = 0; nr < 8; nr++) await file.read(nr * PIECE, nr * PIECE + 1);
  await file.read(0, 1);
  assert.deepEqual(asked, [0, 1, 2, 3, 4, 5, 6, 7, 0].map((nr) => nr * PIECE));
});

test('a short answer is filled up; a file that ends before its size says so', async () => {
  const bytes = new Uint8Array(PIECE + 9).map((_, index) => index % 13);
  assert.deepEqual(await stored(bytes, 300_000).file.read(0, bytes.length), bytes);
  const cut = new FileBytes(async (offset) => ({ bytes: bytes.slice(offset, 1_000), size: bytes.length }));
  await assert.rejects(cut.read(0, 10), /ended early/);
});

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

test('a file at a path: its PC goes along, and a PC that is offline or a path that holds no file says so at once', async () => {
  const calls: unknown[] = [];
  let next: unknown = { data: Buffer.from('abc').toString('base64'), size: 9 };
  const deps = {
    rpc: { call: async (...call: unknown[]) => { calls.push(call); if (next instanceof Error) throw next; return next; } } as never,
    wait: async () => assert.fail('nothing to wait for'),
    now: () => 0,
  };
  const wanted = () => true;
  assert.deepEqual(await piecePathAt({ path: 'C:\\a.log' }, 5, wanted, deps), { bytes: utf8('abc'), size: 9 });
  await piecePathAt({ path: '/a.log', device: 'dev_a' }, 0, wanted, deps);
  assert.deepEqual(calls, [['files.piecePath', { path: 'C:\\a.log', offset: 5 }], ['files.piecePath', { path: '/a.log', offset: 0, device: 'dev_a' }]]);
  for (const refusal of [{ code: 'unavailable', message: 'dev_a is offline.', details: { deviceId: 'dev_a', reachable: false } }, { code: 'conflict', message: 'This path is not a file.' }] as const) {
    next = new RpcError(refusal);
    await assert.rejects(piecePathAt({ path: '/a.log', device: 'dev_a' }, 0, wanted, deps), (error) => error === next);
  }
});

test('how a text is written is read from its start', () => {
  assert.deepEqual(encodingOf(utf8('plain')), { encoding: 'bytes', first: 0 });
  assert.deepEqual(encodingOf(new Uint8Array([0xef, 0xbb, 0xbf, 65])), { encoding: 'bytes', first: 3 });
  assert.deepEqual(encodingOf(new Uint8Array([0xff, 0xfe, 65, 0])), { encoding: 'utf-16le', first: 2 });
  assert.deepEqual(encodingOf(new Uint8Array([0xfe, 0xff, 0, 65])), { encoding: 'utf-16be', first: 2 });
  assert.deepEqual(encodingOf(Buffer.from('Gr\xfc\xdfe aus Wien', 'latin1')), { encoding: 'bytes', first: 0 });
  assert.equal(encodingOf(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])), null, 'a zip is no text');
  assert.equal(encodingOf(new Uint8Array(100).fill(0xc8)), null, 'mostly high bytes are data');
  assert.equal(encodingOf(new Uint8Array(1_000).fill(1)), null, 'mostly control characters too');
  const cut = utf8('€'.repeat(30_000)).slice(0, 64 * 1024);
  assert.deepEqual(encodingOf(cut), { encoding: 'bytes', first: 0 }, 'the head may end inside a character');
  assert.deepEqual(encodingOf(new Uint8Array(0)), { encoding: 'bytes', first: 0 }, 'an empty file is an empty text');
});

test('characters of two, three and four bytes lie across the piece border at every place', async () => {
  const lines = Array.from({ length: 30_000 }, (_, nr) => `${nr} Grüße für 5 € 😀 aus Wien\n`).join('');
  for (let shift = 0; shift < 5; shift++) await readsAs(utf8('x'.repeat(shift) + lines), 'x'.repeat(shift) + lines);
});

test('a line longer than a block is cut between two characters, never inside one', async () => {
  for (const sign of ['ü', '€', '😀']) {
    const words = `a${sign.repeat(60_000)}\nend`;
    await readsAs(utf8(words), words);
  }
});

test('UTF-16 both ways round, its pairs whole, and a line feed that only looks like one', async () => {
  const words = `${'Ċ Zeile 😀 ਊ\n'.repeat(9_000)}${'😀'.repeat(20_000)}`; // U+010A and U+0A0A hold the byte 10
  const little = Buffer.from(`\uFEFF${words}`, 'utf16le');
  await readsAs(new Uint8Array(little), words);
  await readsAs(new Uint8Array(Buffer.from(little).swap16()), words);
});

test('older Western text, also when it starts only further on in the file', async () => {
  const words = 'Schöne Grüße aus Österreich\r\n'.repeat(4_000);
  await readsAs(new Uint8Array(Buffer.from(words, 'latin1')), words.replaceAll('\r\n', '\n'));
  const late = `${'plain letters\n'.repeat(6_000)}${'Müller, Größe, Straße\n'.repeat(3_000)}`;
  await readsAs(new Uint8Array(Buffer.from(late, 'latin1')), late);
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

test('UTF-8 and older Western letters in one log, each part as it is', async () => {
  const old = 'Müller, Größe, Straße\n'.repeat(3_000);
  const now = 'Grüße aus Österreich – fertig\n'.repeat(3_000);
  const text = await opened(new Uint8Array([...Buffer.from(old, 'latin1'), ...utf8(now)]));
  const words = (await forward(text)).map((block) => block.text).join('');
  assert.ok(words.startsWith(old.slice(0, 40_000)) && words.endsWith(now.slice(-40_000)));
});

test('line ends of Windows and of old Macs, empty lines, no line end at the end', async () => {
  await readsAs(utf8('a\r\n\r\nb\rc\n\n\nd'), 'a\n\nb\nc\n\n\nd');
  const mac = 'one line\r'.repeat(20_000);
  await readsAs(utf8(mac), mac.replaceAll('\r', '\n'));
  await readsAs(utf8('\n'.repeat(5_000)), '\n'.repeat(5_000));
});

test('an empty file holds no block', async () => {
  const text = await opened(new Uint8Array(0));
  assert.equal(await text.after(text.first), null);
  assert.equal(await text.before(text.size), null);
});

test('a place in the file is moved to the start of its line', async () => {
  const words = Array.from({ length: 200_000 }, (_, nr) => `${String(nr).padStart(9, '0')}\n`).join('');
  const text = await opened(utf8(words));
  assert.equal(await text.borderAt(1_234_567), 1_234_560);
  assert.equal(await text.borderAt(0), 0);
  assert.equal(await text.borderAt(9e12), words.length);
  const long = await opened(utf8('€'.repeat(100_000)));
  assert.equal((await long.borderAt(150_001)) % 3, 0, 'inside one long line: the next character');
});
