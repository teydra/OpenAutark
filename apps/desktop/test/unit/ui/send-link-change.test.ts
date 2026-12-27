// One tap on Send while the phone app moves the page to another channel (ui/lib/rpc.ts, ui/chat/pending-sends.ts, runtime/chat/
// service.ts): the page hears its link go down and up, and the open request ends without an answer. Whether the PC had taken
// the message by then or not, it is in the chat once, the line keeps its clock meanwhile and the field stays empty.
// Owns: these assertions, over the page's real connection and outbox and the PC's real chat store. Never: a phone or a network
// (the app's port is a fake; what makes the app say down and up: apps/android/test/relay/ProbeTest.java).

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { ref, showChats } from './outbox-chats.ts';
import { agent, harness } from '../chat/harness.ts';
import { OLDEST_PC } from '../../../src/ui/lib/pc-floor.ts';

interface Frame { id: number; method: string; params?: Record<string, unknown> }

const APP = 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36 AutarkAndroid/0.3.28';
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: APP } });
Object.assign(globalThis, {
  window: { addEventListener: () => undefined },
  document: { visibilityState: 'visible', addEventListener: () => undefined },
  location: { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' },
});
mock.timers.enable({ apis: ['setTimeout'] });

const desk = harness();
desk.org.add(agent('ag_tom', 'Tom'));
/** What the next messages.send loses with its channel. */
let lose: 'request' | 'answer' | undefined;
const asked: string[] = [];
const port = {
  onmessage: null as ((event: { data: string }) => void) | null,
  postMessage: (text: string) => { const said = JSON.parse(text) as { t: string; f: Frame }; if (said.t === 'link') pc(said.f); },
  close: () => undefined,
};
const tell = (message: object) => port.onmessage!({ data: JSON.stringify(message) });

function pc({ id, method, params }: Frame): void {
  const answer = (result: unknown) => tell({ t: 'link', f: { id, result } });
  if (method === 'system.info') { answer({ version: OLDEST_PC, deviceName: 'PC' }); return; }
  if (method === 'session.info') { setImmediate(answer, { kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] }); return; } // after the link is open, as over a real one
  if (method !== 'messages.send') { answer({ ok: true }); return; }
  const lost = lose;
  lose = undefined;
  asked.push(String(params!.clientId));
  if (lost === 'request') return;
  const conversationId = String(params!.conversationId);
  assert.equal(params!.chatRef, ref(conversationId));
  const message = desk.chats.send({ conversationId, meta: { chatRef: ref(conversationId) }, body: String(params!.body), authorId: 'human', clientId: String(params!.clientId) });
  if (lost !== 'answer') answer(message);
}

const { adoptPort } = await import('../../../src/ui/pwa/native-port.ts');
adoptPort(port as unknown as MessagePort);
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { messagesFor } = await import('../../../src/ui/lib/store.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
rpc.onOpen(() => void loadSession(rpc.call)); // the page asks on every connect whose it is (lib/store-events.ts); a message waits for that
startChatOutbox();

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
const shown = (chat: string) => messagesFor(chat).peek().map((message) => `${message.body} [${message.state === 'sending' ? message.meta.pending ?? 'sending' : message.state}]`);

for (const [lost, what] of [['answer', 'the PC had taken the message'], ['request', 'the PC had not got the message']] as const) {
  test(`the channel changes under a Send, ${what}: it is in the chat once, and nothing looks failed`, async () => {
    const chat = desk.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
    await showChats(chat);
    const there = () => desk.chats.messages(chat).map((message) => message.body);
    messagesFor(chat).value = [];
    tell({ t: 'link.state', up: true, pc: 'PC' });
    rpc.start();
    await settle();
    assert.equal(rpc.status.value, 'open');
    asked.length = 0;

    lose = lost;
    updateDraft(chat, { text: 'hello' });
    const sending = sendDraft({ conversationId: chat, body: 'hello', level: 'normal', mentions: () => [] });
    await settle();
    assert.equal(asked.length, 1);
    assert.deepEqual([shown(chat), there()], [['hello [sending]'], lost === 'answer' ? ['hello'] : []]);

    tell({ t: 'link.state', up: false });
    tell({ t: 'link.state', up: true, pc: 'PC' });
    assert.equal(await sending, false);
    assert.deepEqual(shown(chat), ['hello [waiting]'], 'a clock, no error');

    mock.timers.tick(0); // the page connects again without a wait
    await settle();
    assert.deepEqual(asked, [asked[0], asked[0]], 'given again by itself, under the same id');
    assert.deepEqual([shown(chat), there()], [['hello [final]'], ['hello']]);
    assert.deepEqual([draftFor(chat).peek().text, draftFor(chat).peek().notSent, toasts.peek().length], ['', undefined, 0]);
  });
}
