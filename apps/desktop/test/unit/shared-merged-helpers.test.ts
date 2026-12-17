// The one helper where several copies stood: capped reading of a body and the snapshots' line difference.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromUtf8, readUpTo } from '../../src/shared/bytes.ts';
import { lineDiff } from '../../src/shared/text/change-list.ts';
import { isInside } from '../../src/runtime/system/paths.ts';

test('readUpTo: the whole body up to the cap, the first bytes and a cancel beyond it, a failed read thrown', async () => {
  let cancelled = 0;
  const body = (...parts: string[]) => new ReadableStream<Uint8Array>({
    start(controller) { for (const part of parts) controller.enqueue(new TextEncoder().encode(part)); controller.close(); },
    cancel() { cancelled++; },
  });
  const read = async (stream: ReadableStream<Uint8Array>, max: number) => {
    const { bytes, over } = await readUpTo(stream.getReader(), max);
    return [fromUtf8(bytes), over, bytes.byteLength === bytes.buffer.byteLength];
  };
  assert.deepEqual(await read(body('abc', 'de'), 5), ['abcde', false, true]);
  const long = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new TextEncoder().encode('abcd')); }, cancel() { cancelled++; } });
  assert.deepEqual(await read(long, 6), ['abcdab', true, true]);
  assert.equal(cancelled, 1, 'only the longer one is cancelled');
  await assert.rejects(read(new ReadableStream({ pull(controller) { controller.error(new Error('reset')); } }), 5), /reset/);
});

test('lineDiff: a multiset difference, each side in its own order', () => {
  assert.deepEqual(lineDiff(['a', 'a', 'b'], ['a', 'c']), { added: ['c'], removed: ['a', 'b'] });
});

test('isInside: the root itself and what lies below it, nothing beside or above', () => {
  assert.equal(isInside('/a/b', '/a/b'), true);
  assert.equal(isInside('/a/b', '/a/b/c'), true);
  assert.equal(isInside('/a/b', '/a/bc'), false);
  assert.equal(isInside('/a/b', '/a'), false);
});
