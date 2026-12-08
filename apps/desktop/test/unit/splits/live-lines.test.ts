// 08.12.2026 (Stanislaus 07.12. 23:29: the origin sees what its parts say, the parts see each other, clearly labelled, in
// the flow, never interrupting) – splits/live-lines.ts over the split test world:
// - the origin's next turn holds exactly what its parts said since its last done turn there ("## My parts said"): their
//   working notes ('Update'), the words outside <chat> blocks, the first sentences – no tool noise, nothing twice;
// - the budget: ≤ 2 lines a part, ≤ ORIGIN_CHARS in all, every part's newest first, the rest counted (4 / 20 / 100 parts);
// - a part's turn: "## My other parts said" with each other part's newest line, labelled as another part;
// - the relay: a working part's line reaches its group's other working parts at their next step (dispatcher.tell), never
//   itself, batched and at most once every relayGap;
// - "My parts" of a group of 100: the working and unfinished parts in full, the rest one count per state.
// Owns: these checks. Never: an engine or the real dispatcher.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { AgentActivity, RunItem } from '../../../src/shared/model/runs.ts';
import { splitThread, type SplitView } from '../../../src/shared/model/splits.ts';
import { volatileSections } from '../../../src/runtime/context/prompt-volatile.ts';
import { PARTS_FULL, shownParts } from '../../../src/runtime/context/split-section.ts';
import {
  BATCH_MS, ORIGIN_CHARS, ORIGIN_HEADER, PartLinesRelay, RELAY_HEAD, SIBLING_CHARS, SIBLING_HEADER, SIBLING_LEAD,
  originLines, relayGap, saidLine, saidText, withinBudget, type Said,
} from '../../../src/runtime/splits/live-lines.ts';
import { tokensOf } from '../../../src/runtime/context/ledger/window.ts';
import { CHAT, part, splitAndEnd, world, type World } from './fixture.ts';

const AVA = { id: 'ag_ava', name: 'Ava' } as Agent;

const say = (w: World, runId: string, text: string) => w.runs.item(runId, { kind: 'note', name: 'Update', data: { text, commentary: true }, effectStatus: 'none' });

function sections(w: World, thread: string) {
  const services = { splits: w.splits, runs: w.runs, chats: w.services.chats, clock: w.clock, log: { debug() {} } } as unknown as RuntimeServices;
  return volatileSections(services, { agent: AVA, conversationId: thread === CHAT ? CHAT : undefined, thread, route: { modelId: 'codex:gpt-6.1-sol', effort: 'high' } as never });
}

test('the origin\'s next turn holds exactly what its 3 parts said since its last turn – words, not tool noise', () => {
  const w = world();
  splitAndEnd(w, [part('Search the API'), part('Check'), part('Write')]);
  const [a, b, c] = w.lanes.started.map((id) => w.lanes.lanes.get(id)!.runId);
  w.clock.advance(1_000);
  say(w, a, 'The API changed in v2. I read the v2 changelog next. Then the tests.');
  w.runs.item(a, { kind: 'tool_call', name: 'shell.exec', data: { summary: 'npm test' }, effectStatus: 'none' });
  w.runs.item(a, { kind: 'reasoning', data: { summary: 'thinking about v2' }, effectStatus: 'none' });
  w.clock.advance(1_000);
  say(w, b, 'Two of five checks pass; the third fails on a timeout that the old client never had, which I look into now.');
  w.clock.advance(1_000);
  say(w, c, '<chat to="ch_launch">Draft is up.</chat>\nI posted the draft in the chat.');
  assert.equal(originLines(w.services, 'ag_ava', CHAT, CHAT), [
    ORIGIN_HEADER,
    '- #1 “Search the API”: The API changed in v2. I read the v2 changelog next',
    '- #2 “Check”: Two of five checks pass; the third fails on a timeout that the old client never had, which I look into now',
    '- #3 “Write”: I posted the draft in the chat',
  ].join('\n'));

  // The origin's turn that saw them ends done; only what is newer comes next time.
  w.clock.advance(1_000);
  w.runs.start({ id: 'run_o2', agentId: 'ag_ava', conversationId: CHAT, trigger: 'child' });
  w.runs.finish('run_o2', { status: 'done', endedAt: w.clock.now() });
  assert.equal(originLines(w.services, 'ag_ava', CHAT, CHAT), '', 'nothing new: no section');
  w.clock.advance(1_000);
  say(w, b, 'The timeout is the proxy.');
  assert.equal(originLines(w.services, 'ag_ava', CHAT, CHAT), `${ORIGIN_HEADER}\n- #2 “Check”: The timeout is the proxy`);
  // A turn that failed showed nothing: its lines come again (more, never less).
  w.clock.advance(1_000);
  w.runs.start({ id: 'run_o3', agentId: 'ag_ava', conversationId: CHAT, trigger: 'child' });
  w.runs.finish('run_o3', { status: 'failed', endedAt: w.clock.now() });
  assert.match(originLines(w.services, 'ag_ava', CHAT, CHAT), /The timeout is the proxy$/);

  const own = sections(w, CHAT).find((section) => section.name === 'part-lines');
  assert.equal(own?.text, `${ORIGIN_HEADER}\n- #2 “Check”: The timeout is the proxy`,'in the volatile prompt of the origin\'s turn');
  assert.equal(originLines(w.services, 'ag_ava', splitThread(w.lanes.started[0])), '', 'a part\'s own turn: none');
  assert.equal(originLines(w.services, 'ag_ben', CHAT, CHAT), '', 'another agent: none');
});

