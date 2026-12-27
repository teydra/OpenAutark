// B-081: where a pin from the browser's Pin button goes (ui/workspace/pin.ts) – the chat of the tab's chat area, else a
// chat that talks on this device (the open one first), else the open chat; a voice conversation takes it as a line of
// its call, a realtime call as a typed line, otherwise it is appended to the chat's draft on a line of its own.
// Owns: these assertions only. Never: Electron, a runtime or a real window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PagePick } from '../../../src/shared/model/page-pick.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

(rpc as unknown as { call: unknown }).call = async () => ({ ok: true }); // the draft's save
const { loadSession, resetSessionLink } = await import('../../../src/ui/lib/session.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { browserPages } = await import('../../../src/ui/workspace/pages.ts');
const { bindArea } = await import('../../../src/ui/workspace/pin-area.ts');
const { armPin, pinTarget, pinToChat } = await import('../../../src/ui/workspace/pin.ts');

const page = { id: 'web-1', space: 'global', url: 'https://shop.example/cart', title: 'Cart', back: false, forward: false, loading: false, picking: true as const };
const pin: PagePick = { tab: page.id, url: page.url, selector: 'button.pay', tag: 'button', box: { x: 1, y: 2, width: 80, height: 32 }, styles: {} };
const linked = () => {
  rpc.status.value = 'open';
  return loadSession(async () => ({ kind: 'owner', allowedMethods: [], chatRefs: true }) as unknown as SessionInfo);
};
function show(chatRef: string): void {
  conversations.value = [{ id: 'ch_pin', chatRef, settings: {}, members: [] }] as never;
}

test('pinTarget: the tab’s chat area first, then a talking chat (the open one first), then the open chat', () => {
  const quiet = { open: 'ch_open', talking: [] as string[], realtime: null };
  assert.deepEqual(pinTarget({ space: 'chat:ch_area' }, quiet), { chatId: 'ch_area', via: 'draft' }, 'a chat area’s tab: that chat');
  assert.deepEqual(pinTarget({ space: 'chat:ch_area' }, { ...quiet, talking: ['ch_area'] }), { chatId: 'ch_area', via: 'call' });
  assert.deepEqual(pinTarget({ space: 'chat:ch_area' }, { ...quiet, realtime: 'ch_area' }), { chatId: 'ch_area', via: 'realtime' });
  assert.deepEqual(pinTarget({ space: 'global' }, quiet), { chatId: 'ch_open', via: 'draft' }, 'global: the open chat');
  assert.deepEqual(pinTarget({ space: 'global' }, { ...quiet, talking: ['ch_x', 'ch_open'] }), { chatId: 'ch_open', via: 'call' }, 'the open chat when it talks');
  assert.deepEqual(pinTarget({ space: 'global' }, { ...quiet, talking: ['ch_x', 'ch_y'] }), { chatId: 'ch_x', via: 'call' }, 'else the listening one');
  assert.deepEqual(pinTarget({ space: 'global' }, { open: null, talking: [], realtime: 'ch_rt' }), { chatId: 'ch_rt', via: 'realtime' });
  assert.deepEqual(pinTarget({ space: 'agent:ag_ada' }, quiet), { chatId: 'ch_open', via: 'draft' }, 'an agent’s area: like global');
  assert.equal(pinTarget({}, { open: null, talking: [] }), null, 'no chat at all');
});

test('pinToChat: no call here – the pin lands in the open chat’s draft, each pin on a line of its own', async () => {
  const { route } = await import('../../../src/ui/lib/router.ts');
  const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
  route.value = { view: 'chat', id: 'ch_pin' }; // the open chat
  await linked();
  show('original');
  browserPages.value = [page];
  updateDraft('ch_pin', { text: 'make this smaller ' });
  assert.equal(armPin('web-1', true), true);
  const pick = pin;
  pinToChat('web-1', pick);
  pinToChat('web-1', { ...pick, selector: 'div.total' });
  assert.equal(draftFor('ch_pin').peek().text, [
    'make this smaller',
    'Pinned on shop.example/cart (tab web-1):', 'button · button.pay', '80×32 at 1,2',
    'Pinned on shop.example/cart (tab web-1):', 'button · div.total', '80×32 at 1,2 ',
  ].join('\n'));
});

test('the picker and the tab both belong to the original chat, not a reused address', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { draftFor } = await import('../../../src/ui/chat/composer/draft.ts');
  await linked();
  const space = 'chat:ch_pin';
  browserPages.value = [{ ...page, space }];
  show('first');
  bindArea(page.id, space);
  assert.equal(armPin(page.id, true), true);
  show('new-occupant');
  const before = draftFor('ch_pin').peek().text;
  pinToChat(page.id, pin);
  assert.equal(draftFor('ch_pin').peek().text, before);
  assert.equal(armPin(page.id, true), false, 'even a new picker cannot rebind the tab');
});

