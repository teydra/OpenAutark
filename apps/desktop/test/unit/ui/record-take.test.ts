// F23 (owner 16.11.2026: a recording "direkt angehängt an die Nachricht, also nicht transkribiert"): the composer's
// take goes into the draft as an attachment chip (composer/record-take.ts attachTake) – chunked with progress, with the
// chat's id only on a person's device, the draft saved at once and a backup retained until confirmation; a failed
// upload rejects and keeps the stored copy for Attach or the next visit; a second Attach while one runs joins it (one
// chip, one upload); Send waits while the chat's composer records, attaches or holds a take (holdsTake). A recording
// or a video may be as large as any other file. Names carry no ':'.
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake), a real IndexedDB (an in-memory one) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { UploadRpc } from '../../../src/ui/lib/files.ts';

// ---- a small in-memory IndexedDB (the store pwa/idb.ts uses)
type Callback = (() => void) | undefined;
interface Request { result?: unknown; onsuccess?: Callback; onerror?: Callback; onupgradeneeded?: Callback }
const data = new Map<string, unknown>();
let refuseStorage = false;
const later = (fn: () => void) => setTimeout(fn, 0);
const fakeDb = {
  createObjectStore() {},
  close() {},
  transaction() {
    const tx: { oncomplete?: Callback; objectStore?: unknown } = {};
    let pending = 0; // a transaction stays open while a request of it is under way
    const done = () => later(() => { if (pending === 0) tx.oncomplete?.(); });
    tx.objectStore = () => ({
      get(key: string) { const req: Request = {}; pending++; later(() => { req.result = data.get(key); req.onsuccess?.(); pending--; done(); }); return req; },
      put(value: unknown, key: string) {
        if (refuseStorage) throw new DOMException('Full', 'QuotaExceededError');
        data.set(key, value);
      },
      delete(key: string) { data.delete(key); },
      openCursor(range: { lower: string; upper: string }) {
        const req: Request = {};
        const keys = [...data.keys()].filter((key) => key >= range.lower && key <= range.upper).sort();
        pending++;
        const step = () => later(() => {
          const key = keys.shift();
          if (!key) { req.result = null; req.onsuccess?.(); pending--; done(); return; }
          req.result = { key, value: data.get(key), delete: () => data.delete(key), continue: step };
          req.onsuccess?.();
        });
        step();
        return req;
      },
    });
    done();
    return tx;
  },
};
Object.assign(globalThis, {
  IDBKeyRange: { bound: (lower: string, upper: string) => ({ lower, upper }) },
  indexedDB: { open() { const req: Request = {}; later(() => { req.result = fakeDb; req.onupgradeneeded?.(); req.onsuccess?.(); }); return req; } },
});

// ---- the runtime: files.uploadChunk and ui.saveDraft
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
const reconnects: Array<() => void> = [];
(rpc as unknown as { onOpen: unknown }).onOpen = (run: () => void) => { reconnects.push(run); return () => undefined; };
const chunks: Array<Record<string, unknown>> = [];
const saves: Array<Record<string, unknown>> = [];
let failUpload = false;
let uploadId = 'f'.repeat(64);
let sendAnswer: ((params: Record<string, unknown>) => Promise<unknown>) | undefined;
let answerSave: () => Promise<unknown> = async () => ({ ok: true });
let gate: Promise<void> | null = null;
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method === 'messages.send' && sendAnswer) return sendAnswer(params);
  if (method === 'ui.saveDraft') { saves.push(params); return answerSave(); }
  if (method !== 'files.uploadChunk') return { ok: true };
  if (gate) await gate;
  if (failUpload) throw new Error('The connection to the PC was lost.');
  chunks.push(params);
  return params.final ? { received: 1, file: { id: uploadId, name: params.name, mime: params.mime, size: 5, createdAt: 1 } } : { received: 1 };
};

