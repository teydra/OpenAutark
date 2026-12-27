// A number changes during the recorder's last event, a dictation's final write, or a call.
// Owns: the original author's sound, controls and upload guards. Never: hardware, network or real storage.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { recordTake, unsentTake, type RecorderLike } from '../../../src/ui/blocks/ui/kept-take.ts';
import { draftFor, seedDrafts } from '../../../src/ui/chat/composer/draft.ts';
import { restoreHeld } from '../../../src/ui/chat/composer/held-takes.ts';
import { recordKey, recordKeyFor } from '../../../src/ui/chat/composer/record-take.ts';
import { cancelDictation, dictateIntoDraft, dictating, startDictation, takeCancel } from '../../../src/ui/chat/composer/voice.ts';
import { bestWords } from '../../../src/ui/lib/best-words.ts';
import { directBest, directHearing, type DirectPort } from '../../../src/ui/lib/dictation-direct.ts';
import { dictation, type DictationDeps } from '../../../src/ui/lib/dictation.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { takeHere, takeUpload } from '../../../src/ui/lib/take-chat.ts';
import { heldAttachment, takeStore } from '../../../src/ui/lib/take-store.ts';

const chats = (...pairs: [string, string][]) => {
  conversations.value = pairs.map(([id, chatRef]) => ({ id, chatRef }) as ConversationSummary);
};
const owner = (supports = true) => loadSession(async () => ({
  kind: 'owner', secure: true, allowedMethods: [], ...(supports ? { chatRefs: true as const } : {}),
}));
const wav = () => new Blob(['recording'], { type: 'audio/wav' });

test('late onstop keeps the capture for the original chat, not the current occupant of its number', async () => {
  await owner();
  const original = 'old:/|%';
  chats(['1', original]);
  const key = recordKey('1');
  assert.equal(key, recordKeyFor('owner', original));
  assert.notEqual(key, recordKeyFor('owner', encodeURIComponent(original)));
  assert.notEqual(key, recordKeyFor('person:other', original));
  const recorder: RecorderLike = { mimeType: 'audio/wav', state: 'recording', ondataavailable: null, onstop: null, stop() {} };
  const stored = recordTake(recorder, { key, type: recorder.mimeType, onEnd() {} });
  chats(['1', 'replacement'], ['2', original], ['3', original]);
  assert.equal(recordKey('2'), '');
  assert.equal(recordKey('missing'), '');
  recorder.ondataavailable!({ data: wav() } as BlobEvent);
  recorder.onstop!(new Event('stop'));
  await stored;
  chats(['1', 'replacement'], ['2', original]);
  assert.equal(await unsentTake(recordKey('1')), undefined);
  assert.equal(await (await unsentTake(recordKey('2')))?.blob.text(), 'recording');
});

test('a late disk write after Stop is held once; a stale cancel and another chat cannot take or discard it', async () => {
  await owner();
  rpc.status.value = 'closed';
  const original = 'dictation';
  chats(['4', original], ['6', 'second']);
  const page = dictation as unknown as { deps: DictationDeps };
  const real = page.deps;
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  page.deps = {
    ...real, problem: () => undefined, openMicrophone: async () => ({ close() {} }),
    cutter: () => ({ push: () => null, flush: () => ({ pcm: [new Uint8Array(38400).fill(60)], ms: 1200 }) }),
    hold: async (...piece) => { started.resolve(); await finish.promise; return takeStore.hold(...piece); },
  };
  try {
    await startDictation('4');
    const beforeStop = takeCancel('4');
    assert.ok(beforeStop);
    const stopping = dictateIntoDraft();
    const cancel = takeCancel('4');
    assert.ok(cancel);
    await started.promise;
    const opening = startDictation('6');
    beforeStop.run();
    await opening;
    beforeStop.run();
    assert.equal(dictating.peek(), '6', 'the old × cannot cancel the next microphone while opening or recording');
    await cancelDictation();
    chats(['4', 'replacement'], ['5', original]);
    cancel.run();
    finish.resolve();
    assert.equal(await stopping, false);
    await new Promise<void>((done) => setImmediate(done));
    const pieces = await takeStore.list();
    assert.deepEqual(pieces.map((piece) => piece.chatRef), [original]);
    const [piece] = pieces;
    await takeStore.drop(piece.key, 'owner', 'replacement');
    assert.equal(await takeStore.take(piece.key, 'owner'), undefined);
    assert.equal(await takeStore.take(piece.key, 'person:other', original), undefined);
    assert.equal(await takeStore.url(piece.key, 'replacement'), undefined);
    const legacy = await takeStore.hold(wav(), 'old.wav', '4');
    seedDrafts({ draftRefs: { '5': original }, drafts: { '5': 'already typed' } });
    await restoreHeld();
    assert.deepEqual(draftFor('4').peek().attachments, []);
    assert.equal(draftFor('5').peek().text, 'already typed');
    assert.deepEqual(draftFor('5').peek().attachments, [heldAttachment(piece)]);
    assert.ok((await takeStore.list()).some((row) => row.key === legacy.key));
  } finally {
    finish.resolve();
    await cancelDictation();
    page.deps = real;
  }
});

test('the phone rechecks both hearings after reading the sound and before handing it to the app', async () => {
  await owner();
  rpc.status.value = 'closed';
  chats(['8', 'phone']);
  let sent = 0, reads = 0;
  const port: DirectPort = { can: () => true, send: () => { sent++; return false; }, on: () => () => undefined };
  const blob = wav();
  const read = blob.arrayBuffer.bind(blob);
  blob.arrayBuffer = () => { reads++; return read(); };
  const live = directHearing(port).hear(blob, undefined, () => takeHere('owner', 'phone'));
  const best = bestWords({ name: 'one.wav', blob, author: 'owner', chatRef: 'phone' }, () => ({ fast: 'one' }), directBest(port));
  assert.equal(reads, 2);
  chats(['8', 'replacement']);
  assert.deepEqual(await Promise.all([live, best]), [undefined, undefined]);
  assert.equal(sent, 0);
});

test('a new upload resolves by reference; a running upload cannot change addresses or downgrade', async () => {
  rpc.status.value = 'open';
  await owner();
  chats(['6', 'sound']);
  const upload = takeUpload('owner', 'sound');
  assert.equal(upload?.conversationId, '6');
  chats(['6', 'other'], ['7', 'sound']);
  assert.throws(() => upload!.beforeCall!());
  assert.equal(takeUpload('owner', 'sound')?.conversationId, '7');
  assert.throws(() => takeUpload('person:other', 'sound'));
  await owner(false);
  assert.throws(() => takeUpload('owner', 'sound'));
  assert.equal(takeUpload('owner')?.conversationId, undefined, 'an unrelated task still has no chat');
  rpc.status.value = 'closed';
});
