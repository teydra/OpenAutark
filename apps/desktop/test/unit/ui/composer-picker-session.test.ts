// A chooser, the camera app or the clipboard that answers after a reconnect to another PC adds nothing to that PC's chat.
// Runs the real Composer.tsx body up to its handlers (as form-date-exists.test.ts does) over the real session, draft and file store.
// It renders inside an effect: a new render comes only from a signal the Composer reads, as on the page.
// Owns: these assertions. Never: a real chooser, connection or DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { effect } from '@preact/signals';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

Object.assign(globalThis, { indexedDB: {} });
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, session } = await import('../../../src/ui/lib/session.ts');
const { holdChip, stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { ownFiles, pickedScope, withPickedLock } = await import('../../../src/ui/lib/local-file-store.ts');
const { toAttachment } = await import('../../../src/ui/lib/files.ts');
const disk = new Map<string, unknown>();
Object.assign(pageStorage!, {
  async set(key: string, value: unknown) { disk.set(key, structuredClone(value)); },
  async get(key: string) { return structuredClone(disk.get(key)); },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});
Object.assign(rpc, { call: async () => ({ ok: true }) });
rpc.status.value = 'closed'; // the picks stay on this device
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { checkChatTarget, resolveChat } = await import('../../../src/ui/lib/chat-target.ts');
const { draftFor, draftTarget, flushDraft, startDraftSaves, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
startDraftSaves();

/** Every call is a (re)connect: a new session object, also for the same pairing. */
const connect = async (device: string) => {
  await loadSession(async () => ({ kind: 'device', device, chatRefs: true, secure: true, allowedMethods: [] }));
  await withPickedLock(async () => {});
};
const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  await withPickedLock(async () => {});
};

interface Field {
  pickAttachments(images: boolean): Promise<void>;
  pasteClipPicture(): Promise<void>;
  onPaste(event: unknown): void;
  onDrop(event: unknown): void;
  /** What RecordBar gets for a photo, of the camera app and of its preview. */
  addPhotos(files: File[]): void;
}

const source = readFileSync(fileURLToPath(new URL('../../../src/ui/chat/Composer.tsx', import.meta.url)), 'utf8').replaceAll('\r', '');
const from = source.indexOf('function AuthorComposer('), to = source.indexOf('  const makeTask =', from);
assert.ok(from > 0 && to > from, 'the Composer and its handlers are found');
const handlers = stripTypeScriptTypes(`${source.slice(from, to)}  return { pickAttachments, pasteClipPicture, onPaste, onDrop };\n}`);

/** The Composer of one chat; `answer` is what the chooser, the camera, the clipboard or the desktop's dialog gives back. */
function open(chatId: string, answer: Promise<File[]>, desktop = false) {
  const chat = { id: chatId, chatRef: 'ref:' + chatId } as ConversationSummary;
  conversations.value = [chat];
  const notes: string[] = [];
  const nativeTargets: unknown[] = [];
  let field!: Field;
  let addPhotos!: Field['addPhotos'];
  const nothing = () => {};
  const names = {
    session, effect, checkChatTarget, resolveChat, draftTarget, pickedScope, stageFile, holdChip, toAttachment, draftFor, updateDraft, flushDraft, recordKey,
    pickFiles: () => answer,
    requestClipPicture: async () => (await answer)[0],
    bridge: desktop ? { files: { pick: async (_kind: string, target: unknown) => {
      nativeTargets.push(structuredClone(target));
      assert.deepEqual(target, { conversationId: chatId, chatRef: chat.chatRef });
      return (await answer).map((file) => ({ id: 'd'.repeat(64), name: file.name, mime: file.type, size: 2 ** 31 }));
    } } } : null,
    useRecordSlot: (_chat: string, add: Field['addPhotos']) => { addPhotos = add; return { bar: null, held: false, actions: {} }; },
    pushToast: (toast: { title: string }) => { notes.push(toast.title); },
    toastError: (error: unknown) => { notes.push(String(error)); },
    useState: (value: unknown) => [value, nothing], useRef: (current: unknown) => ({ current }),
    useEffect: nothing, useDictationField: nothing, useAutoHeight: nothing, useSuggestions: () => ({}),
    dictating: { value: null }, transcribing: { value: new Set() }, composerFill: { value: null },
    findToken: () => null, suggestionsFor: () => [], isMedia: () => false,
  };
  const Composer = new Function(...Object.keys(names), `${handlers}\nreturn AuthorComposer;`)(...Object.values(names));
  const close = effect(() => { const drawn = Composer({ chat }); field = { ...drawn, addPhotos }; });
  return { notes, nativeTargets, close, /** The handlers now on screen. */ shown: () => field };
}

const picture = () => new File(['pic'], 'one.png', { type: 'image/png' });
const chips = (chatId: string) => draftFor(chatId).peek().attachments;
const bytesOf = (chatId: string) => [...disk.values()].filter((value) => {
  const kept = value as { blob?: Blob; conversationId?: string };
  return kept.blob !== undefined && kept.conversationId === chatId;
});
const REFUSED = ['Not added: the connection changed in the meantime. Please add it again.'];

/** Each way a file reaches the field, started on the handlers given. */
const ways: Record<string, (field: Field, answer: Promise<File[]>) => unknown> = {
  photos: (field) => field.pickAttachments(true),
  files: (field) => field.pickAttachments(false),
  clipboard: (field) => field.pasteClipPicture(),
  camera: (field, answer) => answer.then((files) => field.addPhotos(files)), // as RecordBar's capture()
  paste: (field, answer) => answer.then((files) => field.onPaste({ clipboardData: { files }, preventDefault() {} })),
  drop: (field, answer) => answer.then((files) => field.onDrop({ dataTransfer: { files }, preventDefault() {} })),
};

for (const [way, start] of Object.entries(ways)) {
  test(`${way}: started on one PC and answered on another, nothing is staged or added; the next pick there goes in`, async () => {
    const chat = `late-${way}`;
    await connect('A');
    const answer = Promise.withResolvers<File[]>();
    const page = open(chat, answer.promise);
    void start(page.shown(), answer.promise);
    await connect('B');
    answer.resolve([picture()]);
    await settled();
    assert.deepEqual(chips(chat), [], 'no chip in the chat of B');
    assert.deepEqual(bytesOf(chat), [], 'no bytes kept for B');
    assert.deepEqual(page.notes, REFUSED, 'the person hears it once');

    void start(page.shown(), answer.promise); // opened on B: the field was drawn anew for its session
    await settled();
    assert.deepEqual(chips(chat).map((file) => file.name), ['one.png']);
    assert.ok(ownFiles(chips(chat), 'ref:' + chat), 'it belongs to B');
    assert.deepEqual(page.notes, REFUSED, 'no second note');
    page.close();
    await connect('A');
    assert.deepEqual(chips(chat), [], 'A never gets it');
  });

  test(`${way}: a reconnect to the same PC while it is open keeps the pick`, async () => {
    const chat = `same-${way}`;
    await connect('A');
    const answer = Promise.withResolvers<File[]>();
    const page = open(chat, answer.promise);
    void start(page.shown(), answer.promise);
    await connect('A');
    answer.resolve([picture()]);
    await settled();
    assert.deepEqual(chips(chat).map((file) => file.name), ['one.png']);
    assert.ok(ownFiles(chips(chat), 'ref:' + chat));
    assert.equal(bytesOf(chat).length, 1, 'its bytes are on this device');
    assert.deepEqual(page.notes, []);
    page.close();
  });
}

test('a late pick waits for a unique match and follows the original chat to its new number', async () => {
  await connect('A');
  const answer = Promise.withResolvers<File[]>();
  const page = open('old', answer.promise);
  const picked = page.shown().pickAttachments(true);
  page.close();
  const replacement = { id: 'old', chatRef: 'ref:other' } as ConversationSummary;
  const moved = { id: 'new', chatRef: 'ref:old' } as ConversationSummary;
  conversations.value = [replacement, moved, { ...moved, id: 'duplicate' }];
  answer.resolve([picture()]);
  await picked;
  await settled();
  assert.deepEqual(chips('old'), []);
  assert.deepEqual([...bytesOf('old'), ...bytesOf('new'), ...bytesOf('duplicate')], []);
  conversations.value = [replacement, moved];
  await settled();
  assert.deepEqual(chips('old'), []);
  assert.deepEqual(chips('new').map((file) => file.name), ['one.png']);
  assert.ok(ownFiles(chips('new'), 'ref:old'));
  assert.equal(bytesOf('new').length, 1);
  assert.deepEqual(page.notes, []);
});

test('the desktop picker follows the same rule: not into another session, kept over a reconnect', async () => {
  for (const [next, names, notes] of [['B', [], REFUSED], ['A', ['one.png'], []]] as const) {
    const chat = `native-${next}`;
    await connect('A');
    const answer = Promise.withResolvers<File[]>();
    const page = open(chat, answer.promise, true);
    void page.shown().pickAttachments(true);
    await connect(next);
    answer.resolve([picture()]);
    await settled();
    assert.deepEqual(chips(chat).map((file) => file.name), names, next);
    assert.deepEqual(page.notes, notes, next);
    assert.equal(bytesOf(chat).length, 0, 'native imports stream by path outside the renderer');
    if (names.length) assert.equal(chips(chat)[0].fileId, 'd'.repeat(64));
    page.close();
  }
});

test('a refused native import after a move asks only the original picker to reselect, even before the list refreshes', async () => {
  for (const change of ['moved', 'refresh pending', 'other pairing']) {
    const id = 'native-old-' + change;
    const chatRef = 'ref:' + id;
    await connect('A');
    const answer = Promise.withResolvers<File[]>();
    const page = open(id, answer.promise, true);
    const picked = page.shown().pickAttachments(false);
    page.close();
    const after = [{ id, chatRef: 'replacement' }, { id: 'new', chatRef }] as ConversationSummary[];
    if (change !== 'refresh pending') conversations.value = after;
    await connect(change === 'other pairing' ? 'B' : 'A');

    // files.uploadPath refuses the captured pair before or after streaming. The bridge rejects, it never returns refs.
    const refusal = new Error('Waiting for the chat list to refresh.');
    answer.reject(change === 'moved' ? refusal : Object.assign(refusal, { code: 'unavailable' })); // even if IPC lost the code
    await picked;
    conversations.value = after;
    await settled();
    assert.deepEqual(page.nativeTargets, [{ conversationId: id, chatRef }], 'no retry by number');
    assert.deepEqual(page.notes, change === 'other pairing' ? [] : ['Files not added. Please select them again in the original chat.'], change);
    assert.deepEqual(chips(id), []);
    assert.deepEqual(chips('new'), []);
  }
});

test('a chooser that was cancelled after the change says nothing', async () => {
  for (const desktop of [false, true]) {
    await connect('A');
    const answer = Promise.withResolvers<File[]>();
    const page = open(`cancelled-${desktop}`, answer.promise, desktop);
    void page.shown().pickAttachments(false);
    await connect('B');
    answer.resolve([]);
    await settled();
    assert.deepEqual(chips(`cancelled-${desktop}`), []);
    assert.deepEqual(page.notes, []);
    page.close();
  }
});
