// The phone app moves its page to another way to the same PC and says nothing (relay/PageLink.java linked): what went into a way
// that was dead already is lost. The PC says the new way, the page asks what it has (ui/lib/rpc-way.ts): a lost call ends, a call
// in work stays, a file's bytes get the time the app keeps the old way for, a missed event loads the page again, and a tapped
// Send is in the chat once.
// Owns: these assertions, over the page's real connection (for the Send also its outbox and the PC's real chat store). Never: a
// phone or a network – the app's port and the PC behind it are fakes (the PC's own words: phones/link.test.ts).

import { mock, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from '../chat/harness.ts';

const APP = 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36 AutarkAndroid/0.3.28';
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: APP } });
Object.assign(globalThis, {
  window: { addEventListener: () => undefined },
  document: { visibilityState: 'visible', addEventListener: () => undefined },
  location: { protocol: 'https:', host: 'phone.test', hash: '', pathname: '/', search: '' },
});
const { adoptPort, resetNativePort } = await import('../../../src/ui/pwa/native-port.ts');
const { ANSWER_QUIET_MS } = await import('../../../src/ui/lib/line-waits.ts');
const { OLDEST_PC } = await import('../../../src/ui/lib/pc-floor.ts');
const { OLD_WAY_MS } = await import('../../../src/ui/lib/rpc-way.ts');

interface Frame { id: number; method: string; params?: Record<string, unknown> }

/** The PC behind the app's port. */
class Pc {
  /** The way to it is dead: a request, or the answer to it, gets lost there. */
  dead: 'request' | 'answer' | undefined;
  /** What answers a method at once; `slow` ones stay in work until `finish`. */
  readonly answers: Record<string, (params: Record<string, unknown>) => unknown> = {};
  readonly slow = new Set<string>();
  readonly open = new Map<string, number>();
  /** How many events it sent, and the topics of each events.subscribe. */
  sent = 7_000;
  readonly subscribed: string[] = [];
  readonly port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage: (text: string) => { const said = JSON.parse(text) as { t: string; f: Frame }; if (said.t === 'link') this.take(said.f); },
    close: () => undefined,
  };

  tell(message: object): void { this.port.onmessage!({ data: JSON.stringify(message) }); }
  frame(f: object): void { this.tell({ t: 'link', f }); }
  event(arrives = true): void { this.sent++; if (arrives) this.frame({ event: 'notify', data: {} }); }
  /** The app has another way to it. */
  way(): void { this.dead = undefined; this.frame({ event: 'link.way', data: {} }); }
  finish(method: string, result: unknown): void { const id = this.open.get(method); this.open.delete(method); this.frame({ id, result }); }

  private take({ id, method, params = {} }: Frame): void {
    if (this.dead === 'request') return;
    if (this.slow.has(method)) { this.open.set(method, id); return; }
    if (method === 'events.subscribe') this.subscribed.push((params.topics as string[]).join());
    const result = method === 'system.info' ? { version: OLDEST_PC, deviceName: 'PC' }
      : method === 'events.subscribe' ? { ok: true, open: [...this.open.values()], sent: this.sent }
      : this.answers[method]?.(params) ?? { ok: true };
    if (this.dead !== 'answer') this.frame({ id, result });
  }
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };
let instance = 0;

/** An open page in the phone app that holds the topic 'system'; `file`: the module other parts of the page import too. */
async function page(t: TestContext, file = `rpc.ts?way-${instance++}`) {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => { resetNativePort(); mock.timers.reset(); });
  const pc = new Pc();
  adoptPort(pc.port as unknown as MessagePort);
  pc.tell({ t: 'link.state', up: true, pc: 'PC' });
  const { rpc } = await import(new URL(`../../../src/ui/lib/${file}`, import.meta.url).href) as typeof import('../../../src/ui/lib/rpc.ts');
  rpc.subscribe(['system']);
  rpc.start();
  await settle();
  assert.equal(rpc.status.value, 'open');
  assert.deepEqual(pc.subscribed.splice(0), ['system']);
  const loads = { count: 0 };
  rpc.onOpen(() => { loads.count++; });
  /** Time goes by on a line that is well: the PC's beat every 15 s. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 15_000) {
      mock.timers.tick(Math.min(left, 15_000));
      pc.frame({ t: 'beat' });
      await settle();
    }
    mock.timers.tick(0);
    await settle();
  };
  return { rpc, pc, loads, pass };
}

/** What became of a call: its answer or its error's code; undefined while it waits. */
function endOf(call: Promise<unknown>): { is?: unknown } {
  const end: { is?: unknown } = {};
  call.then((answer) => { end.is = answer; }, (error: { code?: string }) => { end.is = error.code; });
  return end;
}

