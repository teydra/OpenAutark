// Item-level compaction (CEO 14.12.2026): the agent's context as items, what a fold does to what a fresh session reads,
// and that every original stays readable.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyFold, compactNudge, foldPending, HARD_TOKENS, hardLimit, markApplied, readFold, tooBig } from '../../../src/runtime/agents/compact.ts';
import { freshStart } from '../../../src/runtime/context/fresh-start.ts';
import { contextItems, originalItem } from '../../../src/runtime/context/items.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { ManualClock } from '../fakes.ts';
import { memoryDb, recordingBus } from '../store/helpers.ts';

const AGENT = 'ag_ava';

/** A run with three tool calls, a minute apart; no chats. */
function setup() {
  const db = memoryDb();
  db.run(`INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES (?, 'Ava', '{}', 'human', 0, 0)`, [AGENT]);
  const clock = new ManualClock(Date.UTC(2026, 11, 14, 9, 0, 0));
  const runs = new Journal({ db, bus: recordingBus().bus, clock });
  const log = { debug() {}, info() {}, warn(message: string, data: unknown) { throw new Error(`${message} ${JSON.stringify(data)}`); }, error() {} };
  const services = {
    db, clock, log, runs, secrets: { redact: (text: string) => text },
    chats: { list: () => [], message: () => undefined, members: () => [], messages: () => [], search: () => [] },
  } as unknown as RuntimeServices;
  runs.start({ id: 'run_1', agentId: AGENT, trigger: 'manual' });
  for (const name of ['alpha', 'beta', 'gamma']) {
    runs.item('run_1', { kind: 'tool_call', name, data: { callId: name, args: `{"q":"${name}"}` } });
    runs.item('run_1', { kind: 'tool_result', name, data: { callId: name, output: `output of ${name}` } });
    clock.advance(60_000);
  }
  const items = () => contextItems(services, AGENT, MAIN_THREAD);
  const fold = (change: Parameters<typeof applyFold>[3]) => applyFold(db, AGENT, MAIN_THREAD, change, items(), clock.now());
  const fresh = () => freshStart(services, { agentId: AGENT, thread: MAIN_THREAD }) ?? '';
  return { db, clock, services, items, fold, fresh };
}

test('a fresh session reads the items; hide, ranges and rewrite leave a marker, the original stays readable', () => {
  const h = setup();
  const [a, b, c] = h.items().map((item) => item.id);
  assert.match(h.fresh(), /output of alpha[\s\S]*output of beta[\s\S]*output of gamma/);
  assert.deepEqual(h.fold({ rewrite: [{ id: a, text: 'alpha found nothing' }], hide: [`${b}..${c}`, 'nope'] }).unknown, ['nope']);
  const text = h.fresh();
  assert.ok(text.includes(`${a} alpha found nothing [compacted – restore: ${a}]`), text);
  assert.ok(text.includes(`[compacted – restore: ${b}]`) && text.includes(`[compacted – restore: ${c}]`), text);
  assert.doesNotMatch(text, /output of/);
  assert.match(originalItem(h.services, AGENT, b) ?? '', /beta \{"q":"beta"\} → output of beta/);
  assert.equal(originalItem(h.services, AGENT, 'nope'), undefined);
});

test('hideBefore keeps what is named; a handover replaces everything before it', () => {
  const h = setup();
  const [a, , c] = h.items().map((item) => item.id);
  h.fold({ hideBefore: c, keep: [a] });
  let text = h.fresh();
  assert.match(text, /\[1 older items compacted/);
  assert.ok(text.includes('output of alpha') && text.includes('output of gamma') && !text.includes('output of beta'), text);
  h.fold({ handover: 'Goal: ship. Next: the tests.' });
  text = h.fresh();
  assert.match(text, /^My handover:\nGoal: ship\. Next: the tests\./);
  assert.doesNotMatch(text, /output of/);
  assert.match(text, /\[3 older items compacted/);
});

test('a fold starts one session fresh; the nudge comes before the hard limit', () => {
  const h = setup();
  assert.equal(foldPending(readFold(h.db, AGENT, MAIN_THREAD)), false);
  h.fold({ handover: 'x' });
  const fold = readFold(h.db, AGENT, MAIN_THREAD)!;
  assert.equal(foldPending(fold), true);
  markApplied(h.db, AGENT, MAIN_THREAD, fold.at);
  assert.equal(foldPending(readFold(h.db, AGENT, MAIN_THREAD)), false);
  assert.equal(readFold(h.db, AGENT, MAIN_THREAD)?.handover, 'x', 'the fold stays part of the context');
  assert.equal(compactNudge(10_000, undefined), undefined);
  assert.match(compactNudge(60_000, undefined) ?? '', /compact now/);
  assert.equal(hardLimit(undefined), HARD_TOKENS);
  assert.equal(tooBig(45_000, 50_000), true);
});
