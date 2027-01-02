// Feedback FCMWNZ0H / FCMWNSOZ (20.11.2026, phone and PC, three times): Send while a take records – with an empty field
// too – stops it, waits for its words and sends them; Send while a stopped take is still transcribed waits for it; a take
// cancelled by the + turned × (voice.ts takeCancel) sends nothing. The composer's Send cell is live during both, and the
// model chip loses its stuck hover box on touch. 18.12.2026: such a take alone in the draft goes out as a voice message;
// owner 20.12.2026: to agents too (19.12.2026 they got the words only).
// Owns: these assertions only. Never: a real microphone, runtime or rendering (lib/dictation.ts's take is faked).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { dictation, type TakeFile } from '../../../src/ui/lib/dictation.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: () => undefined } }, configurable: true });
(globalThis as { AudioContext?: unknown }).AudioContext ??= class {};
session.value = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;

(rpc as unknown as { call: unknown }).call = async () => ({ ok: true }); // the draft's save: no connection (and no reconnect timer) here

/** The take: start opens nothing, finish answers when the test lets it (`hear`), cancel is counted. */
let answer: (text: string, sound?: TakeFile) => void = () => undefined;
let askedSound: unknown;
let cancels = 0;
const fake = dictation as unknown as Record<string, unknown>;
fake.start = async () => undefined;
fake.finish = (_language: string, options: { sound?: boolean }) => {
  askedSound = options.sound;
  return new Promise<{ text: string; sound?: TakeFile }>((resolve) => { answer = (text, sound) => resolve({ text, ...(options.sound && sound ? { sound } : {}) }); });
};
fake.cancel = () => { cancels += 1; };
let heardAgain: (text: string) => void = () => undefined;
fake.hear = () => new Promise<{ text: string }>((resolve) => { heardAgain = (text) => resolve({ text }); });
const hear = async (text: string, sound?: TakeFile) => { await new Promise((resolve) => setTimeout(resolve, 0)); answer(text, sound); };
const take: TakeFile = { blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' }), name: 'Dictation.wav' };

const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const voice = await import('../../../src/ui/chat/composer/voice.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { takeDraftSpeech } = await import('../../../src/ui/chat/composer/draft-speech.ts');
const { takeStore } = await import('../../../src/ui/lib/take-store.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');

/** Puts a chat of the caller, an agent and `others` into the list. */
const inChat = (id: string, ...others: Array<{ kind: string; memberId: string; leftAt?: number }>) => {
  const members = [{ kind: 'human', memberId: 'human' }, { kind: 'agent', memberId: 'ag_mara' }, ...others];
  conversations.value = [...conversations.peek(), { id, chatRef: 'ref:' + id, title: id, members } as unknown as ConversationSummary];
  return id;
};
const tom = { kind: 'human', memberId: 'per_tom' };

test('Send while recording with an empty field: the take stops, its words are in the draft, then it may go out', async () => {
  const chat = inChat('ch_rec_empty');
  await voice.startDictation(chat);
  assert.equal(voice.dictating.peek(), chat);
  assert.equal(voice.takeCancel(chat)?.label, 'Cancel dictation', 'the + is an × while it records');
  const settled = voice.settleTake(chat); // Composer.tsx send(): settleTake first, then the draft goes out
  assert.equal(voice.dictating.peek(), null, 'the microphone stopped at the tap');
  assert.equal(voice.takeCancel(chat)?.label, 'Cancel transcription', 'the + is an × while it is transcribed');
  void hear('Wie geht es dir?');
  assert.equal(await settled, true);
  assert.equal(draftFor(chat).peek().text, 'Wie geht es dir?');
  assert.equal(voice.takeCancel(chat), undefined, 'back to the plus');
});

test('wish 18.12.2026: with another person in the chat, Send on a take alone in the draft makes it a voice message – its recording goes along and is named', async () => {
  const chat = inChat('ch_voice_message', tom);
  await voice.startDictation(chat);
  const settled = voice.settleTake(chat);
  void hear('Bin gleich da', take);
  assert.equal(await settled, true);
  assert.equal(askedSound, true);
  const { text, attachments } = draftFor(chat).peek();
  assert.deepEqual([text, attachments.map((file) => file.name)], ['Bin gleich da', ['Dictation.wav']]);
  assert.equal(takeDraftSpeech(chat, attachments)?.recording, attachments[0]!.fileId, 'the line says which file holds its words');
  for (const piece of await takeStore.list()) await takeStore.drop(piece.key, 'owner', piece.chatRef);
});

test('Send while recording with text in the field: the words join the typed text', async () => {
  const chat = inChat('ch_rec_text');
  updateDraft(chat, { text: 'Kurz:' });
  await voice.startDictation(chat);
  const settled = voice.settleTake(chat);
  void hear('alles gut');
  assert.equal(await settled, true);
  assert.match(draftFor(chat).peek().text, /^Kurz:\s*alles gut$/);
});

test('Send after the mic stopped the take: it waits for the words still being transcribed and sends them', async () => {
  const chat = inChat('ch_transcribing');
  await voice.startDictation(chat);
  const byMic = voice.dictateIntoDraft(); // the mic's Stop
  assert.ok(voice.transcribing.peek().has(chat));
  const settled = voice.settleTake(chat); // then Send, before the words are back
  void hear('Hallo');
  assert.equal(await settled, true);
  assert.equal(await byMic, true);
  assert.equal(draftFor(chat).peek().text, 'Hallo', 'the words once, not twice');
});

test('the × while transcribing: Send sends nothing and the late words go nowhere', async () => {
  const chat = inChat('ch_cancel');
  await voice.startDictation(chat);
  const settled = voice.settleTake(chat);
  voice.takeCancel(chat)?.run();
  assert.equal(voice.transcribing.peek().has(chat), false, 'the spinner goes at once');
  await hear('verworfen'); // answered before the next test's take asks
  assert.equal(await settled, false, 'nothing goes out');
  assert.equal(draftFor(chat).peek().text, '');
});

const nothingHeard = () => toasts.peek().filter((toast) => toast.title === 'Nothing heard').length;

test('a take that ends without words says "Nothing heard" once and leaves the draft as it was', async () => {
  const chat = inChat('ch_silent');
  updateDraft(chat, { text: 'Typed' });
  toasts.value = [];
  await voice.startDictation(chat);
  const done = voice.dictateIntoDraft();
  void hear('');
  assert.equal(await done, true);
  assert.equal(nothingHeard(), 1);
  assert.equal(toasts.peek()[0].tone, undefined, 'a calm notice, not an error');
  assert.equal(toasts.peek()[0].action, undefined, 'nothing to click');
  assert.equal(draftFor(chat).peek().text, 'Typed');
});

test('microphone loss stops the composer indicator and finishes into the original draft once', async () => {
  const chat = inChat('ch_lost');
  const start = fake.start;
  let lost: (() => void) | undefined;
  fake.start = async (_ended: unknown, _options: unknown, onLost: () => void) => { lost = onLost; };
  try {
    await voice.startDictation(chat);
    assert.equal(voice.dictating.peek(), chat);
    lost?.();
    assert.equal(voice.dictating.peek(), null);
    assert.ok(voice.transcribing.peek().has(chat));
    const settled = voice.settleTake(chat);
    await hear('Still here');
    assert.equal(await settled, true);
    assert.equal(draftFor(chat).peek().text, 'Still here');
  } finally {
    fake.start = start;
    await voice.cancelDictation();
  }
});
