import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { attachmentOpens, trackedOpen } from '../../src/ui/chat/attachment-open.ts';

test('open reports immediately, suppresses duplicate calls, and leaves failure visible until retry', async () => {
  attachmentOpens.value = new Map();
  let reject!: (e: Error) => void; let calls = 0;
  const pending = trackedOpen('synthetic', () => { calls++; return new Promise<void>((_, no) => { reject = no; }); }, e => (e as Error).message);
  assert.equal(attachmentOpens.peek().get('synthetic'), 'busy');
  await trackedOpen('synthetic', async () => { calls++; }, () => 'error');
  assert.equal(calls, 1);
  reject(new Error('source unavailable')); await pending;
  assert.equal(attachmentOpens.peek().get('synthetic'), 'source unavailable');
  await trackedOpen('synthetic', async () => { calls++; }, () => 'error');
  assert.equal(calls, 2); assert.equal(attachmentOpens.peek().has('synthetic'), false);
});

