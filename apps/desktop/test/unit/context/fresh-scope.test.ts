// What a fresh session reads of its own recent past (research 47, C, E and H): answers written after the handover, a
// repeated call whose newer copy is out of sight, and a thread whose runs are crowded by the other threads'.
// Owns: these assertions only. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { buildTurn, planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { splitThread } from '../../../src/shared/model/splits.ts';
import { setup } from '../agents/fixture.ts';

const HANDOVER = `Next: check the latest build. ${'Done: the plan and the draft; open: the release. '.repeat(5)}`;

function world() {
  const h = setup();
  const runs = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  Object.assign(h.services, { runs });
  const services = h.services as RuntimeServices;
  const agentId = h.tom.id;
  const later = () => h.clock.advance(60_000);
  const items = (thread = MAIN_THREAD) => contextItems(services, agentId, thread);
  const fold = (change: Parameters<typeof applyFold>[3]) => applyFold(h.db, agentId, MAIN_THREAD, change, items(), h.clock.now());
  const fresh = (thread = MAIN_THREAD) => freshText(freshStart(services, { agentId, thread }));
  const start = (id: string, extra: { conversationId?: string; splitId?: string } = {}) => runs.start({ id, agentId, trigger: 'manual', ...extra });
  /** A call with its result (none: still running) in this run; the item's id. */
  const call = (runId: string, callId: string, output?: string, args = '{}') => {
    const made = runs.item(runId, { kind: 'tool_call', name: 'check', data: { callId, args } });
    return output === undefined ? made.id : runs.item(runId, { kind: 'tool_result', name: 'check', data: { callId, output } }).id;
  };
  return { ...h, services, runs, agentId, later, items, fold, fresh, start, call };
}

test('C: a fresh turn reads the handover and the internal answers written after it, never the older ones', async () => {
  const h = world();
  const answer = (id: string, text: string) => {
    h.later();
    h.start(id, { conversationId: h.chat.id });
    h.runs.item(id, { kind: 'note', name: 'Answer', data: { answer: true, visibility: 'internal', text } });
    h.runs.finish(id, {});
  };
  const input = async () => {
    const plan = (await planTurn(h.services, h.request()))!;
    const turn = await buildTurn(h.services, plan, h.request(), h.route, []);
    return [freshText(turn.earlier ?? []), (turn.input[0] as { text: string }).text].join('\n\n');
  };
  answer('run_old', 'Old build plan');
  h.later();
  h.fold({ handover: HANDOVER });
  assert.ok(!(await input()).includes('Old build plan'), 'the handover replaces what came before it');
  answer('run_new', 'Build cancelled');
  // A later edit of the fold is no new handover: here it even moves the cut-off past the answer.
  h.later();
  h.start('run_call');
  h.call('run_call', 'c1', 'checked');
  h.fold({ hideBefore: h.items().at(-1)!.id });
  const text = await input();
  assert.match(text, /Where I stand:\nNext: check the latest build\.[\s\S]*My latest answers[\s\S]*Build cancelled/);
  assert.doesNotMatch(text, /Old build plan/);
});

test('E: a repeated call points below only when the newer output is there to read', () => {
  const baseline = `Baseline ${'all green, '.repeat(20)}`;
  const pointer = /same call again below/;
  for (const change of ['hide', 'rewrite', 'still running', 'shown'] as const) {
    const h = world();
    h.start('run_1');
    h.call('run_1', 'first', baseline);
    h.later();
    h.call('run_1', 'second', change === 'still running' ? undefined : 'Repeat');
    const newer = h.items().at(-1)!.id;
    if (change === 'hide') h.fold({ hide: [newer] });
    if (change === 'rewrite') h.fold({ rewrite: [{ id: newer, text: 'repeated' }] });
    if (change === 'shown') {
      assert.match(h.fresh(), pointer);
      assert.doesNotMatch(h.fresh(), /Baseline/);
    } else {
      assert.doesNotMatch(h.fresh(), pointer, change);
      assert.match(h.fresh(), /Baseline all green/, change);
    }
  }
});

test('H: many split runs do not push the main thread\'s last result out, nor many main runs a part\'s', () => {
  const h = world();
  h.start('base');
  h.call('base', 'main', 'Main result');
  h.start('part', { splitId: 'sp_mine' });
  h.call('part', 'part', 'Part result');
  const crowd = (name: string, split: boolean) => {
    for (let i = 0; i < 60; i++) { h.later(); h.start(`${name}${i}`, split ? { splitId: `sp${i}` } : {}); }
  };
  crowd('split_', true);
  assert.match(h.fresh(), /Main result/);
  assert.doesNotMatch(h.fresh(), /Part result/, 'a part\'s calls are its own');
  crowd('main_', false);
  assert.match(h.fresh(splitThread('sp_mine')), /Part result/);
  assert.doesNotMatch(h.fresh(splitThread('sp_mine')), /Main result/);
  // The main thread's own newer runs do bound it.
  assert.doesNotMatch(h.fresh(), /Main result/);
});
