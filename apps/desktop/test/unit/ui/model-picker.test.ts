// Owns: synthetic composer catalog and suggestion tests. Never: real accounts, discovery or routing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';
import { chosenModel } from '../../../src/shared/model/model-guide.ts';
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

test('rerender and reselection preserve the qualified suggestion over a paid pin', () => {
  const settings = { modelHints: { agent: 'plan:old' }, models: { agent: 'paid:old' } };
  const list = [copy('paid', 'old', { name: 'Paid Old' }), copy('plan', 'old', { name: 'Plan Old' })];
  for (const catalog of [list, [...list].reverse()]) {
    const selected = pickedModel(chosenModel(settings, 'agent')!, catalog);
    assert.deepEqual(selected?.copies, [list[1]]);
    const [row] = pickerRows(catalog, [], 0, false, selected);
    assert.equal(row.name, 'Plan Old');
    assert.equal(rowHint(row, selected, catalog), 'plan:old');
  }
});

test('a stale newer link across publisher paths cannot hide either model', () => {
  const other = copy('plan', 'studio-b/atlas-2', { release: { family: 'atlas', order: 2 } });
  const first = copy('plan', 'studio-a/atlas-1', { newer: other.id, release: { family: 'atlas', order: 1 } });
  const rows = visibleRows(pickerRows([first, other], [], 0), undefined, '', false);
  assert.deepEqual(rows.map((row) => row.model), [first.model, other.model]);
});

test('reopening with a paid sibling first keeps the exact plan hint even if the plan goes offline', () => {
  const hint = catalog[0].id;
  for (const available of [true, false]) {
    const list = [catalog[1], { ...catalog[0], available }];
    const selected = pickedModel(hint, list);
    const rows = pickerRows(list, seats, 0, false, selected);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].wait, available ? undefined : 'Unavailable');
    assert.equal(rowHint(rows[0], selected, list), hint);
    assert.deepEqual(rows[0].details, ['seat-1 · Test 1 · Billed per use', 'Saved · seat-0 · Test 0 · Plan']);
  }
});

test('same namespace and a forward link cannot establish a shared family', () => {
  const comet = copy('a', 'studio/comet-2', { release: { family: 'comet', order: 2 } });
  const atlas = copy('a', 'studio/atlas-1', { newer: comet.id, release: { family: 'atlas', order: 1 } });
  for (const list of [[atlas, comet], [{ ...atlas, release: undefined }, { ...comet, release: undefined }]]) {
    assert.deepEqual(visibleRows(pickerRows(list, [], 0), undefined, '', false).map((r) => r.model), [atlas.model, comet.model]);
  }
});

test('same family needs a strictly later release, even when both choices run', () => {
  const prior = copy('a', 'sample-99', { newer: 'a:sample-1', release: { family: 'sample', order: 99 } });
  for (const release of [undefined, { family: 'sample', order: 1 }, { family: 'sample', order: 99 }]) {
    const target = copy('a', 'sample-1', { release });
    const rows = pickerRows([prior, target], [], 0);
    assert.deepEqual(visibleRows(rows, undefined, '', false).map((r) => r.model), ['sample-99', 'sample-1']);
  }
});

test('explicit forward releases fold under More models and remain selectable and searchable', () => {
  const earlier = { newer: 'a:current', release: { family: 'example', order: 1 } };
  const list = [copy('a', 'old', earlier), copy('a', 'current', { release: { family: 'example', order: 2 } }),
    copy('a', 'other-old', earlier), copy('a', 'unknown-1')];
  const rows = pickerRows(list, [], 0);
  const names = (key?: string, q = '', more = false) => visibleRows(rows, key, q, more).map((r) => r.model);
  assert.deepEqual(names(), ['current', 'unknown-1']);
  assert.deepEqual(names(pickedModel('a:old', list)?.key), ['current', 'unknown-1', 'old']);
  assert.deepEqual(names(undefined, 'other-old'), ['other-old']);
  assert.deepEqual(names(undefined, '', true), ['current', 'unknown-1', 'old', 'other-old']);
});
test('a missing, unavailable or paid-only newest link never hides the available choice', () => {
  const latest = copy('seat-1', 'sample-2', { release: { family: 'sample', order: 2 } });
  const prior = copy('seat-0', 'sample-1', { newer: latest.id, release: { family: 'sample', order: 1 } });
  for (const list of [[prior], [prior, { ...latest, available: false }], [prior, latest]]) {
    const rows = visibleRows(pickerRows(list, seats, 0), undefined, '', false);
    assert.ok(rows.some((row) => row.model === prior.model && !row.wait));
  }
  const available = { ...latest, accounts: ['seat-0'] };
  const rows = visibleRows(pickerRows([prior, available], seats, 0), undefined, '', false);
  assert.deepEqual(rows.map((row) => row.model), ['sample-2']);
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
