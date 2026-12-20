// B-083 (track D): the live line "Now: …" – the time, what I run on (model, effort and the turn's temperature, as my stance
// for the step where the model samples at its own setting) and how big my context is, from my session's own count (Halb
// 21.11.2026). CEO 19.12.2026: only the model that really runs; a start model, who set it and the engine are not in it.
// B-083 (live 09.11.): a stance names where a temperature reaches; owner 09.11.: Claude keeps its thinking, so there it is a
// stance. Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent } from '../chat/harness.ts';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';

const nowLine = (volatile: string): string => volatile.split('\n').find((line) => line.startsWith('Now: ')) ?? '';

function nowOf(f: ReturnType<typeof fixture>, input: { agentId?: string; conversationId?: string; route?: RouteDecision }): string {
  const target = f.org.get(input.agentId ?? f.vid.id)!;
  return nowLine(f.context.prompt({ agent: target, conversationId: input.conversationId, mode: VIDEO_MODE, route: input.route ?? route() }).volatile);
}

test('without a temperature: the time, then the model and effort', () => {
  const f = fixture();
  assert.match(nowOf(f, {}), /^Now: \w{3} \d{1,2} \w{3} \d{4}, \d{2}:\d{2} \(Europe\/Berlin\)\. I run on GPT-6\.1 Sol at effort high\.$/);
});

test('a temperature the model takes is part of what I run on; one it does not take is my stance for the step', () => {
  const f = fixture();
  const sent = nowOf(f, { route: { ...route('compatible:qwen'), engine: 'compatible', temperature: 0.3 } });
  assert.ok(sent.includes('I run on compatible:qwen at effort high, temperature 0.3.'), sent);
  const stance = nowOf(f, { route: { ...route(), temperature: 0.7 } });
  assert.ok(stance.includes('I run on GPT-6.1 Sol at effort high; temperature 0.7 is my stance for this step, as this model samples at its own setting – my thinking comes first, so a temperature goes only where it costs none: to the API and local models that take one (models.list marks them); Claude and Codex keep their own setting (older Claude models take one only without thinking, the newer ones none, Codex not at all) – there my drafts carry the variety.'), stance);
});

test('B-083 (owner 09.11.): on Claude every model keeps its thinking, so a temperature is my stance there; the API sends it to an older model that runs without thinking', () => {
  const f = fixture();
  for (const id of ['claude-sonnet-4-6', 'claude-opus-5-5']) {
    const stance = nowOf(f, { route: { ...route(`claude:${id}`), engine: 'claude', temperature: 0.3 } });
    assert.ok(stance.includes(`I run on claude:${id} at effort high; temperature 0.3 is my stance for this step, as this model samples at its own setting – my thinking comes first`), stance);
  }
  const sent = nowOf(f, { route: { ...route('anthropic:claude-haiku-4-5'), engine: 'anthropic', temperature: 0.3 } });
  assert.ok(sent.includes('I run on anthropic:claude-haiku-4-5 at effort high, temperature 0.3.'), sent);
});

test('a start model is a setting of the app: the prompt names only the model of this turn', () => {
  const f = fixture();
  f.org.add(agent('ag_pia', 'Pia', { modelPolicy: { pin: 'codex:luna', pinBy: { name: 'Alex', at: f.clock.now() } } }));
  const { stable, volatile } = f.context.prompt({ agent: f.org.get('ag_pia')!, mode: VIDEO_MODE, route: route() });
  assert.match(nowLine(volatile), /I run on GPT-6\.1 Sol at effort high\.$/);
  assert.doesNotMatch(`${stable}\n${volatile}`, /start model/i);
});

test("Halb 21.11.2026: my context's size from my session's own count, rounded to 5k – none below 20k and none for a part", () => {
  const f = fixture();
  const engine = route().engine;
  const sizeOf = (tokens: number | undefined, thread = 'main'): string => {
    new SessionStore(f.db).save({ agentId: f.vid.id, conversationId: thread, engine, ref: 'thr_1', generation: 1, cursorSeq: 0, ...(tokens !== undefined ? { contextTokens: tokens } : {}), updatedAt: 0 });
    return nowLine(f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route(), thread }).volatile);
  };
  // CEO 19.12.2026: past compactDue the same plain line says that I compact – no request in the person's channel (agents/compact.ts).
  assert.ok(sizeOf(152_400).endsWith(' My context holds about 150k tokens; each step of mine reads it again, so I compact (`compact`) at the next good point.'), sizeOf(152_400));
  assert.ok(sizeOf(22_600).endsWith(' My context holds about 25k tokens; each step of mine reads it again.'), sizeOf(22_600));
  assert.ok(!sizeOf(19_000).includes('My context'), 'below 20k: nothing to say');
  assert.ok(!sizeOf(undefined).includes('My context'), 'no count yet');
  assert.ok(!sizeOf(300_000, 'split:spl_1').includes('My context'), 'a part starts small and ends');
});
