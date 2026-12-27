// 16.1.20 (24.12.2026): a recording belongs to whoever made it. Somebody else takes this page over while a take opens its
// microphone, records, uploads or is transcribed: nothing of it reaches them – no words, chip, toast or call in their name –
// and its author finds it again, once. "The author left" and "the person cancelled" are two different ends (take-outcome.ts).
// The real voice.ts, dictation.ts, take-store.ts, draft.ts and files.ts run over a stand-in microphone and rpc. Each test gives
// every answer itself, so the order of events is fixed (no timers, DOM or network; without IndexedDB the pieces are in memory).
// Owns: these assertions. Never: a real microphone or runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { draftFor, seedDrafts, updateDraft, type SavedDrafts } from '../../../src/ui/chat/composer/draft.ts';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { localAuthor } from '../../../src/ui/lib/draft-author.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession, sessionDisconnected } from '../../../src/ui/lib/session.ts';
import { conversations, loaded } from '../../../src/ui/lib/store.ts';
import { HELD_PREFIX, takeStore } from '../../../src/ui/lib/take-store.ts';
import { dismissToast, toasts } from '../../../src/ui/lib/toasts.ts';

const timer = globalThis.setTimeout;
(globalThis as { setTimeout: unknown }).setTimeout = (...args: Parameters<typeof timer>) => (timer(...args) as unknown as { unref(): unknown }).unref();
(globalThis as { AudioContext: unknown }).AudioContext = class {};
(navigator as unknown as { mediaDevices: unknown }).mediaDevices = { getUserMedia() { return undefined; } };

// Held pieces come back by themselves only in a page with a window: voice.ts alone is loaded with one, an empty one.
(globalThis as { window?: unknown }).window = { addEventListener: () => undefined, removeEventListener: () => undefined };
const voice = await import('../../../src/ui/chat/composer/voice.ts');
Reflect.deleteProperty(globalThis, 'window');
loaded.value = true;

// ------------------------------------------------------------------ the stand-ins

/** A call to the PC and who was at this page as it went out (`by`); the test answers it. Saves of the draft are answered here: they come on a timer. */
interface Call { method: string; params: Record<string, unknown>; by: string; answer: (value: unknown) => void; fail: (error: Error) => void }
const calls: Call[] = [];
(rpc as unknown as { call: unknown }).call = (method: string, params: Record<string, unknown>) => (method === 'ui.saveDraft' ? Promise.resolve({ ok: true })
  : new Promise((resolve, reject) => { calls.push({ method, params, by: localAuthor(), answer: resolve, fail: reject }); }));
const of = (method: string): Call[] => calls.filter((call) => call.method === method);

const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
async function until(done: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let turns = 0; turns < 1000; turns += 1) {
    if (await done()) return;
    await turn();
  }
  assert.fail(`never happened: ${what}`);
}
async function nth(method: string, n = 1): Promise<Call> {
  await until(() => of(method).length >= n, `${method}, call ${n}`);
  const call = of(method)[n - 1];
  if (method === 'voice.transcribe') {
    assert.equal('chatId' in call.params, false);
    assert.equal('chatRef' in call.params, false);
  }
  if (method === 'files.uploadChunk') {
    const [chat] = conversations.peek();
    assert.deepEqual([call.params.conversationId, call.params.chatRef, call.params.final], [chat.id, chat.chatRef, true]);
  }
  return call;
}

const mic = { opened: 0, closed: 0, opens: Promise.resolve(), feed: () => undefined as void };
/** This device writes a piece only once this is resolved. */
let disk = Promise.withResolvers<void>();
let due = false;
const page = dictation as unknown as { deps: DictationDeps };
const { direct: _direct, ...real } = page.deps; // the rest stays the page's own: author checks, upload, transcription, storage
page.deps = {
  ...real,
  problem: () => undefined,
  now: () => 0,
  openMicrophone: async (onSamples) => {
    mic.opened += 1;
    await mic.opens;
    mic.feed = () => { due = true; onSamples(new Float32Array(512).fill(0.25), 16_000); };
    return { close: () => { mic.closed += 1; } };
  },
  cutter: () => ({
    push: (pcm) => { if (!due || !pcm.length) return null; due = false; return { pcm: [new Uint8Array(38400).fill(60)], ms: 1200 }; },
    flush: () => null,
  }),
  hold: async (...piece) => { await disk.promise; return takeStore.hold(...piece); },
};

