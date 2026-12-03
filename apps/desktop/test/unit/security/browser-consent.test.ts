import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserConsent } from '../../../src/runtime/security/browser-consent.ts';
import type { CommitBinding } from '../../../src/shared/model/browser-pending-commit.ts';

const action = (): CommitBinding => ({
  agent: 'mock', run: 'r', device: 'd', profile: 'p', tab: 't',
  frame: 'f', document: 'doc', kind: 'message', target: 'fixture', payload: 'synthetic text',
});
test('a consent is immutable and answers only the exact pending request', async () => {
  const broker = new BrowserConsent(() => 10);
  const binding = action();
  const first = broker.request(binding, 100);
  const second = broker.request(binding, 100);
  binding.payload = 'changed';
  const [a, b] = broker.pending();
  assert.ok(a && b);
  assert.equal(a.binding.payload, 'synthetic text');
  assert.ok(Object.isFrozen(a.binding));
  assert.equal(broker.answer('unknown', true), false);
  assert.equal(broker.answer(a.id, true), true);
  assert.equal(broker.answer(a.id, true), false);
  assert.deepEqual(broker.pending(), [b]);
  assert.equal(broker.answer(b.id, false), true);
  assert.equal(await first, true);
  assert.equal(await second, false);
});
test('timeout, cancellation and closed host cannot retain or recreate a grant', async () => {
  let now = 10;
  const broker = new BrowserConsent(() => now);
  const expired = broker.request(action(), 20);
  const [old] = broker.pending(); assert.ok(old);
  now = 20;
  assert.equal(broker.answer(old.id, true), false);
  assert.equal(await expired, false);
  const stop = new AbortController();
  const cancelled = broker.request(action(), 100, stop.signal);
  const [c] = broker.pending(); assert.ok(c);
  stop.abort();
  assert.equal(broker.answer(c.id, true), false);
  assert.equal(await cancelled, false);
  const closed = broker.request(action(), 100);
  broker.close();
  assert.equal(await closed, false);
  assert.deepEqual(broker.pending(), []);
  assert.equal(await broker.request(action(), 100), false);
});
