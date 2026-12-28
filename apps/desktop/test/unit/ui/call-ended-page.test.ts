// 7.1.10: the page after its call's PC died. While the PC does not answer, the list of calls is only its last answer:
// nothing offers to join a running one, and the offer is back when the PC answers (ui/chat/call/call-notices.ts). Why a
// call ended by itself stays until Dismiss or the next call (ui/lib/toasts.ts); an ordinary error still goes after 6 s.
// Owns: these assertions only. Never: audio or a runtime.

import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import type { LiveCall } from '../../../src/shared/model/call.ts';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import { CALL_LOST } from '../../../src/shared/voice/conversation-parts.ts';
import { callLost, SETTLE_MS } from '../../../src/ui/chat/call/call-away.ts';
import { callsLoaded, liveCalls, registerCallNotices } from '../../../src/ui/chat/call/call-notices.ts';
import { startCall, type TalkDeps } from '../../../src/ui/chat/call/call-start.ts';
import { showVoiceState } from '../../../src/ui/chat/composer/voice-state.ts';
import { rowPreview } from '../../../src/ui/chat/row-preview.ts';
import { time } from '../../../src/ui/lib/format.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { conversations, messagesFor, removeById, removeChat, upsertById } from '../../../src/ui/lib/store.ts';
import { dismissToast, pushToast, toastError, toasts } from '../../../src/ui/lib/toasts.ts';
import { visibleNotices } from '../../../src/ui/shell/notices.ts';

const running: LiveCall = { callId: 'call_dead', rowId: 'm_dead', conversationId: 'ch_dead', state: 'running', device: 'test-pc' };
const source = (path: string) => readFileSync(new URL(`../../../src/ui/${path}`, import.meta.url), 'utf8');

test('no Join while the page\'s PC does not answer – and it is offered again when the PC answers', (t) => {
  const calls = liveCalls as unknown as { value: LiveCall[] }; // the test plays the runtime's 'calls.live' answer
  const off = registerCallNotices({ answer: () => undefined, talking: () => false, leave: () => undefined });
  t.after(() => { off(); calls.value = []; rpc.status.value = 'connecting'; });
  const offered = () => visibleNotices.value.flatMap((notice) => (notice.actions ?? []).map((action) => `${notice.text} [${action.label}]`));
  rpc.status.value = 'open';
  calls.value = [running];
  assert.deepEqual(offered(), ['Sound on test-pc [Join]']);
  rpc.status.value = 'closed';
  assert.deepEqual(offered(), [], 'its PC is gone');
  rpc.status.value = 'connecting';
  assert.deepEqual(offered(), [], 'still trying to reach it');
  assert.deepEqual(liveCalls.value, [running], 'the call itself is left as it is');
  rpc.status.value = 'open';
  assert.deepEqual(offered(), ['Sound on test-pc [Join]']);
  // the chat header's button and the Calls page take their Join from the same list
  for (const file of ['chat/call/CallHeader.tsx', 'calls/CallsPage.tsx']) assert.match(source(file), /offeredCalls\.value\.(find|some)\(/, file);
  for (const file of ['calls/CallsPage.tsx', 'chat/call/CallTranscript.tsx', 'chat/row-preview.ts']) assert.match(source(file), /callLost\(/, `and ${file} says Connection lost`);
});

test('removed from a chat: this device leaves its call at once, and a late removal for a previous chat does not', (t) => {
  const left: string[] = [];
  const off = registerCallNotices({ answer: () => undefined, talking: () => false, leave: (id) => left.push(id) });
  t.after(() => { off(); removeById(conversations, 'ch_left'); });
  upsertById(conversations, { id: 'ch_left', chatRef: 'now', settings: {}, members: [] } as unknown as ConversationSummary);
  removeChat('ch_left', 'previous');
  assert.deepEqual(left, []);
  removeChat('ch_left', 'now');
  assert.deepEqual(left, ['ch_left']);
});

test('the chat list\'s line of a running call: its start and no clock, and what its card says while the PC does not answer', (t) => {
  const startedAt = Date.now() - 42_000;
  const list = messagesFor('ch_dead');
  t.after(() => { list.value = []; rpc.status.value = 'connecting'; });
  const row = (call: object) => {
    list.value = [{ id: 'm_dead', conversationId: 'ch_dead', seq: 1, authorId: 'system', authorKind: 'system', kind: 'status', body: '', attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { call: { startedAt, lines: [], ...call } }, createdAt: startedAt }] as unknown as Message[];
    return rowPreview({ id: 'ch_dead', members: [] } as unknown as ConversationSummary, () => undefined);
  };
  rpc.status.value = 'open';
  assert.equal(row({}), `On call · ${time(startedAt)}`, 'no length: the row is not drawn every second, it would stand still');
  rpc.status.value = 'closed';
  assert.equal(row({}), `Connection lost · ${time(startedAt)}`);
  assert.equal(row({ endedAt: startedAt + 30_000 }), `Call ended · ${time(startedAt)} · 0:30`, 'an end the PC wrote stays');
});

test('a running call that this PC does not list (its own PC is off): Connection lost – not before the list answered, nor while a start or an end is on its way (2.1.217)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = liveCalls as unknown as { value: LiveCall[] };
  const loaded = callsLoaded as unknown as { value: boolean };
  t.after(() => { calls.value = []; loaded.value = false; rpc.status.value = 'connecting'; });
  const now = Date.now();
  const lost = (over: object = {}, id = 'call_dead') => callLost(id, { startedAt: now - 60_000, ...over }, now);
  rpc.status.value = 'open';
  t.mock.timers.tick(SETTLE_MS * 2);
  assert.equal(lost(), false, 'the PC has not said which calls run');
  calls.value = [running];
  loaded.value = true;
  t.mock.timers.tick(SETTLE_MS);
  assert.equal(lost(), false, 'listed');
  calls.value = [{ ...running, last: { name: 'Ava', text: 'a new line' } }];
  t.mock.timers.tick(SETTLE_MS - 1);
  calls.value = [];
  assert.equal(lost(), false, 'it just left the list: its end may be on its way');
  t.mock.timers.tick(SETTLE_MS - 1);
  assert.equal(lost(), false);
  t.mock.timers.tick(1);
  assert.equal(lost(), true, 'no end came: its PC is off');
  assert.equal(lost({ endedAt: now - 1000 }), false, 'an end that was written stays');
  assert.equal(lost({ ring: { by: 'ava', why: '', until: now + 20_000 } }), false, 'a ring is not a call that lost its PC');
  assert.equal(lost({ startedAt: now - 2000 }, 'call_new'), false, 'a new call whose row came before the list');
  calls.value = [running];
  assert.equal(lost(), false, 'its PC is back: at once');
  rpc.status.value = 'closed';
  assert.equal(lost(), true, 'the page\'s own link is down');
});

test('a chat-list row drawn in the first seconds of a call and never since says Connection lost by itself when that call\'s PC goes (2.1.217)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = liveCalls as unknown as { value: LiveCall[] };
  const loaded = callsLoaded as unknown as { value: boolean };
  const startedAt = Date.now();
  let now = startedAt + 4000;
  rpc.status.value = 'open';
  calls.value = [running];
  loaded.value = true;
  t.mock.timers.tick(SETTLE_MS);
  const drawn: boolean[] = [];
  const stop = effect(() => { drawn.push(callLost('call_dead', { startedAt }, now)); }); // a row: no clock, only what it read
  t.after(() => { stop(); calls.value = []; loaded.value = false; rpc.status.value = 'connecting'; });
  now = startedAt + 60_000;
  calls.value = [];
  t.mock.timers.tick(SETTLE_MS);
  assert.deepEqual([drawn[0], drawn.at(-1)], [false, true]);
});