// ------------------------------------------------------------------ who is at this page

const refOf = (id: string) => `ref/${id}`;
const RECORDS = ['files.upload', 'files.uploadChunk'];
const HEARS = [...RECORDS, 'voice.transcribe'];
const member = (id: string, allowedMethods: readonly string[] = HEARS) => ({ kind: 'person', person: { id, name: id, title: '' }, chatRefs: true, secure: true, allowedMethods }) as unknown as SessionInfo;
const owner = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] } as unknown as SessionInfo;
const author = (who: SessionInfo): string => (who.person ? `person:${who.person.id}` : 'owner');

/** `who` is at this page from now on (null: nobody the PC knows); their saved drafts are still on the way. */
async function signIn(who: SessionInfo | null): Promise<void> {
  rpc.status.value = 'open';
  await loadSession(async () => who as SessionInfo);
}

async function arrive(who: SessionInfo, saved: SavedDrafts = {}): Promise<void> {
  await signIn(who);
  seedDrafts({ draftRefs: {}, ...saved });
}

function loseLink(): void {
  rpc.status.value = 'closed';
  sessionDisconnected();
}

let tests = 0;
/** Two people no other test knows, the first of them at this page, and a chat both can open. */
async function twoPeople(rights: readonly string[] = HEARS): Promise<{ a: SessionInfo; b: SessionInfo; chat: string }> {
  const n = ++tests;
  const a = member(`per_a${n}`, rights), b = member(`per_b${n}`);
  disk = Promise.withResolvers<void>();
  disk.resolve();
  const chat = `conv_${n}`;
  conversations.value = [{ id: chat, chatRef: refOf(chat), members: [] }] as never;
  await arrive(a);
  await turn();
  calls.length = 0;
  toasts.value = [];
  Object.assign(mic, { opened: 0, closed: 0, opens: Promise.resolve() });
  return { a, b, chat };
}

const file = (id: string) => ({ received: 38444, file: { id, name: 'Dictation.wav', mime: 'audio/wav', size: 38444 } });
const kept: Attachment = { fileId: 'file_kept', name: 'Dictation.wav', mime: 'audio/wav', size: 38444 };
const field = (chat: string) => { const { text, attachments } = draftFor(chat).peek(); return { text, files: attachments.map((entry) => entry.fileId) }; };
const titles = () => toasts.peek().map((toast) => toast.title);

/** Records one voiced piece of 1.2 s. */
async function record(chat: string): Promise<void> {
  await voice.startDictation(chat);
  mic.feed();
}

/** Whoever is here now sees and hears nothing of a take. */
async function nothingHere(chat: string): Promise<void> {
  await turn();
  assert.deepEqual(field(chat), { text: '', files: [] }, 'nothing in the draft');
  assert.deepEqual(titles(), [], 'nothing said');
  assert.deepEqual(await takeStore.list(), [], 'no recording listed');
  assert.deepEqual(dictation.heardPieces.peek(), [], 'no words');
  assert.deepEqual([voice.dictating.peek(), voice.dictationStarting.peek(), ...voice.transcribing.peek()], [null, null], 'nothing runs');
}

/** `who` is back: the recording is a chip of its draft again, one time, and goes up as theirs once the PC's drafts are in. A member's
 *  drafts are on this device alone (draft-fields.ts draftKnown), so their chip is there without the PC; the owner's waits for the PC's words. */