test('the shell keeps the original chat of every talking session through a change of focus', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { voiceChats, voiceSessions } = await import('../../../src/ui/lib/shell-state.ts');
  const { liveVoice } = await import('../../../src/ui/chat/composer/voice-state.ts');
  const { route } = await import('../../../src/ui/lib/router.ts');
  t.after(() => { voiceSessions.value = []; });
  await linked();
  const first = { id: 'a', conversationId: 'ch_other', chatRef: 'other', status: 'listening' as const, listening: true };
  const second = { id: 'b', conversationId: 'ch_pin', chatRef: 'pin', status: 'responding' as const, listening: false };
  assert.equal(voiceChats(first)[0].chatRef, 'other');
  const published = { ...second, roomPublished: 'shown-at-the-tap' };
  assert.equal(voiceChats(published)[0].roomPublished, published.roomPublished);
  assert.equal(voiceChats(first, [first, published])[1].roomPublished, published.roomPublished);
  voiceSessions.value = voiceChats(first, [first, second]);
  route.value = { view: 'chat', id: 'ch_pin' };
  browserPages.value = [page];
  show('pin');
  conversations.value = [...conversations.peek(), { id: first.conversationId, chatRef: first.chatRef, settings: {}, members: [] } as never];
  assert.equal(liveVoice('ch_other')?.id, 'a');
  assert.equal(liveVoice('ch_pin', 'pin')?.id, 'b');
  assert.equal(armPin(page.id, true), true);
  show('replacement');
  assert.equal(liveVoice('ch_pin'), undefined);
  assert.equal(armPin(page.id, true), false);
});

test('realtime pin sends the call reference; a lost link or changed reference cannot send another', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { startRealtime, stopRealtime } = await import('../../../src/ui/chat/call/realtime-call.ts');
  await linked();
  show('voice');
  browserPages.value = [page];
  const sends: Array<{ chatRef: string; clientId: string }> = [];
  const original = rpc.call;
  t.after(() => { stopRealtime(); Object.assign(rpc, { call: original }); });
  Object.assign(rpc, { call: async (method: string, params: typeof sends[number]) => {
    if (method === 'messages.send') sends.push(params);
  } });
  await startRealtime('ch_pin', () => undefined, {
    call: (async (method: string) => method === 'calls.realtimePull' ? new Promise(() => {}) : { sessionId: 'live' }) as typeof rpc.call,
    openMicrophone: async () => ({ stream: {} as MediaStream, close: () => undefined }),
    newOutput: () => ({ close: async () => undefined }) as unknown as AudioContext,
  }, null, undefined, false, { conversationId: 'ch_pin', author: 'owner', chatRef: 'voice' });
  assert.equal(armPin(page.id, true), true);
  pinToChat(page.id, pin);
  assert.equal(sends[0]?.chatRef, 'voice');
  assert.match(sends[0].clientId, /^msg_/);
  resetSessionLink();
  pinToChat(page.id, pin);
  await linked();
  show('different');
  assert.equal(armPin(page.id, true), false);
  assert.equal(sends.length, 1);
});
