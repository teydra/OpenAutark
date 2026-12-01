// Reconnect drives the real rpc.ts queue and frame admission, not a stubbed rpc.call.
// Owns: a phone must never put account-bound writes into the reconnect queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { checkedPhoneSession } from '../../../src/ui/pwa/phone-session-gate.ts';

type Frame = { id: number; method?: string; params?: unknown; token?: string };
class Socket {
  static latest: Socket;
  readonly frames: Frame[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() { Socket.latest = this; }
  send(data: string): void { this.frames.push(JSON.parse(data) as Frame); }
  close(): void { this.onclose?.({ code: 1006 }); }
  answer(frame: Frame, result: unknown): void { this.onmessage?.({ data: JSON.stringify({ id: frame.id, result }) }); }
  admit(): void { this.onopen?.(); this.answer(this.frames.find((frame) => frame.method === 'system.info')!, { version: '0.3.26' }); }
}

test('the real phone transport drains innocent reads but never queues unverified messages or drafts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const globals = { window: new EventTarget(), document: new EventTarget(), WebSocket: Socket,
    location: { protocol: 'https:', host: 'phone.invalid', hash: '' } };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { configurable: true, value });
  const send = () => rpc.call('messages.send', { conversationId: 'ch1', body: 'private' });
  await assert.rejects(send(), { code: 'unavailable' });
  await assert.rejects(rpc.call('ui.saveDraft', { conversationId: 'ch1', text: 'private' }), { code: 'unavailable' });
  await assert.rejects(rpc.call('files.uploadChunk', {} as never), { code: 'unavailable' });
  const read = rpc.call('session.info');
  const first = Socket.latest;
  first.admit();
  assert.equal(first.frames.some((frame) => frame.method === 'messages.send' || frame.method === 'ui.saveDraft' || frame.method === 'files.uploadChunk'), false);
  first.answer(first.frames.find((frame) => frame.method === 'session.info')!, {});
  await read;
  await assert.rejects(send(), { code: 'unavailable' });
  checkedPhoneSession.value = true;
  const live = send();
  first.answer(first.frames.find((frame) => frame.method === 'messages.send')!, {});
  await live;
  await Promise.resolve();
  first.close();
  await assert.rejects(send(), { code: 'unavailable' });
  rpc.refresh();
  const second = Socket.latest;
  assert.notEqual(first, second);
  second.admit();
  assert.equal(second.frames.some((frame) => frame.method === 'messages.send'), false);
  assert.equal(checkedPhoneSession.value, false);
});
