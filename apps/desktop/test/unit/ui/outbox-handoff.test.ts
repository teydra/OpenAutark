// The last durable copy changes hands twice: field -> outgoing line -> refused field.
// A new connection in the middle of a mixed upload must start the whole line afresh.
// Owns: these assertions. Never: real storage, network or audio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { OutboxLine } from '../../../src/ui/chat/pending-sends.ts';

Object.assign(globalThis, { indexedDB: {} });
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const disk = new Map<string, unknown>();
let failed: string[] = [];
Object.assign(pageStorage!, {
  async get(key: string) { return structuredClone(disk.get(key)); },
  async set(key: string, value: unknown) {
    if (failed.some((prefix) => key.startsWith(prefix))) throw new Error('Storage full');
    disk.set(key, structuredClone(value));
  },
  async remove(key: string) { disk.delete(key); },
  async values(prefix: string) { return [...disk].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)); },
});

const uploads: string[] = [];
const sends: string[] = [];
let refuse = '';
const openers: Array<() => void> = [];
Object.assign(rpc, {
  onOpen(fn: () => void) { openers.push(fn); return () => undefined; },
  on() { return () => undefined; },
  async call(method: string, params: Record<string, unknown>) {
    if (method === 'files.upload' || method === 'files.uploadChunk') {
      uploads.push(String(params.name));
      const file = { id: 'pc-' + params.name, name: params.name, mime: params.mime, size: 3 };
      return method === 'files.upload' ? file : { file };
    }
    if (method !== 'messages.send') return { ok: true };
    if (rpc.status.peek() !== 'open') throw new RpcError({ code: 'unavailable', message: 'No connection.' });
    sends.push(String(params.clientId));
    if (refuse === params.clientId) throw new RpcError({ code: 'bad_request', message: 'Choose a different file.' });
    return { ...params, id: params.clientId, seq: sends.length, authorId: 'human', authorKind: 'human', kind: 'text',
      attachments: params.attachments ?? [], state: 'final', silent: false, meta: {}, createdAt: 1000 };
  },
});

const { draftFor, saveDraftLocally, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { messages } = await import('../../../src/ui/lib/store.ts');
const { queueLine, startChatOutbox } = await import('../../../src/ui/chat/pending-sends.ts');
const { stageFile, saveLocalFile } = await import('../../../src/ui/lib/local-files.ts');
const { loadSession, resetSessionLink } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');
const owner = () => loadSession(async () => ({ kind: 'owner', capabilities: [], secure: true, allowedMethods: [] }));
const make = (id: string, attachments: Attachment[]): OutboxLine => ({
  id, recordKey: 'composer:owner:' + id, conversationId: id, at: Date.now(), text: id, attachments, level: 'normal', body: id, mentions: [], as: 'normal',
});
const pick = (id: string) => stageFile(new File(['abc'], id + '.txt', { type: 'text/plain' }), { conversationId: id });
const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.ok(done(), 'in time');
};
await owner();

test('a reload after refusal completes the handoff offline, beside the saved field, not as another Send', async () => {
  const file = pick('reload');
  await saveLocalFile(file.fileId);
  disk.set('chat:reload', { ...make('reload', [file]), refused: 'Not sent: choose another file.' });
  disk.set('draft:owner/reload', { conversationId: 'reload', at: 1, scope: 'owner', text: 'newer', attachments: [] });
  startChatOutbox();
  await until(() => !disk.has('chat:reload'));
  assert.equal(draftFor('reload').peek().text, 'newer\n\nreload');
  assert.deepEqual(draftFor('reload').peek().attachments, [file]);
  assert.ok(disk.has(file.fileId));
  assert.deepEqual(sends, []);
});