for (const lost of ['request', 'answer'] as const) {
  test(`a call whose ${lost} got lost in a dead way ends once the PC says the new one, while the other calls are answered`, async (t) => {
    const { rpc, pc, loads, pass } = await page(t);
    pc.dead = lost;
    const gone = endOf(rpc.call('chats.list'));
    pc.dead = undefined;
    assert.deepEqual(await rpc.call('settings.get'), { ok: true }, 'the next call goes over the new way, and its answer ends the wait for any');
    pc.way();
    await pass(ANSWER_QUIET_MS - 1);
    assert.equal(gone.is, undefined, 'an answer that is only slow still has its time');
    await pass(60_000);
    assert.equal(gone.is, 'unavailable');
    assert.equal(rpc.status.value, 'open', 'on the same line');
    assert.deepEqual([pc.subscribed, loads.count], [['', 'system'], 1], 'asked once, then subscribed and loaded again');
    assert.deepEqual(await rpc.call('settings.get'), { ok: true });
  });
}

test('a call the PC has in work stays and gets its answer; nothing is loaded again, and two ways right behind each other are one question', async (t) => {
  const { rpc, pc, loads, pass } = await page(t);
  pc.slow.add('models.list');
  const long = endOf(rpc.call('models.list'));
  await rpc.call('settings.get'); // an answer, so the page asks nothing by itself
  pc.event();
  pc.way();
  await pass(ANSWER_QUIET_MS / 2);
  pc.way();
  await pass(10 * 60_000);
  assert.deepEqual([long.is, pc.subscribed, loads.count], [undefined, [''], 0]);
  pc.finish('models.list', ['a model']);
  await settle();
  assert.deepEqual(long.is, ['a model']);
});

test('a file\'s bytes may still be on the old way: such a call ends only when the PC does not have it after the app\'s time for that way', async (t) => {
  const { rpc, pc, loads, pass } = await page(t);
  pc.slow.add('files.read');
  const read = endOf(rpc.call('files.read', { id: 'in work' } as never));
  pc.dead = 'request';
  const upload = endOf(rpc.call('files.uploadChunk', { id: 'lost' } as never));
  pc.way();
  await pass(ANSWER_QUIET_MS);
  await pass(OLD_WAY_MS - 1);
  assert.deepEqual([read.is, upload.is, loads.count], [undefined, undefined, 0]);
  await pass(15_000);
  assert.deepEqual([read.is, upload.is, loads.count], [undefined, 'unavailable', 1]);
});

test('an event that got lost, or a PC that does not know this page any more: the page subscribes and loads again, once', async (t) => {
  const { pc, loads, pass } = await page(t);
  pc.event();
  pc.event(false);
  pc.way();
  await pass(60_000);
  assert.deepEqual([pc.subscribed.splice(0), loads.count], [['', 'system'], 1]);
  pc.event();
  pc.way();
  await pass(60_000);
  assert.deepEqual([pc.subscribed.splice(0), loads.count], [[''], 1], 'the next way took nothing');
  pc.sent = 9_000_000; // the phone was gone for a moment: another connection there, with no topic
  pc.way();
  await pass(60_000);
  assert.deepEqual([pc.subscribed, loads.count], [['', 'system'], 2]);
});

test('a Send that got lost in a dead way goes again by itself and is in the chat once', async (t) => {
  const { pc, pass } = await page(t, 'rpc.ts');
  const { updateDraft, draftFor } = await import('../../../src/ui/chat/composer/draft.ts');
  const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
  const { startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
  const { messagesFor } = await import('../../../src/ui/lib/store.ts');
  const { session } = await import('../../../src/ui/lib/session.ts');
  const { toasts } = await import('../../../src/ui/lib/toasts.ts');
  session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] };
  startChatOutbox();
  const desk = harness();
  desk.org.add(agent('ag_tom', 'Tom'));
  const asked: string[] = [];
  pc.answers['messages.send'] = (params) => {
    asked.push(String(params.clientId));
    return desk.chats.send({ conversationId: String(params.conversationId), body: String(params.body), authorId: 'human', clientId: String(params.clientId) });
  };
  for (const lost of ['request', 'answer'] as const) {
    const chat = desk.chats.create({ agentIds: ['ag_tom'], createdBy: 'human' }).id;
    const there = () => desk.chats.messages(chat).map((message) => message.body);
    const shown = () => messagesFor(chat).peek().map((message) => `${message.body} [${message.state}]`);
    messagesFor(chat).value = [];
    asked.length = 0;
    pc.dead = lost;
    updateDraft(chat, { text: 'hello' });
    const sending = endOf(sendDraft({ conversationId: chat, body: 'hello', level: 'normal', mentions: () => [] }));
    await settle();
    assert.deepEqual([shown(), there()], [['hello [sending]'], lost === 'answer' ? ['hello'] : []], lost);
    pc.way();
    await pass(ANSWER_QUIET_MS);
    assert.equal(sending.is, false, lost);
    assert.equal(new Set(asked).size, 1, 'under one id');
    assert.equal(asked.length, lost === 'answer' ? 2 : 1, lost);
    assert.deepEqual([shown(), there()], [['hello [final]'], ['hello']], lost);
    assert.deepEqual([draftFor(chat).peek().text, draftFor(chat).peek().notSent, toasts.peek().length], ['', undefined, 0]);
  }
});
