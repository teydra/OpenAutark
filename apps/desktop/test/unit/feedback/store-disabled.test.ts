import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FeedbackOutbox, startFeedbackOutbox, flushFeedback, runtimeContext } from '../../../src/ui/feedback/outbox.ts';
import { dropWeb, sendReport } from '../../../src/ui/feedback/direct.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

test('Store cold start and reconnect preserve queued feedback and never send or request context', async () => {
  const original = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __AUTARK_IOS_STORE_TEXT_ONLY__: true } });
  const entry = { clientId: 'old', at: 0, text: 'kept', where: {}, client: 'test' };
  const data = new Map<string, unknown>([['feedback:old', entry]]);
  let calls = 0;
  const kv = { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => { data.set(k, v); }, remove: async (k: string) => { data.delete(k); }, values: async (p: string) => [...data].filter(([k]) => k.startsWith(p)).map(([,v]) => v) };
  const box = new FeedbackOutbox({ kv, now: () => Date.now(), send: async () => { calls++; return { id: 'x', receiptId: 'x' }; } });
  try {
    await startFeedbackOutbox(); box.watch(); await box.flush(() => { calls++; }); await flushFeedback();
    rpc.status.value = 'open'; await box.flush(() => { calls++; });
    assert.equal((await box.deliver(entry)).kind, 'held');
    assert.equal(await runtimeContext('x', async () => { calls++; return {} as never; }), undefined);
    await assert.rejects(box.put(entry));
    const receiver = { project: 'fake', apiKey: 'fake', publicKey: 'fake' };
    const run = (async () => { calls++; return new Response(); }) as typeof fetch;
    await assert.rejects(dropWeb(receiver, 'old', new Uint8Array(), 0, run));
    await assert.rejects(sendReport(entry, receiver, run));
    assert.equal(calls, 0); assert.deepEqual(data.get('feedback:old'), entry);
  } finally { Object.defineProperty(globalThis, 'window', { configurable: true, value: original }); }
});
