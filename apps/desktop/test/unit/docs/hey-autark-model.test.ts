// Owns: the check that models/hey-autark, where anyone can download the net that hears "Hey Autark", holds the very file the
// Android app ships, and that its card describes this file and not the one before.
// Never: how well the net hears (apps/android/hotword/README.md) or that it runs (apps/android WordEarTest).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string) => readFileSync(new URL(`../../../../../${file}`, import.meta.url));

test('models/hey-autark holds the net of the Android app, and its card describes this file', () => {
  const net = read('models/hey-autark/hey_autark.bin');
  assert.ok(net.equals(read('apps/android/app/src/main/res/raw/hey_autark.bin')), 'copy hey_autark.bin from the app (res/raw) to models/hey-autark and renew the card there');
  const card = read('models/hey-autark/README.md').toString('utf8');
  assert.ok(card.includes(createHash('sha256').update(net).digest('hex')), 'renew models/hey-autark/README.md: version, size, SHA-256 and the measured numbers belong to another file');
  assert.ok(card.includes(`${net.length.toLocaleString('en-US')} bytes`), 'renew the size in models/hey-autark/README.md');
});
