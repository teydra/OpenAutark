import { test } from 'node:test';
import assert from 'node:assert/strict';
import { peopleRig } from './rig.ts';
import { register as app } from '../../../src/runtime/rpc/handlers/app.ts';
import { registerPersonVoice, TRANSCRIBE_WINDOW_MS } from '../../../src/runtime/people/rpc-voice.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';

function rig() {
  const r = peopleRig({ modules: [app, registerPersonVoice] });
  const calls: unknown[] = [];
  r.extras.voice = { ...r.extras.voice, transcribe: async input => {
    calls.push(input);
    return { text: 'heard' };
  } };
  return { ...r, calls };
}

test('person transcription validates before consuming an own upload and omits owner chat context', async t => {
  const r = rig();
  t.after(r.cleanup);
  const a = await r.join('Anna');
  const b = await r.join('Ben');
  const upload = () => a.client.call<{ id: string }>('files.upload', { name: 'take.wav', mime: 'audio/wav', dataBase64: 'AQID' });
  const { id: fileId } = await upload();
  const params = { fileId, language: 'de', before: 'Hallo', chatId: 'private', voicedWindow: true };
  for (const voicedWindow of [false, null, 'true', 1]) {
    await assert.rejects(a.client.call('voice.transcribe', { ...params, voicedWindow }), { code: 'bad_request' });
  }
  await assert.rejects(a.client.call('voice.transcribe', { ...params, extra: true }), { code: 'bad_request' });
  await assert.rejects(b.client.call('voice.transcribe', params), { code: 'forbidden' });
  assert.deepEqual(await a.client.call('voice.transcribe', params), { text: 'heard' });
  await assert.rejects(a.client.call('voice.transcribe', params), { code: 'forbidden' });
  await upload();
  await a.client.call('voice.transcribe', { fileId, live: true });
  await upload();
  r.clock.advance(TRANSCRIBE_WINDOW_MS + 1);
  await assert.rejects(a.client.call('voice.transcribe', params), { code: 'forbidden' });
  assert.deepEqual(r.calls, [{ fileId, language: 'de', before: 'Hallo', voicedWindow: true }, { fileId, language: undefined, live: true }]);
});

test('owner transcription accepts only true or omission and retains chat context', async t => {
  const r = rig();
  t.after(r.cleanup);
  const params = { fileId: 'a'.repeat(64), language: 'de', chatId: 'chat', before: 'Hallo' };
  for (const voicedWindow of [false, null, 'true', 1]) {
    await assert.rejects(r.owner.call('voice.transcribe', { ...params, voicedWindow }), { code: 'bad_request' });
  }
  await r.owner.call('voice.transcribe', params);
  await r.owner.call('voice.transcribe', { ...params, voicedWindow: true });
  assert.deepEqual(r.calls, [params, { ...params, voicedWindow: true }]);
});

test('both sessions advertise window support with transcription, and uploads of any size', async t => {
  const r = rig();
  t.after(r.cleanup);
  for (const client of [r.owner, (await r.join('Anna')).client]) {
    const info = await client.call<SessionInfo>('session.info');
    assert.ok(info.allowedMethods.includes('voice.transcribe'));
    assert.equal(info.voicedWindow, true);
    assert.ok(info.allowedMethods.includes('files.uploadChunk'));
    assert.equal(info.anySizeUpload, true);
    // A named size follows both routes to the chunk store: a short last chunk must not yield a truncated file.
    await assert.rejects(client.call('files.uploadChunk', {
      uploadId: 'up_plan0001', index: 0, dataBase64: 'AQID', size: 4, name: 'take.wav', final: true,
    }), { code: 'bad_request', message: /changed size/ });
  }
});
