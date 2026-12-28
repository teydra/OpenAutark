// B-081: the status line's call lines (src/ui/chat/call/call-notices.ts, pure provider): a ring gives Accept (primary –
// it opens the chat first when another one is open) and Decline; a call running on another device gives Join only (3.1.182;
// owner 19.11.2026: it opens the chat first when another one is open); a call
// this device talks in and a ring whose time is over give nothing; never more than the line's two actions.
// Owns: these assertions only. Never: audio or a runtime.

import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import type { LiveCall } from '../../../src/shared/model/call.ts';
import { callNotices, ringingHere } from '../../../src/ui/chat/call/call-notices.ts';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { MAX_NOTICE_ACTIONS, NOTICE_PRIORITY } from '../../../src/ui/shell/notices.ts';

const NOW = 1_000_000;
const ring: LiveCall = { callId: 'call_r', rowId: 'm_r', conversationId: 'ch_a', state: 'ringing', agentName: 'Ava', why: 'Logo decision', until: NOW + 30_000 };
const running: LiveCall = { callId: 'call_x', rowId: 'm_x', conversationId: 'ch_b', state: 'running', device: 'Pixel', last: { name: 'Ava', text: 'Das Budget reicht.' } };

function actions() {
  const done: string[] = [];
  return { done, actions: { answer: (chat: string, call: string, join?: boolean) => done.push(`${join ? 'join' : 'answer'} ${chat} ${call}`), decline: (call: string) => done.push(`decline ${call}`), open: (chat: string) => done.push(`open ${chat}`), stop: (chat: string) => done.push(`stop ${chat}`) } };
}

test('a ring: "<Agent> calls · AI voice (machine-generated) · <why>" with Accept (primary, opens its chat first) and Decline, above the voice lines', async () => {
  const { done, actions: run } = actions();
  const [notice] = callNotices([ring], { now: NOW, open: 'ch_other', talking: () => false }, run);
  assert.equal(notice.text, 'Ava calls · AI voice (machine-generated) · Logo decision', 'Konrad 27.11.2026: the voice is said to be machine-generated');
  assert.equal(callNotices([{ ...ring, why: undefined }], { now: NOW, open: 'ch_other', talking: () => false }, run)[0].text, 'Ava calls · AI voice (machine-generated)');
  assert.equal(notice.priority, NOTICE_PRIORITY.ring);
  assert.ok(NOTICE_PRIORITY.ring > NOTICE_PRIORITY.voice);
  assert.deepEqual(notice.actions?.map((action) => [action.label, action.primary ?? false]), [['Accept', true], ['Decline', false]]);
  await notice.actions![0].run();
  await notice.actions![1].run();
  assert.deepEqual(done, ['open ch_a', 'answer ch_a call_r', 'decline call_r']);
  const [inChat] = callNotices([ring], { now: NOW, open: 'ch_a', talking: () => false }, actions().actions);
  const here = actions();
  await callNotices([ring], { now: NOW, open: 'ch_a', talking: () => false }, here.actions)[0].actions![0].run();
  assert.deepEqual(here.done, ['answer ch_a call_r'], 'its chat is open: it only answers');
  assert.equal(inChat.id, 'ring:call_r');
});

test('sharing into another person’s meeting and looking elsewhere: the line says so, with Stop and Open instead of Join', async () => {
  const theirs: LiveCall = { ...running, others: true, device: 'Kim', last: undefined };
  // A seat counts as talking in this window: the line must be there all the same.
  const context = { now: NOW, open: 'ch_a', talking: () => true, sharing: { callId: 'call_x', kind: 'screen' as const } };
  const { done, actions: run } = actions();
  const [notice] = callNotices([theirs], { ...context, room: () => assert.fail('Stop takes priority over room suggestions') }, run);
  assert.equal(notice.text, 'Your screen is shared · Call with Kim');
  assert.deepEqual(notice.actions?.map((action) => action.label), ['Stop', 'Open']);
  assert.equal(callNotices([{ ...theirs, last: running.last }], context, run)[0].text, notice.text, 'no line of the talk pushes the words off');
  await notice.actions![0].run();
  await notice.actions![1].run();
  assert.deepEqual(done, ['stop ch_b', 'open ch_b']);
  assert.equal(callNotices([theirs], { ...context, talking: () => false, sharing: { callId: 'call_other', kind: 'screen' } }, run)[0].text, 'Call with Kim');
  assert.deepEqual(callNotices([theirs], { ...context, sharing: undefined }, run), [], 'in the call and sharing nothing: no line');
  assert.deepEqual(callNotices([theirs], { ...context, meeting: 'ch_b' }, run), [], 'on the meeting screen its own strip has Stop');
});

