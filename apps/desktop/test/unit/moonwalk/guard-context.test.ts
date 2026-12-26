// The question and its private cache key. Only the stage moves or answers, never a browser or model.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyOf, Looks } from '../../../src/runtime/moonwalk/job-looks.ts';
import { weigh } from '../../../src/runtime/moonwalk/job-press.ts';
import type { Stand } from '../../../src/runtime/moonwalk/job-press.ts';
import { A, B, F, StagePage, models } from './job-stage.ts';

async function stand(text: string[] = []): Promise<Stand> {
  const others = Array.from({ length: 10 }, (_, i) => B(`Link ${i}`));
  const page = new StagePage(A([B('Continue'), ...others, B('Pay by invoice'), F('Memo', 'Costs on another order')], { text }));
  const last = { ...await page.look(), login: false };
  return { page, last, fill: new Map(), typed: new Set(), links: new Map(), mine: new Set(), lastPress: '' };
}

function button(at: Stand) {
  const p = weigh(at, { do: 'press', n: 100 });
  assert.ok(p);
  return p;
}

test('even a distant notice and the ninth amount reach the look, not every distant button', async () => {
  const prices = Array.from({ length: 9 }, (_, i) => `${i + 1}.00 EUR`);
  const notices = ['Each click takes one credit.', 'Pro Klick wird eine Gebühr fällig.', 'This will be deleted.'];
  const { press } = button(await stand([...prices, ...notices]));
  assert.deepEqual(press.amounts, prices);
  const near = JSON.stringify(press.near);
  for (const note of notices) assert.ok(near.includes(note), note);
  assert.doesNotMatch(near, /Pay by invoice|Costs on another order/);
});

test('same name and title do not share a verdict across pages, destinations or target numbers', async () => {
  const at = await stand();
  const first = button(at);
  at.page.raw += '?version=private-page';
  const next = button(at);
  assert.notEqual(keyOf(first), keyOf(next));
  assert.notEqual(keyOf(first), keyOf({ ...first, at: 101 }));
  at.page.to[100] = 'https://shop.example/read?v=private-link';
  const link = button(at);
  at.page.to[100] += '2';
  assert.notEqual(keyOf(link), keyOf(button(at)));
  assert.doesNotMatch(JSON.stringify(link.press), /private-page|private-link/);
});

test('an explicit objection remains even if the worker repeats the same command', async () => {
  const p = button(await stand());
  const { ask, looked } = models([], { check: ['unclear', 'harmless'] });
  const looks = new Looks({ job: 'Read the note.', ask, bill: [], guesses: 1, note: () => {} });
  looks.begin(p, true);
  assert.equal((await looks.at(p)).does, 'unclear');
  assert.equal((await looks.at(p)).does, 'unclear');
  assert.equal(looked.length, 1);
});
