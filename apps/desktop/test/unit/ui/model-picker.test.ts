// Owns: synthetic composer catalog and suggestion tests. Never: real accounts, discovery or routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import { pickedModel, pickerRows, rowHint, visibleRows } from '../../../src/ui/lib/model-picker.ts';

const copy = (source: string, model = 'sample', extra: Partial<ModelInfo> = {}): ModelInfo => ({
  id: `${source}:${model}`, provider: 'compatible', source, model, name: 'Same label', engine: 'compatible',
  efforts: ['high'], caps: {} as ModelInfo['caps'], tier: 'strong', strengths: {}, available: true, accounts: [source], ...extra,
});
const seats = Array.from({ length: 5 }, (_, i): Account => ({
  id: `seat-${i}`, label: `Test ${i}`, provider: 'compatible', auth: i ? 'api_key' : 'cli',
  state: 'ok', enabled: true, priority: i, detected: false, createdAt: 0,
}));
const catalog = seats.map((seat) => copy(seat.id));

test('five accounts share one identity, whether listed together or as separate connections', () => {
  for (const list of [catalog, [copy('shared', 'sample', { accounts: seats.map((a) => a.id) })]]) {
    const rows = pickerRows(list, seats, 0);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].details.length, 5);
    assert.match(rows[0].details[0], /Test 0 · Plan/);
    assert.match(rows[0].details[4], /Test 4 · Billed per use/);
    assert.equal(rows[0].wait, undefined);
  }
});

test('same names and bare ids across providers stay distinct, ambiguous legacy hints choose neither', () => {
  const other = copy('remote', 'sample', { provider: 'openai' });
  const list = [...catalog, other, copy('local', 'different')];
  const rows = pickerRows(list, seats, 0);
  assert.deepEqual(rows.map((row) => row.key), ['compatible:sample', 'openai:sample', 'compatible:different']);
  assert.equal(pickedModel('sample', list), undefined);
  assert.equal(rowHint(rows[0], undefined, list), undefined);
  assert.equal(rowHint(rows[1], undefined, list), other.id);
  assert.equal(pickedModel(other.id, list)?.key, rows[1].key);
});

test('prior exact pick survives reorder and unavailable plan with a paid sibling, bare hint stays bare', () => {
  const list = [...catalog].reverse();
  list[4] = { ...list[4], available: false };
  const [row] = pickerRows(list, seats, 0, true);
  const exact = pickedModel(list[4].id, list);
  assert.deepEqual(exact?.copies, [list[4]]);
  const [saved] = pickerRows(list, seats, 0, true, exact);
  assert.equal(saved.wait, 'Unavailable');
  assert.match(saved.details[4], /^Saved · seat-0/);
  assert.equal(rowHint(row, exact, list), list[4].id);
  assert.equal(rowHint(row, pickedModel('sample', list), list), 'sample');
  assert.equal(pickedModel('missing:sample', list), undefined);
  assert.equal(pickerRows(list, seats, 0, false)[0].wait, 'Paid use is off');
});

test('only catalog newer links move rows into More models, including selected and searched older choices', () => {
  const list = [copy('a', 'old', { newer: 'a:current' }), copy('a', 'current'), copy('a', 'other-old', { newer: 'a:current' }), copy('a', 'unknown-1')];
  const rows = pickerRows(list, [], 0);
  const names = (key?: string, q = '', more = false) => visibleRows(rows, key, q, more).map((r) => r.model);
  assert.deepEqual(names(), ['current', 'unknown-1']);
  assert.deepEqual(names(pickedModel('a:old', list)?.key), ['current', 'unknown-1', 'old']);
  assert.deepEqual(names(undefined, 'other-old'), ['other-old']);
  assert.deepEqual(names(undefined, '', true), ['current', 'unknown-1', 'old', 'other-old']);
});
test('exact id wins over a colon-bearing bare id and a reserved hint cannot clear the choice', () => {
  const exact = copy('source', 'choice');
  const list = [copy('a', exact.id), copy('b', exact.id), exact, copy('bad source')];
  const rows = pickerRows(list, [], 0);
  assert.deepEqual(pickedModel(exact.id, list)?.copies, [exact]);
  assert.equal(rowHint(rows[0], undefined, list), undefined);
  assert.equal(rowHint(rows[2], undefined, list), undefined);
  const reserved = [copy('a', 'auto'), copy('b', 'auto')];
  assert.equal(rowHint(pickerRows(reserved, [], 0)[0], undefined, reserved), undefined);
});

test('missing billing stays unknown and a credits flag alone does not bypass paid-off availability', () => {
  const key = { ...seats[1], credits: true };
  const [row] = pickerRows([catalog[1]], [key], 0);
  assert.equal(row.wait, 'Paid use is off');
  assert.match(row.details[0], /may incur charges/);
  assert.match(pickerRows([catalog[1]], [], 0)[0].details[0], /Billing unknown/);
});

test('23.1.47: models without a name stay apart, each shown by its model id', () => {
  const bare = (model: string, name?: string) => ({ id: `own:${model}`, provider: 'own', model, name, engine: 'openai', efforts: [],
    caps: {}, tier: 'frontier', strengths: {}, available: true, accounts: [] }) as unknown as ModelInfo;
  const rows = pickerRows([bare('alpha', ''), bare('beta')], [], 0);
  assert.deepEqual(rows.map((row) => [row.model, row.name, row.copies.length]), [['alpha', 'alpha', 1], ['beta', 'beta', 1]]);
});

test('23.1.47: a model no account can run now stays, greyed with why – the earliest an account comes back', () => {
  const now = Date.parse('2026-12-09T17:26:00Z');
  const resetsAt = Date.parse('2026-12-09T19:00:00Z');
  const account = (id: string, extra: Partial<Account> = {}): Account => ({
    id, provider: 'antigravity', label: id, auth: 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...extra,
  });
  const gemini: ModelInfo = { id: 'antigravity:gemini-4-hydrogen', provider: 'antigravity', model: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen',
    engine: 'acp', efforts: [], caps: {} as ModelInfo['caps'], tier: 'frontier', strengths: {}, available: true, accounts: ['g1'] };
  const used = account('g1', { limits: { windows: [{ name: '5h', usedPercent: 100, resetsAt }] } as Account['limits'] });
  const [row] = pickerRows([gemini], [used], now);
  assert.match(row.wait ?? '', /^Used up until \S/, 'used up: greyed with its reset');
  assert.equal(pickerRows([gemini], [account('g1', { state: 'needs_login' })], now)[0].wait, 'Not signed in');
  assert.equal(pickerRows([gemini], [account('g1', { state: 'error' })], now)[0].wait, 'Unavailable');
  const key = account('g1', { auth: 'api_key' });
  assert.equal(pickerRows([gemini], [key], now, false)[0].wait, 'Paid use is off', 'a key billed per use runs nothing while paid use is off');
  assert.equal(pickerRows([gemini], [key], now, true)[0].wait, undefined);
  // same label, distinct ids: availability must not leak between rows
  const other: ModelInfo = { ...gemini, id: 'other:gemini-4.0-hydrogen', model: 'gemini-4.0-hydrogen', accounts: ['g2'] };
  const rows = pickerRows([gemini, other], [used, account('g2')], now);
  assert.deepEqual(rows.map((entry) => [entry.model, entry.wait]), [[gemini.model, row.wait], [other.model, undefined]]);
  assert.equal(pickerRows([gemini], [account('g1')], now)[0].wait, undefined, 'an account with quota left runs it');
  assert.equal(pickerRows([{ ...gemini, available: false }], [], now)[0].wait, 'Unavailable');
});