const { loadSession, session, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { draftFor, draftsReady, flushDraft, startDraftSaves, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { newTake, saveTake, loadTake, dropTake } = await import('../../../src/ui/pwa/takes.ts');
const { holdTake, releaseTake } = await import('../../../src/ui/blocks/ui/media-devices.ts');
const { chatUploadGuard, recoverChips, recordingsOf, attachTake, attachingTake, holdsTake, isMedia, photoName, recordKey, recordName, uploadMedia } = await import('../../../src/ui/chat/composer/record-take.ts');
const { MAX_FILE_BYTES } = await import('../../../src/ui/lib/files.ts');

const { conversations } = await import('../../../src/ui/lib/store.ts');
const refOf = (id: string) => `ref/${id}`;
conversations.value = [
  'ch_rec', 'ch_two', 'ch_fail', 'ch_slow', 'ch_refused', 'ch_many', 'ch_queued', 'ch_twice', 'ch_other',
  'ch_guard', 'ch_person', 'ch_local_full', 'ch_member_only', 'ch_cold', 'ch_old', 'ch_switch', 'ch_between',
  'ch_overlap_member', 'ch_overlap_owner', 'ch_send_a', 'ch_send_b', 'ch_big',
].map((id) => ({ id, chatRef: refOf(id), members: [] })) as never;
const rowKey = (scope: string, chat: string) => `draft-row-v2:${encodeURIComponent(scope)}:${encodeURIComponent(refOf(chat))}`;
const memberRow = (chat: string) => rowKey('person:per_1:', chat);
const owner = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] } as const;
const useOwner = () => loadSession(async () => ({ ...owner, allowedMethods: [] }));
const member = (id: string) => ({ kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id } }) as unknown as NonNullable<typeof session.value>;
const usePerson = (id = 'per_1') => loadSession(async () => member(id));
rpc.status.value = 'open';
await useOwner();
const take = (text = 'voice', mime = 'audio/webm;codecs=opus') => newTake(new Blob([text], { type: mime }), mime, 4, 7);
/** The drafts of whoever is here now are read from this device, however long its storage takes, and what follows from them had time to run. */
const settle = async () => { await draftsReady(); await new Promise((resolve) => setTimeout(resolve, 50)); };
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await settle(); };
const store = async (chat: string) => {
  const item = take();
  await saveTake(recordKey(chat), item);
  return item;
};

test('a take goes into the draft as a chip: chunked, the draft saved at once, then the active slot is free', async () => {
  chunks.length = 0; saves.length = 0;
  updateDraft('ch_rec', { text: 'listen', attachments: [{ fileId: 'a'.repeat(64), name: 'plan.pdf', mime: 'application/pdf', size: 3 }] });
  const mine = await store('ch_rec');
  assert.ok(await loadTake(recordKey('ch_rec')), 'kept until the draft holds it');
  const progress: number[] = [];
  const attachment = await attachTake('ch_rec', mine, { onProgress: (ratio) => progress.push(ratio), now: new Date(2026, 10, 16, 14, 3) });
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].name, 'Recording 2026-11-16 14-03.webm');
  assert.equal(chunks[0].mime, 'audio/webm', 'the codecs parameter is not part of the stored type');
  assert.equal(chunks[0].conversationId, 'ch_rec');
  assert.equal(chunks[0].chatRef, refOf('ch_rec'), 'an owner upload too is bound to the chat');
  assert.deepEqual(progress, [1]);
  assert.equal(attachment.mime, 'audio/webm');
  const draft = draftFor('ch_rec').peek();
  assert.deepEqual(draft.attachments.map((entry) => entry.name), ['plan.pdf', 'Recording 2026-11-16 14-03.webm'], 'after the files already there');
  assert.equal(draft.text, 'listen');
  assert.equal(saves.at(-1)?.conversationId, 'ch_rec');
  assert.equal(saves.at(-1)?.chatRef, refOf('ch_rec'));
  assert.equal((saves.at(-1)?.attachments as unknown[]).length, 2, 'the chip is in the saved draft');
  assert.equal(await loadTake(recordKey('ch_rec')), undefined, 'the active slot is free');
});

test('another window recorded in the same chat meanwhile: its unsent take stays when this one is attached', async () => {
  updateDraft('ch_two', { text: '', attachments: [] });
  const mine = await store('ch_two');
  const theirs = take('theirs');
  await saveTake(recordKey('ch_two'), theirs);
  await attachTake('ch_two', mine);
  assert.equal((await loadTake(recordKey('ch_two')))?.id, theirs.id);
  await dropTake(recordKey('ch_two'), theirs);
  assert.equal(await loadTake(recordKey('ch_two')), undefined);
});

