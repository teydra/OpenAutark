// 7-8.1: a picture or recording that cannot show itself in a message says why on its chip – too large (with the
// limit) or not on this device – instead of a bare chip (a 25 MB and a 123 MB clip in a test chat).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileTooLarge, notShownWhy, PREVIEW_MAX } from '../../../src/ui/lib/files.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('7-8.1: a file over the preview limit says it is too large, with the limit', () => {
  const why = notShownWhy(25 * 1024 * 1024);
  assert.match(why, /Too large to show here/);
  assert.match(why, /25\.0 MB/);
  assert.match(why, /8 MB limit/);
  assert.match(why, /click to open/);
});

test('7-8.1: a refusal for size says too large even when the size is not known', () => {
  assert.match(notShownWhy(0, new FileTooLarge(123 * 1024 * 1024, PREVIEW_MAX)), /Too large to show here/);
});

test('7-8.1: a small file that did not load says it is not on this device', () => {
  assert.equal(notShownWhy(1024, new Error('offline')), 'Not loaded on this device – click to open');
});

test('7-8.1: the picture and recording fallbacks put the reason on the chip', () => {
  const source = readFileSync(path.join(ROOT, 'src/ui/chat/Attachments.tsx'), 'utf8');
  assert.match(source, /setFailed\(notShownWhy\(props\.attachment\.size, error\)\)/);
  assert.match(source, /why=\{failed \?\? why\}/);
  assert.match(source, /<FileChip attachment=\{props\.attachment\} conversationId=\{props\.conversationId\} why=\{why\} \/>/);
  assert.match(source, /<span class="file-chip-why">\{props\.why\}<\/span>/);
});

test('both players tell when their recording cannot be played, so that its chip can say so', () => {
  const read = (file: string) => readFileSync(path.join(ROOT, 'src/ui/chat', file), 'utf8');
  assert.match(read('Attachments.tsx'), /<audio class="attachment-audio" [^>]*onError=\{failed\}/);
  assert.match(read('Attachments.tsx'), /<VoicePlayer [^>]*onError=\{failed\} \/>/);
  assert.match(read('VoicePlayer.tsx'), /<audio [^>]*class="voice-player-audio" [^>]*onError=\{props\.onError\}/);
});
