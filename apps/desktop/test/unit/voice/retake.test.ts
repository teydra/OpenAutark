// Tests for src/runtime/voice/retake.ts (owner 20.12.2026): a person's voice message to an agent whose model cannot hear
// is heard once more, at low effort, by a model that hears on a free account or any plan, $20 plans too (owner 21.12.2026)
// – never on a pay-per-use key, under 'off' never; its delivery waits for the tagged text (chat/delivery.ts);
// the text replaces the fast one as a plain body with speakers and unsure places in meta.marks, unless someone changed
// the words meanwhile. A chat whose agents all hear gets the hearing model's text too (2.1.84 review); an answer that only
// repeats an earlier line of the chat is no hearing of this one. Any other recording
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
import { RETAKE_SYSTEM, retakeAvoid, retakeOf, retakePrompt, sureMarksOff, VoiceRetake } from '../../../src/runtime/voice/retake.ts';
import { agent, harness } from '../chat/harness.ts';
import { FileRepo } from '../../../src/runtime/store/files.ts';
import { storedHearing, storedMarked } from '../../../src/runtime/voice/hear-file.ts';
import { AttachmentTexts } from '../../../src/runtime/context/attachments.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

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

test('retakeAvoid: pay-per-use keys always out, every plan in (a $20 plan too), nothing under off', () => {
  assert.deepEqual(retakeAvoid(models([PLUS, KEY])), ['acc_key'], 'auto: a $20 Codex plan hears again (owner 21.12.2026), the key stays out');
  assert.deepEqual(retakeAvoid(models([acc('acc_go', 'codex', { plan: 'Go' })])), [], 'Codex go too');
  assert.deepEqual(retakeAvoid(models([acc('acc_pro', 'claude', { plan: 'pro' })])), [], 'Claude pro too');
  assert.deepEqual(retakeAvoid(models([PLUS, MAX, KEY])), ['acc_key'], 'auto: small and large plans hear, only the key is kept out');
  assert.deepEqual(retakeAvoid(models([PLUS, KEY], { retake: 'on' })), ['acc_key'], 'an older stored on reads as auto');
  assert.deepEqual(retakeAvoid(models([LOCAL])), [], 'a local model hears for free');
  assert.equal(retakeAvoid(models([LOCAL, MAX], { retake: 'off' })), undefined, 'off: never');
  assert.equal(retakeAvoid(models([PLUS], { retake: 'off' })), undefined, 'off: never, a $20 plan neither');
  assert.equal(retakeAvoid(models([KEY])), undefined, 'a key alone: never billed');
});