test('a part sees its other parts\' newest words, clearly labelled; its own never', () => {
  const w = world();
  splitAndEnd(w, [part('A'), part('B'), part('C')]);
  const [a, b] = w.lanes.started;
  w.clock.advance(1_000);
  say(w, w.lanes.lanes.get(b)!.runId, 'Old line of B.');
  w.clock.advance(1_000);
  say(w, w.lanes.lanes.get(b)!.runId, 'I own src/api now.');
  w.clock.advance(1_000);
  say(w, w.lanes.lanes.get(a)!.runId, 'A speaks.');
  const mine = sections(w, splitThread(a)).find((section) => section.name === 'part-lines');
  assert.equal(mine?.text, [SIBLING_HEADER, SIBLING_LEAD, '- #2 “B”: I own src/api now'].join('\n'));
  assert.equal(sections(w, splitThread(w.lanes.started[2])).find((section) => section.name === 'part-lines')?.text.split('\n').slice(2).join('\n'),
    '- #2 “B”: I own src/api now\n- #1 “A”: A speaks');
});

test('the budget: ≤ 2 lines a part, every part\'s newest first, the rest counted – 4, 20 and 100 parts', () => {
  const lines = (parts: number, each: number): Said[] => Array.from({ length: parts * each }, (_, n) => ({
    splitId: `spl_${n % parts}`, idx: (n % parts) + 1, title: `Part ${(n % parts) + 1} with a longer title here`,
    text: `Line ${Math.floor(n / parts)} of part ${(n % parts) + 1}: ${'x'.repeat(150)}.`, at: n, seq: n,
  }));
  const size = (shown: Said[]) => shown.reduce((sum, line) => sum + saidLine(line).length + 1, 0);
  const four = withinBudget(lines(4, 3), ORIGIN_CHARS, 2);
  assert.equal(four.shown.length, 8);
  assert.equal(four.left, 4);
  assert.deepEqual(four.shown.map((line) => line.text.slice(0, 6)), ['Line 1', 'Line 1', 'Line 1', 'Line 1', 'Line 2', 'Line 2', 'Line 2', 'Line 2'], 'the two newest of each, oldest first');
  for (const parts of [20, 100]) {
    const { shown, left } = withinBudget(lines(parts, 3), ORIGIN_CHARS, 2);
    assert.ok(size(shown) <= ORIGIN_CHARS, `${parts} parts within ${ORIGIN_CHARS} characters`);
    const newestShown = shown.filter((line) => line.text.startsWith('Line 2'));
    assert.equal(new Set(newestShown.map((line) => line.splitId)).size, newestShown.length);
    if (shown.length > newestShown.length) assert.equal(newestShown.length, parts, `${parts} parts: every part's newest before any part's second`);
    assert.equal(left, parts * 3 - shown.length);
  }
  assert.equal(withinBudget(lines(20, 3), ORIGIN_CHARS, 2).shown.filter((line) => line.text.startsWith('Line 2')).length, 20, '20 parts: each one\'s newest');
  assert.ok(withinBudget(lines(100, 3), ORIGIN_CHARS, 2).shown.every((line) => line.text.startsWith('Line 2')), '100 parts: only newest lines, the rest counted');
  assert.ok(size(withinBudget(lines(100, 1), SIBLING_CHARS, 1).shown) <= SIBLING_CHARS);
  assert.deepEqual([tokensOf(ORIGIN_CHARS), tokensOf(SIBLING_CHARS)], [2_400, 800], 'the budgets in the ledger\'s unit (the token math of the header)');
  assert.equal(saidText('**Done.** Next: `npm test`. And more after that.'), 'Done. Next: npm test');
  assert.equal(saidText('Ready? Then on to the tests. And more.'), 'Ready? Then on to the tests');
  assert.equal(saidText('<chat to="ch_x">only a chat line</chat>'), '', 'nothing said outside chat blocks');
});