test('a failed upload rejects and keeps the stored copy; the next Attach goes in once', async () => {
  updateDraft('ch_fail', { text: '', attachments: [] });
  const failed = await store('ch_fail');
  failUpload = true;
  await assert.rejects(attachTake('ch_fail', failed), /connection to the PC was lost/);
  failUpload = false;
  assert.equal(draftFor('ch_fail').peek().attachments.length, 0, 'no chip');
  assert.ok(await loadTake(recordKey('ch_fail')), 'the take waits for Attach or the next visit');
  assert.equal(attachingTake('ch_fail'), undefined, 'nothing is on its way any more');
  await attachTake('ch_fail', failed);
  assert.equal(draftFor('ch_fail').peek().attachments.length, 1);
  await attachTake('ch_fail', failed);
  assert.equal(draftFor('ch_fail').peek().attachments.length, 1, 'the same bytes (one file id) are one chip');
});

test('a slow draft save keeps the recording until acknowledgement; simultaneous edits stay', async (t) => {
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(() => { answerSave = async () => ({ ok: true }); finish.resolve(); });
  const chat = 'ch_slow', item = await store(chat);
  answerSave = async () => { started.resolve(); await finish.promise; return { ok: true }; };
  const attached = attachTake(chat, item);
  await started.promise;
  assert.equal((await loadTake(recordKey(chat)))?.id, item.id);
  assert.ok(holdsTake(chat));
  updateDraft(chat, { text: 'still typing' });
  finish.resolve();
  await attached;
  assert.equal(await loadTake(recordKey(chat)), undefined);
  assert.equal(draftFor(chat).peek().text, 'still typing');
  flushDraft(chat);
});

test('a refused draft save keeps the recording and leaves the rest of the draft alone; retry confirms it', async (t) => {
  const ok = async () => ({ ok: true });
  t.after(() => { answerSave = ok; });
  const chat = 'ch_refused', item = await store(chat);
  const file = { fileId: 'b'.repeat(64), name: 'notes.txt', mime: 'text/plain', size: 9 };
  updateDraft(chat, { text: 'keep me', attachments: [file] });
  answerSave = async () => { throw new Error('Rejected'); };
  await assert.rejects(attachTake(chat, item), /draft was not saved/);
  assert.equal((await loadTake(recordKey(chat)))?.id, item.id);
  assert.equal(draftFor(chat).peek().text, 'keep me');
  assert.deepEqual(draftFor(chat).peek().attachments, [file]);
  answerSave = ok;
  await attachTake(chat, item);
  assert.equal(await loadTake(recordKey(chat)), undefined);
  assert.equal(draftFor(chat).peek().attachments.length, 2);
});

test('a 21st attachment would be silently omitted by the PC, so its take stays', async () => {
  const chat = 'ch_many', item = await store(chat);
  const files = Array.from({ length: 20 }, (_, i) => ({ fileId: String(i).padStart(64, '0'), name: 'note', mime: 'text/plain', size: 3 }));
  updateDraft(chat, { attachments: files });
  await assert.rejects(attachTake(chat, item), /20 attachments/);
  assert.deepEqual(draftFor(chat).peek().attachments, files);
  assert.equal((await loadTake(recordKey(chat)))?.id, item.id);
  await dropTake(recordKey(chat), item);
  flushDraft(chat);
});

test('two different takes in the same millisecond never share an Attach result', async (t) => {
  const chat = 'ch_queued', first = await store(chat), other = await store(chat);
  let attempts = 0;
  answerSave = async () => {
    if (++attempts === 2) throw new Error('Rejected');
    return { ok: true };
  };
  t.after(() => { answerSave = async () => ({ ok: true }); });
  const a = attachTake(chat, first), b = attachTake(chat, other);
  assert.notEqual(a, b);
  await Promise.all([a, assert.rejects(b, /draft was not saved/)]);
  assert.equal((await loadTake(recordKey(chat)))?.id, other.id);
  await dropTake(recordKey(chat), other);
  assert.equal(await loadTake(recordKey(chat)), undefined);
});

