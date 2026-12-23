// 26.11.2026 (owner): the agent page's model choice (src/ui/team/agent-model.ts, Profile.tsx). The .tsx cannot be
// imported by node --test, so its wiring is read from the source; the rules live in the .ts file and are asserted directly.
// 16.12.2026: one click, no "Now" and no confirm – the pick is asked of the agent (runtime agents/model-ask.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelRow, runningModel, standInWhy, switchRequest } from '../../../src/ui/team/agent-model.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

const OPUS = 'claude:claude-opus-5-5';
const SOL = 'codex:gpt-6.1-sol';
const OLD = 'claude:claude-opus-4-6';
const HAIKU = 'claude:claude-haiku-5-5';
const NAMES: Record<string, string> = { [OPUS]: 'Claude Opus 5.5', [SOL]: 'GPT-6.1 Sol', [OLD]: 'Claude Opus 4.6', [HAIKU]: 'Claude Haiku 5.5', 'openrouter:anthropic/claude-opus-5.5': 'Claude Opus 5.5' };
const info = (id: string, available = true) => ({ id, name: NAMES[id] ?? id, model: id.slice(id.indexOf(':') + 1), available, caps: {} }) as unknown as ModelInfo;
const LIST = [OPUS, SOL, HAIKU, OLD].map((id) => info(id));

test('a pick sends the model alone; the other fields stay; an empty one takes the stored pin away', () => {
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS), { agentId: 'ag_1', policy: { pin: OPUS } });
  // who set the pin (pinBy) is the runtime's to write
  const current = { pin: OPUS, pinBy: { name: 'Manager', at: 5 }, effort: 'high' as const, avoid: [SOL] };
  assert.deepEqual(switchRequest('ag_1', current, SOL), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL], pin: SOL } });
  assert.deepEqual(switchRequest('ag_1', current, ''), { agentId: 'ag_1', policy: { effort: 'high', avoid: [SOL] } });
  assert.deepEqual(switchRequest('ag_1', undefined, OPUS, 'msg_1'), { agentId: 'ag_1', policy: { pin: OPUS }, failed: 'msg_1' }, 'the "too small" card names its answer');
});

test('one click: no second menu, no "Switch now?" pop-up, no `now`', () => {
  const page = read('team/AgentModelPicker.tsx');
  assert.match(page, /rpc\.call\('models\.setPolicy', switchRequest\(agentId, agent\.modelPolicy, model\.id, props\.failed\)\)/);
  assert.doesNotMatch(page, /Switch now|now: true|setPicked/);
  assert.match(read('team/Profile.tsx'), /switchRequest\(agent\.id, agent\.modelPolicy, model\)/);
});

test('19.12.2026 (owner): the profile shows the model that runs – in a turn that turn\'s; between turns a pinned agent its pin (or the stand-in routing gives it), the others their last request', () => {
  assert.equal(runningModel({ now: OPUS, pin: SOL, last: HAIKU, next: SOL }), OPUS, 'its turn runs on another model than the pin: that one');
  assert.equal(runningModel({ now: HAIKU, last: OPUS, next: SOL }), HAIKU, 'no pin: the running turn too');
  assert.equal(runningModel({ now: undefined, pin: SOL, last: OPUS }), SOL, 'between turns: the pin the agent accepted is what runs next, whatever the last request used');
  assert.equal(runningModel({ pin: SOL, last: OPUS, next: HAIKU }), HAIKU, 'a stand-in while the pin cannot run');
  assert.equal(runningModel({ last: OPUS, next: SOL }), OPUS, 'no pin: the model of the last request');
  assert.equal(runningModel({ last: OPUS, next: SOL, standIn: true }), SOL, '22.12.2026: the company\'s model cannot run – the one that stands in');
  assert.equal(standInWhy('Claude Opus 5.5 cannot run now (Claude Max signed out) – GPT-6.1 Sol stands in'), 'Stand-in: Claude Opus 5.5 cannot run now (Claude Max signed out)');
  assert.equal(standInWhy('Claude Opus 5.5 cannot run now (Claude Max signed out) – Grok 4.7 stands in, billed per use'), 'Stand-in: Claude Opus 5.5 cannot run now (Claude Max signed out), billed per use');
  assert.equal(runningModel({ pin: 'auto', last: OPUS, next: SOL }), OPUS, "'auto' is no pin");
  assert.equal(runningModel({ next: SOL }), SOL, 'never run: the model its next turn would use');
  assert.equal(runningModel({ pin: SOL }), SOL);
  assert.equal(runningModel({ pin: 'auto' }), undefined);
  assert.equal(runningModel({}), undefined);
});

test('the Model row: real models only, each once, the running one selected and always among them', () => {
  const row = modelRow(LIST, SOL);
  assert.equal(row.value, SOL);
  assert.deepEqual(row.options.map((option) => option.label), ['Claude Opus 5.5', 'GPT-6.1 Sol', 'Claude Haiku 5.5'], 'no "Auto", no empty choice');
  assert.deepEqual(row.more, { label: 'Older versions', options: [{ value: OLD, label: 'Claude Opus 4.6' }] });
  assert.ok(row.options.every((option) => option.value), 'every row is a model');
  // an older version that runs is selected inside the fold; one that is not available or not on offer still shows
  assert.equal(modelRow(LIST, OLD).value, OLD);
  const gone = modelRow([...LIST.filter((entry) => entry.id !== SOL), info(SOL, false)], SOL);
  assert.equal(gone.value, SOL);
  assert.ok([...gone.options, ...gone.more.options].some((option) => option.value === SOL), 'an unavailable model that runs stays among the choices');
  // the same model on another connection is the same row: the running copy stands for it
  const twice = modelRow([...LIST, info('openrouter:anthropic/claude-opus-5.5')], 'openrouter:anthropic/claude-opus-5.5');
  assert.equal(twice.value, 'openrouter:anthropic/claude-opus-5.5');
  assert.equal(twice.options.filter((option) => option.label === 'Claude Opus 5.5').length, 1);
  // a model the catalog does not list still shows, by the name its request gave, else by its id
  assert.deepEqual(modelRow(LIST, 'ghost:ghost-1', 'Ghost 1').options[0], { value: 'ghost:ghost-1', label: 'Ghost 1' });
  assert.equal(modelRow(LIST, 'ghost:ghost-1').options[0].label, 'ghost-1');
  // nothing known yet: nothing selected – never a made-up model
  assert.equal(modelRow(LIST, undefined).value, '');
});

test('the profile names no start model, no "Auto" and no last-used text', () => {
  const profile = read('team/Profile.tsx');
  assert.doesNotMatch(profile, /Start model|Last used|\bAUTO\b|'Auto'/);
  assert.match(profile, /<span>Model<\/span>/);
  assert.match(profile, /useRoutePreview\(agent\.id, undefined, \[pin, last\?\.runId, models\.value, settings\.value, ready\]\)/, 'asked anew when the pin, the accounts\' models, the settings or the accounts with quota left change');
  assert.match(profile, /runningModel\(\{ now: now\?\.model, pin, last: last\?\.model, next: next\?\.modelId, standIn: next\?\.standIn \}\)/);
});