test('2.1.84 retakePrompt: the task\'s title and the chat as context, never the plain text as a hint', () => {
  const prompt = retakePrompt({ fast: 'dass wir es nach Verona senden können', lines: ['Tim: Das Paket geht nach Freilassing.'], people: ['Stanislaus Hees', 'Tim'], topic: 'AR-Brille für den Betrieb' });
  assert.match(prompt, /The chat's topic: "AR-Brille für den Betrieb"/);
  assert.match(prompt, /Freilassing/);
  assert.doesNotMatch(prompt, /Verona/);
  assert.match(prompt, /Transcribe this voice message\.$/);
});

test('2.1.84 sureMarksOff: a mark of 95 % or more without another reading becomes plain words; real doubts stay', () => {
  // Astra's answers on the three real takes (21.12.2026)
  assert.equal(sureMarksOff('der Lukas ist ein Mitarbeiter von dem ⟦?Thomas|98%||leise gesprochen⟧, soweit ich weiß'), 'der Lukas ist ein Mitarbeiter von dem Thomas, soweit ich weiß');
  assert.equal(sureMarksOff('von ⟦?Astra|95 %||klingt nach Astra⟧ transkribiert'), 'von Astra transkribiert');
  const doubt = 'nach ⟦?Freilassing|92%|Verlassing 8%|Anfang undeutlich⟧ senden, ⟦?in|55%|im 35%|abgebrochen⟧';
  assert.equal(sureMarksOff(doubt), doubt, 'below 95 % or with another reading: kept');
  assert.equal(sureMarksOff('⟦?Verona|98 %|Verena 2 %|deutlich⟧'), '⟦?Verona|98 %|Verena 2 %|deutlich⟧', 'another reading: kept');
  // review n1: a mark with its two first fields only
  assert.equal(sureMarksOff('von dem ⟦?Thomas|98%⟧, soweit'), 'von dem Thomas, soweit');
  assert.equal(sureMarksOff('von dem ⟦?Thomas|80%⟧, soweit'), 'von dem ⟦?Thomas|80%⟧, soweit', 'unsure: kept');
});

test('2.1.84: a plan kept out only for a missing quota reading is read first; the delivery waits, then it is heard', async () => {
  const stale = acc('acc_stale', 'codex', { plan: 'plus' }); // no limits read yet: the cost lock calls it unverified
  const h = setup({ accounts: [stale] });
  (h.services.settings.get().routing as { allowPaidFallback?: boolean }).allowPaidFallback = false;
  let reads = 0;
  const now = h.services.clock.now();
  (h.services.accounts as { checkNow?: (id: string) => Promise<void> }).checkNow = async (id) => {
    reads += 1;
    assert.equal(id, 'acc_stale');
    stale.limits = { readAt: now, windows: [{ name: '5h', windowMinutes: 300, usedPercent: 10, resetsAt: now + 3_600_000 }] } as never;
  };
  const message = h.voice();
  assert.deepEqual(h.woken(), [], 'held while the quota is read');
  await tick();
  await h.settle();
  assert.equal(reads, 1);
  assert.equal(h.heard.length, 1, 'heard once the plan may hear');
  assert.equal(h.row(message.id).body, 'Bitte buche den Zug für Montag. Und ein Hotel.');
  assert.deepEqual(h.woken(), ['ag_tom']);

  const still = acc('acc_still', 'codex', { plan: 'plus' });
  const g = setup({ accounts: [still] });
  (g.services.settings.get().routing as { allowPaidFallback?: boolean }).allowPaidFallback = false;
  (g.services.accounts as { checkNow?: (id: string) => Promise<void> }).checkNow = async () => undefined; // the reading did not come
  const sent = g.voice();
  await tick();
  await g.settle();
  assert.equal(g.heard.length, 0);
  assert.deepEqual(g.woken(), ['ag_tom'], 'delivered with the plain text');
  assert.match(String(g.untaken()[0]?.reason), /quota was read again first/);
  assert.equal(g.untaken()[0]?.messageId, sent.id);
  assert.doesNotMatch(String(g.untaken()[0]?.reason), /pay-per-use/, 'review n3: a plan whose quota was not read is no pay-per-use key');

  const unreadable = setup({ accounts: [acc('acc_old', 'codex', { plan: 'plus' })] }); // no way to read its quota now
  (unreadable.services.settings.get().routing as { allowPaidFallback?: boolean }).allowPaidFallback = false;
  const late = unreadable.voice();
  await tick();
  assert.deepEqual(unreadable.untaken(), [{ messageId: late.id, reason: 'a plan that hears is kept out until its quota is read (no fresh reading yet)' }]);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function setup(options: { accounts?: Account[]; voice?: Record<string, unknown>; pin?: string; answer?: string | Error; waitMs?: number } = {}) {
  const h = harness();
  h.org.add(agent('ag_tom', 'Tom', options.pin ? { modelPolicy: { pin: options.pin } as never } : {}));
  const services = h.services as RuntimeServices & Record<string, unknown>;
  Object.assign(services, models(options.accounts ?? [LOCAL], options.voice));
  const infos: Array<{ message: string; data?: Record<string, unknown> }> = [];
  services.log = { ...services.log, info: (message: string, data?: Record<string, unknown>) => { infos.push({ message, data }); } } as RuntimeServices['log'];
  /** 2.1.84: the one info line of a voice message whose text is not the hearing model's – its reason. */
  const untaken = () => infos.filter((one) => one.message === 'voice message text not from the hearing model').map((one) => one.data);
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
  return { ...h, chat, voice, settle, woken, row, heard, retake, untaken, setAnswer: (next: string) => { answer = next; } };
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
  assert.doesNotMatch(ask.prompt, /Bitte buche den Zug/, '2.1.84: the fast transcript is no hint (it pulled the model toward its mistakes, "Verona")');
  assert.equal(ask.best, true, '2.1.84: the strongest model that hears first, not the cheapest');
  assert.match(ask.system, /Names of people, places, companies and products/, 'unsure names and places always marked');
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

test('review of PR 917, n5: the heard text addresses whom its words name, else the agent it replies to – a name only the plain text had goes', async () => {
  const h = setup();
  h.org.add(agent('ag_lea', 'Lea'));
  const group = h.chats.create({ agentIds: ['ag_tom', 'ag_lea'], createdBy: HUMAN_ID });
  const asked = h.chats.send({ conversationId: group.id, authorId: 'ag_tom', body: 'Welcher Tag?' });
  const reply = (body: string) => {
    h.db.run('DELETE FROM wakes'); // each line's own delivery
    return h.chats.send({ conversationId: group.id, authorId: HUMAN_ID, body, replyTo: asked.id, attachments: VOICE, speech: { source: 'endpoint', recording: FILE } } as never);
  };

  h.setAnswer('Bitte buche den Zug für Montag.');
  const dropped = reply('@Lea bitte buche den Zug für Montag');
  assert.deepEqual(dropped.mentions, ['ag_lea'], 'the plain text names Lea');
  await h.settle();
  assert.equal(h.row(dropped.id).body, 'Bitte buche den Zug für Montag.');
  assert.deepEqual(h.row(dropped.id).mentions, ['ag_tom'], 'Lea is no longer named: the reply target again');
  assert.deepEqual(h.woken(), ['ag_tom'], 'delivered by the heard words');

  h.setAnswer('@Lea, schick mir bitte die Rechnung.');
  const added = reply('schick mir bitte die Rechnung');
  assert.deepEqual(added.mentions, ['ag_tom'], 'the plain text names nobody: the agent it replies to');
  await h.settle();
  assert.deepEqual(h.row(added.id).mentions, ['ag_lea'], 'the heard words name Lea');
  assert.deepEqual(h.woken(), ['ag_lea']);

  h.setAnswer('Und ein Hotel.');
  const kept = reply('und ein Hotel');
  await h.settle();
  assert.equal(h.row(kept.id).body, 'Und ein Hotel.');
  assert.deepEqual(h.row(kept.id).mentions, ['ag_tom'], 'no name before or after: the reply target stays');
});

test('off, key-only setups and a take over 10 MB get no second hearing – one info line says why', async () => {
  const reasons: Record<string, string> = {
    '{"voice":{"retake":"off"}}': 'hearing again is off (Settings › Voice)',
    '{"accounts":[KEY]}': 'only a pay-per-use key hears, and hearing again never bills one',
    '{"large":true}': 'the recording is larger than 10 MB (about 5 min 27 s of dictation), more than the hearing model takes – the plain text stays',
  };
  const cases: Array<[string, Parameters<typeof setup>[0]]> = [['{"voice":{"retake":"off"}}', { voice: { retake: 'off' } }], ['{"accounts":[KEY]}', { accounts: [KEY] }], ['{"large":true}', {}]];
  for (const [name, options] of cases) {
    const h = setup(options);
    if (name.includes('large')) { // review finding 4: the known limit, said plainly
      const get = h.services.files.get;
      (h.services.files as { get: unknown }).get = (id: string) => ({ ...get(id), size: 10 * 1024 * 1024 + 1 });
    }
    const message = h.voice();
    await tick();
    assert.deepEqual(h.woken(), ['ag_tom'], `delivered at once: ${name}`);
    assert.equal(h.heard.length, 0, name);
    assert.deepEqual(h.untaken(), [{ messageId: message.id, reason: reasons[name] }], `2.1.84: one info line with the reason: ${name}`);
  }
  const deaf = setup({ pin: 'codex:deaf' });
  deaf.voice();
  await tick();
  assert.equal(deaf.heard.length, 1, 'a pinned model that cannot hear: heard again');
});

test('2.1.84 review: in a chat where every agent hears, the body becomes the hearing model\'s plain text with its marks', async () => {
  const h = setup({ pin: 'ollama:hears' });
  const message = h.voice();
  assert.deepEqual(h.woken(), [], 'held while it is heard again, as for a deaf agent');
  await tick();
  assert.equal(h.heard.length, 1, 'heard again although the agent hears');
  await h.settle();
  const stored = h.row(message.id);
  assert.equal(stored.body, 'Bitte buche den Zug für Montag. Und ein Hotel.');
  const marks = stored.meta?.marks as { speakers?: Array<{ name: string }>; uncertain?: Array<{ start: number; end: number; pct: number }> };
  assert.deepEqual(marks.speakers?.map((one) => one.name), ['Stan', 'Anna']);
  assert.equal(stored.body.slice(marks.uncertain![0].start, marks.uncertain![0].end), 'Zug');
  assert.deepEqual(stored.meta?.dictation, { fileId: FILE, retake: true });
  assert.deepEqual(h.woken(), ['ag_tom']);
  assert.deepEqual(h.untaken(), []);
});

test('2.1.84 review: an answer that repeats an earlier voice message of the chat keeps the plain text, as the line and as the file\'s words', async () => {
  const h = setup();
  const first = h.voice();
  await h.settle();
  assert.equal(h.row(first.id).body, 'Bitte buche den Zug für Montag. Und ein Hotel.', 'the first is heard again');
  const SECOND = 's'.repeat(64);
  new FileRepo(h.db).insert({ id: SECOND, name: 'voice.wav', mime: 'audio/wav', size: 64_000, createdAt: 1 });
  const plain = 'Schick mir bitte die Rechnung bis Freitag';
  const second = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: plain, attachments: [{ ...VOICE[0], fileId: SECOND }], speech: { source: 'endpoint', recording: SECOND } } as never);
  await h.settle(); // the listener answers the first message's words once more: it got no sound and wrote its context
  assert.equal(h.heard.length, 2);
  assert.equal(h.row(second.id).body, plain, 'the plain text stays');
  assert.equal((h.row(second.id).meta?.dictation as { retake?: boolean }).retake, undefined);
  assert.equal(storedHearing(h.db, SECOND), undefined, 'review n2: nor is the echo stored as the recording\'s words');
  assert.deepEqual(h.untaken(), [{ messageId: second.id, reason: 'the hearing model wrote an earlier line of the chat, not this recording (the plain text stays)' }]);
  assert.doesNotMatch(JSON.stringify(h.untaken()), /Rechnung|Hotel/, 'no words of the recording in the log');
  // the same words as the plain service heard: a person may say a thing twice
  h.setAnswer('Bitte buche den Zug für Montag. Und ein Hotel. Danke dir.');
  const again = h.voice('Bitte buche den Zug für Montag und ein Hotel, danke');
  await h.settle();
  assert.equal(h.row(again.id).body, 'Bitte buche den Zug für Montag. Und ein Hotel. Danke dir.');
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
  assert.deepEqual(h.untaken(), [{ messageId: message.id, reason: 'the words were changed meanwhile (kept as they are)' }]);

  const failed = setup({ answer: new WorkforceError('forbidden', 'PERMISSION_DENIED (code 403): no valid license', { details: { modelId: 'antigravity:gemini-helium', accountId: 'acc_xqyhdbnn' } }) });
  const sent = failed.voice();
  assert.deepEqual(failed.woken(), []);
  await failed.settle();
  assert.equal(failed.row(sent.id).body, FAST);
  assert.deepEqual(failed.woken(), ['ag_tom'], 'delivered with the fast transcript');
  const line = failed.untaken();
  assert.equal(line.length, 1, '2.1.84: the failure is one info line, no longer debug only (company-8)');
  assert.deepEqual({ ...line[0], fileId: undefined }, {
    messageId: sent.id, reason: 'the hearing failed', fileId: undefined, code: 'forbidden', error: 'PERMISSION_DENIED (code 403): no valid license',
    modelId: 'antigravity:gemini-helium', accountId: 'acc_xqyhdbnn',
  });
  assert.doesNotMatch(JSON.stringify(line), /Bitte buche/, 'never words of the recording');
});

test('2.1.84: a hearing again that answers about the file keeps the fast text – as a message body and as a file\'s stored text', async () => {
  const refusal = 'Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch.';
  const h = setup({ answer: refusal });
  const message = h.voice();
  await h.settle();
  assert.equal(h.row(message.id).body, FAST, 'the fast transcript stays, the refusal never becomes the words');
  assert.equal((h.row(message.id).meta?.dictation as { retake?: boolean }).retake, undefined);
  assert.deepEqual(h.woken(), ['ag_tom'], 'delivered with the fast transcript');
  const file = setup({ answer: refusal });
  memo(file);
  const job = file.retake.file(MEMO, file.chat.id);
  await file.settle();
  assert.equal(await job, false);
  assert.equal(storedHearing(file.db, MEMO), 'Ruf den Vermieter an', 'the stored text stays');
  const doubt = setup({ answer: 'Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal.' });
  const other = doubt.voice();
  await doubt.settle();
  assert.equal(doubt.row(other.id).body, FAST, 'a sentence a person may say, but not what the fast way heard: the fast text stays');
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
  assert.doesNotMatch(h.heard[0].prompt, /Ruf den Vermieter an/, '2.1.84: the plain text is no hint');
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
