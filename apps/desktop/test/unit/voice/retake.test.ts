// Tests for src/runtime/voice/retake.ts (owner 20.12.2026): a person's voice message to an agent whose model cannot hear
// is heard once more, at low effort, by a model that hears on a free account or a plan above $20 – never on a pay-per-use
// key, under 'auto' never on a $20 plan, under 'off' never; its delivery waits for the tagged text (chat/delivery.ts);
// the text replaces the fast one as a plain body with speakers and unsure places in meta.marks, unless someone changed
// the words meanwhile. A chat whose agent hears gets no second hearing (it gets the recording itself). Any other recording
// (file()): heard again once for a reader that cannot hear, the tagged text stored with the file; a turn waits for it.
// Owns: these assertions only. Never: real engines or speech to text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ListenInput } from '../../../src/runtime/decision/listener.ts';
import { DeliveryServiceImpl } from '../../../src/runtime/chat/delivery.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { RETAKE_SYSTEM, retakeAvoid, retakeOf, smallPlan, VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import { agent, harness } from '../chat/harness.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { storedHearing, storedMarked } from '../../../src/runtime/voice/hear-file.ts';
import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';

const HERE = fileURLToPath(import.meta.url); // a file that exists: "the recording's bytes are on this PC"
const FILE = 'f'.repeat(64);
const VOICE = [{ fileId: FILE, name: 'voice.wav', mime: 'audio/wav', size: 64_000 }];
const FAST = 'Bitte buche den Zug für Montag';

const acc = (id: string, provider: string, patch: Partial<Account> = {}): Account =>
  ({ id, provider, label: id, auth: provider === 'ollama' ? 'local' : provider === 'openrouter' ? 'api_key' : 'cli', state: 'ok', priority: 0, enabled: true, detected: false, createdAt: 0, ...patch }) as Account;
const PLUS = acc('acc_plus', 'codex', { plan: 'plus' });
const MAX = acc('acc_max', 'claude', { plan: 'max' });
const KEY = acc('acc_key', 'openrouter');
const LOCAL = acc('acc_local', 'ollama');

/** Accounts, models that hear (one per provider) and settings – the parts listenOptions and the agent's model read. */
function models(accounts: Account[], voice: Record<string, unknown> = {}) {
  const list = [...new Set(accounts.map((one) => one.provider))].map((provider) => ({
    id: `${provider}:hears`, provider, model: 'qwen2.5-omni-7b', engine: 'compatible', caps: {}, available: true, accounts: [],
  }));
  const deaf = { id: 'codex:deaf', provider: 'codex', model: 'gpt-4o', engine: 'compatible', caps: {}, available: true, accounts: [] };
  const settings = { routing: { allowPaidFallback: true }, voice: { vocabulary: ['Teydra'], ...voice } };
  return {
    accounts: { candidates: () => accounts, get: (id: string) => accounts.find((one) => one.id === id) },
    catalog: { list: () => [...list, deaf], get: (id: string) => [...list, deaf].find((one) => one.id === id) },
    settings: { get: () => settings },
  } as unknown as Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'>;
}

test('smallPlan: the $20 plans of Codex and Claude, nothing else', () => {
  assert.equal(smallPlan(PLUS), true);
  assert.equal(smallPlan(acc('a', 'codex', { plan: 'Go' })), true);
  assert.equal(smallPlan(acc('b', 'claude', { plan: 'pro' })), true);
  assert.equal(smallPlan(MAX), false);
  assert.equal(smallPlan(acc('c', 'codex', { plan: 'pro' })), false);
  assert.equal(smallPlan(acc('d', 'codex')), false, 'an unknown tier is not a small one');
});