test('a refused line stays durable if the field write fails. The next round retries the handoff only', async () => {
  rpc.status.value = 'open';
  const file = pick('bad');
  refuse = 'bad';
  failed = ['draft:', 'owner-draft:'];
  assert.equal(await queueLine(make('bad', [file])), false);
  assert.match((disk.get('chat:bad') as OutboxLine).refused ?? '', /Choose a different file/);
  assert.ok(disk.has(file.fileId));
  assert.equal(draftFor('bad').peek().text, 'bad');
  assert.ok(toasts.peek().some((toast) => toast.conversationId === 'bad'));
  failed = [];
  for (const open of openers) open();
  await until(() => !disk.has('chat:bad'));
  assert.deepEqual((disk.get('draft:owner/bad') as OutboxLine).attachments, [file]);
  assert.deepEqual(sends.filter((id) => id === 'bad'), ['bad']);
  assert.equal(draftFor('bad').peek().text, 'bad');
});

test('even when the picked bytes fit, a failed queue write warns and keeps the original copy', async () => {
  rpc.status.value = 'closed';
  const file = pick('full');
  failed = ['chat:'];
  let kept = false;
  assert.equal(await queueLine(make('full', [file]), () => { kept = true; }), false);
  assert.equal(kept, false);
  assert.ok(disk.has(file.fileId));
  assert.equal(disk.has('chat:full'), false);
  assert.ok(toasts.peek().some((toast) => toast.conversationId === 'full'));
  failed = [];
  rpc.status.value = 'open';
  for (const open of openers) open();
  await until(() => kept && !disk.has(file.fileId));
});

test('mixed line: a held audio read that resumes on a newly confirmed link cannot upload there', async () => {
  rpc.status.value = 'open';
  const reading = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const read = Blob.prototype.arrayBuffer; // each try reads the line from storage again, so the slow read belongs to every copy of this sound
  Blob.prototype.arrayBuffer = async function (this: Blob) {
    if (this.type === 'audio/wav') {
      reading.resolve();
      await resume.promise;
    }
    return read.call(this);
  };
  const wav = { fileId: 'held/slow', name: 'slow.wav', mime: 'audio/wav', size: 3 };
  const file = pick('mixed');
  const pending = queueLine({ ...make('mixed', [file, wav]), held: { [wav.fileId]: new Blob(['abc'], { type: wav.mime }) } });
  await reading.promise;
  resetSessionLink();
  for (const open of openers) open(); // a new link, as rpc.ts opens one: the session is asked for after that
  await owner(); // same user, different session; old PC's file ids are no longer good
  const went = () => uploads.filter((name) => name === file.name || name === wav.name);
  assert.deepEqual(went(), [file.name]);
  assert.ok(disk.has('chat:mixed'));
  resume.resolve();
  assert.equal(await pending, true, 'the confirmed link sends the line by itself, from its beginning');
  await until(() => !disk.has(file.fileId));
  assert.deepEqual(went(), [file.name, file.name, wav.name]);
  assert.deepEqual(sends.filter((id) => id === 'mixed'), ['mixed']);
  rpc.status.value = 'closed';
});

const audio = (key: string) => ({ fileId: 'held/' + key, name: key + '.wav', mime: 'audio/wav', size: 5 });
const sound = () => new Blob(['sound'], { type: 'audio/wav' });
const reopen = () => { rpc.status.value = 'open'; for (const open of openers) open(); };

test('a refused line that shares one file with the field brings its other file and its words, once', async () => {
  rpc.status.value = 'closed';
  const [a, b, c] = ['share-a', 'share-b', 'share-c'].map((name) => stageFile(new File(['abc'], name), { conversationId: 'overlap' })) as [Attachment, Attachment, Attachment];
  updateDraft('overlap', { text: 'mine', attachments: [a, c] });
  assert.equal(await saveDraftLocally('overlap'), true);
  await saveLocalFile(b.fileId);
  const row = { ...make('overlap', [a, b]), text: 'theirs', body: 'theirs', refused: 'Not sent: choose another file.' };
  disk.set('chat:overlap', row);
  reopen();
  await until(() => !disk.has('chat:overlap'));
  const whole = () => {
    assert.equal(draftFor('overlap').peek().text, 'mine\n\ntheirs');
    assert.deepEqual(draftFor('overlap').peek().attachments, [a, c, b]);
  };
  whole();
  assert.ok(disk.has(a.fileId) && disk.has(b.fileId) && disk.has(c.fileId));
  rpc.status.value = 'closed';
  disk.set('chat:overlap', row); // the page ended after the field was saved and before the line was removed
  await loadSession(async () => ({ kind: 'device', device: 'another', secure: true, allowedMethods: [] } as never));
  await owner();
  await until(() => !disk.has('chat:overlap'));
  whole();
});