test('a second Attach while one runs joins it: one upload, one chip; Send waits meanwhile', async () => {
  chunks.length = 0;
  updateDraft('ch_twice', { text: '', attachments: [] });
  let open!: () => void;
  gate = new Promise((resolve) => { open = resolve; });
  const item = take();
  const first = attachTake('ch_twice', item);
  const second = attachTake('ch_twice', { ...item });
  assert.equal(first, second, 'the same job');
  assert.ok(attachingTake('ch_twice'));
  assert.equal(holdsTake('ch_twice'), true, 'Send waits while it attaches');
  assert.equal(holdsTake('ch_other'), false, 'another chat sends');
  open();
  gate = null;
  await Promise.all([first, second]);
  assert.equal(chunks.length, 1, 'one upload');
  assert.equal(draftFor('ch_twice').peek().attachments.length, 1, 'one chip');
  assert.equal(holdsTake('ch_twice'), false);
});

test('Send waits while the chat\'s recorder holds a take (the take guard under the composer\'s key)', () => {
  const holder = {};
  holdTake(recordKey('ch_guard'), holder, () => undefined);
  assert.equal(holdsTake('ch_guard'), true);
  releaseTake(recordKey('ch_guard'), holder);
  assert.equal(holdsTake('ch_guard'), false);
  assert.equal(recordKey('ch_guard'), 'composer-v2:owner:ref%2Fch_guard', 'never an ask widget\'s key');
});

test('a person\'s device uploads with the chat\'s id; a camera file keeps its own name', async (t) => {
  t.after(async () => { await useOwner(); });
  await usePerson();
  chunks.length = 0;
  updateDraft('ch_person', { text: '', attachments: [] });
  const file = new File(['clip'], 'VID_20261116_140300.mp4', { type: 'video/mp4' });
  const item = newTake(file, file.type, 1, 7);
  await saveTake(recordKey('ch_person'), item);
  await attachTake('ch_person', item);
  assert.equal(await loadTake(recordKey('ch_person')), undefined);
  assert.ok(data.has(memberRow('ch_person')), 'the member draft committed locally');
  assert.ok(!data.has(rowKey('owner', 'ch_person')), 'not in the owner delivery queue');
  assert.ok(!saves.some((save) => save.conversationId === 'ch_person'));
  assert.equal(chunks[0].conversationId, 'ch_person');
  assert.equal(chunks[0].chatRef, refOf('ch_person'));
  assert.equal(chunks[0].name, 'VID_20261116_140300.mp4');
  assert.equal(chunks[0].mime, 'video/mp4');
});

test('a member whose browser cannot save the draft keeps the recording until retry', async (t) => {
  const before = session.peek();
  t.after(() => { session.value = before; refuseStorage = false; });
  await usePerson();
  const chat = 'ch_local_full', item = await store(chat);
  refuseStorage = true;
  await assert.rejects(attachTake(chat, item), /draft was not saved/);
  assert.equal((await loadTake(recordKey(chat)))?.id, item.id);
  assert.equal(draftFor(chat).peek().attachments.length, 0);
  refuseStorage = false;
  await attachTake(chat, item);
  assert.equal(await loadTake(recordKey(chat)), undefined);
  assert.ok(data.has(memberRow('ch_local_full')));
});

test('member drafts survive restart but never enter owner/device recovery or replay', async (t) => {
  const before = session.peek();
  t.after(() => { session.value = before; });
  const chat = 'ch_member_only';
  data.set(memberRow(chat), { conversationId: chat, chatRef: refOf(chat), rev: 'member/1', at: 1, text: 'mine', attachments: [] });
  startDraftSaves();
  for (const kind of ['owner', 'device', 'person']) {
    session.value = { kind, ...(kind === 'person' ? { person: { id: 'per_other' } } : {}), capabilities: [], secure: true, allowedMethods: [] } as unknown as typeof session.value;
    for (const reconnect of reconnects) reconnect();
    await settle();
    assert.equal(draftFor(chat).peek().text, '', kind);
    assert.ok(!saves.some((save) => save.conversationId === chat), kind);
  }
  await usePerson();
  await settle();
  assert.equal(draftFor(chat).peek().text, 'mine');
  updateDraft(chat, { text: 'still mine' });
  for (const kind of ['owner', 'device']) {
    session.value = { kind, capabilities: [], secure: true, allowedMethods: [] } as unknown as typeof session.value;
    flushDraft(chat);
    for (const reconnect of reconnects) reconnect();
    await settle();
    assert.equal(draftFor(chat).peek().text, '', kind);
    assert.ok(!saves.some((save) => save.conversationId === chat), kind);
  }
  await usePerson();
  assert.equal(draftFor(chat).peek().text, 'still mine');
  flushDraft(chat);
  await settle();
  assert.equal((data.get(memberRow(chat)) as { text: string }).text, 'still mine');
  assert.ok(!saves.some((save) => save.conversationId === chat));
});