test('the relay: a working part\'s line reaches its other working parts at their next step, batched, at most once a gap', async () => {
  const told: Array<{ runId: string; text: string }> = [];
  const timers: Array<{ run: () => void; ms: number; cancelled?: boolean }> = [];
  let now = 0;
  const row = (idx: number): AgentActivity => ({ agentId: 'ag_ava', runId: `run_${idx}`, note: '', startedAt: 0, split: { id: `spl_${idx}`, groupId: 'sgr_1', idx, of: 3, parentRunId: 'run_p', title: `Part ${idx}` } });
  let activity: AgentActivity[] = [row(1), row(2), row(3), { agentId: 'ag_ava', runId: 'run_origin', note: '', startedAt: 0 }];
  const services = {
    clock: { now: () => now }, log: { debug() {} },
    dispatcher: { activity: () => activity, tell: async (_agent: string, runId: string, text: string) => { told.push({ runId, text }); return 'all'; } },
  } as unknown as RuntimeServices;
  const relay = new PartLinesRelay(() => services, (run, ms) => { const timer = { run, ms }; timers.push(timer); return { cancel: () => { (timer as { cancelled?: boolean }).cancelled = true; } }; });
  const item = (runId: string, text: string, name = 'Update'): RunItem => ({ id: `it_${told.length}_${now}`, runId, seq: 1, kind: 'note', name, data: { text }, createdAt: now });

  relay.onItem(item('run_origin', 'The origin itself speaks.'));
  relay.onItem(item('run_1', 'Ignored tool noise.', 'Answer'));
  assert.equal(timers.length, 0, 'only a part\'s working notes');
  relay.onItem(item('run_1', 'I own src/api.'));
  relay.onItem(item('run_2', 'Tests are green.'));
  assert.deepEqual(timers.map((timer) => timer.ms), [BATCH_MS], 'one batch for the group');
  now += BATCH_MS;
  timers[0].run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(told, [
    { runId: 'run_1', text: `${RELAY_HEAD}\n- #2 “Part 2”: Tests are green` },
    { runId: 'run_2', text: `${RELAY_HEAD}\n- #1 “Part 1”: I own src/api` },
    { runId: 'run_3', text: `${RELAY_HEAD}\n- #1 “Part 1”: I own src/api\n- #2 “Part 2”: Tests are green` },
  ], 'each working part, its own line left out; the origin\'s main turn is not told');

  relay.onItem(item('run_3', 'Writing the docs.'));
  assert.equal(timers[1].ms, relayGap(3), 'the next batch waits for the group\'s gap');
  activity = [];
  timers[1].run();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told.length, 3, 'no part works any more: nothing to tell');
  assert.equal(relayGap(4), 60_000);
  assert.equal(relayGap(20), 100_000);
  assert.equal(relayGap(100), 500_000);
});

test('"My parts" of a group of 100: the working and unfinished parts in full, the rest one count per state', () => {
  const parts = Array.from({ length: 100 }, (_, n) => ({
    id: `spl_${n + 1}`, idx: n + 1, title: `P${n + 1}`, after: [],
    status: n < 8 ? 'running' : n < 10 ? 'failed' : n < 60 ? 'done' : 'queued',
  })) as unknown as SplitView[];
  const { full, folded } = shownParts(parts);
  assert.deepEqual(full.map((item) => item.idx), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(folded, '- 90 more: 50 done, 40 not started yet – agents.split_results {"groupId", "idx"} shows one.');
  assert.equal(shownParts(parts.slice(0, PARTS_FULL)).full.length, PARTS_FULL, 'a small group: each part');
  assert.equal(shownParts(parts.slice(0, PARTS_FULL)).folded, undefined);
});
