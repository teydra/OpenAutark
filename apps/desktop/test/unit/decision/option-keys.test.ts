// An option with a quote or a line break in it still gets an answer from a provider whose strict answer schema refuses
// such texts (OpenAI: "strict-schema string literals cannot contain a quote or newline"): it is asked by its letter,
// and the caller hears its own words back. Options that pass as they are stay as they are.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DecisionHub } from '../../../src/runtime/decision/service.ts';
import { LlmDecisionBackend } from '../../../src/runtime/decision/llm-fallback.ts';
import { optionKeys } from '../../../src/runtime/decision/option-keys.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';

const QUOTED = '13. Check whether the app shows "finished work" notices';
const LINES = '14. Two lines:\nthe second one';
const PLAIN = '15. Water the plants';

/** Every text a schema fixes, at any depth. */
function literals(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(literals);
  if (!schema || typeof schema !== 'object') return [];
  return Object.entries(schema).flatMap(([key, value]) => (key === 'enum' ? value as string[] : literals(value)));
}

/** A provider with OpenAI's rule; it picks the option whose line in the prompt holds `words`. */
function strict(words: string, second = '') {
  const asked: Array<{ prompt: string; offered: string[] }> = [];
  const nameOf = (prompt: string, offered: string[], part: string) => {
    const line = prompt.split('\n').find((one) => one.startsWith('- ') && one.includes(part))?.slice(2) ?? '';
    return offered.find((one) => one === line || line.startsWith(`${one}: `)) ?? '';
  };
  const run: StructuredRunner = async ({ prompt, schema }) => {
    const offered = literals(schema);
    if (offered.some((one) => /["\n]/.test(one))) throw new Error('Invalid schema: strict-schema string literals cannot contain a quote or newline');
    asked.push({ prompt, offered });
    return { by: 'codex:small', text: JSON.stringify({ choice: nameOf(prompt, offered, words), confidence: 0.9, reason: 'It fits.',
      second: { choice: second && nameOf(prompt, offered, second), reason: 'Close.' } }) };
  };
  return { asked, service: new DecisionHub({ backends: [new LlmDecisionBackend(run)] }) };
}

const question = { type: 'choice' as const, purpose: 'other' as const, question: 'Which one?' };

test('an option with a quote or a line break is answered, and the caller gets its own words back', async () => {
  for (const [words, option] of [['finished work', QUOTED], ['Two lines', LINES], ['Water', PLAIN]]) {
    const answer = await strict(words).service.decide({ ...question, options: [QUOTED, LINES, PLAIN] });
    assert.deepEqual([answer.outcome, answer.choice], ['choice', option]);
  }
});

test('the second-best option comes back in its own words too, and "none" stays "none"', async () => {
  const both = await strict('finished work', 'Two lines').service.decide({ ...question, explain: true, options: [QUOTED, LINES] });
  assert.deepEqual([both.choice, both.reason, both.second], [QUOTED, 'It fits.', { choice: LINES, reason: 'Close.' }]);
  const none = await strict('none').service.decide({ ...question, options: [QUOTED, LINES] });
  assert.deepEqual([none.outcome, none.none, none.choice], ['none_fit', true, undefined]);
});

test('options that pass as they are stay readable: no letters in the schema or the prompt', async () => {
  const { service, asked } = strict('Water');
  assert.equal((await service.decide({ ...question, options: [PLAIN, 'keep – as is'] })).choice, PLAIN);
  assert.deepEqual(asked[0].offered, [PLAIN, 'keep – as is', 'none']);
  assert.doesNotMatch(asked[0].prompt, /letter/);
});

test('letters go on after Z, and an answer that is no letter stays as it came', () => {
  const letters = optionKeys(Array.from({ length: 28 }, (_, index) => `option "${index}"`));
  assert.deepEqual([letters?.keys[0], letters?.keys[25], letters?.keys[26], letters?.keys[27]], ['A', 'Z', 'AA', 'AB']);
  assert.equal(letters?.back(' ab '), 'option "27"');
  assert.equal(letters?.back('option "3"'), 'option "3"');
});
