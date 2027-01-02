// Bridge call ring: names reduced to known methods/tools, size and time only, fixed capacity.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_METHODS } from '../../../src/shared/blocks/app-bridge.ts';
import { CallRing, logCall } from '../../../src/ui/blocks/app-calls.ts';
test('an entry never holds payload content', () => {
  const ring = new CallRing(10);
  const message = { jsonrpc: '2.0', id: 1, method: APP_METHODS.message, params: { content: { type: 'text', text: 'TOP-SECRET-TEXT' } } };
  const entry = logCall(ring, 'msg_1:0', message, 120, 'pending', 1000);
  assert.deepEqual(entry, { at: 1000, frame: 'msg_1:0', method: 'ui/message', bytes: 120, result: 'pending' });
  assert.equal(JSON.stringify(ring.entries()).includes('TOP-SECRET'), false);
  ring.finish(entry, 'ok', 1042);
  assert.deepEqual(ring.entries()[0], { at: 1000, frame: 'msg_1:0', method: 'ui/message', bytes: 120, result: 'ok', ms: 42 });
  assert.equal(logCall(ring, 'msg_1:0', {}, Infinity, 'too-large').bytes, -1);
});
