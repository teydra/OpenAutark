// #620 leftover 1 (Sara on 0.3.53, src/ui/chat/composer/ModelChip.tsx): the "too small" card's pick writes the agent's start model
// (ModelPolicy.pin, models.setPolicy) and the card's button names it ("Haiku 5.5") while the composer's chip still said "Auto" – the
// chip now reads the same pin when no model is suggested for the line. (Leftover 3, a start model whose plan is off, is routing's:
// test/unit/routing/disabled-plan.test.ts – the UI has no case for it.)
// The .tsx cannot be imported by node --test, so its wiring is read from the source (the window check: test/ui/context-hint-window.test.mjs).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const read = (file: string) => readFileSync(path.join(ui, file), 'utf8');

test('1: the composer chip names the agent\'s start model while no model is suggested for the line', () => {
  const chip = read('chat/composer/ModelChip.tsx');
  assert.match(chip, /const start = agentMap\.value\.get\(agentId\)\?\.modelPolicy\?\.pin;/, 'the field the card\'s pick writes (models.setPolicy), not a copy');
  assert.match(chip, /const chosen = chosenModel\(settings, agentId\) \?\? \(start && start !== 'auto' \? start : undefined\);/, 'a suggestion on the line first, then the start model');
  assert.match(chip, /\{chosen \? shortName\(chosen\) : AUTO\}/, 'only nothing at all reads Auto');
  const picker = read('team/AgentModelPicker.tsx');
  assert.match(picker, /rpc\.call\('models\.setPolicy', switchRequest\(agentId, agent\.modelPolicy, model\.id, 'now'\)\)/, 'the card\'s pick writes modelPolicy.pin');
  assert.match(read('team/agent-model.ts'), /const policy: ModelPolicy = model \? \{ \.\.\.rest, pin: model \} : rest;/);
});
