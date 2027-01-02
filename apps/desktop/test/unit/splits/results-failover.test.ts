// B-080 – one head per part (splits/results.ts partHead), the same in the origin's "Split results" block, the full
// results, a dependant's notes and agents.split_results {lastSteps}: every model the part's run ran on in order (its
// {failover} note – the steps before the switch and why; live 08.11.: Opus ran 103 steps, the CLI went silent, Luna
// finished and the head named Luna only) and its switches inside the turn ({modelSet:'in-turn'}), the model the part asked
// for when its run ran on another one no switch names (with the route's reason while no switch inside the turn followed),
// and – to its origin only – that a part started from text, not as me (the window reason also after a retry on the seeded
// run's session). A run without such notes keeps the one-model head. B-086: the origin's block and agents.split_results
// carry the part's "Asked: …" line under the head (asked-line.test.ts); a dependant's notes and {steps} do not.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepsText, workerNotes } from '../../../src/runtime/splits/results.ts';
import type { ModelInfo } from '../../../src/shared/model/providers.ts';
import { CHAT, part, splitAndEnd, world, type World } from './fixture.ts';

const OPUS = 'claude:claude-opus-5-5';
const LUNA = 'codex:gpt-5.6-luna';
const CHAIN = `### #1 Android – done · ${OPUS} · high, after 103 steps ${LUNA} · high (the engine stopped responding)`;

/** The fixture's world with Opus usable, so a part may name it. */
function opusWorld(): World {
  const w = world();
  const models = [{ id: 'codex:gpt-6.1-sol', model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', available: true }, { id: OPUS, model: 'claude-opus-5-5', name: 'Claude Opus 5.5', available: true }] as unknown as ModelInfo[];
  Object.assign(w.services, { catalog: { get: (id: string) => models.find((model) => model.id === id), list: () => models } });
  return w;
}

const note = (w: World, splitId: string, data: Record<string, unknown>) => w.runs.item(w.lanes.lanes.get(splitId)!.runId, { kind: 'note', data, effectStatus: 'none' });

test('a failover names both models in order, the steps before it and why – in all four places', () => {
  const w = opusWorld();
  const groupId = splitAndEnd(w, [part('Android', { model: OPUS, effort: 'high' }), part('Review', { after: [1] })]);
  const [android] = w.lanes.started;
  note(w, android, { stalled: { engine: 'claude', afterMs: 600_000 } });
  note(w, android, { failover: { from: OPUS, fromAccount: 'acc_claude', to: LUNA, toAccount: 'acc_codex', reason: 'unavailable', afterTools: 103 } });
  const runId = w.lanes.end(android, 'done', { answer: 'Published 0.3.6.' });
  w.runs.finish(runId, { status: 'done', model: LUNA, effort: 'high', route: { reason: 'failover', by: 'rules', category: 'coding' } }); // what turn-finish writes
  w.lanes.end(w.lanes.started[1], 'done', { answer: 'Looks right.' });
  const group = w.splits.list({ groupId })[0];
  assert.match(w.splits.pendingResults('ag_ava', CHAT)!.text, new RegExp(`${esc(CHAIN)}\\nAsked: Do android\\.\\nPublished 0\\.3\\.6\\.`), 'Split results');
  assert.match(w.splits.results('ag_ava', { groupId, idx: 1 }), new RegExp(`${esc(CHAIN)}\\nAsked: Do android\\.\\nPublished 0\\.3\\.6\\.$`), 'agents.split_results');
  const notes = workerNotes(w.runs, group, group.splits[1], group.splits);
  assert.match(notes[1].text, new RegExp(`${esc(CHAIN)}\\nPublished 0\\.3\\.6\\.`), "the dependant's notes");
  assert.match(stepsText(w.runs, group, 5, 1), new RegExp(`^${esc(CHAIN)}\\n`), 'agents.split_results {lastSteps}');
  assert.doesNotMatch(w.splits.pendingResults('ag_ava', CHAT)!.text, /asked/, 'the chain already names the asked model');
});

function esc(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