test('a refused recording keeps its last copy until storage holds it again', async () => {
  rpc.status.value = 'open';
  const wav = audio('kept');
  refuse = 'voice';
  failed = ['held-dictation:'];
  assert.equal(await queueLine({ ...make('voice', [wav]), held: { [wav.fileId]: sound() } }), false);
  assert.deepEqual(draftFor('voice').peek().attachments, [wav]);
  assert.equal(disk.has('held-dictation:owner:kept'), false);
  assert.equal(await (disk.get('chat:voice') as OutboxLine).held?.[wav.fileId]?.text(), 'sound');
  failed = [];
  reopen();
  await until(() => !disk.has('chat:voice'));
  assert.equal(await (disk.get('held-dictation:owner:kept') as { blob: Blob }).blob.text(), 'sound');
  assert.equal(draftFor('voice').peek().text, 'voice');
});

test('a recording that is back in the field after a failed queue write is not deleted with the line', async () => {
  rpc.status.value = 'open';
  const wav = audio('unsaved');
  refuse = 'voice-full';
  failed = ['chat:'];
  assert.equal(await queueLine({ ...make('voice-full', [wav]), held: { [wav.fileId]: sound() } }), false);
  failed = [];
  reopen();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(draftFor('voice-full').peek().attachments, [wav]);
  assert.equal(await (disk.get('held-dictation:owner:unsaved') as { blob: Blob }).blob.text(), 'sound');
});

test('a line another page delivered or had refused is not sent again from this one', async () => {
  rpc.status.value = 'closed';
  const shown = (id: string) => (messages.get(id)?.peek() ?? []).length;
  for (const id of ['delivered-there', 'refused-there', 'still-mine']) assert.equal(await queueLine(make(id, [])), false);
  assert.deepEqual([shown('delivered-there'), shown('refused-there')], [1, 1]);
  disk.delete('chat:delivered-there');
  disk.set('chat:refused-there', { ...(disk.get('chat:refused-there') as OutboxLine), refused: 'Not sent: no.' });
  reopen();
  await until(() => sends.includes('still-mine') && !disk.has('chat:refused-there'));
  assert.equal(sends.some((id) => id === 'delivered-there' || id === 'refused-there'), false);
  assert.deepEqual([shown('delivered-there'), shown('refused-there')], [0, 0]);
  rpc.status.value = 'closed';
});

test('what a refused line gave back and the person sent again takes the kept refusal with it', async () => {
  rpc.status.value = 'open';
  refuse = 'again-1';
  failed = ['draft:', 'owner-draft:']; // the field cannot be saved, so the refusal stays as the recovery copy
  assert.equal(await queueLine(make('again-1', [])), false);
  assert.ok(disk.has('chat:again-1'));
  const back = draftFor('again-1').peek();
  assert.deepEqual(back.returnedIds, ['again-1']);
  assert.equal(await queueLine({ ...back, id: 'again-2', recordKey: 'composer:owner:again-1', conversationId: 'again-1', at: Date.now(), body: back.text, mentions: [], as: 'normal' }), true);
  failed = [];
  await until(() => !disk.has('chat:again-1') && !disk.has('chat:again-2'));
  rpc.status.value = 'closed';
});
