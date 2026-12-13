// B-083 T2 (src/ui/chat/composer/ModelChip.tsx, src/ui/lib/route-preview.ts, src/ui/styles/composer.css): the composer's
// model menu – "Auto" first and nothing beside it (23.1.47), a pick is a suggestion (modelHints, never
// the hard `models` pin), Auto clears model, effort and temperature; only the newest of each family while nothing is
// searched (an older version by search or while chosen, under "More models"); the temperature row (a native slider 0–1 in tenths, saved on change, value in a fixed cell,
// "Auto" button; saved as settings.temperatures, which chats.update takes) directly above the effort row; the effort
// row's default cells include xhigh. F26: "Auto" on the chip while nothing is suggested; 23.1.47: each model once, whatever
// accounts run it, greyed with why when none can (lib/model-picker.ts pickerRows). The .tsx cannot be
// imported by node --test, so its wiring is read from the source (the window check: test/ui/model-menu-window.test.mjs).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUTO } from '../../../src/ui/lib/route-preview.ts';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');
const chip = read('chat/composer/ModelChip.tsx');

test('23.1.47: Auto is a visible choice – first row, the word alone (no routed model beside it), checked while nothing is suggested', () => {
  assert.equal(AUTO, 'Auto');
  assert.match(chip, /aria-checked=\{!suggested\} onClick=\{\(\) => pick\('auto'\)\}>\s*<span class="menu-label"><span>\{AUTO\}<\/span><\/span>\s*\{start && <span class="menu-hint">Start model: \{shortName\(start\)\}<\/span>\}\s*\{!suggested && <Icon name="check"/);
  assert.doesNotMatch(chip, /now`|useRoutePreview|routedName/, 'Auto is not "some model now"');
});

test('a pick is a suggestion: modelHints, the old hard pin goes; Auto clears model, effort and a stored temperature', () => {
  assert.match(chip, /const id = settings\.modelHints\?\.\[agentId\] \?\? settings\.models\?\.\[agentId\];/, 'the suggestion first, an older chat\'s models entry still reads');
  assert.match(chip, /if \(modelId !== 'auto'\) return \{ models: rest, modelHints: \{ \.\.\.\(settings\.modelHints \?\? \{\}\), \[agentId\]: modelId \} \};/);
  assert.match(chip, /const rest = without\(settings\.models, agentId\);/);
  assert.doesNotMatch(chip, /models: \{ \.\.\.[^}]*\}, \[agentId\]: modelId/, 'never a hard pin');
  assert.match(chip, /efforts: without\(settings\.efforts, agentId\) \};\s*if \(settings\.temperatures\?\.\[agentId\] !== undefined\) patch\.temperatures = without\(settings\.temperatures, agentId\);/);
});

test('the composer renders older rows under More models and keeps billing details read-only', () => {
  assert.match(chip, /visibleRows\(all, picked\?\.key, q, more\)/);
  assert.match(chip, /More models[\s\S]*older\.map\(renderRow\)/);
  assert.match(chip, /<summary>Sources and billing<\/summary>/);
  assert.match(chip, /disabled=\{!hint \|\| Boolean\(row.wait\)\}/);
  assert.doesNotMatch(chip, /updateSettings|models\.setPolicy/);
});

test('the temperature row: slider 0–1 in tenths saved on change, value in a fixed cell, Auto; directly above the effort row', () => {
  assert.match(chip, /type="range" min=\{0\} max=\{1\} step=\{0\.1\}/);
  assert.match(chip, /onInput=\{\(event\) => setDraft\(tenths\(event\)\)\} onChange=\{\(event\) => commit\(tenths\(event\)\)\}/, 'moving only shows, letting go saves');
  assert.match(chip, /onPointerUp=\{\(event\) => \{ if \(shown === undefined\) commit\(tenths\(event\)\); \}\}/, 'a tap on Auto\'s resting 0.5 saves it');
  assert.match(chip, /<span class="temp-value">\{tempText\(shown\)\}<\/span>/);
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

test('effort cells: the model\'s own, else Low … Max with Very high (an API row lists only none, or the suggested effort is not among them); the chip names any suggested effort', () => {
  assert.match(chip, /const EFFORTS: readonly Effort\[\] = \['low', 'medium', 'high', 'xhigh', 'max'\];/);
  assert.match(chip, /const copies = picked\?\.copies \?\? \[\];\s*const listed: readonly Effort\[\] = EFFORTS\.filter\(\(value\) => copies\.some\(\(model\) => model\.efforts\.includes\(value\)\)\);\s*\/\/[^\n]*\n\s*const efforts = listed\.length && \(!effort \|\| listed\.includes\(effort\)\) \? listed : EFFORTS;/);
  assert.match(chip, /const sub = effort \? EFFORT_LABEL\[effort\] : undefined;/, 'also while the model is Auto');
});