test('why a conversation ended by itself stays until Dismiss or the next call, and no newer toast pushes it out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { toasts.value = []; });
  const shown = () => toasts.value.map((toast) => (toast.body ? `${toast.title}: ${toast.body}` : toast.title));
  const why = `Conversation ended: ${CALL_LOST}`;
  toasts.value = [];
  showVoiceState(null, CALL_LOST, []);
  toastError(new Error('No room on the disk'), 'Not saved');
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual(shown(), [why], 'the ordinary error went after its time');
  for (const title of ['a', 'b', 'c']) pushToast({ title }, 0);
  assert.deepEqual(shown(), [why, 'b', 'c']);
  // three lines that each have their own button push it out no more than plain ones
  for (const title of ['d', 'e', 'f']) pushToast({ title, action: { label: 'Again', run: () => undefined } }, 0);
  assert.deepEqual(shown(), [why, 'e', 'f']);
  // two chats' conversations end with the same PC: one line, so a newer toast still finds a place
  toastError(new Error(CALL_LOST), 'Conversation in A ended', true);
  assert.deepEqual(shown(), ['e', 'f', `Conversation in A ended: ${CALL_LOST}`]);
  showVoiceState(null, CALL_LOST, []);
  assert.equal(shown().filter((line) => line === why).length, 1, 'the same end is said once');
  dismissToast(toasts.value.at(-1)!.id);
  assert.ok(!shown().includes(why), 'Dismiss takes it away');
  showVoiceState(null, CALL_LOST, []);
  // the next call, stopped at its first step: what said why the last one ended is gone by then
  await assert.rejects(startCall('ch_dead', undefined, { prepare: () => { throw new Error('stop here'); } } as unknown as TalkDeps), /stop here/);
  assert.ok(!shown().includes(why));
});
