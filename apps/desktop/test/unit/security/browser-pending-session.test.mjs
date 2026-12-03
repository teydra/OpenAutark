import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PendingSession } from './browser-pending-session.mjs';

test('reversed and duplicate events never resurrect an id', () => {
  const s = new PendingSession();
  assert.equal(s.cancel(1), true); assert.equal(s.request(1), null);
  assert.equal(s.cancel(1), false); assert.equal(s.reply(1), false);
  const signal = s.request(2); assert.ok(signal); assert.equal(s.request(2), null);
  assert.equal(s.cancel(2), true); assert.equal(signal.aborted, true);
  assert.equal(s.reply(2), false); assert.equal(s.cancel(2), false);
  assert.equal(s.request(2), null); s.close();
});
test('reply wins only once and a later cancel cannot affect another request', () => {
  const s = new PendingSession(); const first = s.request(1); const second = s.request(2);
  assert.equal(s.reply(1), true); assert.equal(s.reply(1), false);
  assert.equal(s.cancel(1), false); assert.equal(first.aborted, false);
  assert.equal(second.aborted, false); s.close(); assert.equal(second.aborted, true);
});
test('separate generations, close and late frames', () => {
  const old = new PendingSession(); const signal = old.request(5); old.close();
  const next = new PendingSession(); const current = next.request(5);
  assert.equal(signal.aborted, true); assert.equal(old.cancel(5), false);
  assert.equal(old.reply(5), false); assert.equal(old.request(6), null);
  assert.equal(current.aborted, false); next.close();
});
test('bounded tombstones and reentrant abort', () => {
  const s = new PendingSession({maxIds: 2}); const signal = s.request(1);
  signal.addEventListener('abort', () => assert.equal(s.reply(1), false));
  assert.equal(s.cancel(1), true); assert.equal(s.cancel(2), true);
  assert.equal(s.request(3), null); assert.equal(s.request(4), null);
});
test('expiry revokes pending and rejects late events', async () => {
  const s = new PendingSession({ttlMs: 10}); const signal = s.request(1);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(signal.aborted, true); assert.equal(s.reply(1), false);
  assert.equal(s.cancel(2), false); assert.equal(s.request(2), null);
});
