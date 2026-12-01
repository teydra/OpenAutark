// task_zz5dc291: Plus › "Paste picture from clipboard" (ui/pwa/clip-picture.ts) – only in the Android app whose 'status'
// says clip:true; the tap asks the app for its clipboard's picture by id and gets a File like the keyboard's picture, or
// one plain line for every way there is none (also no answer in time, and no port).
// Owns: these assertions with a fake port. Never: a WebView or Android's clipboard (that is the device check).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { CLIP_PROBLEMS, clipPictureAvailable, requestClipPicture } from '../../../src/ui/pwa/clip-picture.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7]).toString('base64');

/** A fake app: records what the page asked and answers through the port. */
function app() {
  const asked: Array<Record<string, unknown>> = [];
  const port = { postMessage: (data: unknown) => asked.push(JSON.parse(String(data))), close: () => undefined, onmessage: null as null | ((event: { data: string }) => void) };
  adoptPort(port as unknown as MessagePort);
  const answer = (msg: Record<string, unknown>) => port.onmessage!({ data: JSON.stringify(msg) });
  return { asked, answer };
}

function asAndroidApp(on: boolean) {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: on ? 'Mozilla/5.0 AutarkAndroid/0.3.27 (Android 14; samsung SM-X)' : 'Node.js' }, configurable: true, writable: true });
}

test('the entry shows only in the Android app whose status says clip:true', () => {
  resetNativePort();
  asAndroidApp(true);
  assert.equal(clipPictureAvailable(), false, 'no port yet');
  const { answer } = app();
  answer({ t: 'status', connected: true, hear: true });
  assert.equal(clipPictureAvailable(), false, 'an older app without clip');
  answer({ t: 'status', connected: true, hear: true, clip: true });
  assert.equal(clipPictureAvailable(), true);
  asAndroidApp(false);
  assert.equal(clipPictureAvailable(), false, 'a browser on the phone never shows it');
});

test('the tap asks by id; the picture comes back as an image File with its bytes', async () => {
  resetNativePort();
  const { asked, answer } = app();
  const pending = requestClipPicture();
  assert.equal(asked.length, 1);
  assert.equal(asked[0]!.t, 'clip');
  answer({ t: 'clip', id: 'someone-else', problem: 'empty' }); // another request's answer is not this one's
  answer({ t: 'clip', id: asked[0]!.id, name: 'pasted-7.png', mime: 'image/png', data: png });
  const got = await pending;
  assert.ok(got instanceof File);
  assert.equal(got.name, 'pasted-7.png');
  assert.equal(got.type, 'image/png');
  assert.deepEqual([...new Uint8Array(await got.arrayBuffer())], [0x89, 0x50, 0x4e, 0x47, 9, 8, 7]);
});

test('every way without a picture is one plain line', async () => {
  resetNativePort();
  const { asked, answer } = app();
  for (const problem of ['empty', 'type', 'size', 'unreadable'] as const) {
    const pending = requestClipPicture();
    answer({ t: 'clip', id: asked.at(-1)!.id, problem });
    assert.equal(await pending, CLIP_PROBLEMS[problem]);
  }
  const wrong = requestClipPicture();
  answer({ t: 'clip', id: asked.at(-1)!.id, name: 'a.txt', mime: 'text/plain', data: png });
  assert.equal(await wrong, CLIP_PROBLEMS.unreadable, 'a non-image answer attaches nothing');
  assert.match(CLIP_PROBLEMS.empty, /no picture/);
  assert.match(CLIP_PROBLEMS.size, /15 MB/);
});

test('no answer in time and no port: a line too, never a hang', async () => {
  resetNativePort();
  app();
  assert.equal(await requestClipPicture(20), CLIP_PROBLEMS.unreadable);
  resetNativePort();
  assert.equal(await requestClipPicture(), CLIP_PROBLEMS.unreadable);
});

test('the composer offers it in Plus after Take photo and attaches the File like a photo; a line goes to a toast', () => {
  const plus = readFileSync(path.join(UI, 'chat/composer/PlusMenu.tsx'), 'utf8');
  assert.match(plus, /\.\.\.\(actions\.pastePicture && clipPictureAvailable\(\) \? \[\{ label: 'Paste picture from clipboard', onSelect: actions\.pastePicture \}\] : \[\]\)/);
  const composer = readFileSync(path.join(UI, 'chat/Composer.tsx'), 'utf8');
  assert.match(composer, /const got = await requestClipPicture\(\);\n\s+if \(typeof got === 'string'\) pushToast\(\{ title: got, tone: 'info' \}, 5000\);\n\s+else void addFiles\(\[got\]\);/);
  assert.match(composer, /pastePicture: \(\) => void pasteClipPicture\(\),/);
});
