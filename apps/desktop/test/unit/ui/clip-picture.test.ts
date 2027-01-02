// task_zz5dc291: Plus › "Paste picture from clipboard" (ui/pwa/clip-picture.ts) – only in the Android app whose 'status'
// says clip:true; the tap asks the app for its clipboard's picture by id and gets a File like the keyboard's picture, or
// one plain line for every way there is none (also no answer in time, and no port).
// Owns: these assertions with a fake port. Never: a WebView or Android's clipboard (that is the device check).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { CLIP_PROBLEMS, requestClipPicture } from '../../../src/ui/pwa/clip-picture.ts';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7]).toString('base64');

/** A fake app: records what the page asked and answers through the port. */
function app() {
  const asked: Array<Record<string, unknown>> = [];
  const port = { postMessage: (data: unknown) => asked.push(JSON.parse(String(data))), close: () => undefined, onmessage: null as null | ((event: { data: string }) => void) };
  adoptPort(port as unknown as MessagePort);
  const answer = (msg: Record<string, unknown>) => port.onmessage!({ data: JSON.stringify(msg) });
  return { asked, answer };
}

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

test('no answer in time and no port: a line too, never a hang', async () => {
  resetNativePort();
  app();
  assert.equal(await requestClipPicture(20), CLIP_PROBLEMS.unreadable);
  resetNativePort();
  assert.equal(await requestClipPicture(), CLIP_PROBLEMS.unreadable);
});
