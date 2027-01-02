// Host side of the ```app bridge: frame parsing, size cap, rate limits, result shapes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BridgeLimiter, isAction, isSizeChange } from '../../../src/ui/blocks/app-host.ts';
test('actions are the calls with effects outside the frame', () => {
  const call = (name: string) => ({ method: 'tools/call', params: { name } });
  assert.equal(isAction(call('wf_event')), true);
  assert.equal(isAction(call('wf_complete')), true);
  assert.equal(isAction(call('wf_state_set')), true);
  assert.equal(isAction(call('wf_state_get')), false);
  assert.equal(isAction(call('wf_mermaid')), false);
  assert.equal(isAction({ method: 'ui/message', params: {} }), true);
  assert.equal(isAction({ method: 'ui/open-link', params: {} }), true);
  assert.equal(isAction({ method: 'ui/initialize', params: {} }), false);
  assert.equal(isSizeChange({ method: 'ui/notifications/size-changed', params: {} }), true);
});

test('limiter: messages per second and actions per minute', () => {
  const limiter = new BridgeLimiter({ messagesPerSecond: 5, actionsPerMinute: 3 });
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(false, 1000 + i), true);
  assert.equal(limiter.allow(false, 1010), false); // 6th within one second
  assert.equal(limiter.allow(false, 2100), true); // window moved on
  const actions = new BridgeLimiter({ messagesPerSecond: 100, actionsPerMinute: 3 });
  assert.equal(actions.allow(true, 0), true);
  assert.equal(actions.allow(true, 1000), true);
  assert.equal(actions.allow(true, 2000), true);
  assert.equal(actions.allow(true, 3000), false);
  assert.equal(actions.allow(false, 3000), true); // plain messages still pass
  assert.equal(actions.allow(true, 61_000), true); // first action left the window
});
