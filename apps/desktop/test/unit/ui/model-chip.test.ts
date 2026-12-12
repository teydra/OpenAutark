// B-083 T2 (src/ui/chat/composer/ModelChip.tsx, src/ui/lib/route-preview.ts, src/ui/styles/composer.css): the composer's
// model menu – "Auto" first and nothing beside it (23.1.47), a pick is a suggestion (modelHints, never
// the hard `models` pin), Auto clears model, effort and temperature; only the newest of each family while nothing is
// searched (an older version by search or while chosen, under "Older versions"); the temperature row (a native slider 0–1 in tenths, saved on change, value in a fixed cell,
// "Auto" button; saved as settings.temperatures, which chats.update takes) directly above the effort row; the effort
// row's default cells include xhigh. F26: "Auto" on the chip while nothing is suggested; 23.1.47: each model once, whatever
// accounts run it, greyed with why when none can (lib/model-name.ts pickerRows). The .tsx cannot be
// imported by node --test, so its wiring is read from the source (the window check: test/ui/model-menu-window.test.mjs).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTO } from '../../../src/ui/lib/route-preview.ts';
import type { Account, ModelInfo } from '../../../src/shared/model/providers.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');
const chip = read('chat/composer/ModelChip.tsx');

test('23.1.47: Auto is a visible choice – first row, the word alone (no routed model beside it), checked while nothing is suggested', () => {
  assert.equal(AUTO, 'Auto');
  assert.match(chip, /aria-checked=\{!chosen\} onClick=\{\(\) => pick\('auto'\)\}>\s*<span class="menu-label"><span>\{AUTO\}<\/span><\/span>\s*\{!chosen && <Icon name="check"/);
  assert.doesNotMatch(chip, /now`|useRoutePreview|routedName/, 'Auto is not "some model now"');
});

test('a pick is a suggestion: modelHints, the old hard pin goes; Auto clears model, effort and a stored temperature', () => {
  assert.match(chip, /const id = settings\.modelHints\?\.\[agentId\] \?\? settings\.models\?\.\[agentId\];/, 'the suggestion first, an older chat\'s models entry still reads');
  assert.match(chip, /if \(modelId !== 'auto'\) return \{ models: rest, modelHints: \{ \.\.\.\(settings\.modelHints \?\? \{\}\), \[agentId\]: modelId \} \};/);
  assert.match(chip, /const rest = without\(settings\.models, agentId\);/);
  assert.doesNotMatch(chip, /models: \{ \.\.\.[^}]*\}, \[agentId\]: modelId/, 'never a hard pin');
  assert.match(chip, /efforts: without\(settings\.efforts, agentId\) \};\s*if \(settings\.temperatures\?\.\[agentId\] !== undefined\) patch\.temperatures = without\(settings\.temperatures, agentId\);/);
});

test('only the newest of each family unless searched or chosen; "Older versions" above the first older one shown', () => {
  assert.match(chip, /isPicked\(row\) \|\| \(\(q \|\| \(!row\.newer && !row\.off\)\)/);
  assert.match(chip, /const older = list\.findIndex\(\(row\) => row\.newer\);/);
  assert.match(chip, /rows\.splice\(older, 0, <p key="older" class="menu-title" role="presentation">Older versions<\/p>\)/);
});

test('the temperature row: slider 0–1 in tenths saved on change, value in a fixed cell, Auto; directly above the effort row', () => {
  assert.match(chip, /type="range" min=\{0\} max=\{1\} step=\{0\.1\}/);
  assert.match(chip, /onInput=\{\(event\) => setDraft\(tenths\(event\)\)\} onChange=\{\(event\) => commit\(tenths\(event\)\)\}/, 'moving only shows, letting go saves');
  assert.match(chip, /onPointerUp=\{\(event\) => \{ if \(shown === undefined\) commit\(tenths\(event\)\); \}\}/, 'a tap on Auto\'s resting 0.5 saves it');
  assert.match(chip, /<span class="temp-value">\{shown\?\.toFixed\(1\)\}<\/span>/, 'the cell is empty while Auto: the word once, on the button');
  assert.match(chip, /onClick=\{\(\) => commit\(undefined\)\}>\{AUTO\}<\/button>/);
  assert.match(chip, /\n\s*<TemperatureRow key=\{agentId\} value=\{temperature\} onSave=\{saveTemperature\} \/>\s*<div class="menu-section effort-row"/, 'always shown');
  const chats = readFileSync(path.join(ui, '../runtime/rpc/handlers/chats.ts'), 'utf8');
  assert.match(chats, /const SETTINGS_KEYS = \[[^\]]*'temperatures'/, 'chats.update takes settings.temperatures (else every save toasts)');
  assert.match(chip, /temperatures: value === undefined \? without\(settings\.temperatures, agentId\) : \{ \.\.\.\(settings\.temperatures \?\? \{\}\), \[agentId\]: value \}/);
  const css = read('styles/composer.css');
  assert.match(css, /\.temp-row \.temp-value \{ flex: none; width: 32px;/, 'the value cell has one width ("0.3" and "Auto")');
  assert.match(css, /body:has\(\.mobile-shell\) \.popover \.temp-row \.temp-auto \{ min-height: 44px;/, 'a phone-sized Auto');
  assert.match(css, /\.effort-row \{ display: flex; gap: 4px; margin-top: 4px; padding: 6px 4px 2px; border-top: 1px solid var\(--line\); \}/, 'the effort zone as it was');
});

test('B-083 (live 09.11.): the temperature row\'s title says where a temperature reaches – the same fact the agent reads; no layout change', async () => {
  const { TEMPERATURE_FACT } = await import('../../../src/runtime/engines/http/temperature.ts');
  assert.match(chip, /<div class=\{`temp-row\$\{shown === undefined \? ' auto' : ''\}`\} role="group" aria-label="Temperature" title=\{TEMPERATURE_TIP\}>/, 'a title only');
  const tip = /export const TEMPERATURE_TIP = '([^']+)';/.exec(chip)?.[1] ?? '';
  for (const fact of ['comes first, so a temperature goes only where it costs none', 'API and local models that take one', 'Claude and Codex keep their own setting', 'older Claude models take one only without thinking, the newer ones none, Codex not at all']) {
    assert.ok(tip.includes(fact), `tooltip: ${fact}`);
    assert.ok(TEMPERATURE_FACT.toLowerCase().includes(fact.toLowerCase()), `agent fact: ${fact}`);
  }
});

test('F26 (26.11.2026): with nothing picked the chip says "Auto" and nothing else – no routed model after it (group chats); a pick names itself', () => {
  assert.match(chip, /const after = sub;/);
  assert.doesNotMatch(chip, /routedName, sub/, 'never "Auto · <model>"');
  assert.match(chip, /\{chosen \? shortName\(chosen\) : AUTO\}\{after && <span class="sub">\{` \$\{after\}`\}<\/span>\}/);
  assert.doesNotMatch(chip, /shortName\(chosen \?\? routed\)/, 'the routed model never reads as a pick');
});

test('23.1.47: one row per model – the copies of one model on five accounts and two engines are one row; no ids', async () => {
  const { pickerRows, pickedModel } = await import('../../../src/ui/lib/model-name.ts');
  const copy = (id: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({
    id, provider: id.startsWith('claude:') ? 'claude' : 'anthropic', model: id.slice(id.indexOf(':') + 1), name: 'Claude Opus 5.5',
    engine: id.startsWith('claude:') ? 'claude' : 'anthropic', efforts: ['high'], caps: {} as ModelInfo['caps'], tier: 'frontier',
    strengths: {}, available: true, accounts: [id.slice(0, id.indexOf(':'))], ...extra,
  });
  const opus = ['claude:claude-opus-5-5', 'anthropic:claude-opus-5-5', 'team-a:claude-opus-5-5', 'team-b:claude-opus-5-5', 'team-c:claude-opus-5-5'];
  const list = [...opus.map((id, i) => copy(id, i === 2 ? { available: false } : {})), copy('anthropic:claude-haiku-5-5', { name: 'Claude Haiku 5.5' })];
  const rows = pickerRows(list, [], Date.parse('2026-12-09T17:26:00Z'));
  assert.deepEqual(rows.map((row) => [row.model, row.name, row.copies.length, row.wait]), [
    ['claude-opus-5-5', 'Opus 5.5', 5, undefined], ['claude-haiku-5-5', 'Haiku 5.5', 1, undefined]]);
  assert.equal(pickedModel('team-b:claude-opus-5-5', list), 'claude-opus-5-5', 'an older chat\'s pick of one copy reads as its model');
  assert.equal(pickedModel('claude-opus-5-5', list), 'claude-opus-5-5');
  assert.doesNotMatch(chip, /model-option-details|title=\{model\.id\}/, 'no catalog id in the menu');
  assert.match(chip, /onPick=\{\(\) => pick\(row\.model\)\}/, 'a pick stores the model; routing picks the account (routing/pins.ts modelMatches)');
});

test('23.1.47: models without a name stay apart, each shown by its model id', async () => {
  const { pickerRows } = await import('../../../src/ui/lib/model-name.ts');
  const bare = (model: string, name?: string) => ({ id: `own:${model}`, provider: 'own', model, name, engine: 'openai', efforts: [],
    caps: {}, tier: 'frontier', strengths: {}, available: true, accounts: [] }) as unknown as ModelInfo;
  const rows = pickerRows([bare('alpha', ''), bare('beta')], [], 0);
  assert.deepEqual(rows.map((row) => [row.model, row.name, row.copies.length]), [['alpha', 'alpha', 1], ['beta', 'beta', 1]]);
});

test('23.1.47: a model no account can run now stays, greyed with why – the earliest an account comes back', async () => {
  const { pickerRows } = await import('../../../src/ui/lib/model-name.ts');
  const now = Date.parse('2026-12-09T17:26:00Z');
  const resetsAt = Date.parse('2026-12-09T19:00:00Z');
  const account = (id: string, extra: Partial<Account> = {}): Account => ({
    id, provider: 'antigravity', label: id, auth: 'oauth' as Account['auth'], state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...extra,
  });
  const gemini: ModelInfo = { id: 'antigravity:gemini-4-hydrogen', provider: 'antigravity', model: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen',
    engine: 'acp', efforts: [], caps: {} as ModelInfo['caps'], tier: 'frontier', strengths: {}, available: true, accounts: ['g1'] };
  const used = account('g1', { limits: { windows: [{ name: '5h', usedPercent: 100, resetsAt }] } as Account['limits'] });
  const [row] = pickerRows([gemini], [used], now);
  assert.match(row.wait ?? '', /^Used up until \S/, 'used up: greyed with its reset');
  assert.equal(pickerRows([gemini], [account('g1', { state: 'needs_login' })], now)[0].wait, 'Sign-in needed');
  assert.equal(pickerRows([gemini], [account('g1', { state: 'error' })], now)[0].wait, 'Connection error');
  const key = account('g1', { auth: 'api_key' });
  assert.equal(pickerRows([gemini], [key], now, false)[0].wait, 'Paid use is off', 'a key billed per use runs nothing while paid use is off');
  assert.equal(pickerRows([gemini], [key], now, true)[0].wait, undefined);
  // a second copy under another model id with the same name is the same row, and a pick takes the one that can run
  const other: ModelInfo = { ...gemini, id: 'other:gemini-4.0-hydrogen', model: 'gemini-4.0-hydrogen', accounts: ['g2'] };
  const rows = pickerRows([gemini, other], [used, account('g2')], now);
  assert.deepEqual(rows.map((entry) => [entry.name, entry.model, entry.wait]), [['Gemini 4 Hydrogen', 'gemini-4.0-hydrogen', undefined]]);
  assert.equal(pickerRows([gemini], [account('g1')], now)[0].wait, undefined, 'an account with quota left runs it');
  assert.equal(pickerRows([{ ...gemini, available: false }], [], now)[0].wait, 'Unavailable');
  const off = pickerRows([{ ...gemini, available: false }], [account('g1', { enabled: false, state: 'disabled' })], now)[0];
  assert.deepEqual([off.wait, off.off], ['Switched off', true], 'every account turned off: says so, and the picker hides it unless searched');
  const halfOff = pickerRows([gemini, { ...gemini, id: 'x:gemini', accounts: ['g2'] }], [account('g1', { state: 'error' }), account('g2', { enabled: false, state: 'disabled' })], now)[0];
  assert.deepEqual([halfOff.wait, halfOff.off], ['Connection error', false], 'one account still on: its trouble, not hidden');
  const unseen = pickerRows([{ ...gemini, available: false, accounts: ['g9'] }, { ...gemini, id: 'x:gemini', available: false, accounts: ['g2'] }], [account('g2', { enabled: false, state: 'disabled' })], now)[0];
  assert.equal(unseen.off, false, 'a copy on an account this connection cannot see is not turned off: the row stays');
  assert.match(chip, /\(q \|\| \(!row\.newer && !row\.off\)\)/, 'off rows only by search, like older versions');
  assert.match(chip, /\{row\.wait && <span class="menu-hint">\{row\.wait\}<\/span>\}/);
  assert.match(chip, /class=\{`menu-item model-option\$\{row\.wait \? ' unavailable' : ''\}`\}/);
});

test('3.1.263: a row whose account is on but cannot run says what is wrong, not just Unavailable', async () => {
  const { pickerRows } = await import('../../../src/ui/lib/model-name.ts');
  const info = { id: 'own:alpha', provider: 'own', model: 'alpha', name: 'Alpha', engine: 'openai', efforts: [],
    caps: {}, tier: 'frontier', strengths: {}, available: false, accounts: ['a1'] } as unknown as ModelInfo;
  const reason = (extra: Partial<Account>) => pickerRows([info], [{ id: 'a1', auth: 'api_key', state: 'ok', enabled: true, ...extra } as Account], 0)[0].wait;
  assert.equal(reason({ state: 'error' }), 'Connection error');
  assert.equal(reason({ state: 'unreachable', auth: 'local' }), 'Not running');
  assert.equal(reason({ state: 'key_refused' }), 'Key refused');
  assert.equal(reason({ prepaidCreditHeld: true }), 'Credits paused');
  assert.equal(reason({}), 'Unavailable', 'nothing about the account tells why: no guess');
});

test('3.1.263: a waiting row and the Settings row of the same account say the same words (Felix, one account chip)', async () => {
  const { pickerRows } = await import('../../../src/ui/lib/model-name.ts');
  const { accountChip } = await import('../../../src/ui/settings/providers.ts');
  const info = { id: 'own:alpha', provider: 'own', model: 'alpha', name: 'Alpha', engine: 'openai', efforts: [],
    caps: {}, tier: 'frontier', strengths: {}, available: false, accounts: ['a1'] } as unknown as ModelInfo;
  const cases: Array<[Partial<Account>, string]> = [
    [{ state: 'key_refused' }, 'Key refused'],
    [{ state: 'error' }, 'Connection error'],
    [{ provider: 'claude', state: 'error', plan: 'free' }, 'Needs Pro or Max'],
    [{ state: 'needs_login' }, 'Sign-in needed'],
    [{ enabled: false, hold: { reason: 'billing' } as Account['hold'] }, 'Off: payment problem'],
  ];
  for (const [extra, words] of cases) {
    const account = { id: 'a1', auth: 'api_key', state: 'ok', enabled: true, ...extra } as Account;
    assert.deepEqual([pickerRows([info], [account], 0)[0].wait, accountChip(account, 0)], [words, words]);
  }
});

test('3.1.263: usable models come first, waiting ones below them; older versions stay after the current ones', async () => {
  const { pickerRows } = await import('../../../src/ui/lib/model-name.ts');
  const info = (model: string, available: boolean, newer = false) => ({ id: `own:${model}`, provider: 'own', model, name: model, engine: 'openai',
    efforts: [], caps: {}, tier: 'frontier', strengths: {}, available, accounts: [], newer }) as unknown as ModelInfo;
  const rows = pickerRows([info('down-1', false), info('up-1', true), info('down-2', false), info('up-2', true), info('old-down', false, true), info('old-up', true, true)], [], 0);
  assert.deepEqual(rows.map((row) => row.model), ['up-1', 'up-2', 'down-1', 'down-2', 'old-up', 'old-down']);
});

test('effort cells: the model\'s own, else Low … Max with Very high (an API row lists only none, or the suggested effort is not among them); the chip names any suggested effort', () => {
  assert.match(chip, /const EFFORTS: readonly Effort\[\] = \['low', 'medium', 'high', 'xhigh', 'max'\];/);
  assert.match(chip, /const copies = all\.find\(isPicked\)\?\.copies \?\? \[\];\s*const listed: readonly Effort\[\] = EFFORTS\.filter\(\(value\) => copies\.some\(\(model\) => model\.efforts\.includes\(value\)\)\);\s*\/\/[^\n]*\n\s*const efforts = listed\.length && \(!effort \|\| listed\.includes\(effort\)\) \? listed : EFFORTS;/);
  assert.match(chip, /const sub = effort \? EFFORT_LABEL\[effort\] : undefined;/, 'also while the model is Auto');
});
