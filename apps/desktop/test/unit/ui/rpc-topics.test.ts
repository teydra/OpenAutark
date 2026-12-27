// Topic holders (src/ui/lib/rpc.ts, Einfach-Runde 29.11.2026): subscribe/unsubscribe COUNT holders per topic – the PC hears
// events.subscribe only when a topic goes from 0 to 1 holders and events.unsubscribe only from 1 to 0; a reconnect
// subscribes every held topic once; an unsubscribe of a topic nobody holds says nothing.
// Owns: these assertions only. Never: a real socket, browser, phone or runtime.

import { mock, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';
import { topicLimit } from '../../../src/runtime/rpc/actor.ts';
import { topicsOf } from '../../../src/runtime/rpc/scopes.ts';

interface Frame { id?: number; method?: string; params?: { topics?: string[] }; page?: unknown }

class FakeSocket {
  static all: FakeSocket[] = [];
  readonly sent: Frame[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  constructor() { FakeSocket.all.push(this); }
  send(data: string) {
    const frame = JSON.parse(data) as Frame;
    // the version ask right behind the Hello (lib/rpc.ts): a fitting PC answers at once
    if (frame.method === 'system.info') { this.onmessage?.({ data: JSON.stringify({ id: frame.id, result: { version: OLDEST_PC, deviceName: 'PC' } }) }); return; }
    this.sent.push(frame);
  }
  close() { /* nothing */ }
  /** The topic frames this socket was given (the empty-topic liveness probe left out). */
  told(method: 'events.subscribe' | 'events.unsubscribe'): string[][] {
    return this.sent.filter((frame) => frame.method === method && frame.params?.topics?.length).map((frame) => frame.params!.topics!);
  }
}

type RpcModule = typeof import('../../../src/ui/lib/rpc.ts');

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
let instance = 0;

async function page(t: TestContext) {
  const globals = globalThis as Record<string, unknown>;
  const keys = ['window', 'document', 'location', 'history', 'WebSocket'] as const;
  const saved = keys.map((key) => [key, globals[key]] as const);
  globals.window = { addEventListener: () => undefined };
  globals.document = { visibilityState: 'visible', addEventListener: () => undefined };
  globals.location = { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' };
  globals.history = { replaceState: () => undefined };
  globals.WebSocket = FakeSocket;
  FakeSocket.all = [];
  resetNativePort();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  t.after(() => {
    mock.timers.reset();
    resetNativePort();
    for (const [key, value] of saved) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
  });
  const mod = (await import(new URL(`../../../src/ui/lib/rpc.ts?topics-${instance++}`, import.meta.url).href)) as RpcModule;
  mod.rpc.start();
  const socket = () => FakeSocket.all[FakeSocket.all.length - 1];
  const open = async () => { const current = socket(); current.onopen!(); await flush(); return current; };
  return { rpc: mod.rpc, socket, open };
}

const chat = (id: string) => `chat:${id}` as never;

test('the PC hears of a topic when its first holder comes and when its last holder goes', async (t) => {
  const { rpc, open } = await page(t);
  const socket = await open();
  rpc.subscribe([chat('ch_a')]);
  rpc.subscribe([chat('ch_a')]);
  await flush();
  assert.deepEqual(socket.told('events.subscribe'), [['chat:ch_a']], 'the second holder says nothing');
  rpc.unsubscribe([chat('ch_a')]);
  await flush();
  assert.deepEqual(socket.told('events.unsubscribe'), [], 'one holder is left: the topic stays');
  rpc.unsubscribe([chat('ch_a')]);
  await flush();
  assert.deepEqual(socket.told('events.unsubscribe'), [['chat:ch_a']], 'the last holder released it');
  rpc.unsubscribe([chat('ch_a')]);
  await flush();
  assert.equal(socket.told('events.unsubscribe').length, 1, 'a topic nobody holds is not released again');
});

test('only the topics that went 0 to 1 are sent when a call mixes held and new ones', async (t) => {
  const { rpc, open } = await page(t);
  const socket = await open();
  rpc.subscribe([chat('ch_a')]);
  rpc.subscribe([chat('ch_a'), chat('ch_b')]);
  await flush();
  assert.deepEqual(socket.told('events.subscribe'), [['chat:ch_a'], ['chat:ch_b']]);
  rpc.unsubscribe([chat('ch_a'), chat('ch_b')]);
  await flush();
  assert.deepEqual(socket.told('events.unsubscribe'), [['chat:ch_b']], 'ch_a still has a holder');
});

test('a reconnect subscribes every held topic once, however many hold it; a released one is not among them', async (t) => {
  const { rpc, socket, open } = await page(t);
  const first = await open();
  rpc.subscribe([chat('ch_a')]);
  rpc.subscribe([chat('ch_a'), chat('ch_b')]);
  rpc.subscribe([chat('ch_c')]);
  rpc.unsubscribe([chat('ch_c')]);
  await flush();
  first.onclose!({ code: 1006 });
  mock.timers.tick(500);
  assert.equal(FakeSocket.all.length, 2, 'the backoff connects again');
  const second = await open();
  assert.equal(second, socket());
  assert.deepEqual(second.told('events.subscribe'), [['chat:ch_a', 'chat:ch_b']]);
});

/** What a PC takes of these calls, by its own rule (runtime/rpc): a call naming more topics than its limit is refused whole. */
const taken = (calls: string[][], kind: 'device' | 'person') => calls.flatMap((topics) => {
  try { return topicsOf({ topics }, topicLimit({ scope: { kind } as never })); } catch { return []; }
});

// A window with many chats named them all in one call, the PC refused it, and no later change of those chats arrived:
// an ended call's card stayed "On call".
test('a page that holds many chats is subscribed to every one of them, also after a reconnect', async (t) => {
  const { rpc, open } = await page(t);
  const first = await open();
  const many = Array.from({ length: 205 }, (_, i) => chat(`ch_${i}`));
  rpc.subscribe(many);
  await flush();
  for (const kind of ['device', 'person'] as const) assert.deepEqual(taken(first.told('events.subscribe'), kind), many, kind);
  first.onclose!({ code: 1006 });
  mock.timers.tick(500);
  const second = await open();
  for (const kind of ['device', 'person'] as const) assert.deepEqual(taken(second.told('events.subscribe'), kind), many, `${kind}, after a reconnect`);
  rpc.unsubscribe(many);
  await flush();
  assert.deepEqual(taken(second.told('events.unsubscribe'), 'person'), many, 'and released again');
});

// A refused subscribe used to vanish: the page dropped the PC's error and heard nothing of those topics, with no trace.
test('a topic slice the PC refuses is logged', async (t) => {
  const { rpc, open } = await page(t);
  const socket = await open();
  const warn = t.mock.method(console, 'warn', () => undefined);
  rpc.subscribe([chat('ch_a')]);
  await flush();
  const frame = socket.sent.find((sent) => sent.method === 'events.subscribe' && sent.params?.topics?.[0] === 'chat:ch_a')!;
  socket.onmessage!({ data: JSON.stringify({ id: frame.id, error: { code: 'conflict', message: 'Too many subscriptions on this connection.' } }) });
  await flush();
  assert.equal(warn.mock.callCount(), 1);
  assert.match(String(warn.mock.calls[0].arguments[0]), /events\.subscribe of 1 topics refused/);
});

// An older phone releases all its page topics in one call (PageLink.detach): the PC takes any release up to its cap.
test('the PC takes a release of more topics than one subscribe may name', async () => {
  const { createHandlerTable } = await import('../../../src/runtime/rpc/handlers/index.ts');
  const many = Array.from({ length: 200 }, (_, i) => `chat:ch_${i}`);
  const topics = new Set<string>(many);
  const entry = createHandlerTable().get('events.unsubscribe')!;
  await entry.handler({ topics: many } as never, { topics, scope: { kind: 'device' } } as never);
  assert.equal(topics.size, 0);
});

test('a page of <data>/pages has a side of its own on the line: its calls and topics go out marked, and marked events reach it alone', async (t) => {
  const { rpc, open } = await page(t);
  const socket = await open();
  const heard: string[] = [];
  rpc.on('task.removed', () => heard.push('window'));
  rpc.subscribe([chat('ch_a')]);
  const off = rpc.page.on('task.removed', () => heard.push('page'));
  void rpc.page.call('tasks.list', {});
  void rpc.call('tasks.list', {});
  await flush();
  const of = (method: string) => socket.sent.filter((frame) => frame.method === method && (method === 'tasks.list' || frame.params?.topics?.length)).map((frame) => frame.page);
  assert.deepEqual(of('tasks.list'), [true, undefined]);
  assert.deepEqual(of('events.subscribe'), [undefined, true], 'the first listener brings the topics to the pages\' side');
  socket.onmessage!({ data: JSON.stringify({ event: 'task.removed', data: { id: 'tk_1' }, page: true }) });
  assert.deepEqual(heard, ['page']);
  socket.onmessage!({ data: JSON.stringify({ event: 'task.removed', data: { id: 'tk_1' } }) });
  assert.deepEqual(heard, ['page', 'window']);
  off();
  await flush();
  assert.deepEqual(of('events.unsubscribe'), [true], 'the last one to go takes the pages\' topics away, the window keeps its own');
});

test('a call of the window with a time limit behind its params is still the window\'s own', async (t) => {
  const { rpc, open } = await page(t);
  const socket = await open();
  const call = rpc.call as (method: string, params: unknown, timeoutMs: number) => Promise<unknown>; // shared/voice/conversation-parts.ts ConversationRpc
  void call('voice.transcribe', { fileId: 'fl_1' }, 20_000);
  await flush();
  assert.deepEqual(socket.sent.filter((frame) => frame.method === 'voice.transcribe').map((frame) => 'page' in frame), [false]);
});
