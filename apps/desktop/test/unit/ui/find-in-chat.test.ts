// The one message search (ui/chat/details/find-in-chat.ts, used by the chat list and "Search in this chat"): only the
// current search's answer may show – whatever order replies arrive in, after the field is cleared and across a
// reconnect. Real Preact hooks and the real useLoad; rpc.call and rpc.onOpen are stand-ins.
// Owns: these assertions. Never: talks to a runtime.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { useFindInChat } from '../../../src/ui/chat/details/find-in-chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

type Ask = { params: unknown; answer: (hits: string[]) => Promise<void>; fail: (message: string) => Promise<void> };

/** As much of a document as rendering a component that draws nothing touches. */
(globalThis as { document?: unknown }).document ??= {};

const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

function search(t: TestContext, min = 2, conversationId?: string) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asks: Ask[] = [];
  const opens = new Set<() => void>();
  t.mock.method(rpc, 'call', (_method: string, params: unknown) => new Promise((resolve, reject) => asks.push({
    params,
    answer: async (hits) => { resolve(hits); await settled(); },
    fail: async (message) => { reject(new Error(message)); await settled(); },
  })));
  t.mock.method(rpc, 'onOpen', (fn: () => void) => { opens.add(fn); return () => { opens.delete(fn); }; });
  let found!: ReturnType<typeof useFindInChat>;
  const Probe = (props: { text: string }) => { found = useFindInChat(props.text, min, conversationId); return null; };
  const root = {} as Element;
  t.after(() => { act(() => render(null, root)); });
  return {
    asks,
    /** The field's text, then the debounce runs out. */
    type: (text: string, wait = 250) => { act(() => { render(h(Probe, { text }), root); }); t.mock.timers.tick(wait); },
    reconnect: () => { act(() => { for (const open of [...opens]) open(); }); t.mock.timers.tick(250); },
    shown: () => ({ hits: found.hits as unknown as string[] | null, error: found.error }),
  };
}

test('asks once per pause, from the minimum length on, in the chat it was given', (t) => {
  const s = search(t, 3, 'cv_1');
  s.type('al');
  s.type('alp', 100);
  s.type('alpha');
  assert.deepEqual(s.asks.map((ask) => ask.params), [{ text: 'alpha', conversationId: 'cv_1', limit: 20 }]);
});

test('replies in reverse order: the older search never overwrites the newer one', async (t) => {
  const s = search(t);
  s.type('alpha');
  s.type('bravo');
  await s.asks[1]!.answer(['bravo']);
  await s.asks[0]!.answer(['alpha']);
  assert.deepEqual(s.shown(), { hits: ['bravo'], error: null });
});

test('a late failure of the older search leaves the newer hits', async (t) => {
  const s = search(t);
  s.type('alpha');
  s.type('bravo');
  await s.asks[1]!.answer(['bravo']);
  await s.asks[0]!.fail('lost');
  assert.deepEqual(s.shown(), { hits: ['bravo'], error: null });
});

test('clearing the field while a request is pending shows nothing, whatever arrives', async (t) => {
  const s = search(t);
  s.type('alpha');
  s.type('');
  await s.asks[0]!.answer(['alpha']);
  assert.deepEqual(s.shown(), { hits: null, error: null });
});

test('reconnect while pending: the old request\'s error is dropped, the fresh answer shows', async (t) => {
  const s = search(t);
  s.type('alpha');
  s.reconnect();
  await s.asks[0]!.fail('connection lost');
  assert.deepEqual(s.shown(), { hits: null, error: null });
  await s.asks[1]!.answer(['alpha']);
  assert.deepEqual(s.shown(), { hits: ['alpha'], error: null });
});

test('a failed re-ask keeps the hits and says why; the next answer clears the error', async (t) => {
  const s = search(t);
  s.type('alpha');
  await s.asks[0]!.answer(['alpha']);
  s.reconnect();
  assert.deepEqual(s.shown().hits, ['alpha'], 'a reconnect empties nothing');
  await s.asks[1]!.fail('busy');
  assert.deepEqual(s.shown(), { hits: ['alpha'], error: 'busy' });
  s.reconnect();
  await s.asks[2]!.answer(['alpha', 'alphabet']);
  assert.deepEqual(s.shown(), { hits: ['alpha', 'alphabet'], error: null });
});

test('the window has one message search: nothing else in src/ui asks chats.search', () => {
  const ui = new URL('../../../src/ui/', import.meta.url);
  const askers = readdirSync(ui, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && /call\(\s*'chats\.search'/.test(readFileSync(new URL(file.replaceAll('\\', '/'), ui), 'utf8')))
    .map((file) => file.replaceAll('\\', '/'));
  assert.deepEqual(askers, ['chat/details/find-in-chat.ts']);
});