test('only a confirmed owner connection may replay saved drafts; delayed member and refused sessions keep them local', async (t) => {
  const chat = 'ch_cold', key = rowKey('device:', chat);
  data.set(key, { conversationId: chat, chatRef: refOf(chat), rev: 'device/1', text: 'unsent', attachments: [], at: 1 });
  data.set('draft:ch_old', { conversationId: 'ch_old', text: 'unknown', attachments: [], at: 1 });
  t.after(async () => { await useOwner(); });
  sessionDisconnected();
  session.value = null;
  startDraftSaves();
  const gate = Promise.withResolvers<ReturnType<typeof member>>();
  const delayed = loadSession(() => gate.promise);
  for (const reconnect of reconnects) reconnect();
  await settle();
  assert.equal(draftFor(chat).peek().text, '');
  gate.resolve(member('per_cached'));
  await delayed;
  await settle();
  assert.equal(draftFor(chat).peek().text, '');
  assert.ok(data.has(key));
  const { RpcError } = await import('../../../src/ui/lib/rpc.ts');
  await loadSession(async () => { throw new RpcError({ code: 'forbidden', message: 'Access denied.' }); });
  for (const reconnect of reconnects) reconnect();
  await settle();
  assert.ok(data.has(key));
  assert.ok(!saves.some((save) => save.conversationId === chat));
  await usePerson('per_cached');
  await loadSession(async () => ({ kind: 'device', chatRefs: true, secure: true, allowedMethods: ['ui.saveDraft'] }));
  await until(() => !data.has(key));
  await settle();
  assert.equal(draftFor(chat).peek().text, 'unsent');
  assert.equal(saves.filter((save) => save.conversationId === chat).length, 1);
  assert.equal(data.has(key), false);
  assert.equal(draftFor('ch_old').peek().text, '');
  assert.ok(data.has('draft:ch_old'));
  sessionDisconnected();
  updateDraft(chat, { text: 'offline' }); flushDraft(chat);
  await until(() => data.has(key));
  assert.equal(draftFor(chat).peek().text, 'offline', 'known identity can still work offline');
  assert.ok(data.has(key));
  await usePerson('per_cached');
  for (const reconnect of reconnects) reconnect();
  await settle();
  assert.equal(saves.filter((save) => save.conversationId === chat).length, 1);
  assert.ok(data.has(key));
});

test('a switched person cannot see, join, or finish another recording upload; legacy takes stay untouched', async (t) => {
  const chat = 'ch_switch', legacy = take('legacy');
  await usePerson('per_a');
  const firstKey = recordKey(chat), mine = await store(chat);
  await saveTake('compose:' + chat, legacy);
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  t.after(async () => { finish.resolve(); await useOwner(); });
  const slow = attachTake(chat, mine, { via: {
    async call() {
      started.resolve();
      await finish.promise;
      return { file: { id: 'a'.repeat(64), name: 'A', mime: 'audio/webm', size: 2 } } as never;
    },
  } });
  await started.promise;
  await usePerson('per_b');
  assert.notEqual(recordKey(chat), firstKey);
  assert.equal(holdsTake(chat), false);
  assert.equal(attachingTake(chat), undefined);
  assert.equal(await loadTake(recordKey(chat)), undefined);
  await attachTake(chat, await store(chat));
  finish.resolve();
  await assert.rejects(slow, /active user changed/);
  assert.deepEqual(draftFor(chat).peek().attachments.map((file) => file.fileId), ['f'.repeat(64)]);
  assert.equal((await loadTake(firstKey))?.id, mine.id);
  assert.equal((await loadTake('compose:' + chat))?.id, legacy.id);
  await useOwner();
  assert.equal(await loadTake(recordKey(chat)), undefined);
});

