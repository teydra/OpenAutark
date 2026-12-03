import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PendingBrowserCommit, type CommitBinding } from '../../../src/runtime/security/browser-pending-commit.ts';
const binding = (): CommitBinding => ({ agent: 'a', run: 'r', device: 'd', profile: 'p', tab: 't', frame: 'f', document: 'doc', kind: 'message', target: 'recipient', payload: 'hello' });
test('approval consumes once before the commit, even with reentry', () => {
  const b = binding(); const pending = new PendingBrowserCommit(b, 10); let calls = 0;
  pending.approve(b, 1, true, () => { calls++; assert.throws(() => pending.approve(b, 1, true, () => calls++)); });
  assert.equal(calls, 1);
});
test('changes, timeout, policy and takeover invalidate permanently', () => {
  for (const change of ['target', 'payload', 'document', 'frame', 'tab', 'agent', 'run', 'device', 'profile', 'kind', 'timeout', 'policy', 'takeover']) {
    const b = binding(); const p = new PendingBrowserCommit(b, 10); const current = { ...b };
    if (change in current) (current as unknown as Record<string, string>)[change] = 'changed';
    if (change === 'takeover') p.invalidate();
    assert.throws(() => p.approve(current, change === 'timeout' ? 10 : 1, change !== 'policy', () => assert.fail('commit')));
    assert.throws(() => p.approve(b, 1, true, () => assert.fail('retry')));
  }
});
test('copies the binding and consumes on commit failure', () => {
  const b = binding(); const p = new PendingBrowserCommit(b, 10); b.payload = 'changed';
  assert.throws(() => p.approve(b, 1, true, () => assert.fail('changed')));
  const original = binding(); const q = new PendingBrowserCommit(original, 10);
  assert.throws(() => q.approve(original, 1, true, () => { throw new Error('unknown outcome'); }));
  assert.throws(() => q.approve(original, 1, true, () => assert.fail('retry')));
});
