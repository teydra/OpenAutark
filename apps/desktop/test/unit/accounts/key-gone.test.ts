// A key account whose catalog entry is gone is signed out at once and no route takes it.
// Owns: these assertions. Never: a real CLI, the network or a real key.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineFor } from '../../../src/runtime/accounts/candidates.ts';
import { harness } from './harness.ts';

// 02.12.2026 (Konrad #1453): Demo Workshop kept "Key stored ✓" after the entry was deleted by hand, and a route could still pick it.
test('a key account whose catalog entry is gone: signed out, no route takes it, the entry back checks it', async () => {
  const h = harness();
  const added = await h.service.add({ provider: 'anthropic', label: 'Reserve key', apiKey: 'sk-ant-api03-TESTKEY-not-real-0123456789' });
  await h.settle();
  const engine = engineFor('anthropic')!;
  assert.ok(h.service.candidates(engine).some((a) => a.id === added.id), 'with its key it is a candidate');
  const id = h.repo.get(added.id)!.secretId!.replace(/^secret:\/\//, '');
  const value = h.vault.get(id)!;
  h.vault.delete(id); // deleted by hand (secrets.delete); the catalog tells secrets.changed
  h.bus.emit('secrets.changed', {});
  assert.equal(h.repo.get(added.id)!.state, 'needs_login');
  assert.ok(!h.service.candidates(engine).some((a) => a.id === added.id), 'no route takes it');
  h.vault.set(id, value);
  h.bus.emit('secrets.changed', {});
  await h.settle();
  assert.equal(h.repo.get(added.id)!.state, 'ok', 'the entry back: checked again');
  assert.ok(h.service.candidates(engine).some((a) => a.id === added.id));
  await h.service.dispose();
});

test('Konrad #1453: at the start, a key account whose entry went while the app was closed is signed out', async () => {
  const first = harness();
  const added = await first.service.add({ provider: 'anthropic', label: 'Reserve key', apiKey: 'sk-ant-api03-TESTKEY-not-real-0123456789' });
  await first.settle();
  assert.notEqual(first.repo.get(added.id)!.state, 'needs_login');
  await first.service.dispose();
  const next = harness({ db: first.db }); // the next start: its catalog no longer holds the entry
  assert.equal(next.repo.get(added.id)!.state, 'needs_login');
  await next.service.dispose();
});