async function findsItAgain(who: SessionInfo, chat: string, saved: SavedDrafts = {}): Promise<void> {
  const uploads = of('files.uploadChunk').length, heard = of('voice.transcribe').length, { opened } = mic;
  const text = saved.drafts?.[chat] ?? '';
  await signIn(who);
  const held = await takeStore.list();
  assert.deepEqual(held.map((piece) => [piece.owner, piece.chatRef]), [[chat, refOf(chat)]], 'held for its author, one time');
  if (who.person) await until(() => field(chat).files.length > 0, 'a member\'s chip is back without the PC');
  for (let turns = 0; turns < 5; turns += 1) await turn();
  assert.deepEqual(field(chat), { text: '', files: who.person ? [HELD_PREFIX + held[0].key] : [] }, 'the owner has no chip before the drafts of the PC are in');
  assert.equal(of('files.uploadChunk').length, uploads, 'nothing goes up before the drafts of the PC are in');
  seedDrafts({ draftRefs: {}, ...saved });
  await until(() => field(chat).files.length > 0, 'the chip is back');
  assert.deepEqual(field(chat), { text, files: [HELD_PREFIX + held[0].key] });
  const upload = await nth('files.uploadChunk', uploads + 1);
  assert.equal(upload.by, author(who));
  upload.answer(file('again'));
  await until(async () => !(await takeStore.list()).length, 'the bytes are let go');
  assert.deepEqual(field(chat), { text, files: ['again'] }, 'the chip is the uploaded file');
  assert.equal(of('files.uploadChunk').length, uploads + 1, 'uploaded one time');
  assert.equal(of('voice.transcribe').length, heard, 'nothing is heard unasked');
  assert.equal(mic.opened, opened, 'no microphone opens');
}

// ------------------------------------------------------------------ the page changes hands

test('while a stopped take uploads: nothing of it reaches the next person, a waiting Send sends nothing, and its author finds it again', async () => {
  const { a, b, chat } = await twoPeople();
  await record(chat);
  const upload = await nth('files.uploadChunk');
  const stopped = voice.dictateIntoDraft();
  const send = voice.settleTake(chat);
  assert.deepEqual([...voice.transcribing.peek()], [chat]);
  await arrive(b);
  assert.deepEqual([await stopped, await send], [false, false]);
  await nothingHere(chat);
  upload.answer(file('late'));
  await nothingHere(chat);
  assert.deepEqual(calls.map(({ method, by }) => [method, by]), [['files.uploadChunk', author(a)]], 'nothing more goes out, and nothing as the next person');
  await findsItAgain(a, chat);
});

test('while a stopped take is transcribed: its late words reach neither the next person\'s draft nor their own take in the same chat', async () => {
  const { a, b, chat } = await twoPeople();
  await record(chat);
  (await nth('files.uploadChunk')).answer(file('first'));
  const stopped = voice.dictateIntoDraft();
  const words = await nth('voice.transcribe');
  assert.equal(words.by, author(a));
  await arrive(b);
  await voice.startDictation(chat);
  words.answer({ text: 'only for its author' });
  assert.equal(await stopped, false);
  await turn();
  assert.equal(voice.dictating.peek(), chat, 'their own take goes on');
  await voice.cancelDictation(); // deletes theirs alone
  await nothingHere(chat);
  await findsItAgain(a, chat);
});

test('while a take records: the microphone closes at once, also when nobody is known at first, and the recording is held', async () => {
  const { a, b, chat } = await twoPeople();
  await record(chat);
  const upload = await nth('files.uploadChunk');
  await signIn(null);
  assert.equal(mic.closed, 1);
  await nothingHere(chat);
  await arrive(b);
  upload.answer(file('late'));
  await nothingHere(chat);
  assert.equal(of('voice.transcribe').length, 0);
  await findsItAgain(a, chat);
});

test('while the microphone still opens: it closes again, records nobody and says nothing', async () => {
  const { b, chat } = await twoPeople();
  const opens = Promise.withResolvers<void>();
  mic.opens = opens.promise;
  const starting = voice.startDictation(chat);
  assert.equal(voice.dictationStarting.peek(), chat);
  await arrive(b);
  opens.resolve();
  await starting;
  assert.deepEqual([mic.opened, mic.closed], [1, 1]);
  await nothingHere(chat);
  assert.deepEqual(calls, []);
});

test('the author is back before the late answer: still one chip and one recording', async () => {
  const { a, b, chat } = await twoPeople();
  await record(chat);
  const first = await nth('files.uploadChunk');
  const stopped = voice.dictateIntoDraft();
  await arrive(b);
  await findsItAgain(a, chat);
  first.answer(file('late'));
  assert.equal(await stopped, false);
  await turn();
  assert.deepEqual(field(chat), { text: '', files: ['again'] });
  assert.deepEqual(await takeStore.list(), []);
  assert.equal(of('voice.transcribe').length, 0, 'the take that ended is not heard after all');
});