test('retakeAvoid: pay-per-use keys always out, $20 plans out under auto, in under on, nothing under off', () => {
  assert.equal(retakeAvoid(models([PLUS, KEY])), undefined, 'auto: only a $20 plan and a key hear – nothing is heard again');
  assert.deepEqual(retakeAvoid(models([PLUS, KEY], { retake: 'on' })), ['acc_key'], 'on: the $20 plan may');
  assert.deepEqual(retakeAvoid(models([PLUS, MAX, KEY]))?.sort(), ['acc_key', 'acc_plus'], 'auto: the larger plan hears, the small one is kept out');
  assert.deepEqual(retakeAvoid(models([LOCAL])), [], 'a local model hears for free');
  assert.equal(retakeAvoid(models([LOCAL, MAX], { retake: 'off' })), undefined, 'off: never');
  assert.equal(retakeAvoid(models([KEY], { retake: 'on' })), undefined, 'a key alone: never billed');
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function setup(options: { accounts?: Account[]; voice?: Record<string, unknown>; pin?: string; answer?: string | Error; waitMs?: number } = {}) {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom', options.pin ? { modelPolicy: { pin: options.pin } as never } : {}));
  const services = h.services as RuntimeServices & Record<string, unknown>;
  Object.assign(services, models(options.accounts ?? [LOCAL], options.voice));
  services.stt = { state: () => 'ready' } as unknown as RuntimeServices['stt'];
  services.files = {
    path: () => HERE, local: async () => HERE,
    get: (id: string) => ({ id, name: 'voice.wav', mime: 'audio/wav', size: VOICE[0].size, createdAt: 1 }),
  } as unknown as RuntimeServices['files'];
  const heard: ListenInput[] = [];
  let answer = options.answer ?? '⟦@Stan⟧Bitte buche den ⟦?Zug|70%|Flug 20%|undeutlich⟧ für Montag. ⟦@Anna⟧Und ein Hotel.';
  let gate: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => { gate = resolve; });
  const retake = new VoiceRetake(() => services, async (input) => {
    heard.push(input);
    await opened;
    if (answer instanceof Error) throw answer;
    return { text: answer, modelId: 'ollama:hears', paid: false };
  });
  services.delivery = new DeliveryServiceImpl(services, { dictationWaitMs: options.waitMs ?? 60_000 });
  const chat = h.chats.create({ agentIds: ['ag_tom'], createdBy: HUMAN_ID });
  const voice = (body = FAST) => h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, body, attachments: VOICE, speech: { source: 'endpoint', recording: FILE } } as never);
  const settle = async () => { gate(); for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 5)); };
  const woken = () => h.wakeRows().map((row) => row.agent_id);
  const row = (id: string) => new MessageRepo(h.db).get(id)!;
  return { ...h, chat, voice, settle, woken, row, heard, retake, setAnswer: (next: string) => { answer = next; } };
}

test('a voice message to a deaf agent is heard again at low effort, held until then, and its tagged text replaces the fast one', async () => {
  const h = setup({ accounts: [LOCAL, KEY] });
  assert.equal(retakeOf(h.services), h.retake);
  const message = h.voice();
  assert.equal(message.meta?.dictation && (message.meta.dictation as { fileId: string }).fileId, FILE);
  assert.deepEqual(h.woken(), [], 'held while it is heard again');
  await tick(); // the recording's path is read first
  assert.equal(h.heard.length, 1);
  const ask = h.heard[0];
  assert.equal(ask.effort, 'low');
  assert.equal(ask.allowPaid, false);
  assert.equal(ask.use, 'stt');
  assert.deepEqual(ask.avoid, ['acc_key'], 'the pay-per-use key is kept out');
  assert.equal(ask.system, RETAKE_SYSTEM);
  assert.match(ask.prompt, /Bitte buche den Zug/, 'the fast transcript as a hint');
  assert.match(ask.prompt, /Tom/, 'the people of the chat');
  assert.match(ask.prompt, /Teydra/, 'the learned words');
  await h.settle();
  const stored = h.row(message.id);
  assert.equal(stored.body, 'Bitte buche den Zug für Montag. Und ein Hotel.', 'plain words, no tags in the body');
  const marks = stored.meta?.marks as { speakers?: Array<{ at: number; name: string }>; uncertain?: Array<{ start: number; end: number; pct: number; note?: string }> };
  assert.deepEqual(marks.speakers?.map((one) => one.name), ['Stan', 'Anna']);
  assert.equal(stored.body.slice(marks.uncertain![0].start, marks.uncertain![0].end), 'Zug');
  assert.equal(marks.uncertain![0].pct, 70);
  assert.equal(marks.uncertain![0].note, 'undeutlich');
  assert.deepEqual(stored.meta?.dictation, { fileId: FILE, retake: true });
  assert.deepEqual(h.woken(), ['ag_tom'], 'delivered once, with the tagged text');
  h.bus.emit('message.updated', stored);
  assert.equal(h.heard.length, 1, 'never heard twice');
});

test('an agent whose model hears gets no second hearing (the recording goes to it); off and $20-only setups neither', async () => {
  for (const options of [{ pin: 'ollama:hears' }, { voice: { retake: 'off' } }, { accounts: [PLUS, KEY] }]) {
    const h = setup(options);
    h.voice();
    await tick();
    assert.deepEqual(h.woken(), ['ag_tom'], `delivered at once: ${JSON.stringify(options)}`);
    assert.equal(h.heard.length, 0, JSON.stringify(options));
  }
  const deaf = setup({ pin: 'codex:deaf' });
  deaf.voice();
  await tick();
  assert.equal(deaf.heard.length, 1, 'a pinned model that cannot hear: heard again');
});

test('words changed meanwhile stay; a failed hearing delivers the fast text', async () => {
  const h = setup();
  const message = h.voice();
  const repo = new MessageRepo(h.db);
  const edited = { ...repo.get(message.id)!, body: 'Bitte buche den Zug für Dienstag' };
  repo.update(edited);
  await h.settle();
  assert.equal(h.row(message.id).body, 'Bitte buche den Zug für Dienstag', 'the edit is not overwritten');
  assert.equal((h.row(message.id).meta?.dictation as { retake?: boolean }).retake, undefined);
  assert.deepEqual(h.woken(), ['ag_tom']);

  const failed = setup({ answer: new Error('engine down') });
  const sent = failed.voice();
  assert.deepEqual(failed.woken(), []);
  await failed.settle();
  assert.equal(failed.row(sent.id).body, FAST);
  assert.deepEqual(failed.woken(), ['ag_tom'], 'delivered with the fast transcript');
});

