import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeAgyFile } from '../../../src/runtime/models/agy/cleanup.ts';

test('busy cleanup retries in background and only warns on final failure', async () => {
  for (const failAgain of [false, true]) {
    let calls = 0;
    let scheduled: (() => void) | undefined;
    const warnings: unknown[] = [];
    const remove = (async (_path, options) => {
      assert.deepEqual(options, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      if (++calls === 1 || failAgain) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    }) as typeof import('node:fs/promises').rm;
    await removeAgyFile('run', e => warnings.push(e), remove, fn => { scheduled = fn; });
    assert.equal(calls, 1);
    assert.equal(warnings.length, 0);
    scheduled!();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(calls, 2);
    assert.equal(warnings.length, failAgain ? 1 : 0);
  }
});

test('other failures warn immediately without scheduling', async () => {
  const warnings: unknown[] = [];
  const remove = (async () => { throw Object.assign(new Error('denied'), { code: 'EPERM' }); }) as typeof import('node:fs/promises').rm;
  await removeAgyFile('run', e => warnings.push(e), remove, () => assert.fail('scheduled'));
  assert.equal(warnings.length, 1);
});