test('between two chunks somebody else arrives, or the link is lost: the rest stays here; nothing goes before the link says whose it is', async (t) => {
  t.after(async () => { await useOwner(); });
  const { CHUNK_BYTES, uploadFile } = await import('../../../src/ui/lib/files.ts');
  const film = new Blob([new Uint8Array(CHUNK_BYTES + 1)], { type: 'video/webm' });
  for (const [change, said] of [[() => usePerson('per_b'), /active user changed/], [async () => { sessionDisconnected(); }, /Connect to attach/]] as const) {
    await usePerson('per_a');
    const went: unknown[] = [];
    const via = { async call(_method: string, params: { index: number }) { went.push(params.index); await change(); return { received: 1 }; } } as unknown as UploadRpc;
    await assert.rejects(uploadMedia(film, 'Video.webm', 'ch_between', undefined, via), said);
    assert.deepEqual(went, [0]);
  }

  // The link is down or has not answered yet (sessionDisconnected above): no upload is even queued, a recording's or an ordinary file's.
  chunks.length = 0;
  await assert.rejects(uploadMedia(new Blob(['voice'], { type: 'audio/webm' }), 'Recording.webm', 'ch_between'), /Connect to attach/);
  assert.throws(() => chatUploadGuard('ch_between'), /Connect to attach/);
  await usePerson('per_a');
  const beforeCall = chatUploadGuard('ch_between');
  await usePerson('per_b');
  await assert.rejects(uploadFile(new Blob(['plan']), 'plan.txt', { conversationId: 'ch_between', chatRef: refOf('ch_between'), beforeCall }), /active user changed/);
  await usePerson('per_a');
  await uploadFile(new Blob(['plan']), 'plan.txt', { conversationId: 'ch_between', chatRef: refOf('ch_between'), beforeCall });
  assert.deepEqual(chunks.map((params) => params.name), ['plan.txt'], 'only their own, on their own link');
});

test('two full drafts from empty windows: the missing chip is still recoverable on restart', async (t) => {
  t.after(async () => { uploadId = 'f'.repeat(64); await useOwner(); });
  for (const kind of ['member', 'owner']) {
    if (kind === 'member') await usePerson(); else await useOwner();
    const chat = 'ch_overlap_' + kind;
    uploadId = 'a'.repeat(64);
    const first = await store(chat);
    await attachTake(chat, first);
    // Window two opened while the field was empty. Neither full save knows about the other chip.
    const field = draftFor(chat);
    field.value = { text: '', attachments: [], level: 'normal' };
    uploadId = 'b'.repeat(64);
    const second = await store(chat);
    await attachTake(chat, second);
    const saved = kind === 'member' ? data.get(memberRow(chat)) : saves.at(-1);
    field.value = { text: '', attachments: structuredClone((saved as { attachments: typeof field.value.attachments }).attachments), level: 'normal' };
    assert.deepEqual(field.peek().attachments.map((file) => file.fileId), [uploadId]);
    await recoverChips(chat);
    assert.equal(recordingsOf(field.peek().attachments, recordKey(chat))[0]?.id, second.id);
    assert.equal((await loadTake(recordKey(chat)))?.id, first.id);
    await dropTake(recordKey(chat), first);
  }
});

test('an attached recording stays with its chat when that chat gets another number and its old number is another chat\'s', async (t) => {
  const before = conversations.peek(), old = 'ch_moved', now = 'ch_moved_now', a = refOf('moved_a'), b = refOf('moved_b');
  const list = (chats: Record<string, string>) => {
    conversations.value = [...before, ...Object.entries(chats).map(([id, chatRef]) => ({ id, chatRef, members: [] }))] as never;
  };
  t.after(async () => { conversations.value = before; await useOwner(); });
  await usePerson();
  list({ [old]: a });
  const mine = await store(old), key = recordKey(old);
  await attachTake(old, mine);
  const backup = 'take-attached:' + key + '|' + mine.id;
  assert.ok(data.has(backup));

  list({ [old]: b, [now]: a });
  assert.equal(recordKey(now), key, 'the same chat keeps the same place');
  assert.notEqual(recordKey(old), key);
  assert.equal(recordingsOf(draftFor(now).peek().attachments, key)[0]?.id, mine.id, 'the chip goes along with its chat');
  assert.deepEqual(draftFor(old).peek().attachments, []);

  // Another window saved over the chip: the recording is offered again, and only in its own chat.
  draftFor(now).value = { text: '', attachments: [], level: 'normal' };
  await recoverChips(old);
  assert.equal(await loadTake(recordKey(old)), undefined, 'the chat that has the number now is offered nothing');
  assert.ok(data.has(backup), 'and the copy is untouched');
  await recoverChips(now);
  assert.equal((await loadTake(recordKey(now)))?.id, mine.id);
  await dropTake(recordKey(now), mine);
});

