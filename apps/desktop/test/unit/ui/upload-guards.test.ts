// 16.1.20 – a file that goes up for a chat is for the person who was here when it started. When another person comes on the way,
// the next piece does not go out on their link and nothing after it does either: the chat's image (chat/chat-actions.ts), the
// picture a spoken line takes along (chat/call/call-view.ts), a page or a marked region for the message (workspace/send-page.ts).
// Asking again who this link is for (a pull-down, lib/session.ts loadSession) is no such change: the upload goes on.
// Owns: these assertions (rpc.call, the picker and the canvas are fakes). Never: a window, a socket or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

const CHAT = 'ch_guard', chatRef = 'ref:guard';
const chat = { id: CHAT, chatRef, title: 'Chat' } as ConversationSummary;
const PAGE = { id: 'web-a', space: 'global', url: 'https://site.example/a', title: '', loading: false, back: false, forward: false };
/** Where on the way of a file the other person comes: once it is picked or taken, or while its first or last piece goes up. */
type Stage = 'taken' | 0 | 1;
let reached: (now: Stage) => Promise<void> | void = () => undefined;

const picture = () => new Blob([new Uint8Array(CHUNK_BYTES + 1)], { type: 'image/jpeg' }); // two pieces
const canvas = () => ({
  getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4) }) }),
  toBlob: (done: (blob: Blob) => void) => done(picture()),
});
const picker = () => {
  const heard = new Map<string, () => void>();
  return {
    files: [] as File[], setAttribute: () => undefined, addEventListener: (type: string, run: () => void) => heard.set(type, run),
    async click() { await reached('taken'); this.files = [new File([picture()], 'chat.jpg', { type: 'image/jpeg' })]; heard.get('change')!(); },
  };
};
Object.assign(globalThis, {
  window: {
    workforce: {
      platform: 'win32', connect: () => Promise.reject(new Error('not in this test')),
      workspaceBrowser: { capture: async () => { await reached('taken'); return { dataUrl: `data:image/jpeg;base64,${Buffer.alloc(CHUNK_BYTES + 1).toString('base64')}` }; } },
    },
    addEventListener: () => undefined, removeEventListener: () => undefined,
  },
  document: {
    documentElement: { dataset: { theme: 'light' } },
    querySelector: () => null,
    createElement: (tag: string) => (tag === 'input' ? picker() : tag === 'canvas' ? canvas()
      : { videoWidth: 1920, videoHeight: 1080, srcObject: null, play: async () => reached('taken') }),
  },
  requestAnimationFrame: (run: () => void) => { run(); return 0; },
});
// Node cannot load the two .tsx files chat-actions.ts takes these names from; what is tested here uses none of them.
const STAND_INS: Record<string, string> = {
  '/src/ui/lib/ui.tsx': 'export const askText = async () => null; export const confirm = async () => false;',
  '/src/ui/lib/chat-face.tsx': 'export const chatTitle = (chat) => chat.title;',
};
registerHooks({ load: (url, context, next) => {
  const file = Object.keys(STAND_INS).find((name) => url.endsWith(name));
  return file ? { format: 'module', shortCircuit: true, source: STAND_INS[file] } : next(url, context);
} });

