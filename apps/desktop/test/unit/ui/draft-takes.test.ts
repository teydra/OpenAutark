// 2.1.114 – the takes of a draft (src/ui/chat/composer/draft-takes.ts, take-targets.ts, send.ts): the plain words stand at
// once and the hearing model's better ones take exactly their place, with the caret, the selection, the typed words and a
// running take's target where they were; words the person changed stay; a word being composed is finished first; each take's
// recording goes out with the line at its place, comes back with a refused line, and stays here between people.
// Owns: these assertions. Never: a real runtime (rpc.call is a fake) or a browser's field (a stand-in with its few members).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { TextMarks } from '../../../src/shared/voice/marks.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

type Params = Record<string, unknown>;
const sent: Params[] = [];
const asked: Params[] = [];
let uploads = 0;
let best: (params: Params) => Promise<unknown> = async () => ({});
let answer: (params: Params) => Promise<unknown> = async (params) => ({ ...stored(String(params.conversationId), String(params.clientId), String(params.body)) });
(rpc as unknown as { call: unknown }).call = async (method: string, params: Params) => {
  if (method === 'files.uploadChunk') {
    assert.equal(params.chatRef, refOf(String(params.conversationId)));
    const file = { id: String(++uploads).padStart(64, 'f'), name: params.name, mime: 'audio/wav', size: 3 };
    return { received: 3, file };
  }
  if (method === 'files.upload') throw new Error('Expected a chat-bound upload');
  if (method === 'voice.best') { asked.push(params); return best(params); }
  if (method !== 'messages.send') return { ok: true };
  assert.equal(params.chatRef, refOf(String(params.conversationId)));
  sent.push(params);
  return answer(params);
};
(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { on: unknown }).on = () => () => undefined;
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { insertMarked } = await import('../../../src/ui/chat/composer/draft-marks.ts');
const { betterWords, keepSound } = await import('../../../src/ui/chat/composer/draft-takes.ts');
const { markDictated } = await import('../../../src/ui/chat/composer/draft-speech.ts');
const { holdField, placeOf, targets } = await import('../../../src/ui/chat/composer/take-targets.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');
const { heldKey, takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');
negotiated.value = session.value = { kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods: [] };
rpc.status.value = 'open'; // the PC is there

const refOf = (id: string) => `ref/${id}`;
conversations.value = [
  'ch_best', 'ch_edit', 'ch_none', 'ch_fail', 'ch_ime', 'ch_gboard', 'ch_typing',
  'ch_two', 'ch_mix', 'ch_alone', 'ch_back', 'ch_held', 'ch_shared',
].map((id) => ({ id, chatRef: refOf(id), members: [{ memberId: 'ag_eva', kind: 'agent' }] })) as never;

/** The PC's answer to a sent line: each person, a member too, reads their own line as 'human'. */
function stored(conversationId: string, id: string, body: string): Message {
  return { id, conversationId, seq: 1, authorId: 'human', authorKind: 'human', kind: 'text', body, attachments: [], mentions: [], priority: 'normal', state: 'final', silent: false, meta: { chatRef: refOf(conversationId) }, createdAt: 1 };
}
const text = (chat: string) => draftFor(chat).peek().text;
const spans = (chat: string) => (draftFor(chat).peek().marks?.dictated ?? []).map((span) => [text(chat).slice(span.start, span.end), !!span.file]);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settled = async () => { for (let i = 0; i < 6; i++) await tick(); };

/** A stopped take's words in the draft with their recording, as voice.ts puts them there (at the end, or at `at`). */
function take(chat: string, words: string, at?: number): string {
  const name = keepSound(chat, { blob: new Blob([words], { type: 'audio/wav' }), name: 'Dictation.wav' });
  const draft = draftFor(chat).peek();
  const next = insertMarked(draft.text, draft.marks, at === undefined ? null : { start: at, end: at, focused: true }, words, name);
  updateDraft(chat, { text: next.text, marks: next.marks });
  markDictated(chat);
  return name;
}
const type = (chat: string, more: string) => updateDraft(chat, { text: text(chat) + more });
const send = (chat: string) => sendDraft({ conversationId: chat, body: text(chat), level: 'normal', mentions: () => [] });

/** The few members of a textarea the swap uses; setting `value` puts its caret at the end, as a browser does. */
class Field extends EventTarget {
  selectionStart = 0; selectionEnd = 0; selectionDirection = 'none'; scrollTop = 0;
  #value = '';
  get value(): string { return this.#value; }
  set value(next: string) { this.#value = next; this.selectionStart = this.selectionEnd = next.length; this.scrollTop = 0; }
  setSelectionRange(start: number, end: number): void { this.selectionStart = start; this.selectionEnd = end; }
}
function field(chat: string): { area: Field; leave: () => void } {
  const area = new Field();
  area.value = text(chat);
  return { area, leave: holdField(chat, area as unknown as HTMLTextAreaElement) };
}

test('the better words take the place of the first ones; typed words, caret, selection and scroll stay', async () => {
  let give!: (value: unknown) => void;
  best = () => new Promise((resolve) => { give = resolve; });
  updateDraft('ch_best', { text: 'For Mara:' });
  const name = take('ch_best', 'the Kodex app is done');
  const hearing = betterWords('ch_best', name);
  type('ch_best', ' – and please call me');
  await settled();
  assert.equal(text('ch_best'), 'For Mara: the Kodex app is done – and please call me', 'the first words stand at once');
  assert.deepEqual({ ...asked.at(-1), from: undefined }, { fileId: asked.at(-1)!.fileId, text: 'the Kodex app is done', typed: 'For Mara: … – and please call me', from: undefined });
  assert.equal((asked.at(-1)!.from as { way?: string }).way, 'field');
  const { area, leave } = field('ch_best');
  const behind = area.value.indexOf('call');
  area.setSelectionRange(behind, behind + 4);
  area.scrollTop = 40;
  give({ text: 'the Codex app is almost done', marks: { dictated: [{ start: 0, end: 28, notes: ['"Codex" 70 %'] }] } });
  await hearing;
  assert.equal(text('ch_best'), 'For Mara: the Codex app is almost done – and please call me');
  assert.equal(area.value, text('ch_best'), 'the field shows them before the next render');
  assert.equal(area.value.slice(area.selectionStart, area.selectionEnd), 'call');
  assert.equal(area.scrollTop, 40);
  const marks = draftFor('ch_best').peek().marks!;
  assert.deepEqual(marks.dictated!.flatMap((span) => span.notes ?? []), ['"Codex" 70 %'], 'the notes stand beside the draft, not in it');
  assert.deepEqual(spans('ch_best'), [['the Codex app is almost done', true]]);
  leave();
});

test('words the person changed stay as they are, and their recording no longer speaks for them', async () => {
  best = async () => ({ text: 'Never shown' });
  const name = take('ch_edit', 'send it to Theidra today');
  updateDraft('ch_edit', { text: 'Send it to Teydra today' });
  await betterWords('ch_edit', name);
  assert.equal(text('ch_edit'), 'Send it to Teydra today');
  assert.ok(spans('ch_edit').every(([, file]) => !file));
  const before = asked.length;
  await send('ch_edit');
  assert.equal(asked.length, before);
  assert.equal(sent.at(-1)!.attachments, undefined, 'the corrected words go alone');
  assert.ok(!JSON.stringify(sent.at(-1)!.marks).includes('file'));
});

test('no answer, a refusal or no better text: the first words stay, nothing is said', async () => {
  for (const [chat, reply] of [['ch_none', async () => ({})], ['ch_fail', async () => { throw new RpcError({ code: 'internal', message: 'no' }); }]] as const) {
    best = reply;
    await betterWords(chat, take(chat, 'as it was'));
    assert.deepEqual(spans(chat), [['As it was', true]]);
  }
});

test('a word being composed in the field is finished before the better words come', async () => {
  best = async () => ({ text: 'Better words' });
  const name = take('ch_ime', 'first words');
  const { area, leave } = field('ch_ime');
  area.dispatchEvent(new Event('compositionstart'));
  await betterWords('ch_ime', name);
  assert.equal(text('ch_ime'), 'First words');
  type('ch_ime', ' über');
  area.value = text('ch_ime');
  area.dispatchEvent(new Event('compositionend'));
  await settled();
  assert.equal(text('ch_ime'), 'Better words über');
  assert.equal(area.selectionStart, 'Better words über'.length);
  leave();
});

test('Android: the word its keyboard keeps open at the caret holds the better words back only while it is being typed', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' }, configurable: true });
  try {
    best = async () => ({ text: 'Better words' });
    const name = take('ch_gboard', 'first words');
    const { area, leave } = field('ch_gboard');
    area.dispatchEvent(new Event('compositionstart')); // the keyboard marks the word the caret stands in; nothing was typed
    await betterWords('ch_gboard', name);
    assert.equal(text('ch_gboard'), 'Better words');
    leave();

    const second = take('ch_typing', 'first words');
    const typing = field('ch_typing');
    typing.area.dispatchEvent(new Event('compositionstart'));
    type('ch_typing', ' da');
    typing.area.value = text('ch_typing');
    typing.area.dispatchEvent(new Event('input'));
    await betterWords('ch_typing', second);
    assert.equal(text('ch_typing'), 'First words da', 'the word is just being typed');
    await new Promise((resolve) => setTimeout(resolve, 1_700));
    assert.equal(text('ch_typing'), 'Better words da', 'it rests, though the keyboard never ended it');
    typing.leave();
  } finally { if (before) Object.defineProperty(globalThis, 'navigator', before); }
});

test('a take recorded meanwhile keeps its place when an earlier one gets its better words', async () => {
  let give!: (value: unknown) => void;
  best = () => new Promise((resolve) => { give = resolve; });
  const name = take('ch_two', 'one');
  type('ch_two', ' [here] end');
  const hearing = betterWords('ch_two', name);
  await settled();
  const caret = text('ch_two').indexOf('[here]') + 6;
  const own = { before: text('ch_two'), at: { start: caret, end: caret, focused: true } };
  targets.set('ch_two', own);
  give({ text: 'One hundred and one' });
  await hearing;
  assert.equal(targets.get('ch_two'), own, 'still that take\'s own entry');
  const place = placeOf('ch_two', text('ch_two'))!;
  assert.equal(text('ch_two').slice(0, place.start), 'One hundred and one [here]');
  targets.delete('ch_two');
});

test('dictated, typed, dictated again: both recordings go out, each named by its own words; a heard one is not uploaded twice', async () => {
  best = async () => ({});
  await betterWords('ch_mix', take('ch_mix', 'one spoken'));
  type('ch_mix', ' typed between');
  take('ch_mix', 'two spoken');
  const before = uploads;
  assert.equal(await send('ch_mix'), true);
  assert.equal(uploads, before + 1);
  const line = sent.at(-1)!;
  assert.equal(line.body, 'One spoken typed between two spoken');
  const files = line.attachments as Array<{ fileId: string }>;
  const dictated = (line.marks as TextMarks).dictated!;
  assert.deepEqual(dictated.map((span) => [String(line.body).slice(span.start, span.end), span.file]), [['One spoken', files[0]!.fileId], ['two spoken', files[1]!.fileId]]);
  assert.ok(files.every((file) => /^f+\d+$/.test(file.fileId)), 'both by the name the PC gave them');
  const speech = line.speech as { recording?: string; from?: { way?: string } };
  assert.deepEqual([speech.recording, speech.from?.way], [undefined, 'field']);
});

test('a take alone in the draft is a dictated text with its recording, not a voice message; the line on its way names it', async () => {
  let release!: (value: unknown) => void;
  const usual = answer;
  answer = () => new Promise((resolve) => { release = resolve; });
  messagesFor('ch_alone').value = [];
  take('ch_alone', 'all of it');
  const going = send('ch_alone');
  const row = messagesFor('ch_alone').peek()[0]!;
  assert.equal(row.meta.dictation, undefined);
  assert.deepEqual(row.meta.marks?.dictated?.map((span) => span.file), row.attachments.map((file) => file.fileId));
  await settled();
  const line = sent.at(-1)!;
  assert.deepEqual((line.marks as TextMarks).dictated, [{ start: 0, end: 9, file: (line.attachments as Array<{ fileId: string }>)[0]!.fileId }]);
  release(stored('ch_alone', String(line.clientId), 'All of it'));
  assert.equal(await going, true);
  answer = usual;
});

test('a refused line comes back with its takes: no chip in the field, and the next Send carries the recording again', async () => {
  const usual = answer;
  answer = async () => { throw new RpcError({ code: 'bad_request', message: 'Too long' }); };
  type('ch_back', 'typed:');
  best = async () => ({});
  const before = uploads;
  await betterWords('ch_back', take('ch_back', 'the spoken part'));
  assert.equal(uploads, before + 1, 'already uploaded before Send');
  assert.equal(await send('ch_back'), false);
  assert.equal(text('ch_back'), 'typed: the spoken part');
  assert.deepEqual(draftFor('ch_back').peek().attachments, []);
  assert.deepEqual(spans('ch_back'), [['the spoken part', true]]);
  answer = usual;
  assert.equal(await send('ch_back'), true);
  assert.equal(uploads, before + 1, 'the uploaded recording stays with the words');
  const line = sent.at(-1)!;
  assert.equal((line.attachments as unknown[]).length, 1);
  assert.equal((line.marks as TextMarks).dictated![0]!.file, (line.attachments as Array<{ fileId: string }>)[0]!.fileId);
});

test('a refused line whose sound was still local returns one playable chip; the next Send uploads it once', async (t) => {
  const usual = answer;
  t.after(() => { answer = usual; });
  answer = async () => { throw new RpcError({ code: 'bad_request', message: 'Too long' }); };
  const chat = 'ch_held';
  type(chat, 'typed:');
  const id = take(chat, 'the spoken part');
  assert.equal(await send(chat), false);
  assert.equal(text(chat), 'typed: the spoken part');
  assert.deepEqual(spans(chat), [['the spoken part', false]], 'the sound belongs to the chip alone');
  assert.deepEqual(draftFor(chat).peek().attachments.map((file) => file.fileId), [id]);
  const key = heldKey(id);
  assert.ok(key);
  const url = await takeStore.url(key, refOf(chat));
  assert.ok(url);
  assert.equal(await (await fetch(url)).text(), 'the spoken part');
  answer = usual;
  const before = uploads;
  assert.equal(await send(chat), true);
  assert.equal(uploads, before + 1);
  const line = sent.at(-1)!;
  assert.equal((line.attachments as unknown[]).length, 1);
  assert.equal((line.marks as TextMarks).dictated![0]!.file, undefined);
});

test('two people with a draft in the same chat: a new take of one leaves the recording of the other alone', async (t) => {
  const before = session.peek();
  t.after(() => { negotiated.value = session.value = before; });
  const arrive = (id: string) => { negotiated.value = session.value = { kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id } } as unknown as NonNullable<typeof session.value>; };
  arrive('per_a');
  take('ch_shared', 'said by one');
  arrive('per_b');
  take('ch_shared', 'said by the other');
  assert.deepEqual(spans('ch_shared'), [['Said by the other', true]]);
  arrive('per_a');
  assert.deepEqual(spans('ch_shared'), [['Said by one', true]]);
  assert.equal(await send('ch_shared'), true);
  const line = sent.at(-1)!;
  assert.equal(line.body, 'Said by one');
  assert.equal((line.attachments as unknown[] | undefined)?.length, 1, 'their sound goes along');
});

test('where another person reads, a dictated text is a text: its recording stays on this device, also beside an agent', async () => {
  const [me, ben, eva] = [{ memberId: 'human', kind: 'human' }, { memberId: 'per_1', kind: 'human' }, { memberId: 'ag_eva', kind: 'agent' }];
  conversations.value = [{ id: 'ch_people', members: [me, ben] }, { id: 'ch_mixed', members: [me, ben, eva] }, { id: 'ch_left', members: [me, { ...ben, leftAt: 5 }, eva] }]
    .map((chat) => ({ ...chat, chatRef: refOf(chat.id) })) as never;
  for (const [id, files] of [['ch_people', 0], ['ch_mixed', 0], ['ch_left', 1]] as const) {
    type(id, 'Hello,');
    take(id, 'see you at eight');
    assert.equal(await send(id), true);
    assert.equal((sent.at(-1)!.attachments as unknown[] | undefined)?.length ?? 0, files, id);
    const [span] = (sent.at(-1)!.marks as TextMarks).dictated!;
    assert.deepEqual([span.start, span.end, !!span.file], [7, 23, files > 0], id);
  }
});
