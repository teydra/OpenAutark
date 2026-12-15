// One rule for "this model has an account" (shared servesModel): the router and the pins both call it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servesModel, type Account, type ModelInfo } from '../../../src/shared/model/providers.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

const account = (id: string, extra: Partial<Account> = {}): Account => ({
  id, provider: 'claude', label: id, auth: 'oauth' as Account['auth'], state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...extra,
});
const haiku: ModelInfo = { id: 'claude:claude-haiku-5-5', provider: 'claude', model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', engine: 'claude',
  efforts: [], caps: {} as ModelInfo['caps'], tier: 'small', strengths: {}, available: true, accounts: ['acc_claude'] };

test('one rule for "this model has an account" – the router and the pins both call servesModel', () => {
  assert.equal(servesModel(account('acc_claude'), haiku), true);
  assert.equal(servesModel(account('acc_claude', { enabled: false }), haiku), false, 'switched off');
  assert.equal(servesModel(account('acc_claude', { state: 'disabled' }), haiku), false);
  assert.equal(servesModel(account('acc_claude', { state: 'needs_login' }), haiku), true, 'signed out only waits');
  assert.equal(servesModel(account('acc_other'), haiku), false, 'not one of the model\'s accounts');
  assert.equal(servesModel(account('acc_x', { provider: 'codex' }), haiku), false, 'another provider');
  const root = path.resolve(ui, '../runtime/routing');
  assert.match(readFileSync(path.join(root, 'pins.ts'), 'utf8'), /\.filter\(\(account\) => servesModel\(account, model\)\)/);
  assert.match(readFileSync(path.join(root, 'router.ts'), 'utf8'), /servesModel\(account, model\)/);
});
