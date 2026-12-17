// tasks.addLine and the files of a send: they go on the first line's to-do only. When that write fails, the answer says the files
// reached no task (`keepFiles`), so the field keeps them for the retry; when it stands, they are used up – even if a later line fails.
// Owns: these assertions only. Never: the line rule or the stored files (add-line.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLine } from '../../../src/runtime/tasks/line.ts';

const now = Date.parse('2026-03-26T06:00Z');
const attachments = [{ fileId: 'f1', name: 'quote.pdf', mime: 'application/pdf', size: 1 }];

/** Services whose n-th task write (0-based) fails for every n in `failing`. */
function send(failing: number[], text: string) {
  let count = 0;
  const s = {
    clock: { now: () => now }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) }, db: { get() {} }, org: { list: () => [] },
    tasks: {
      get() {},
      create(task: object) {
        if (failing.includes(count++)) throw new Error('write failed');
        return { ...task, id: `t${count}`, steps: [], status: 'open', rev: 1 };
      },
    },
  };
  return addLine(s as never, { text, clientId: 'c', attachments }, 'human').then((result) => ({ result }));
}

test('the first line fails, a later one stands: the answer says the files reached no task', async () => {
  const { result } = await send([0], 'Review\nShop');
  assert.deepEqual(result.failed, ['Review']);
  assert.equal(result.keepFiles, true);
});

test('the first line stands, a later one fails: the files are used up, nothing to keep', async () => {
  const { result } = await send([1], 'Review\nShop');
  assert.deepEqual(result.failed, ['Shop']);
  assert.equal(result.keepFiles, undefined);
});

test('two lines with one title: only a failed first line keeps the files', async () => {
  assert.equal((await send([0], 'Shop\nShop')).result.keepFiles, true);
  assert.equal((await send([1], 'Shop\nShop')).result.keepFiles, undefined);
});