test('the owner\'s recording joins the text their PC had saved for the chat, and does not replace it', async () => {
  const { b, chat } = await twoPeople();
  await arrive(owner);
  await record(chat);
  await arrive(b);
  await nothingHere(chat);
  await findsItAgain(owner, chat, { draftRefs: { [chat]: refOf(chat) }, drafts: { [chat]: 'typed on the PC' } });
});

test('a lost link is no change of person: the take goes on for its author', async () => {
  const { a, chat } = await twoPeople();
  await record(chat);
  (await nth('files.uploadChunk')).answer(file('first'));
  const stopped = voice.dictateIntoDraft();
  const words = await nth('voice.transcribe');
  loseLink();
  assert.deepEqual([...voice.transcribing.peek()], [chat], 'still waited for');
  await arrive({ ...a });
  words.fail(new Error('No speech model answered.'));
  assert.equal(await stopped, false);
  assert.deepEqual(field(chat), { text: '', files: ['first'] });
  assert.deepEqual(titles(), ['Dictation not transcribed']);
});

// ------------------------------------------------------------------ "the author left" is not "the person cancelled"

for (const [what, rights] of [['a take that is heard', HEARS], ['a take that only becomes a recording', RECORDS]] as const) {
  /** Stopped with the link down, while this device still writes the piece: the same moment for both ends. */
  const stoppedOffline = async () => {
    const people = await twoPeople(rights);
    loseLink();
    disk = Promise.withResolvers<void>();
    await record(people.chat);
    const outcome = voice.stopDictation();
    assert.deepEqual([...voice.transcribing.peek()], [people.chat]);
    return { ...people, outcome };
  };

  test(`${what}, its author left: held for them, and nobody else is told`, async () => {
    const { a, b, chat, outcome } = await stoppedOffline();
    await arrive(b);
    disk.resolve();
    assert.deepEqual(await outcome, { failed: true, left: true });
    await nothingHere(chat);
    assert.deepEqual(calls, []);
    await findsItAgain(a, chat);
  });

  test(`${what}, the person cancelled: nothing of it is kept, and a change of person does not bring it back`, async () => {
    const { a, b, chat, outcome } = await stoppedOffline();
    voice.takeCancel(chat)?.run();
    disk.resolve();
    assert.deepEqual(await outcome, { failed: true });
    await nothingHere(chat);
    await arrive(b);
    await nothingHere(chat);
    await arrive(a);
    await nothingHere(chat);
    assert.deepEqual(calls, []);
  });
}

test('a running take the person cancelled does not come back with its author either', async () => {
  const { a, b, chat } = await twoPeople();
  await record(chat);
  const upload = await nth('files.uploadChunk');
  await voice.cancelDictation();
  await arrive(b);
  upload.answer(file('late'));
  await nothingHere(chat);
  await arrive(a);
  await nothingHere(chat);
  assert.equal(calls.length, 1);
});

// ------------------------------------------------------------------ recordings kept earlier

test('the lasting toast of a kept recording goes with its author and comes back with them, also while it is heard again', async () => {
  const { a, b, chat } = await twoPeople();
  const said: string[] = [];
  voice.offerRetry(kept, (text) => { said.push(text); });
  assert.deepEqual(titles(), ['Dictation not transcribed']);
  await arrive(b);
  await nothingHere(chat);
  await arrive(a);
  assert.deepEqual(titles(), ['Dictation not transcribed']);
  const [offer] = toasts.peek();
  dismissToast(offer.id); // as its button does
  offer.action?.run();
  const words = await nth('voice.transcribe');
  await arrive(b);
  words.answer({ text: 'only for its author' });
  await nothingHere(chat);
  await arrive(a);
  assert.deepEqual(titles(), ['Dictation not transcribed'], 'offered again');
  assert.deepEqual(said, [], 'the late words went nowhere');
});

test('a chip that is heard again while its author leaves stays in their draft, and its words reach nobody', async () => {
  const { a, b, chat } = await twoPeople();
  updateDraft(chat, { attachments: [kept] });
  const again = voice.retryTake(chat, kept);
  const words = await nth('voice.transcribe');
  await arrive(b);
  await again;
  words.answer({ text: 'only for its author' });
  await nothingHere(chat);
  await arrive(a);
  await turn();
  assert.deepEqual(field(chat), { text: '', files: [kept.fileId] });
});
