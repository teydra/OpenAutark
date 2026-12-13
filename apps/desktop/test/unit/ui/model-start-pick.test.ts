// #620 leftover 1 (Sara on 0.3.53, src/ui/chat/composer/ModelChip.tsx): the "too small" card's pick writes the agent's start model
// (ModelPolicy.pin, models.setPolicy) and the card's button names it ("Haiku 5.5") while the composer's chip still said "Auto" – the
// chip now reads the same pin when no model is suggested for the line.
// Review of #676 (Felix): MUST 1 – Auto stays pickable: the menu's radio follows the person's suggestion alone, the start model only fills the
// label; MUST 2 – the chip names a start model only while an account serves it, by the router's own rule (shared servesModel), not a copy.
// The .tsx cannot be imported by node --test, so its wiring is read from the source (the window check: test/ui/context-hint-window.test.mjs);
// the rule itself (servesModel, startModelId) is run.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { servesModel, type Account, type ModelInfo } from '../../../src/shared/model/providers.ts';
import { startModelId } from '../../../src/ui/lib/model-name.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

const account = (id: string, extra: Partial<Account> = {}): Account => ({
  id, provider: 'claude', label: id, auth: 'oauth' as Account['auth'], state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...extra,
});
const haiku: ModelInfo = { id: 'claude:claude-haiku-5-5', provider: 'claude', model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', engine: 'claude',
  efforts: [], caps: {} as ModelInfo['caps'], tier: 'small', strengths: {}, available: true, accounts: ['acc_claude'] };

test('1: the composer chip names the agent\'s start model while no model is suggested for the line', () => {
  const chip = read('chat/composer/ModelChip.tsx');
  assert.match(chip, /startModelId\(agentMap\.value\.get\(agentId\)\?\.modelPolicy\?\.pin, models\.value, accounts\.value\)/, 'the field the card\'s pick writes (models.setPolicy), not a copy');
  assert.match(chip, /const suggested = chosenModel\(settings, agentId\);/);
  assert.match(chip, /const start = suggested \? undefined : startModelId\(/, 'a suggestion on the line first, then the start model');
  assert.match(chip, /const chosen = suggested \?\? start;/);
  assert.match(chip, /\{chosen \? shortName\(chosen\) : AUTO\}/, 'only nothing at all reads Auto');
  const picker = read('team/AgentModelPicker.tsx');
  assert.match(picker, /rpc\.call\('models\.setPolicy', switchRequest\(agentId, agent\.modelPolicy, model\.id, 'now'\)\)/, 'the card\'s pick writes modelPolicy.pin');
  assert.match(read('team/agent-model.ts'), /const policy: ModelPolicy = model \? \{ \.\.\.rest, pin: model \} : rest;/);
});

test('MUST 1: Auto is pickable for an agent with a start model – the radio and the check follow the suggestion, never the start model', () => {
  const chip = read('chat/composer/ModelChip.tsx');
  assert.match(chip, /const picked = suggested \? pickedModel\(suggested, models\.value\) : undefined;/, 'the start model checks no model row');
  assert.match(chip, /aria-checked=\{!suggested\} onClick=\{\(\) => pick\('auto'\)\}/, 'Auto is checked while nothing is suggested');
  assert.match(chip, /\{!suggested && <Icon name="check"/);
  assert.doesNotMatch(chip, /aria-checked=\{!chosen\}|\{!chosen && <Icon/, 'the old rule: the pin kept Auto unchecked');
  assert.match(chip, /\{start && <span class="menu-hint">Start model: \{shortName\(start\)\}<\/span>\}/, 'the Auto row says what the label shows');
});

test('MUST 2: one rule for "this model has an account" – the router, the pins and the chip all call servesModel', () => {
  assert.equal(servesModel(account('acc_claude'), haiku), true);
  assert.equal(servesModel(account('acc_claude', { enabled: false }), haiku), false, 'switched off');
  assert.equal(servesModel(account('acc_claude', { state: 'disabled' }), haiku), false);
  assert.equal(servesModel(account('acc_claude', { state: 'needs_login' }), haiku), true, 'signed out only waits');
  assert.equal(servesModel(account('acc_other'), haiku), false, 'not one of the model\'s accounts');
  assert.equal(servesModel(account('acc_x', { provider: 'codex' }), haiku), false, 'another provider');
  const root = path.resolve(ui, '../runtime/routing');
  assert.match(readFileSync(path.join(root, 'unfit.ts'), 'utf8'), /s\.accounts\.list\(\)\.some\(\(account\) => servesModel\(account, model\)\)/);
  assert.match(readFileSync(path.join(root, 'pins.ts'), 'utf8'), /\.filter\(\(account\) => servesModel\(account, model\)\)/);
  assert.match(readFileSync(path.join(root, 'pool.ts'), 'utf8'), /\.filter\(\(account\) => servesModel\(account, model\)\n/);
  assert.match(read('lib/model-name.ts'), /accountList\.some\(\(account\) => servesModel\(account, model\)\)/);
});

test('MUST 2: the chip names a start model only while an account serves it; a pin on a switched-off account reads Auto', () => {
  const list = [haiku];
  assert.equal(startModelId('claude:claude-haiku-5-5', list, [account('acc_claude')]), 'claude:claude-haiku-5-5', 'by catalog id');
  assert.equal(startModelId('claude-haiku-5-5', list, [account('acc_claude')]), 'claude-haiku-5-5', 'by model id');
  assert.equal(startModelId('claude:claude-haiku-5-5', list, [account('acc_claude', { enabled: false, state: 'disabled' })]), undefined, 'the router skips it, so does the chip');
  assert.equal(startModelId('claude:claude-haiku-5-5', list, [account('acc_claude', { state: 'needs_login' })]), 'claude:claude-haiku-5-5', 'signed out: the router still says why it cannot run');
  assert.equal(startModelId('claude:claude-haiku-5-5', list, []), undefined, 'no account at all');
  assert.equal(startModelId('auto', list, [account('acc_claude')]), undefined);
  assert.equal(startModelId(undefined, list, [account('acc_claude')]), undefined);
  assert.equal(startModelId('claude:unknown-model', list, [account('acc_claude')]), undefined, 'a model the catalog does not list');
});
