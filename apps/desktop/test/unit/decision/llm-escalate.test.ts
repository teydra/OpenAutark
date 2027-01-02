// SG – "low by default, medium when needed": the LLM decision fallback asks once more at medium
// when a low-effort answer is unsure or unreadable (never a third call, never after the caller
// stopped, never when the model cannot run higher), and the engine runner passes the asked effort
// to the router as an effort-only request and reports the effort that ran and the model's efforts.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from '../store/helpers.ts';
import { LlmDecisionBackend } from '../../../src/runtime/decision/llm-fallback.ts';
import type { StructuredRunner } from '../../../src/runtime/decision/types.ts';

const TEMP = tempDir('wf-escalate-');
after(() => TEMP.cleanup());

function scripted(answers: Array<{ effort: string; text: string; efforts?: string[] }>) {
  const calls: Array<string | undefined> = [];
  const run: StructuredRunner = async (input) => {
    calls.push(input.effort);
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return { text: next.text, by: 'codex:gpt-6-luna', effort: next.effort as never, ...(next.efforts ? { efforts: next.efforts as never } : {}) };
  };
  return { run, calls };
}

const choice = { type: 'choice' as const, purpose: 'route' as const, question: 'Which?', options: ['a', 'b'] };

test('an unsure low-effort answer is asked again at medium; the surer answer counts', async () => {
  const { run, calls } = scripted([{ effort: 'low', text: '{"choice":"a","confidence":0.3}' }, { effort: 'medium', text: '{"choice":"b","confidence":0.9}' }]);
  const answer = await new LlmDecisionBackend(run).decide(choice, new AbortController().signal);
  assert.deepEqual(calls, [undefined, 'medium']);
  assert.deepEqual([answer.choice, answer.confidence], ['b', 0.9]);
});

test('a sure answer, an answer that already ran at medium, or a stopped caller: one call only', async () => {
  const sure = scripted([{ effort: 'low', text: '{"choice":"a","confidence":0.8}' }]);
  assert.equal((await new LlmDecisionBackend(sure.run).decide(choice, new AbortController().signal)).choice, 'a');
  assert.deepEqual(sure.calls, [undefined]);
  const medium = scripted([{ effort: 'medium', text: '{"choice":"a","confidence":0.2}' }]);
  await new LlmDecisionBackend(medium.run).decide(choice, new AbortController().signal);
  assert.equal(medium.calls.length, 1);
  const stopped = new AbortController();
  stopped.abort();
  const late = scripted([{ effort: 'low', text: 'not json' }]);
  assert.equal((await new LlmDecisionBackend(late.run).decide(choice, stopped.signal)).confidence, 0);
  assert.equal(late.calls.length, 1);
});
