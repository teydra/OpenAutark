// What an open question asks, in a few words (runtime/chat/ask-words.ts): the helper is asked once per title and never waited for, its
// words count only where they can stand for the title, and without them the title stands.
// Owns: these assertions only. Never: an engine, a window or a real helper.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';
import { ASK_FAIL_MS, askWords, askWordsFrom, type AskWordsServices } from '../../../src/runtime/chat/ask-words.ts';
import { agent, harness } from './harness.ts';

const LONG = 'Shall I publish version beta.8 today or wait for the last check?';

function setup() {
  const h = harness();
  h.org.add(agent('ag_mia', 'Mia'));
  const prompts: string[] = [];
  let answer = (): unknown => ({ asks: [{ ask: 'Q1', words: 'Publish beta.8?' }] });
  const s = h.services as unknown as AskWordsServices & { splitHelper?: StructuredRunner | false };
  s.splitHelper = async (request) => { prompts.push(request.prompt); return { text: '', structured: answer(), by: 'helper' }; };
  const ask = (title: string, id = 'human') => h.tasks.create({ title, assigneeKind: 'human', assigneeId: id, createdBy: 'ag_mia' }).id;
  const look = async (...ids: string[]) => { const now = askWords(s, ids, 'human'); await new Promise((done) => setTimeout(done, 5)); return now; };
  return { h, s, prompts, ask, look, answers: (fn: () => unknown) => { answer = fn; } };
}

test('a long question gets its few words once, on the next look; a short one is its own words', async () => {
  const f = setup();
  const long = f.ask(LONG), short = f.ask('Which logo?');
  assert.deepEqual(await f.look(long, short), { [short]: 'Which logo?' }, 'the look never waits for the helper');
  assert.deepEqual(await f.look(long, short), { [long]: 'Publish beta.8?', [short]: 'Which logo?' });
  assert.equal(f.prompts.length, 1);
  assert.doesNotMatch(f.prompts[0]!, /Which logo/);
  assert.deepEqual(await f.look('tsk_nowhere'), {});
});

test('a helper that fails is left alone for a while, and one that has no words leaves the title', async () => {
  const f = setup();
  const long = f.ask(LONG);
  f.answers(() => { throw new Error('quota'); });
  await f.look(long);
  assert.deepEqual(await f.look(long), {});
  assert.equal(f.prompts.length, 1);
  f.h.clock.advance(ASK_FAIL_MS + 1);
  f.answers(() => ({ asks: [{ ask: 'Q1', words: null }] }));
  await f.look(long);
  assert.deepEqual(await f.look(long), { [long]: LONG });
  assert.equal(f.prompts.length, 2);
});

test('words count only where they are short, plain, in the letters of the question and hold no number the question does not', () => {
  assert.equal(askWordsFrom(' Publish  beta.8? ', LONG), 'Publish beta.8?');
  for (const bad of ['Publish beta.9?', 'Shall I publish it today or not?', 'https://a.example', '<b>Publish</b>', '公開しますか？', '', null, 7]) assert.equal(askWordsFrom(bad, LONG), undefined, String(bad));
  assert.equal(askWordsFrom('ロゴはどれ？', 'パン屋のロゴは三つのうちどれが一番好きですか？'), 'ロゴはどれ？');
});
