// The quiet switch line (route-line.ts): a turn on another model than the last one says why in the route's own words, an
// effort or temperature that was asked for says so; everything else shows in the work view.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeLine, type SwitchFrom } from '../../../src/runtime/agents/route-line.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';

const route = (patch: Partial<RouteDecision>): RouteDecision => ({
  modelId: 'codex:gpt-6.1-sol', engine: 'codex', accountId: 'acc', effort: 'medium', category: 'chat', reason: 'my model', by: 'pin', effortBy: 'default', alternatives: [], ...patch,
});
const of = { agent: 'Mara' };
const from: SwitchFrom = { modelId: 'codex:gpt-6.1-sol', effort: 'medium', at: 1_000 };

test('no line: my model at an effort nobody asked for, and a first turn', () => {
  assert.equal(routeLine(route({}), 'GPT-6.1 Sol', from, of), undefined);
  assert.equal(routeLine(route({ effort: 'high', effortBy: 'agent' }), 'GPT-6.1 Sol', from, of), undefined);
  assert.equal(routeLine(route({ effort: 'max', effortBy: 'request' }), 'GPT-6.1 Sol', undefined, of), undefined);
});

test('another model than my last one says why; a stand-in says so also on a first turn', () => {
  const other = routeLine(route({ modelId: 'claude:claude-opus-5-5', reason: 'asked for · effort asked for' }), 'Claude Opus 5.5', from, of);
  assert.equal(other?.text, 'Mara → Claude Opus 5.5 · medium – asked for');
  assert.equal(other?.details.from, from.modelId);
  const reason = 'Opus cannot run now (Claude Max signed out) – Sol Two stands in';
  const standIn = routeLine(route({ modelId: 'codex:gpt-6.2-sol', reason, by: 'fallback', standIn: true }), 'Sol Two', undefined, of);
  assert.equal(standIn?.text, 'Mara → Sol Two · medium – Opus cannot run now (Claude Max signed out)');
  assert.deepEqual([standIn?.details.standIn, standIn?.details.reason], [true, reason]);
  const billed = routeLine(route({ modelId: 'xai:grok', reason: `${reason}, billed per use · effort asked for`, by: 'fallback', standIn: true }), 'Sol Two', from, of);
  assert.equal(billed?.text, 'Mara → Sol Two (billed per use) · medium – Opus cannot run now (Claude Max signed out)');
  assert.equal(routeLine(route({ modelId: from.modelId, reason, by: 'fallback', standIn: true }), 'Sol Two', from, of), undefined, 'said once, not at every turn');
});

test('an asked effort or my own temperature gets the line', () => {
  assert.equal(routeLine(route({ effort: 'max', effortBy: 'request' }), 'GPT-6.1 Sol', from, of)?.text, 'Mara → GPT-6.1 Sol · max – effort asked for');
  const warm = routeLine(route({ temperature: 0.7 }), 'GPT-6.1 Sol', from, { agent: 'Mara', sent: true, ownTemperature: true });
  assert.match(warm?.text ?? '', /temperature 0\.7 – /);
  assert.deepEqual([warm?.details.temperature, warm?.details.temperatureSent], [0.7, true]);
});
