// Round 63 A: saves to one path made on the same stamp are decided one after the other – one wins, the other is a conflict.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PATH_OPS } from '../../../src/runtime/rpc/handlers/files-path.ts';

const dir = mkdtempSync(join(tmpdir(), 'autark-r63a-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const outcome = (r: PromiseSettledResult<unknown>): string => (r.status === 'fulfilled' ? 'ok' : (r.reason as { code?: string }).code ?? 'error');

test('two updates on the same stamp: one wins, one conflicts', async () => {
  const path = join(dir, 'update.txt');
  writeFileSync(path, 'base');
  const { stamp: base } = await PATH_OPS.read({ path });
  const results = await Promise.allSettled(['first', 'second'].map((text) => PATH_OPS.write({ path, base, text })));
  assert.deepEqual(results.map(outcome).sort(), ['conflict', 'ok']);
  const winner = results.findIndex((r) => r.status === 'fulfilled');
  assert.equal(readFileSync(path, 'utf8'), ['first', 'second'][winner]);
});

test('two creates (empty base): one wins, one conflicts', async () => {
  const path = join(dir, 'create.txt');
  const results = await Promise.allSettled(['first', 'second'].map((text) => PATH_OPS.write({ path, base: '', text })));
  assert.deepEqual(results.map(outcome).sort(), ['conflict', 'ok']);
});

test('a failed write does not block the next save, and other paths do not wait', async () => {
  const path = join(dir, 'after-failure.txt');
  writeFileSync(path, 'base');
  const { stamp } = await PATH_OPS.read({ path });
  const bad = PATH_OPS.write({ path, base: stamp, text: 1 as unknown as string });
  const other = join(dir, 'other.txt');
  const [failed, fine, elsewhere] = await Promise.allSettled([
    bad, PATH_OPS.write({ path, base: stamp, text: 'next' }), PATH_OPS.write({ path: other, text: 'x' }),
  ]);
  assert.equal(failed.status, 'rejected');
  assert.equal(fine.status, 'fulfilled');
  assert.equal(elsewhere.status, 'fulfilled');
  assert.equal(readFileSync(path, 'utf8'), 'next');
});