const { CHUNK_BYTES, uploadFile } = await import('../../../src/ui/lib/files.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
// Drive just the picked-file listeners: a pull emits rpc.open, but no disconnect or new link.
const opened = new Set<() => void>();
const onOpen = rpc.onOpen;
rpc.onOpen = (fn) => { opened.add(fn); return () => { opened.delete(fn); }; };
const { stageFile, uploadLocalFile, dropLocalFile } = await import('../../../src/ui/lib/local-files.ts');
rpc.onOpen = onOpen;
const { loadSession, negotiated, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { route } = await import('../../../src/ui/lib/router.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { pickedScope } = await import('../../../src/ui/lib/local-file-store.ts');
const { chatUploadGuard, recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
const { changeImage } = await import('../../../src/ui/chat/chat-actions.ts');
const { callCut, callShare, shownWith } = await import('../../../src/ui/chat/call/call-view.ts');
const { putLive } = await import('../../../src/ui/calls/call-live-store.ts');
const { putIntoDraft, sendPageToChat } = await import('../../../src/ui/workspace/send-page.ts');
const { browserPages } = await import('../../../src/ui/workspace/pages.ts');

const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  calls.push({ method, params });
  if (method !== 'files.uploadChunk') return { ok: true };
  assert.deepEqual([params.conversationId, params.chatRef], [CHAT, chatRef]);
  await reached(params.index as Stage);
  return params.final ? { received: 1, file: { id: 'file_1', name: params.name, mime: params.mime, size: 5, createdAt: 1 } } : { received: 1 };
};
const pieces = () => calls.filter((call) => call.method === 'files.uploadChunk').length;
const imageChanges = () => calls.filter((call) => call.method === 'chats.update').map((call) => call.params);

const member = (id: string) => ({ kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id } }) as unknown as SessionInfo;
/** The link closes and opens again for this person. */
const connect = async (id: string) => { sessionDisconnected(); await loadSession(async () => member(id)); };
const start = async () => {
  reached = () => undefined;
  calls.length = 0;
  toasts.value = [];
  await connect('per_a');
  updateDraft(CHAT, { text: 'mine', attachments: [] });
};
rpc.status.value = 'open';
conversations.value = [chat];
route.value = { view: 'chat', id: CHAT } as typeof route.value;
browserPages.value = [PAGE];
const share = () => {
  const track = { stop: () => undefined };
  const callId = 'call_guard';
  putLive({ callId, conversationId: CHAT, state: 'running', seq: 1 } as CallLiveState);
  callShare.value = { kind: 'screen', conversationId: CHAT, callId, chatRef, scope: pickedScope(), author: recordKey(CHAT),
    stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
};

const changed = /^(Error: )?The active user changed\. /; // assert.rejects reads the error with its name, a toast has the words alone
const image = () => changeImage(chat);
/** Each place, how it tells the person, and how far into it another person can come. */
const PLACES: Array<{ name: string; run: () => Promise<unknown>; told: (job: Promise<unknown>) => Promise<void>; stages: Stage[] }> = [
  { name: 'the chat\'s image', run: image, stages: ['taken', 0, 1], told: async (job) => {
    await job;
    assert.deepEqual(toasts.value.map((toast) => [toast.title, changed.test(toast.body ?? '')]), [['Could not change the image', true]]);
  } },
  { name: 'the picture with a spoken line', run: () => { share(); return shownWith(CHAT, chatRef); }, stages: ['taken', 0, 1], told: (job) => assert.rejects(job, changed) },
  { name: 'a page for the message', run: () => sendPageToChat(PAGE.id), stages: ['taken', 0, 1], told: (job) => assert.rejects(job, changed) },
  { name: 'a region for the message', run: () => putIntoDraft(CHAT, picture(), 'Region.jpg', PAGE.url), stages: [0, 1], told: (job) => assert.rejects(job, changed) },
];

for (const { name, run, told, stages } of PLACES) {
  for (const stage of stages) {
    test(`${name}: another person comes ${stage === 'taken' ? 'before the first piece' : `with piece ${stage + 1} of 2`}`, async () => {
      await start();
      reached = async (now) => { if (now === stage) await connect('per_b'); };
      await told(run());
      assert.equal(pieces(), stage === 'taken' ? 0 : stage + 1, 'no piece goes out on the other person\'s link');
      assert.deepEqual(imageChanges(), []);
      assert.deepEqual([draftFor(CHAT).peek().text, draftFor(CHAT).peek().attachments], ['', []], 'the other person\'s field');
      await connect('per_a');
      assert.deepEqual([draftFor(CHAT).peek().text, draftFor(CHAT).peek().attachments], ['mine', []], 'the field of whoever began it');
    });
  }
}

test('for the same person each of them goes through', async () => {
  await start();
  await image();
  assert.deepEqual(imageChanges(), [{ id: CHAT, chatRef, settings: { image: 'file_1' } }]);
  assert.deepEqual(toasts.value, []);
  share();
  assert.deepEqual((await shownWith(CHAT, chatRef)).map((file) => [file.fileId, file.name]), [['file_1', 'Screen.jpg']]);
  await sendPageToChat(PAGE.id);
  await putIntoDraft(CHAT, picture(), 'Region.jpg');
  assert.equal(draftFor(CHAT).peek().text, `mine\n${PAGE.url} `);
  assert.deepEqual(draftFor(CHAT).peek().attachments.map((file) => file.name), ['site.example.jpg', 'Region.jpg']);
  assert.equal(pieces(), 8);
});

test('a picture that did not go keeps its cut-out and counts as not shown', async (t) => {
  t.after(() => { callCut.value = null; callShare.value = null; });
  const cut = { x: 0, y: 0, w: 0.5, h: 0.5 };
  for (const marked of [cut, null]) {
    await start();
    share();
    callCut.value = marked;
    reached = async (now) => { if (now === 1) await connect('per_b'); };
    await assert.rejects(shownWith(CHAT, chatRef), changed);
    assert.deepEqual(callCut.peek(), marked);
    reached = () => undefined;
    await connect('per_a');
    assert.equal((await shownWith(CHAT, chatRef)).length, 1, 'the next line takes it');
    if (!marked) assert.equal((await shownWith(CHAT, chatRef)).length, 0, 'and once it went it is not sent again unchanged');
  }
});

test('a page without a connection: its address alone goes into the message', async (t) => {
  await start();
  t.after(() => { rpc.status.value = 'open'; });
  rpc.status.value = 'closed';
  sessionDisconnected();
  await sendPageToChat(PAGE.id);
  assert.deepEqual([draftFor(CHAT).peek().text, draftFor(CHAT).peek().attachments], [`mine\n${PAGE.url} `, []]);
  assert.equal(pieces(), 0);
});

// ---- asked again who this link is for, while a file goes up (a pull-down: rpc.open on the same link, store.loadAll)

const upload = () => uploadFile(picture(), 'big.jpg', { conversationId: CHAT, chatRef, beforeCall: chatUploadGuard(CHAT) });
/** Asks with the first piece; the answer waits behind the pieces, as it does on a phone's link. */
function askMidway(then: () => Promise<void> | void = () => undefined) {
  let give!: { resolve: (info: SessionInfo) => void; reject: (error: Error) => void };
  let asked!: Promise<SessionInfo | null>;
  reached = async (now) => {
    if (now !== 0) return;
    asked = loadSession(() => new Promise((resolve, reject) => { give = { resolve, reject }; }));
    asked.catch(() => undefined);
    await then();
  };
  return { answer: (info: SessionInfo) => { give.resolve(info); return asked; } };
}

test('a number reused after the first piece stops the second, even for the same person', async (t) => {
  await start();
  t.after(() => { conversations.value = [chat]; });
  reached = (now) => {
    if (now === 0) conversations.value = [{ ...chat, chatRef: 'ref:other' }, { ...chat, id: 'moved' }];
  };
  await assert.rejects(upload(), /Waiting for this chat to reconnect/);
  assert.equal(pieces(), 1);
});

test('a pull-down while a file goes up does not end the upload', async () => {
  await start();
  const again = askMidway();
  assert.equal((await upload()).fileId, 'file_1');
  assert.equal(pieces(), 2);
  const fresh = member('per_a');
  await again.answer(fresh);
  assert.ok(session.peek() === fresh && negotiated.peek() === fresh, 'the late answer counts for the page and the link');
});

test('a fresh answer for the same link before the second piece lets it go through', async () => {
  await start();
  reached = async (now) => { if (now === 0) await loadSession(async () => member('per_a')); };
  assert.equal((await upload()).fileId, 'file_1');
  assert.equal(pieces(), 2);
});

test('rpc.open on a pull keeps the picked file’s ticket; reconnecting for the same person does not', async (t) => {
  await start();
  const target = { conversationId: CHAT, chatRef };
  const file = stageFile(new File([picture()], 'big.jpg', { type: 'image/jpeg' }), target);
  t.after(() => dropLocalFile(file.fileId, chatRef));
  reached = async (now) => {
    if (now !== 0) return;
    for (const fn of opened) fn();
    await loadSession(async () => member('per_a'));
  };
  assert.equal((await uploadLocalFile(file, target)).fileId, 'file_1');
  assert.equal((await uploadLocalFile(file, target)).fileId, 'file_1');
  assert.equal(pieces(), 2, 'the draft and Send shared the same upload');

  reached = () => undefined;
  await connect('per_a');
  for (const fn of opened) fn();
  assert.equal((await uploadLocalFile(file, target)).fileId, 'file_1');
  const chunks = calls.filter((call) => call.method === 'files.uploadChunk').map(({ params }) => params);
  assert.deepEqual(chunks.map((p) => p.index), [0, 1, 1], 'a new connection asks the PC for the file again, resuming at the last piece');
  assert.equal(chunks[2]!.uploadId, chunks[1]!.uploadId);
  assert.equal(chunks[2]!.final, true);
});

test('a fresh connection stops the next piece even if the answer object is identical', async () => {
  await start();
  const same = session.peek()!;
  reached = async (now) => {
    if (now !== 0) return;
    sessionDisconnected();
    await loadSession(async () => same);
  };
  await assert.rejects(upload(), /^Error: Connect to attach the file\.$/);
  assert.equal(pieces(), 1);
});

test('a link that closes then, or opens for another person, still ends it', async () => {
  await start();
  askMidway(sessionDisconnected);
  await assert.rejects(upload(), /^Error: Connect to attach the file\.$/);
  assert.equal(pieces(), 1);

  await start();
  const again = askMidway(() => connect('per_b'));
  await assert.rejects(upload(), changed);
  assert.equal(pieces(), 1);
  await assert.rejects(again.answer(member('per_a')), { code: 'unavailable' });
  assert.equal(negotiated.peek()?.person?.id, 'per_b', 'the old link\'s late answer names nobody');
});

test('an answer that is no session, and an ask that failed, leave the link without a person', async () => {
  await start();
  await loadSession(async () => { throw new RpcError({ code: 'forbidden', message: 'No.' }); });
  assert.deepEqual([session.peek(), negotiated.peek()], [null, null]);

  await start();
  const lost = async (): Promise<never> => { throw new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' }); };
  await assert.rejects(loadSession(lost), { code: 'unavailable' });
  assert.equal(negotiated.peek(), null);
  assert.equal(session.peek()?.person?.id, 'per_a', 'the page keeps its person offline');

  await start();
  let fail!: (error: Error) => void;
  const older = loadSession(() => new Promise((_, reject) => { fail = reject; }));
  await loadSession(async () => member('per_a'));
  const newer = negotiated.peek();
  fail(new RpcError({ code: 'unavailable', message: 'Connection to the runtime was lost.' }));
  await assert.rejects(older, { code: 'unavailable' });
  assert.ok(newer && negotiated.peek() === newer, 'an older ask that failed does not undo a newer answer');
});
