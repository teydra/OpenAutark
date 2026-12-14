// The page's side: a report is kept until Firebase has it, its real error shows, and what an earlier build still held goes too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { discardFeedback, flush, resetFeedback, submitFeedback, unsent } from '../../../src/ui/feedback/feedback.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';

(globalThis as Record<string, unknown>).__FEEDBACK_RECEIVER__ = { project: 'autark-feedback-7', apiKey: 'AIza-test' };

function memory(): KeyValue & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => map.get(key),
    set: async (key, value) => { map.set(key, value); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
  };
}
const offline = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
const sent: Array<Record<string, { stringValue?: string }>> = [];
const online = (async (_url: string, init: { body: string }) => { sent.push(JSON.parse(init.body).fields); return new Response('{}'); }) as unknown as typeof fetch;

test('what does not go stays with its reason and goes on the next try', async () => {
  const kv = memory();
  resetFeedback(kv);
  assert.equal(await submitFeedback('The link broke', undefined, offline), false);
  assert.equal(unsent.value.length, 1);
  assert.equal(unsent.value[0]!.error, 'Failed to fetch');
  assert.equal(kv.map.size, 1);
  await flush(online);
  assert.equal(unsent.value.length, 0);
  assert.equal(kv.map.size, 0);
  assert.equal(sent.at(-1)!.text!.stringValue, 'The link broke');
});

test('a report held by an older build goes with its first picture; one can be deleted', async () => {
  const kv = memory();
  kv.map.set('feedback:fc-old', { clientId: 'fc-old', at: 5, text: 'Held since 0.3.55', images: ['data:image/jpeg;base64,AAAA'], client: 'PC window', where: { view: 'tasks' } });
  resetFeedback(kv);
  await flush(online);
  assert.equal(sent.at(-1)!.image!.stringValue, 'data:image/jpeg;base64,AAAA');
  assert.equal(sent.at(-1)!.device!.stringValue, 'PC window');
  assert.equal(kv.map.size, 0);
  await submitFeedback('never mind', undefined, offline);
  await discardFeedback(unsent.value[0]!.clientId);
  assert.equal(unsent.value.length, 0);
  resetFeedback(null);
});
