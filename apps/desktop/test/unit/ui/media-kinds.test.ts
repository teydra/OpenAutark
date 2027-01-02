// 17.11.2026 (the owner via Clara: "Audio sollte man auch anhören können, wenn man es geschickt hat" – also above the message field): which attachments are
// recordings to play (lib/media-kinds.ts isRecording). The runtime stores the app's own takes as `video/webm`; they play in the draft chip and in the message
// when the media library says 'audio' or when the name is the composer's take name; `audio/*` always does; a real video never does.
// Owns: nothing in production.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MediaKind } from '../../../src/shared/model/media.ts';
import { isRecording } from '../../../src/ui/lib/media-kinds.ts';

const file = (mime: string, name: string, fileId = 'a'.repeat(64)) => ({ mime, name, fileId });
const kinds = (entries: Array<[string, MediaKind]> = []) => new Map<string, MediaKind>(entries);

test('the app\'s own take (stored as video/webm by its bytes) is a recording at once – by its name, before any probe', () => {
  assert.equal(isRecording(file('video/webm', 'Recording 2026-11-17 19-46.webm'), kinds()), true, 'the message of the report');
  assert.equal(isRecording(file('video/mp4', 'Recording 2026-11-17 19-46.mp4'), kinds()), true);
  assert.equal(isRecording(file('video/webm', 'Video 2026-11-17 19-46.webm'), kinds()), false, 'a video take is a video');
  assert.equal(isRecording(file('video/webm', 'Recording of the demo.webm'), kinds()), false, 'only the composer\'s own name');
  assert.equal(isRecording(file('video/webm', 'Recording 2026-11-17 19-46.webm.exe'), kinds()), false);
});

test('any other container that may hold sound only is a recording when the media library says so', () => {
  const id = 'b'.repeat(64);
  const thing = file('video/webm', 'voice note.webm', id);
  assert.equal(isRecording(thing, kinds()), false, 'not known yet: a file');
  assert.equal(isRecording(thing, kinds([[id, 'audio']])), true, 'the probe found no picture');
  assert.equal(isRecording(thing, kinds([[id, 'video']])), false);
  for (const mime of ['video/mp4', 'video/ogg', 'video/x-matroska', 'video/quicktime', 'application/ogg']) assert.equal(isRecording(file(mime, 'a', id), kinds([[id, 'audio']])), true, mime);
});