const MEMO = 'm'.repeat(64);
const MEMO_FILE = [{ fileId: MEMO, name: 'memo.wav', mime: 'audio/wav', size: 64_000 }];
const HEARS = { engine: 'compatible' as const, model: 'qwen2.5-omni-7b', caps: {} };
const DEAF = { engine: 'compatible' as const, model: 'gpt-4o', caps: {} };

/** A recording that is no voice message (an attachment, a to-do's, a call's), its fast transcript stored with it. */
function memo(h: ReturnType<typeof setup>, fast = 'Ruf den Vermieter an') {
  new FileRepo(h.db).insert({ id: MEMO, name: 'memo.wav', mime: 'audio/wav', size: 64_000, createdAt: 1 });
  new FileRepo(h.db).setText(MEMO, fast);
}

test('a recording that is no voice message: heard again with the tags once, stored with the file; a voice message or a webm not', async () => {
  const h = setup();
  memo(h);
  assert.equal(h.retake.wantsFile(MEMO), true);
  const job = h.retake.file(MEMO, h.chat.id);
  assert.equal(h.retake.file(MEMO, h.chat.id), job, 'one hearing per recording');
  await tick();
  assert.equal(h.heard.length, 1);
  assert.equal(h.heard[0].effort, 'low');
  assert.equal(h.heard[0].allowPaid, false);
  assert.match(h.heard[0].prompt, /Ruf den Vermieter an/, 'the fast transcript as a hint');
  assert.match(h.heard[0].prompt, /Transcribe this recording\.$/);
  assert.match(h.heard[0].prompt, /Tom/, 'the people of its chat');
  await h.settle();
  assert.equal(await job, true);
  assert.match(storedHearing(h.db, MEMO) ?? '', /^⟦@Stan⟧Bitte buche den ⟦\?Zug\|70%\|Flug 20%\|undeutlich⟧/, 'the tagged text is the stored one');
  assert.match(storedMarked(h.db, MEMO) ?? '', /⟦\?Zug\|70%\|Flug 20%\|undeutlich⟧/);
  assert.equal(h.retake.wantsFile(MEMO), false, 'never twice');
  assert.equal(await h.retake.file(MEMO), false);
  assert.equal(h.heard.length, 1);

  const voice = setup();
  voice.voice();
  assert.equal(voice.retake.wantsFile(FILE), false, 'a voice message is heard again by its own path');
  await voice.settle();
  const off = setup({ voice: { retake: 'off' } });
  memo(off);
  assert.equal(off.retake.wantsFile(MEMO), false, 'off: never');
  const webm = setup();
  memo(webm);
  (webm.services.files as { get: unknown }).get = (id: string) => ({ id, name: 'call.webm', mime: 'audio/webm', size: 64_000, createdAt: 1 });
  assert.equal(webm.retake.wantsFile(MEMO), false, 'a format the listener does not take keeps its transcript');
});

test('AttachmentTexts.prepare: a turn on a model that cannot hear waits for the tagged transcript; one that hears starts none', async () => {
  const h = setup();
  memo(h);
  const texts = new AttachmentTexts(() => h.services);
  await texts.prepare(MEMO_FILE, { conversationId: h.chat.id, model: HEARS });
  await texts.prepare(MEMO_FILE, { conversationId: h.chat.id });
  assert.equal(h.heard.length, 0, 'a model that hears gets the sound itself; an unknown reader waits for nothing');
  assert.equal(texts.text(MEMO_FILE[0]).text, 'Ruf den Vermieter an');
  let ready = false;
  const prepared = texts.prepare(MEMO_FILE, { conversationId: h.chat.id, model: DEAF }).then(() => { ready = true; });
  await tick();
  assert.equal(h.heard.length, 1);
  assert.equal(ready, false, 'the turn waits for it');
  await h.settle();
  await prepared;
  const text = texts.text(MEMO_FILE[0]).text ?? '';
  assert.match(text, /⟦\?Zug\|70%\|Flug 20%\|undeutlich⟧/, 'the agent reads the unsure places');
  assert.match(text, /⟦@Anna⟧/, 'and who spoke');
});

test('a hearing that takes too long: delivered after the wait with the fast text', async () => {
  const h = setup({ waitMs: 20 });
  const message = h.voice();
  assert.deepEqual(h.woken(), []);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(h.woken(), ['ag_tom']);
  assert.equal(h.row(message.id).body, FAST);
  await h.settle();
  h.db.run('DELETE FROM wakes');
  assert.equal(h.row(message.id).body, 'Bitte buche den Zug für Montag. Und ein Hotel.', 'the tagged text still lands');
  assert.deepEqual(h.woken(), [], 'and wakes nobody a second time');
});