test('a call on another device: "Sound on <device> · <name>: <line>" with Join only – no Move call here (3.1.182)', async () => {
  const { done, actions: run } = actions();
  const [notice] = callNotices([running], { now: NOW, open: 'ch_a', talking: () => false }, run);
  assert.equal(notice.text, 'Sound on Pixel · Ava: Das Budget reicht.', 'it says where the sound is (an older PC without soundOn: its devices)');
  assert.equal(notice.priority, NOTICE_PRIORITY.call);
  assert.deepEqual(notice.actions?.map((action) => [action.label, action.primary ?? false]), [['Join', true]]);
  await notice.actions![0].run();
  assert.deepEqual(done, ['open ch_b', 'join ch_b call_x']);
  assert.equal(callNotices([{ ...running, device: 'Pixel and laptop', soundOn: 'Pixel' }], { now: NOW, open: null, talking: () => false }, run)[0].text, 'Sound on Pixel · Ava: Das Budget reicht.', 'this device may be the quiet laptop: the line names only where the sound is');
});

test('nothing for a call this device talks in or a ring whose time is over; at most two actions', () => {
  const talkingHere = (id: string) => id === 'ch_a' || id === 'ch_b';
  assert.deepEqual(callNotices([ring, running], { now: NOW, open: null, talking: talkingHere }, actions().actions), []);
  assert.deepEqual(ringingHere([ring], { now: NOW + 30_000, talking: () => false }), [], 'rang out');
  assert.deepEqual(callNotices([{ ...ring, why: undefined, agentName: undefined }], { now: NOW, open: null, talking: () => false }, actions().actions).map((notice) => notice.text), ['An agent calls · AI voice (machine-generated)']);
  for (const notice of callNotices([ring, running], { now: NOW, open: null, talking: () => false }, actions().actions)) assert.ok((notice.actions?.length ?? 0) <= MAX_NOTICE_ACTIONS);
});

test('Team-Call: another person\'s call says who is in and offers Join only (primary) – it opens the chat first', async () => {
  const { done, actions: run } = actions();
  const others: LiveCall = { ...running, callId: 'call_o', device: 'Sam', others: true }; // the runtime sets no move: not this person's call
  const [notice] = callNotices([others], { now: NOW, open: 'ch_other', talking: () => false }, run);
  assert.equal(notice.text, 'Call with Sam · Ava: Das Budget reicht.');
  assert.deepEqual(notice.actions?.map((action) => [action.label, action.primary ?? false]), [['Join', true]]);
  await notice.actions![0].run();
  assert.deepEqual(done, ['open ch_b', 'join ch_b call_o']);
});

test('3.1.184: a running call of the meeting on screen has no Join notice; another one still has', () => {
  const elsewhere = callNotices([running], { now: NOW, open: null, talking: () => false, meeting: 'ch_b' }, actions().actions);
  assert.deepEqual(elsewhere, [], 'the meeting screen already shows it');
  assert.equal(callNotices([running], { now: NOW, open: null, talking: () => false, meeting: 'ch_other' }, actions().actions).length, 1);
});

test('a ring the Android app shows itself has no line and no card here – only the one it names, and only once it said so', async () => {
  const channel = new MessageChannel();
  const options = { now: NOW, open: null, talking: () => false };
  const shown = () => callNotices([ring, { ...ring, callId: 'call_other' }], options, actions().actions).map((notice) => notice.id);
  // the port's own message event: the app's handler was registered first, so its state is set when this one runs
  const app = (ids: string[]) => new Promise<void>((done) => {
    channel.port1.addEventListener('message', () => done(), { once: true });
    channel.port2.postMessage(JSON.stringify({ t: 'call.native', ids }));
  });
  try {
    adoptPort(channel.port1);
    assert.deepEqual(shown(), ['ring:call_r', 'ring:call_other'], 'an app that has not said so (or an older one): the page rings');
    await app(['call_r']);
    assert.deepEqual(shown(), ['ring:call_other']);
    assert.deepEqual(ringingHere([ring], options), [], 'a native ring is never a page ring');
    await app([]);
    assert.deepEqual(shown(), ['ring:call_r', 'ring:call_other'], 'the app let it go: the page has it again');
  } finally { resetNativePort(); channel.port2.close(); }
  const card = readFileSync(new URL('../../../src/ui/calls/IncomingCall.tsx', import.meta.url), 'utf8');
  assert.match(card, /openCall\(call\.conversationId\)/, 'Accept follows the same meeting or chat route as the notice');
  assert.match(card, /ringingHere\(rings\.value/, 'the full-screen card follows the same rule');
});
