// A reload with chat lines waiting (src/ui/chat/pending-sends.ts startChatOutbox, review of Schlank 26.11.2026) against a
// small in-memory IndexedDB: the lines the page before left show again, go to the PC at the next connect under their own
// ids, oldest first, and leave the device's store; a saved draft that is such a line's own text – or an earlier state of
// it: its emptying at Send went down with the link – leaves the field and is emptied on the PC, so one tap cannot send
// the line a second time; any other draft stays.
// Owns: these assertions. Never: a real runtime or a real IndexedDB (rpc.call, rpc.on and rpc.onOpen are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batch } from '@preact/signals';
import type { Message } from '../../../src/shared/model/chat.ts';

type Callback = (() => void) | undefined;
interface Request { result?: unknown; onsuccess?: Callback; onerror?: Callback; onupgradeneeded?: Callback }
const data = new Map<string, unknown>();
const later = (fn: () => void) => setTimeout(fn, 0);

function objectStore(track: { pending: number; done: () => void }) {
  return {
    get(key: string) { const req: Request = {}; later(() => { req.result = data.get(key); req.onsuccess?.(); }); return req; },
    put(value: unknown, key: string) { data.set(key, value); },
    delete(key: string) { data.delete(key); },
    openCursor(range: { lower: string; upper: string }) {
      const req: Request = {};
      const keys = [...data.keys()].filter((key) => key >= range.lower && key <= range.upper).sort();
      let index = 0;
      track.pending++;
      const step = () => later(() => {
        const key = keys[index++];
        if (key === undefined) { req.result = null; req.onsuccess?.(); track.pending--; track.done(); return; }
        req.result = { value: data.get(key), delete: () => data.delete(key), continue: step };
        req.onsuccess?.();
      });
      step();
      return req;
    },
  };
}

Object.assign(globalThis, {
  IDBKeyRange: { bound: (lower: string, upper: string) => ({ lower, upper }) },
  indexedDB: {
    open() {
      const req: Request = {};
      const db = {
        createObjectStore() {},
        close() {},
        transaction() {
          const tx: { oncomplete?: Callback; objectStore?: unknown } = {};
          const track = { pending: 0, done: () => later(() => { if (track.pending === 0) tx.oncomplete?.(); }) };
          tx.objectStore = () => objectStore(track);
          track.done();
          return tx;
        },
      };
      later(() => { req.result = db; req.onsuccess?.(); });
      return req;
    },
  },
});

/** A line as the page before kept it (pending-sends.ts OutboxLine). */
const kept = (id: string, conversationId: string, at: number, text: string) =>
  ({ id, conversationId, at, params: { conversationId, body: text, mentions: [], priority: 'normal', clientId: id }, draft: { text, level: 'normal' } });
data.set('chat:msg_0000000001reload01', kept('msg_0000000001reload01', 'ch_stale', 1, 'hello world'));
data.set('chat:msg_0000000002reload02', kept('msg_0000000002reload02', 'ch_other', 2, 'second line'));
data.set('offline', { not: 'a line' });

const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const sent: Array<Record<string, unknown>> = [];
const saves: Array<Record<string, unknown>> = [];
const openers: Array<() => void> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'ui.saveDraft') saves.push(params);
  if (method !== 'messages.send') return { ok: true };
  sent.push(params);
  return {
    id: String(params.clientId), conversationId: String(params.conversationId), seq: sent.length, authorId: 'human', authorKind: 'human', kind: 'text', body: String(params.body),
    attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1000,
  } satisfies Message;
};
(rpc as unknown as { onOpen: unknown }).onOpen = (fn: () => void) => { openers.push(fn); return () => undefined; };
(rpc as unknown as { on: unknown }).on = () => () => undefined;
const { draftFor, flushDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { pendingSends, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { cachedAt, drafts, loaded } = await import('../../../src/ui/lib/store.ts');

const until = async (done: () => boolean) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done(), 'in time'); };

test('a reload: the waiting lines show again, a saved draft that is a line\'s own text leaves the field, and the lines reach the PC once', async () => {
  // This device's copy of the saved drafts (pwa/offline-cache.ts): the line's earlier state, and another chat's own draft.
  batch(() => { drafts.value = { ch_stale: 'hello wor', ch_other: 'a new thought' }; cachedAt.value = 5; loaded.value = true; });
  startChatOutbox();
  await until(() => pendingSends.peek().length === 2);
  assert.deepEqual(pendingSends.peek().map((line) => [line.id, line.body, line.state]),
    [['msg_0000000001reload01', 'hello world', 'sending'], ['msg_0000000002reload02', 'second line', 'sending']]);
  assert.equal(sent.length, 0, 'no PC yet');
  assert.equal(draftFor('ch_stale').peek().text, '', 'the text is the waiting line, not a draft');
  assert.equal(draftFor('ch_other').peek().text, 'a new thought', 'a draft of its own stays');

  // The PC answers: its saved drafts (still the old one – the emptying never reached it), then the lines go.
  batch(() => { drafts.value = { ch_stale: 'hello wor', ch_other: 'a new thought' }; cachedAt.value = null; });
  flushDraft('ch_stale');
  assert.deepEqual(saves.filter((save) => save.conversationId === 'ch_stale').at(-1), { conversationId: 'ch_stale', text: '', attachments: [] }, 'emptied on the PC too');
  assert.equal(saves.some((save) => save.conversationId === 'ch_other'), false);
  rpc.status.value = 'open';
  for (const fn of openers) fn();
  await until(() => pendingSends.peek().length === 0);
  assert.deepEqual(sent.map((params) => [params.clientId, params.body]), [['msg_0000000001reload01', 'hello world'], ['msg_0000000002reload02', 'second line']]);
  await until(() => ![...data.keys()].some((key) => key.startsWith('chat:')));
  assert.equal(draftFor('ch_stale').peek().text, '');
  assert.equal(draftFor('ch_other').peek().text, 'a new thought');
  rpc.status.value = 'closed';
});
