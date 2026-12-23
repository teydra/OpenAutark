// 6.1.6 (23.12.2026, measured: 60 parts with ordinary briefs came back together, all were taken as read, and not one
// answer stood in the text): whoever reads the results of many parts gets the start of every answer. What had been asked
// and the pointer under each answer make room for that, and a part without room for even its head is named with the way to it.
// Owns: these checks over the real split service (fixture.ts). Never: how a command's end is told (command-ends.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import { CHAT, part, splitAndEnd, world } from './fixture.ts';

const LIMIT = SPLIT_LIMITS.resultChars;
const BRIEF = 'Check this page of the handbook against the app as it is today, name each sentence that is no longer true, and write the better one beside it. '.repeat(4);
const RETURNS = 'A list of the sentences that are wrong, each with its line and the better sentence, and one line on what was not checked. ';
const ask = (nr: number, over = {}) => part(`Page ${nr} of the handbook`, { brief: BRIEF, returns: RETURNS, ...over });
const answer = (nr: number) => `Page ${nr}: ${'three sentences were wrong, '.repeat(80)}`;
const all = (count: number) => Array.from({ length: count }, (_, index) => index + 1);
/** How much of part `nr`'s answer stands in the text. */
function shown(text: string, nr: number): number {
  const at = text.indexOf(`\nPage ${nr}: `);
  if (at < 0) return 0;
  const from = text.slice(at + 1);
  const until = from.indexOf('\n');
  return until < 0 ? from.length : until;
}

/** `count` parts that came back together, and the text their origin's next turn has. */
function together(count: number, end: (nr: number) => { status: 'done' | 'failed'; answer?: string; error?: string } = (nr) => ({ status: 'done', answer: answer(nr) })) {
  const w = world({ partsAtOnce: count });
  const group = splitAndEnd(w, all(count).map((nr) => ask(nr)));
  [...w.lanes.started].forEach((id, index) => { const { status, ...rest } = end(index + 1); w.lanes.end(id, status, rest); });
  const next = w.splits.pendingResults('ag_ava', CHAT)!;
  assert.equal(next.splitIds.length, count, 'all of them count as read with this text');
  assert.ok(next.text.length <= LIMIT, `${next.text.length} characters`);
  return { text: next.text, group };
}

for (const count of [30, 40, 60, 100]) {
  test(`${count} parts at once: the start of every answer, and one line says where each is whole`, (t) => {
    const { text, group } = together(count);
    const starts = all(count).map((nr) => shown(text, nr));
    t.diagnostic(`${count} parts: ${Math.min(...starts)} to ${Math.max(...starts)} characters of each answer`);
    assert.deepEqual(all(count).filter((nr) => !text.includes(`### #${nr} Page ${nr} of the handbook – done`)), [], 'each has its head');
    assert.ok(Math.min(...starts) >= Math.floor(12_000 / count), 'half of the text at least is what they said');
    assert.equal(text.split('agents.split_results {').length - 1, 2, 'the pointer stands in the lead, not under each answer');
    assert.ok(text.includes(`agents.split_results {"group":"${group}","part":<its number>}`));
    assert.ok(!text.includes('Asked: '), 'what I had asked made room');
  });
}

test('few parts: each keeps what I had asked beside its answer, and its own pointer', () => {
  const { text, group } = together(12);
  assert.equal(text.split('\nAsked: ').length - 1, 12);
  for (const nr of all(12)) assert.ok(text.includes(`agents.split_results {"group":"${group}","part":${nr}}`));
  assert.doesNotMatch(text, /So many results/);
});

test('many parts with short answers: nothing is cut, so nothing makes room', () => {
  const { text } = together(30, (nr) => ({ status: 'done', answer: `Page ${nr}: as it should be.` }));
  assert.equal(text.split('\nAsked: ').length - 1, 30);
  for (const nr of all(30)) assert.ok(text.includes(`\nPage ${nr}: as it should be.`));
});

test('100 parts whose heads alone are too much: each stands in the text or is named with the way to it', () => {
  const { text, group } = together(100, (nr) => ({ status: 'failed', error: `The engine crashed on page ${nr}: ${'no answer from the server, '.repeat(16)}` }));
  const last = all(100).filter((nr) => text.includes(`### #${nr} Page ${nr} of the handbook – failed`)).length;
  assert.ok(last > 20 && last < 100, `${last} heads`);
  assert.ok(all(last).every((nr) => text.includes(`### #${nr} `)), 'the first ones, in their order');
  assert.ok(text.includes(`Not even a line had room here for these parts, which I read there: #${last + 1} and the ended ones after it in group ${group}.`));
  assert.ok(!text.endsWith('…'), 'not cut in the middle of a part');
});

test('a part that builds on 60 others reads the start of each of their results', () => {
  const w = world({ partsAtOnce: 61 });
  splitAndEnd(w, [...all(60).map((nr) => ask(nr)), part('Merge', { after: all(60) })]);
  for (const [index, id] of [...w.lanes.started].entries()) w.lanes.end(id, 'done', { answer: answer(index + 1) });
  const notes = w.lanes.turns.at(-1)!.notes;
  const text = notes.find((note) => note.text.startsWith('Results of the parts mine builds on'))!.text;
  assert.ok(text.length <= LIMIT);
  assert.deepEqual(all(60).filter((nr) => shown(text, nr) < 200), []);
});