test('only the confirmed recording releases its backup, not a refusal, a new take or another chat with the same bytes', async (t) => {
  const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
  const { RpcError } = await import('../../../src/ui/lib/rpc.ts');
  await usePerson('per_sender');
  const a = 'ch_send_a', b = 'ch_send_b';
  const mine = await store(a), other = await store(b);
  await attachTake(a, mine);
  await attachTake(b, other);
  const backup = (chat: string, id: string) => 'take-attached:' + recordKey(chat) + '|' + id;
  const first = backup(a, mine.id), second = backup(b, other.id);
  const send = () => sendDraft({ conversationId: a, body: '', level: 'normal', mentions: () => [] });
  const finish = Promise.withResolvers<void>(), started = Promise.withResolvers<void>();
  t.after(async () => { finish.resolve(); sendAnswer = undefined; await useOwner(); });
  sendAnswer = async () => { throw new RpcError({ code: 'bad_request', message: 'Refused' }); };
  assert.equal(await send(), false);
  assert.ok(data.has(first));
  assert.ok(data.has(second));
  assert.equal(recordingsOf(draftFor(a).peek().attachments, recordKey(a))[0]?.id, mine.id);
  sendAnswer = async (params) => {
    started.resolve();
    await finish.promise;
    return { ...params, id: params.clientId, state: 'final', seq: 1, meta: { chatRef: params.chatRef }, createdAt: 10, authorId: 'human', authorKind: 'human', kind: 'text' };
  };
  const sent = send();
  await started.promise;
  assert.ok(data.has(first));
  const later = await store(a);
  await attachTake(a, later);
  const newer = backup(a, later.id);
  // A reload between send and confirmation must not bind the new chip to the first capture.
  const field = draftFor(a);
  field.value = structuredClone(field.peek());
  await recoverChips(a);
  assert.equal(recordingsOf(field.peek().attachments, recordKey(a))[0]?.id, later.id);
  assert.equal(await loadTake(recordKey(a)), undefined);
  await usePerson('per_else');
  const theirs = await store(a);
  await attachTake(a, theirs);
  finish.resolve();
  assert.equal(await sent, true);
  await loadTake(recordKey(a)); // queued behind confirmation
  assert.ok(!data.has(first));
  assert.ok(data.has(second));
  assert.ok(data.has(newer));
  assert.ok(data.has(backup(a, theirs.id)));
  assert.equal(recordingsOf(draftFor(a).peek().attachments, recordKey(a))[0]?.id, theirs.id);
});

test('a take above what one chunked upload carries is refused before a byte goes, and waits for Retake', async () => {
  chunks.length = 0;
  updateDraft('ch_big', { text: '', attachments: [] });
  await store('ch_big');
  const big = { size: MAX_FILE_BYTES + 1, type: 'video/webm', slice: () => { throw new Error('read'); } } as unknown as Blob;
  await assert.rejects(uploadMedia(big, 'Video.webm', 'ch_big'), /larger than 300 MB/);
  assert.equal(chunks.length, 0);
  assert.ok(await loadTake(recordKey('ch_big')), 'the stored take stays');
});

test('names and kinds: no colon in a name; recordings and videos are media, pictures and documents are not', () => {
  const at = new Date(2026, 0, 2, 3, 4);
  assert.equal(recordName('video/webm', at), 'Video 2026-01-02 03-04.webm');
  assert.equal(recordName('audio/mp4', at), 'Recording 2026-01-02 03-04.m4a');
  assert.equal(recordName('video/mp4', at), 'Video 2026-01-02 03-04.mp4');
  assert.equal(recordName('video/quicktime', at), 'Video 2026-01-02 03-04.mov');
  assert.equal(photoName(at), 'Photo 2026-01-02 03-04.jpg');
  assert.ok(![recordName('audio/webm', at), photoName(at)].some((name) => name.includes(':')));
  assert.deepEqual(['audio/webm', 'video/mp4', 'image/jpeg', 'application/pdf', ''].map((type) => isMedia({ type })), [true, true, false, false, false]);
});
